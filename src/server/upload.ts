import "server-only";

import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CLASS_YEARS, DRAFT_TTL_MINUTES, EXPECTED_WRAPPED_YEAR, MAX_GENRE_LENGTH, MAX_LIST_ITEMS, MAX_MINUTES,
  MAX_NAME_LENGTH, TURNSTILE_ACTIONS, actionError,
  type ParseResult, type ParseWarning, type ParsedWrapped, type SubmitResult,
} from "../lib/upload-contract";
import type { PersonalStats } from "../lib/types";
import { ensureArtist, ensureTrack, planCanonical } from "./canonical";
import { getKvkkController } from "./config";
import { hmac, randomToken, safeEqual, sha256 } from "./crypto";
import type { Db } from "./db";
import { deleteExpiredDrafts } from "./drafts";
import { recordEvent } from "./events";
import { logError } from "./log";
import { findDuplicateIndexes, normalizeImages, readUploads } from "./images";
import { normalizeGenre, normalizeName } from "./normalize";
import { consumeRateLimit } from "./rate-limit";
import { drafts, faculties, imageHashes, submissionArtists, submissionTracks, submissions } from "./schema";
import type { MusicCatalog } from "./spotify";
import { computePersonalStats } from "./stats";
import type { TurnstileVerifier } from "./turnstile";
import { VisionError, type VisionClient } from "./vision";
import { findSubmissionIdByToken } from "./card-lookup";

/** Bu dakikanın üstü veya aynı öğelerden oluşan listeler istatistiğe girmez (`flagged`). */
export const FLAG_MINUTES_ABOVE = 300_000;

/** Kişisel kart yolu. */
export function cardPathFor(token: string): string {
  return `/sen/${token}`;
}

export interface UploadContext {
  db: Db;
  now: Date;
  /** `getClientIp` çıktısı; yalnızca HMAC'lenmiş hâli saklanır. */
  ip: string;
  turnstile: TurnstileVerifier;
}

// ---------------------------------------------------------------------------
// Draft imzası
// ---------------------------------------------------------------------------

function signDraft(id: string): string {
  return `${id}.${hmac("draft", id).toString("base64url")}`;
}

const uuid = z.string().uuid();

/** İmza geçerliyse draft kimliğini döner; sabit zamanlı karşılaştırır. */
export function verifyDraftToken(token: string): string | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const [id, signature, ...rest] = token.split(".");
  if (rest.length > 0 || !id || !signature || !uuid.safeParse(id).success) return null;
  const expected = hmac("draft", id);
  const given = Buffer.from(signature, "base64url");
  return safeEqual(given, expected) ? id : null;
}

// ---------------------------------------------------------------------------
// parseScreenshots
// ---------------------------------------------------------------------------

export interface ParseInput {
  images: unknown[];
  turnstileToken: string;
  kvkkConsent: boolean;
}

function warningsFor(parsed: ParsedWrapped): ParseWarning[] {
  const warnings: ParseWarning[] = [];
  if (parsed.year !== null && parsed.year !== EXPECTED_WRAPPED_YEAR) warnings.push("old_year");
  if (parsed.confidence === "low") warnings.push("low_confidence");
  if (parsed.minutes === null || parsed.topArtists.length < MAX_LIST_ITEMS || parsed.topTracks.length < MAX_LIST_ITEMS
    || parsed.topTracks.some(({ artist }) => artist === null)) {
    warnings.push("missing_fields");
  }
  return warnings;
}

function toJson(parsed: ParsedWrapped) {
  return {
    cards: [...parsed.cards],
    topArtists: [...parsed.topArtists],
    topTracks: parsed.topTracks.map(({ title, artist }) => ({ title, artist })),
    minutes: parsed.minutes,
    topGenre: parsed.topGenre,
    year: parsed.year,
    confidence: parsed.confidence,
  };
}

const PARSE_BUDGET_MS = 55_000;

class ParseDeadlineError extends VisionError {
  constructor() {
    super("timeout");
  }
}

async function withParseDeadline<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new ParseDeadlineError();
      reject(error);
      controller.abort(error);
    }, PARSE_BUDGET_MS);
  });
  try {
    return await Promise.race([deadline, read(controller.signal)]);
  } finally {
    clearTimeout(timer);
  }
}

