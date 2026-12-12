import "server-only";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  CLASS_YEARS, MAX_GENRE_LENGTH, MAX_LIST_ITEMS, MAX_MINUTES, MAX_NAME_LENGTH, MAX_OCR_CORRECTIONS,
  BOT_CHECK_ACTIONS, MAX_BOT_CHECK_PAYLOAD_LENGTH, SUBMIT_ENTRY_METHOD, actionError,
  type SubmitResult,
} from "../lib/upload-contract";
import { MAX_DEPARTMENT_ID_LENGTH } from "../lib/departments";
import { parsePersonName, type PersonNameField } from "../lib/person-name";
import type { PersonalStats } from "../lib/types";
import type { CatalogLookupCache } from "./catalog-cache";
import { ensureArtist, ensureTrack, planCanonical } from "./canonical";
import { findSubmissionIdByToken } from "./card-lookup";
import { syncSubmissionCovers, type CoverFetcher, type CoverQueue } from "./covers";
import { hmac, randomToken, sha256 } from "./crypto";
import type { Db } from "./db";
import { recordEvent } from "./events";
import { logError } from "./log";
import { normalizeGenre, normalizeName } from "./normalize";
import { consumeRateLimit, peekRateLimit, type RateLimitBucket, type RateLimitCaps } from "./rate-limit";
import { departments, faculties, submissionArtists, submissionTracks, submissions } from "./schema";
import type { MusicCatalog } from "./spotify";
import { computePersonalStats } from "./stats";
import { lockSubmissions } from "./submit-lock";
import { uploadClosedError } from "./upload-window";
import type { BotCheckVerifier } from "./bot-check";

/** Bu dakikanın üstü veya aynı öğelerden oluşan listeler istatistiğe girmez (`flagged`). */
export const FLAG_MINUTES_ABOVE = 300_000;

/** `submissions.content_hash` benzersizlik kısıtı; yarışta ikinci kayıt bu adla reddedilir. */
export const CONTENT_HASH_CONSTRAINT = "submissions_content_hash_unique";

/** Kişisel kart yolu. */
export function cardPathFor(token: string): string {
  return `/sen/${token}`;
}

// ---------------------------------------------------------------------------
// Doğrulama
// ---------------------------------------------------------------------------

/** Sanatçı/şarkı adı alanı; kapak önizlemesi (`cover-preview.ts`) de aynı kuralı kullanır. */
export const nameSchema = z.string()
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(z.string()
    .min(1, "Bu alan boş olamaz.")
    .max(MAX_NAME_LENGTH, `En fazla ${MAX_NAME_LENGTH} karakter olabilir.`)
    .refine((value) => normalizeName(value).length > 0, "Geçerli bir ad gir."));

/** İsteğe bağlı ad / soyad: istemciyle aynı kural (`parsePersonName`); boş veya eksikse `null`. */
function personName(field: PersonNameField) {
  return z.string({ error: "Geçerli bir değer gir." }).nullable().optional()
    .transform((value, context) => {
      const parsed = parsePersonName(value, field);
      if (parsed.ok) return parsed.value;
      context.addIssue({ code: "custom", message: parsed.message });
      return z.NEVER;
    });
}

const classYearValues = CLASS_YEARS.map(({ value }) => value) as [string, ...string[]];

/** Aynı normalize anahtar ikinci kez geçerse o sıranın yolunu işaretler. */
function rejectRepeats<T>(items: readonly T[], key: (item: T) => string, message: string, context: z.RefinementCtx, at: (index: number) => (string | number)[]) {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const value = key(item);
    if (seen.has(value)) context.addIssue({ code: "custom", message, path: at(index) });
    seen.add(value);
  });
}