export async function parseScreenshotsCore(
  context: UploadContext & { vision: VisionClient },
  input: ParseInput,
): Promise<ParseResult> {
  const { db, now } = context;
  await deleteExpiredDrafts(db, now);
  if (!getKvkkController()) return actionError("upload_closed");
  if (input.kvkkConsent !== true) return actionError("consent_required");

  // Görseller açılmadan önce: her deneme (Turnstile'ı geçemeyenler dahil) kotadan düşer.
  const limit = await consumeRateLimit(db, "parse", context.ip, now);
  if (!limit.allowed) {
    await recordEvent(db, "rate_limited", { bucket: "parse" }, now);
    return actionError("rate_limited", { retryAfterSeconds: limit.retryAfterSeconds });
  }

  const turnstile = await context.turnstile.verify(input.turnstileToken, TURNSTILE_ACTIONS.parse);
  if (!turnstile.ok) {
    await recordEvent(db, "turnstile_fail", { stage: "parse", reason: turnstile.reason }, now);
    return actionError("turnstile_failed");
  }

  let result;
  try {
    result = await withParseDeadline(async (signal) => {
      const uploads = await readUploads(input.images, signal);
      if (!uploads.ok) return uploads;
      const normalized = await normalizeImages(uploads.images, signal);
      if (!normalized.ok) return normalized;

      const duplicates = await findDuplicateIndexes(db, normalized.images.map(({ hash }) => hash));
      signal.throwIfAborted();
      for (let count = 0; count < duplicates.size; count += 1) {
        await recordEvent(db, "duplicate_rejected", { stage: "parse" }, now);
        signal.throwIfAborted();
      }
      const accepted = normalized.images.filter((_, index) => !duplicates.has(index));
      if (accepted.length === 0) return { ok: false, error: { code: "duplicate_image", imageIndex: 0 } } as const;

      const parsed = await context.vision.read(accepted, signal);
      return { ok: true, parsed, accepted, duplicates } as const;
    });
  } catch (error) {
    if (!(error instanceof VisionError)) throw error;
    const event = recordEvent(db, "parse_fail", { reason: `vision_${error.reason}`, status: error.status }, now);
    // The timeout response must also work if the database is unresponsive.
    if (!(error instanceof ParseDeadlineError)) await event;
    return actionError("vision_failed");
  }

  if (!result.ok) {
    if (result.error.code !== "duplicate_image") {
      await recordEvent(db, "parse_fail", { reason: result.error.code }, now);
    }
    return actionError(result.error.code, "imageIndex" in result.error ? { imageIndex: result.error.imageIndex } : {});
  }
  const { parsed, accepted, duplicates } = result;
  if (parsed.topArtists.length === 0 && parsed.topTracks.length === 0 && parsed.minutes === null) {
    await recordEvent(db, "parse_fail", { reason: "nothing_read" }, now);
    return actionError("nothing_read");
  }

  const expiresAt = new Date(now.getTime() + DRAFT_TTL_MINUTES * 60_000);
  const [draft] = await db.insert(drafts)
    .values({ payload: toJson(parsed), hashes: accepted.map(({ hash }) => hash), expiresAt })
    .returning({ id: drafts.id });
  await recordEvent(db, "parse_ok", { images: accepted.length, confidence: parsed.confidence }, now);

  return {
    ok: true,
    data: {
      draftToken: signDraft(draft.id),
      expiresAt: expiresAt.toISOString(),
      parsed,
      warnings: warningsFor(parsed),
      rejectedImages: [...duplicates].sort((a, b) => a - b).map((index) => ({ index, reason: "duplicate" as const })),
    },
  };
}

// ---------------------------------------------------------------------------
// submitWrapped
// ---------------------------------------------------------------------------

const name = z.string()
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .pipe(z.string()
    .min(1, "Bu alan boş olamaz.")
    .max(MAX_NAME_LENGTH, `En fazla ${MAX_NAME_LENGTH} karakter olabilir.`)
    .refine((value) => normalizeName(value).length > 0, "Geçerli bir ad gir."));

const classYearValues = CLASS_YEARS.map(({ value }) => value) as [string, ...string[]];

export const submitSchema = z.object({
  draftToken: z.string().max(200),
  turnstileToken: z.string().max(2048),
  facultyId: z.string().min(1, "Fakülte seç.").max(64),
  classYear: z.enum(classYearValues, { error: "Geçerli bir sınıf seç." }).nullable(),
  topArtists: z.array(name)
    .min(1, "En az bir sanatçı gir.")
    .max(MAX_LIST_ITEMS, `En fazla ${MAX_LIST_ITEMS} sanatçı girebilirsin.`),
  topTracks: z.array(z.object({ title: name, artist: name }))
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
  kvkkConsent: z.boolean(),
});

function fieldErrors(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.map(String).join(".") || "form";
    errors[path] ??= issue.message;
  }
  return errors;
}

/** Spec: dakika > 300 000 veya listenin tamamen aynı öğeden oluşması. */
export function outlierReasons(input: { minutes: number; artistIds: string[]; trackIds: string[] }): string[] {
  const reasons: string[] = [];
  const allSame = (ids: string[]) => ids.length >= 2 && new Set(ids).size === 1;
  if (input.minutes > FLAG_MINUTES_ABOVE) reasons.push("minutes");
  if (allSame(input.artistIds)) reasons.push("same_artists");
  if (allSame(input.trackIds)) reasons.push("same_tracks");
  return reasons;
}

class DraftGoneError extends Error {}
class DuplicateAtSubmitError extends Error {}

export interface SubmitContext extends UploadContext {
  catalog: MusicCatalog;
  /** Cihazdaki mevcut kart çerezi (varsa). */
  existingCardToken: string | null;
  /** Kişisel kart hesabı; testlerde hata enjekte etmek için değiştirilebilir. */
  personalStats?: typeof computePersonalStats;
}