export const submitSchema = z.object({
  botCheckPayload: z.string().max(MAX_BOT_CHECK_PAYLOAD_LENGTH),
  facultyId: z.string().min(1, "Fakülte seç.").max(64),
  departmentId: z.string({ error: "Bölüm seç." })
    .min(1, "Bölüm seç.")
    .max(MAX_DEPARTMENT_ID_LENGTH, "Geçerli bir bölüm seç."),
  classYear: z.enum(classYearValues, { error: "Geçerli bir sınıf seç." }).nullable(),
  topArtists: z.array(nameSchema)
    .min(1, "En az bir sanatçı gir.")
    .max(MAX_LIST_ITEMS, `En fazla ${MAX_LIST_ITEMS} sanatçı girebilirsin.`),
  topTracks: z.array(z.object({ title: nameSchema, artist: nameSchema }))
    .max(MAX_LIST_ITEMS, `En fazla ${MAX_LIST_ITEMS} şarkı girebilirsin.`),
  minutes: z.number({ error: "Dakikayı sayı olarak gir." })
    .int("Dakika tam sayı olmalı.")
    .min(0, "Dakika 0'dan küçük olamaz.")
    .max(MAX_MINUTES, `Dakika en fazla ${MAX_MINUTES.toLocaleString("tr-TR")} olabilir.`),
  topGenre: z.string()
    .transform((value) => normalizeGenre(value))
    .pipe(z.string().max(MAX_GENRE_LENGTH, `En fazla ${MAX_GENRE_LENGTH} karakter olabilir.`))
    .nullable()
    .transform((value) => value || null),
  kvkkConsent: z.literal(true),
  // Elle giriş kapalı: `manual` bu şemaya gelmeden `manualEntryGate` ile reddedilir.
  entryMethod: z.literal(SUBMIT_ENTRY_METHOD, { error: "Geçerli bir giriş yöntemi seç." }),
  ocrCorrections: z.number({ error: "Düzeltme sayısı sayı olmalı." })
    .int("Düzeltme sayısı tam sayı olmalı.")
    .min(0, "Düzeltme sayısı 0'dan küçük olamaz.")
    .max(MAX_OCR_CORRECTIONS, `Düzeltme sayısı en fazla ${MAX_OCR_CORRECTIONS} olabilir.`),
  firstName: personName("firstName"),
  lastName: personName("lastName"),
}).superRefine((input, context) => {
  rejectRepeats(input.topArtists, normalizeName, "Bu sanatçı listede zaten var.", context, (index) => ["topArtists", index]);
  rejectRepeats(
    input.topTracks,
    ({ title, artist }) => `${normalizeName(title)}\u0000${normalizeName(artist)}`,
    "Bu şarkı listede zaten var.",
    context,
    (index) => ["topTracks", index, "title"],
  );
});

export type ValidSubmission = z.output<typeof submitSchema>;

/** Zod'dan önce okunur: KVKK onayı olmadan hiçbir alan işlenmez. */
const consentGate = z.object({ kvkkConsent: z.literal(true) });
const botCheckGate = z.object({ botCheckPayload: z.string().max(MAX_BOT_CHECK_PAYLOAD_LENGTH) });
/**
 * Elle giriş kapatıldı. Eski istemciden gelen `entryMethod: "manual"` genel
 * `invalid_input` yerine kendi koduyla (`manual_entry_closed`) reddedilir; böylece
 * öğrenci görsel yükleyip okutması gerektiğini görür.
 */
const manualEntryGate = z.object({ entryMethod: z.literal("manual") });

function fieldErrors(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.map(String).join(".") || "form";
    errors[path] ??= issue.message;
  }
  return errors;
}

// ---------------------------------------------------------------------------
// İçerik parmak izi
// ---------------------------------------------------------------------------

/**
 * Aynı Wrapped içeriğinin ikinci kez gönderilmesini yakalar: normalize edilmiş
 * sıralı sanatçılar, sıralı şarkılar (ad + sanatçı) ve dakika üzerinden
 * HMAC-SHA256 (`APP_SECRET`). Sıra farklıysa parmak izi de farklıdır; fakülte,
 * sınıf ve tür girmez. Ham ad saklanmaz, yalnızca bu 32 baytlık özet.
 */
export function contentFingerprint(input: Pick<ValidSubmission, "topArtists" | "topTracks" | "minutes">): Buffer {
  const canonical = JSON.stringify({
    v: 1,
    artists: input.topArtists.map(normalizeName),
    tracks: input.topTracks.map(({ title, artist }) => [normalizeName(title), normalizeName(artist)]),
    minutes: input.minutes,
  });
  return hmac("content-fingerprint", canonical);
}

/** Hata zincirinde (`cause`) içerik parmak izi benzersizlik ihlali var mı (SQLSTATE 23505). */
export function isContentHashConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    if ("code" in current && current.code === "23505"
      && "constraint_name" in current && current.constraint_name === CONTENT_HASH_CONSTRAINT) return true;
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