export type SubmitOutcome = { result: SubmitResult; issuedToken: string | null };

export async function submitWrappedCore(context: SubmitContext, rawInput: unknown): Promise<SubmitOutcome> {
  const { db, now } = context;
  const fail = (result: SubmitResult): SubmitOutcome => ({ result, issuedToken: null });
  await deleteExpiredDrafts(db, now);
  if (!getKvkkController()) return fail(actionError("upload_closed"));

  if (context.existingCardToken && await findSubmissionIdByToken(db, context.existingCardToken)) {
    return fail(actionError("already_submitted", { cardPath: cardPathFor(context.existingCardToken) }));
  }

  const parsed = submitSchema.safeParse(rawInput);
  if (!parsed.success) return fail(actionError("invalid_input", { fieldErrors: fieldErrors(parsed.error) }));
  const input = parsed.data;
  if (input.kvkkConsent !== true) return fail(actionError("consent_required"));

  const turnstile = await context.turnstile.verify(input.turnstileToken, TURNSTILE_ACTIONS.submit);
  if (!turnstile.ok) {
    await recordEvent(db, "turnstile_fail", { stage: "submit", reason: turnstile.reason }, now);
    // Başarısız doğrulama okuma kotasından düşer; bot denemeleri sınırsız kalmaz.
    const parseLimit = await consumeRateLimit(db, "parse", context.ip, now);
    if (!parseLimit.allowed) {
      await recordEvent(db, "rate_limited", { bucket: "parse" }, now);
      return fail(actionError("rate_limited", { retryAfterSeconds: parseLimit.retryAfterSeconds }));
    }
    return fail(actionError("turnstile_failed"));
  }

  const draftId = verifyDraftToken(input.draftToken);
  const [draft] = draftId
    ? await db.select({ id: drafts.id }).from(drafts).where(and(eq(drafts.id, draftId), gt(drafts.expiresAt, now)))
    : [];
  if (!draft) return fail(actionError("draft_expired"));

  const [faculty] = await db.select({ id: faculties.id }).from(faculties).where(eq(faculties.id, input.facultyId));
  if (!faculty) return fail(actionError("invalid_input", { fieldErrors: { facultyId: "Geçerli bir fakülte seç." } }));

  const limit = await consumeRateLimit(db, "submit", context.ip, now);
  if (!limit.allowed) {
    await recordEvent(db, "rate_limited", { bucket: "submit" }, now);
    return fail(actionError("rate_limited", { retryAfterSeconds: limit.retryAfterSeconds }));
  }

  const plan = await planCanonical(db, context.catalog, input);
  const token = randomToken();

  let written: { submissionId: string; flaggedReasons: string[] };
  try {
    written = await db.transaction(async (tx) => {
      // Kopya kontrolü ile hash yazımı arasında yarış olmaması için gönderimler sıralanır.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('esoguwrapped:submit'))`);
      const [claimed] = await tx.delete(drafts)
        .where(and(eq(drafts.id, draft.id), gt(drafts.expiresAt, now)))
        .returning({ hashes: drafts.hashes });
      if (!claimed) throw new DraftGoneError();
      if ((await findDuplicateIndexes(tx, claimed.hashes)).size > 0) throw new DuplicateAtSubmitError();

      const artistIds: string[] = [];
      for (const artistPlan of plan.artists) artistIds.push(await ensureArtist(tx, artistPlan));
      const trackIds: string[] = [];
      for (const trackPlan of plan.tracks) {
        trackIds.push(await ensureTrack(tx, trackPlan, await ensureArtist(tx, trackPlan.artist)));
      }

      const flaggedReasons = outlierReasons({ minutes: input.minutes, artistIds, trackIds });
      const [submission] = await tx.insert(submissions).values({
        tokenHash: sha256(token),
        facultyId: input.facultyId,
        classYear: input.classYear,
        minutes: input.minutes,
        topGenre: input.topGenre,
        flagged: flaggedReasons.length > 0,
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
      if (claimed.hashes.length > 0) {
        await tx.insert(imageHashes)
          .values(claimed.hashes.map((hash) => ({ hash, submissionId: submission.id, createdAt: now })))
          .onConflictDoNothing();
      }
      return { submissionId: submission.id, flaggedReasons };
    });
  } catch (error) {
    if (error instanceof DraftGoneError) return fail(actionError("draft_expired"));
    if (error instanceof DuplicateAtSubmitError) {
      await recordEvent(db, "duplicate_rejected", { stage: "submit" }, now);
      return fail(actionError("duplicate_image"));
    }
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
  }, now);

  // Gönderim kaydedildi ve draft tüketildi: buradan sonra kart linki her durumda
  // döner. Kişisel kart hesaplanamazsa `/sen/<token>` sayfası kendisi hesaplar.
  let personal: PersonalStats | null = null;
  try {
    personal = await (context.personalStats ?? computePersonalStats)(db, written.submissionId, now);
  } catch (error) {
    logError("personal_stats_failed", error);
  }
  return { result: { ok: true, data: { cardPath: cardPathFor(token), personal } }, issuedToken: token };
}