// ---------------------------------------------------------------------------
// submitWrapped
// ---------------------------------------------------------------------------

/** Spec: dakika > 300 000 veya listenin tamamen aynı öğeden oluşması. */
export function outlierReasons(input: { minutes: number; artistIds: string[]; trackIds: string[] }): string[] {
  const reasons: string[] = [];
  const allSame = (ids: string[]) => ids.length >= 2 && new Set(ids).size === 1;
  if (input.minutes > FLAG_MINUTES_ABOVE) reasons.push("minutes");
  if (allSame(input.artistIds)) reasons.push("same_artists");
  if (allSame(input.trackIds)) reasons.push("same_tracks");
  return reasons;
}

export interface SubmitContext {
  db: Db;
  now: Date;
  /** `getClientIp` çıktısı; yalnızca HMAC'lenmiş hâli saklanır. */
  ip: string;
  /** ALTCHA doğrulayıcı (imza, çözüm, süre ve tekrar oynatma kontrolü). */
  botCheck: BotCheckVerifier;
  catalog: MusicCatalog;
  /**
   * Spotify arama önbelleği; Server Action süreç genelindekini
   * (`getCatalogLookupCache`, kontrol ekranı önizlemesiyle ortak) verir.
   * Verilmezse her ad doğrudan `catalog`'da aranır.
   */
  lookupCache?: CatalogLookupCache;
  /** Kapak indirici; gönderim kaydedildikten sonra eksik kapakları sunucuya alır. */
  covers: CoverFetcher;
  /**
   * Kapak indirme kuyruğu. Varsayılan süreç genelindeki kuyruk (`getCoverQueue`):
   * tüm gönderimler toplamında sınırlı eşzamanlılık, sınırlı sıra ve aynı kapak
   * için tek indirme. Testlerde küçük sınırlı ayrı kuyruk vermek için.
   */
  coverQueue?: CoverQueue;
  /**
   * Yanıt döndükten sonra da sürmesi gereken işi platforma bırakır (Next `after`).
   * Verilmezse iş yine arka planda tamamlanır ama yanıt onu beklemez.
   */
  waitUntil?: (work: Promise<unknown>) => void;
  /** Kapak indirmesi için yanıtın en fazla bekleyeceği süre. Varsayılan `COVER_WAIT_BUDGET_MS`. */
  coverWaitBudgetMs?: number;
  /** Cihazdaki mevcut kart çerezi (varsa). */
  existingCardToken: string | null;
  /** Kişisel kart hesabı; testlerde hata enjekte etmek için değiştirilebilir. */
  personalStats?: typeof computePersonalStats;
  /** Hız sınırı üst sınırları; testlerde küçük sınır vermek için. Varsayılan `RATE_LIMITS`. */
  rateLimitCaps?: RateLimitCaps;
}

/** Başarı kotası kayıt transaction'ında dolduysa fırlatılır; transaction geri alınır. */
class SubmitCapReached extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("submit_cap_reached");
  }
}

export type SubmitOutcome = { result: SubmitResult; issuedToken: string | null };

/**
 * Kapak indirmesi gönderim transaction'ından SONRA başlar: kayıt hiçbir zaman
 * Spotify CDN'ini beklemez ve indirme hatası gönderimi geri almaz. Yanıt en fazla
 * bu kadar bekler; böylece dönen kişisel kart çoğu zaman kapaklarla gelir. Bitmeyen
 * indirmeler `waitUntil` ile yanıttan sonra tamamlanır; `/sen/<token>` sonra açılınca
 * kapaklar oradadır. Her indirmenin kendi 4 sn sınırı vardır (`COVER_FETCH_TIMEOUT_MS`).
 */
export const COVER_WAIT_BUDGET_MS = 1_500;

/** `work` bitene veya `budgetMs` dolana kadar bekler; `work`'ü iptal etmez. */
export async function waitAtMost(work: Promise<unknown>, budgetMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work,
    new Promise<void>((resolve) => { timer = setTimeout(resolve, budgetMs); }),
  ]);
  clearTimeout(timer);
}

/**
 * Sıra: yükleme açık mı → KVKK onayı → ALTCHA (`submit`) → hız sınırı
 * kontrolü (hak tüketmeden) → elle giriş reddi (`manual_entry_closed`) → zod + fakülte + bölüm (fakülteye ait mi) → çerezdeki kart
 * (`already_submitted`) → içerik parmak izi → tek transaction'da kayıt +
 * kanonikleştirme + başarı kotası → aykırı işaretleme → kart tokenı.
 * Origin/IP kontrolü action katmanında (`guardRequest`) bundan önce yapılır.
 *
 * Hız sınırı (bkz. `RATE_LIMITS`): kampüs Wi-Fi'ı ve CGNAT'ta çok öğrenci aynı
 * IP'yi paylaştığı için yalnızca başarılı kayıtlar `submit` kotasından düşer.
 * Kota kayıt transaction'ında, gönderim satırıyla birlikte ve
 * `pg_advisory_xact_lock` altında artar; dolarsa transaction geri alınır, yani
 * sınır aşılmaz. Baştaki kontrol yalnızca dolu kotada Spotify aramasını önler.
 * `manual_entry_closed`, `invalid_input`, `already_submitted` ve `duplicate_submission` yalnızca
 * `rejected` kovasından düşer. O kovanın ön kontrolü ile artışı atomik değildir;
 * eşzamanlı denemeler sınırı birkaç istek aşabilir, bu kabul edilir.
 */
export async function submitWrappedCore(context: SubmitContext, rawInput: unknown): Promise<SubmitOutcome> {
  const { db, now } = context;
  const caps = context.rateLimitCaps ?? {};
  const fail = (result: SubmitResult): SubmitOutcome => ({ result, issuedToken: null });
  const closed = uploadClosedError(now);
  if (closed) return fail(closed);
  if (!consentGate.safeParse(rawInput).success) return fail(actionError("consent_required"));

  const gate = botCheckGate.safeParse(rawInput);
  const botCheck = await context.botCheck.verify(gate.success ? gate.data.botCheckPayload : "", BOT_CHECK_ACTIONS.submit);
  if (!botCheck.ok) {
    await recordEvent(db, "bot_check_fail", { stage: "submit", reason: botCheck.reason }, now);
    // Başarısız doğrulamalar ayrı kovadan düşer; bot denemeleri sınırsız kalmaz.
    const failures = await consumeRateLimit(db, "bot_check", context.ip, now, caps);
    if (!failures.allowed) {
      await recordEvent(db, "rate_limited", { bucket: "bot_check" }, now);
      return fail(actionError("rate_limited", { retryAfterSeconds: failures.retryAfterSeconds }));
    }
    return fail(actionError("bot_check_failed"));
  }

  const rateLimited = async (bucket: RateLimitBucket, retryAfterSeconds: number) => {
    await recordEvent(db, "rate_limited", { bucket }, now);
    return fail(actionError("rate_limited", { retryAfterSeconds }));
  };
  for (const bucket of ["submit", "rejected"] as const) {
    const limit = await peekRateLimit(db, bucket, context.ip, now, caps);
    if (!limit.allowed) return rateLimited(bucket, limit.retryAfterSeconds);
  }
  // Reddedilen denemeler başarı kotasına değil `rejected` kovasına yazılır.
  const reject = async (result: SubmitResult) => {
    await consumeRateLimit(db, "rejected", context.ip, now, caps);
    return fail(result);
  };

  if (manualEntryGate.safeParse(rawInput).success) return reject(actionError("manual_entry_closed"));

  const parsed = submitSchema.safeParse(rawInput);
  if (!parsed.success) return reject(actionError("invalid_input", { fieldErrors: fieldErrors(parsed.error) }));
  const input = parsed.data;
  const [faculty] = await db.select({ id: faculties.id }).from(faculties).where(eq(faculties.id, input.facultyId));
  if (!faculty) return reject(actionError("invalid_input", { fieldErrors: { facultyId: "Geçerli bir fakülte seç." } }));
  // Bölüm var olmalı VE gönderimin fakültesine ait olmalı (DB'de kompozit yabancı anahtar da korur).
  const [department] = await db.select({ id: departments.id }).from(departments)
    .where(and(eq(departments.id, input.departmentId), eq(departments.facultyId, input.facultyId)));
  if (!department) return reject(actionError("invalid_input", { fieldErrors: { departmentId: "Geçerli bir bölüm seç." } }));

  if (context.existingCardToken && await findSubmissionIdByToken(db, context.existingCardToken)) {
    return reject(actionError("already_submitted", { cardPath: cardPathFor(context.existingCardToken) }));
  }

  const contentHash = contentFingerprint(input);
  const rejectDuplicate = async (stage: "check" | "insert") => {
    await recordEvent(db, "duplicate_rejected", { stage }, now);
    return reject(actionError("duplicate_submission"));
  };
  const [existing] = await db.select({ id: submissions.id }).from(submissions)
    .where(eq(submissions.contentHash, contentHash)).limit(1);
  // Spotify araması yapılmadan önce reddedilir; yarışta benzersiz indeks yakalar.
  if (existing) return rejectDuplicate("check");

  const plan = await planCanonical(db, context.catalog, input, { lookupCache: context.lookupCache });
  const cardToken = randomToken();

  let written: { submissionId: string; flaggedReasons: string[]; artistIds: string[]; trackIds: string[] };
  try {
    written = await db.transaction(async (tx) => {
      // Aynı yeni sanatçı/şarkının iki eşzamanlı gönderimde iki kez yaratılmaması için gönderimler sıralanır.
      await lockSubmissions(tx);

      const artistIds: string[] = [];
      for (const artistPlan of plan.artists) artistIds.push(await ensureArtist(tx, artistPlan));
      const trackIds: string[] = [];
      for (const trackPlan of plan.tracks) {
        trackIds.push(await ensureTrack(tx, trackPlan, await ensureArtist(tx, trackPlan.artist)));
      }

      const flaggedReasons = outlierReasons({ minutes: input.minutes, artistIds, trackIds });
      const [submission] = await tx.insert(submissions).values({
        tokenHash: sha256(cardToken),
        facultyId: input.facultyId,
        departmentId: input.departmentId,
        classYear: input.classYear,
        minutes: input.minutes,
        topGenre: input.topGenre,
        flagged: flaggedReasons.length > 0,
        entryMethod: input.entryMethod,
        ocrCorrections: input.ocrCorrections,
        contentHash,
        firstName: input.firstName,
        lastName: input.lastName,
        createdAt: now,
      }).returning({ id: submissions.id });

      await tx.insert(submissionArtists).values(
        artistIds.map((artistId, index) => ({ submissionId: submission.id, rank: index + 1, artistId })),
      );
      if (trackIds.length > 0) {
        await tx.insert(submissionTracks).values(
          trackIds.map((trackId, index) => ({ submissionId: submission.id, rank: index + 1, trackId })),
        );
      }

      // Kilit altında sayılır; kota dolduysa gönderim ve sayaç artışı birlikte geri alınır.
      const quota = await consumeRateLimit(tx, "submit", context.ip, now, caps);
      if (!quota.allowed) throw new SubmitCapReached(quota.retryAfterSeconds);
      return { submissionId: submission.id, flaggedReasons, artistIds, trackIds };
    });
  } catch (error) {
    if (isContentHashConflict(error)) return rejectDuplicate("insert");
    if (error instanceof SubmitCapReached) return rateLimited("submit", error.retryAfterSeconds);
    throw error;
  }

  for (const miss of plan.misses) await recordEvent(db, "spotify_miss", miss, now);
  if (written.flaggedReasons.length > 0) {
    await recordEvent(db, "flagged", { source: "auto", reasons: written.flaggedReasons.join(",") }, now);
  }
  await recordEvent(db, "submit_ok", {
    spotifyLookups: plan.lookups,
    spotifyMisses: plan.misses.length,
    flagged: written.flaggedReasons.length > 0,
    entryMethod: input.entryMethod,
  }, now);

  // Kapaklar: kayıttan sonra, kısa bir bekleme bütçesiyle (bkz. `COVER_WAIT_BUDGET_MS`).
  const coverWork = syncSubmissionCovers(db, context.covers, written, now, context.coverQueue);
  context.waitUntil?.(coverWork);
  await waitAtMost(coverWork, context.coverWaitBudgetMs ?? COVER_WAIT_BUDGET_MS);

  // Gönderim kaydedildi: buradan sonra kart linki her durumda döner.
  // Kişisel kart hesaplanamazsa `/sen/<token>` sayfası kendisi hesaplar.
  let personal: PersonalStats | null = null;
  try {
    personal = await (context.personalStats ?? computePersonalStats)(db, written.submissionId, now);
  } catch (error) {
    logError("personal_stats_failed", error);
  }
  return { result: { ok: true, data: { cardPath: cardPathFor(cardToken), personal } }, issuedToken: cardToken };
}
