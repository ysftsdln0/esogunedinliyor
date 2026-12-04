import "server-only";

import { and, eq, isNotNull, isNull, ne, sql, type SQL } from "drizzle-orm";
import { acceptArtist, findCatalogTrack } from "./canonical";
import { backfillCovers, type CoverFetcher } from "./covers";
import type { Db } from "./db";
import { logError } from "./log";
import { normalizeName } from "./normalize";
import { artists, submissionArtists, submissionTracks, tracks } from "./schema";
import type { MusicCatalog } from "./spotify";
import { SUBMIT_LOCK } from "./submit-lock";

/**
 * Spotify anahtarları yokken yazılmış sanatçı/şarkı satırları `spotify_id` ve
 * `image_url` olmadan kalır; kapak indirme hattı (`findMissingCovers`) yalnızca
 * kaynak adresi olan satırlara bakar. Bu modül o satırları gönderim akışının
 * katalog fonksiyonları ve kabul kurallarıyla (`acceptArtist`/`findCatalogTrack`)
 * yeniden arar, eşleşeni yazar; ardından mevcut kapak hattı eksikleri indirir.
 *
 * Spotify'a yalnızca sanatçı adı ve şarkı adı + sanatçı adı gider.
 */

/** Spotify art arda bu kadar kez yanıt vermezse eşleştirme durur (yanlış anahtar, kesinti). */
export const REMATCH_MAX_CONSECUTIVE_ERRORS = 5;

export interface RematchSummary {
  candidates: number;
  matched: number;
  notFound: number;
  /** Bulunan `spotify_id` başka bir satırda zaten vardı; bu satıra yazılmadı. */
  conflicts: number;
  /** Spotify'a ulaşılamadı veya yazım hatası; satır işaretlenmez, sonraki çalıştırmada yeniden denenir. */
  errors: number;
  /** Art arda hatalar veya Spotify engeli nedeniyle hiç denenmeyen aday sayısı. */
  notAttempted: number;
  /**
   * Spotify kota/hız sınırı (`429`) nedeniyle eşleştirme durduysa engelin bitişi
   * (epoch ms; bkz. `MusicCatalog.blockedUntil`); durmadıysa `null`.
   */
  blockedUntil: number | null;
}

type Outcome = "matched" | "not_found" | "conflict" | "error";

export interface RematchOptions {
  now: Date;
  /**
   * `true` ise daha önce bulunamayan/çakışan satırlar da yeniden aranır: önce
   * tüm adayların `spotify_checked_at`'i silinir (bkz. `clearCheckedCandidates`).
   */
  retryChecked?: boolean;
}

/** Hata zincirinde Postgres benzersizlik ihlali (SQLSTATE 23505) var mı. */
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    if ("code" in current && current.code === "23505") return true;
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

/** En az bir gönderimin (işaretliler dahil, `findMissingCovers` ile aynı kapsam) başvurduğu sanatçı. */
const referencedArtist = () => sql`exists (
  select 1 from ${submissionArtists} where ${submissionArtists.artistId} = ${artists.id})`;
const referencedTrack = () => sql`exists (
  select 1 from ${submissionTracks} where ${submissionTracks.trackId} = ${tracks.id})`;

/** Aday: başvurulan, `spotify_id`'si boş ve daha önce kesin sonuçla aranmamış satır. */
function candidateFilter(table: typeof artists | typeof tracks, referenced: SQL): SQL | undefined {
  return and(isNull(table.spotifyId), referenced, isNull(table.spotifyCheckedAt));
}

export async function findRematchArtists(db: Pick<Db, "select">) {
  return db.select({ id: artists.id, name: artists.name, nameNorm: artists.nameNorm }).from(artists)
    .where(candidateFilter(artists, referencedArtist()))
    .orderBy(artists.id);
}

export async function findRematchTracks(db: Pick<Db, "select">) {
  return db.select({
    id: tracks.id, title: tracks.title, titleNorm: tracks.titleNorm,
    artistName: artists.name, artistNorm: artists.nameNorm,
  }).from(tracks)
    .innerJoin(artists, eq(artists.id, tracks.artistId))
    .where(candidateFilter(tracks, referencedTrack()))
    .orderBy(tracks.id);
}

/**
 * `--retry-not-found`: başvurulan ve `spotify_id`'si boş tüm satırların
 * `spotify_checked_at`'i tek seferde silinir; adaylar sonra normal kuralla okunur.
 * Böylece Spotify engeline takılan bayraklı çalıştırmadan sonra bayraksız
 * çalıştırma kalan satırlardan sürer: denenmiş satırlar yeniden işaretlenmiştir,
 * denenmeyenler işaretsiz kalır. Bayraklı çalıştırmayı tekrarlamak ise aynı
 * baştaki satırları yeniden arar, kotayı boşa harcar.
 */
async function clearCheckedCandidates(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    for (const [table, referenced] of [[artists, referencedArtist()], [tracks, referencedTrack()]] as const) {
      await tx.update(table).set({ spotifyCheckedAt: null })
        .where(and(isNull(table.spotifyId), referenced, isNotNull(table.spotifyCheckedAt)));
    }
  });
}

/** Kesin sonuç: satır bir daha aranmaz (bkz. `spotify_checked_at`). */
async function markChecked(db: Pick<Db, "update">, table: typeof artists | typeof tracks, id: string, now: Date) {
  await db.update(table).set({ spotifyCheckedAt: now }).where(eq(table.id, id));
}

interface Match {
  spotifyId: string;
  imageUrl: string | null;
  /** Gönderim akışının yeni satıra yazdığı Spotify adı ve normalize hâli. */
  name: string;
  norm: string;
}

/**
 * Gönderim kilidi altında yazar. `spotify_id` başka satırdaysa o satıra dokunulmaz;
 * bu satıra yalnızca kapak kaynağı (aynı varlık, kabul kurallarından geçti) yazılır
 * ve işaretlenir. Satır birleştirme yapılmaz: gönderim bağlantıları ve istatistik değişmez.
 */
async function writeMatch(
  db: Db,
  table: typeof artists | typeof tracks,
  id: string,
  match: Match,
  now: Date,
): Promise<"matched" | "conflict"> {
  try {
    return await db.transaction(async (tx) => {
      // Gönderim akışının kilidi: aynı `spotify_id` iki satıra yazılamasın.
      await tx.execute(SUBMIT_LOCK);
      const [taken] = await tx.select({ id: table.id }).from(table)
        .where(and(eq(table.spotifyId, match.spotifyId), ne(table.id, id))).limit(1);
      const imageUrl = match.imageUrl === null ? {} : { imageUrl: sql`coalesce(${table.imageUrl}, ${match.imageUrl})` };
      if (taken) {
        await tx.update(table).set({ ...imageUrl, spotifyCheckedAt: now }).where(eq(table.id, id));
        return "conflict";
      }
      const names = table === artists
        ? { name: match.name, nameNorm: match.norm }
        : { title: match.name, titleNorm: match.norm };
      await tx.update(table)
        .set({ ...names, ...imageUrl, spotifyId: match.spotifyId, spotifyCheckedAt: now })
        .where(and(eq(table.id, id), isNull(table.spotifyId)));
      return "matched";
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    await markChecked(db, table, id, now);
    return "conflict";
  }
}

async function rematchArtist(
  db: Db,
  catalog: MusicCatalog,
  row: { id: string; name: string; nameNorm: string },
  now: Date,
): Promise<Outcome> {
  const raw = await catalog.searchArtist(row.name);
  if (raw.status === "unavailable") return "error";
  const lookup = acceptArtist(row.nameNorm, raw);
  if (lookup.status !== "found") {
    await markChecked(db, artists, row.id, now);
    return "not_found";
  }
  const { spotifyId, name, imageUrl } = lookup.item;
  return writeMatch(db, artists, row.id, { spotifyId, imageUrl, name, norm: normalizeName(name) || row.nameNorm }, now);
}

async function rematchTrack(
  db: Db,
  catalog: MusicCatalog,
  row: { id: string; title: string; titleNorm: string; artistName: string; artistNorm: string },
  now: Date,
): Promise<Outcome> {
  const { lookup } = await findCatalogTrack((search) => catalog.searchTracks(search), {
    title: row.title, titleNorm: row.titleNorm, artist: row.artistName, artistNorm: row.artistNorm,
  });
  if (lookup.status === "unavailable") return "error";
  if (lookup.status !== "found") {
    await markChecked(db, tracks, row.id, now);
    return "not_found";
  }
  const { spotifyId, title, imageUrl } = lookup.item;
  return writeMatch(db, tracks, row.id, { spotifyId, imageUrl, name: title, norm: normalizeName(title) || row.titleNorm }, now);
}

/**
 * Adayları sırayla (eşzamanlılık 1) arar: önce sanatçılar, sonra şarkılar (şarkı
 * araması sanatçının güncel adını kullanır). Hata süreci düşürmez; art arda
 * `REMATCH_MAX_CONSECUTIVE_ERRORS` hata olursa kalan adaylar denenmez. Bir
 * aramadan sonra katalog engelliyse (Spotify `429`, ör. geliştirici hesabı
 * kotası doldu) de durulur: engel saatlerce sürebilir, beklemek ve denemeye
 * devam etmek yalnızca kotayı yakar. Engelde dönen satır `unavailable` olduğundan
 * işaretlenmez ve sonraki çalıştırmada (bayraksız) yeniden aranır;
 * `retryChecked` ile başlayan çalıştırma da bayraksız sürdürülür (bkz. `clearCheckedCandidates`).
 * Tekrar çalıştırmak güvenlidir: eşleşen satırın `spotify_id`'si, kesin sonuçlu
 * satırın `spotify_checked_at`'i doludur; yalnızca hatalı kalanlar yeniden aranır.
 */
export async function rematchSpotify(db: Db, catalog: MusicCatalog, options: RematchOptions): Promise<RematchSummary> {
  const { now } = options;
  const retryChecked = options.retryChecked ?? false;
  const summary: RematchSummary = {
    candidates: 0, matched: 0, notFound: 0, conflicts: 0, errors: 0, notAttempted: 0, blockedUntil: null,
  };
  let consecutiveErrors = 0;
  const aborted = () => consecutiveErrors >= REMATCH_MAX_CONSECUTIVE_ERRORS || summary.blockedUntil !== null;

  const record = (outcome: Outcome) => {
    consecutiveErrors = outcome === "error" ? consecutiveErrors + 1 : 0;
    if (outcome === "matched") summary.matched += 1;
    else if (outcome === "not_found") summary.notFound += 1;
    else if (outcome === "conflict") summary.conflicts += 1;
    else summary.errors += 1;
  };
  const attempt = async (work: () => Promise<Outcome>) => {
    if (aborted()) {
      summary.notAttempted += 1;
      return;
    }
    try {
      record(await work());
    } catch (error) {
      logError("spotify_rematch_failed", error);
      record("error");
    }
    summary.blockedUntil ??= catalog.blockedUntil();
  };

  if (retryChecked) await clearCheckedCandidates(db);
  const artistRows = await findRematchArtists(db);
  summary.candidates += artistRows.length;
  for (const row of artistRows) await attempt(() => rematchArtist(db, catalog, row, now));

  // Sanatçı adları güncellenmiş olabilir; şarkı adayları ondan sonra okunur.
  const trackRows = await findRematchTracks(db);
  summary.candidates += trackRows.length;
  for (const row of trackRows) await attempt(() => rematchTrack(db, catalog, row, now));
  return summary;
}

/** Engel bitişi UTC olarak, dakika hassasiyetinde yukarı yuvarlanmış: `2026-12-03 21:30 UTC`. */
function formatUtcMinute(epochMs: number): string {
  const rounded = Math.ceil(epochMs / 60_000) * 60_000;
  return `${new Date(rounded).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * Yarıda kalan çalıştırmadan sonra ne yapılacağı. `--retry-not-found` tekrarlanırsa
 * işaretler yeniden silinir ve arama aynı ilk satırlardan başlar; bayraksız
 * çalıştırma kalan adaylardan sürer (bkz. `clearCheckedCandidates`).
 */
const RERUN_WITHOUT_FLAG_HINT = "komutu bayraksız (--retry-not-found olmadan) yeniden çalıştırın; kalan adaylardan sürer.";

/** `nowMs`: "kaç dakika sonra" hesabının anı (varsayılan şimdi). */
export function formatRematchSummary(summary: RematchSummary, nowMs: number = Date.now()): string {
  const line = `Spotify eşleştirme: ${summary.candidates} aday, ${summary.matched} eşleşti, `
    + `${summary.notFound} bulunamadı, ${summary.conflicts} çakışma, ${summary.errors} hata.`;
  if (summary.blockedUntil !== null) {
    const minutes = Math.max(1, Math.ceil((summary.blockedUntil - nowMs) / 60_000));
    return `${line} Spotify kota/hız sınırına takıldı (429); eşleştirme durdu, kalan ${summary.notAttempted} aday `
      + `denenmedi. ${formatUtcMinute(summary.blockedUntil)} sonrasında (yaklaşık ${minutes} dk sonra) `
      + RERUN_WITHOUT_FLAG_HINT;
  }
  return summary.notAttempted > 0
    ? `${line} Spotify'a art arda ulaşılamadı; kalan ${summary.notAttempted} aday denenmedi. `
      + `Spotify'a erişim düzelince ${RERUN_WITHOUT_FLAG_HINT}`
    : line;
}

export const MISSING_SPOTIFY_KEYS_MESSAGE = "Spotify anahtarları (SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET) tanımlı değil: "
  + "eski satırlar Spotify ile eşleştirilemedi. Yalnızca kaynak adresi bilinen kapaklar indiriliyor. "
  + "Anahtarları .env dosyasına ekleyip komutu yeniden çalıştırın.";

/** `covers:backfill` çıkış kodları. */
export const BACKFILL_EXIT = { ok: 0, failures: 2, missingSpotifyKeys: 3 } as const;

export interface CoversBackfillOptions {
  /** `null`: Spotify anahtarı yok; eşleştirme atlanır, çıkış kodu `missingSpotifyKeys`. */
  catalog: MusicCatalog | null;
  fetcher: CoverFetcher;
  now: Date;
  retryChecked?: boolean;
  log?: { info(message: string): void; error(message: string): void };
  /** Özet satırındaki "kaç dakika sonra" için saat; varsayılan `Date.now`. */
  clock?: () => number;
}

/**
 * `npm run covers:backfill`: önce Spotify yeniden eşleştirmesi, sonra mevcut kapak
 * indirme hattı. Çıkış kodu: 0 başarı; 2 eşleştirme hatası, denenmeyen aday
 * (Spotify engeli dahil) veya başarısız kapak; 3 Spotify anahtarı yok (kapaklar
 * yine de indirilir).
 */
export async function runCoversBackfill(db: Db, options: CoversBackfillOptions): Promise<number> {
  const log = options.log ?? { info: (message) => console.log(message), error: (message) => console.error(message) };
  let exitCode: number = BACKFILL_EXIT.ok;

  if (options.catalog) {
    const rematch = await rematchSpotify(db, options.catalog, { now: options.now, retryChecked: options.retryChecked });
    log.info(formatRematchSummary(rematch, (options.clock ?? Date.now)()));
    if (rematch.errors > 0 || rematch.notAttempted > 0) exitCode = BACKFILL_EXIT.failures;
  } else {
    log.error(MISSING_SPOTIFY_KEYS_MESSAGE);
    exitCode = BACKFILL_EXIT.missingSpotifyKeys;
  }

  const { targets, stored, failed } = await backfillCovers(db, options.fetcher, options.now);
  log.info(`Kapak doldurma: ${targets} eksik, ${stored} indirildi, ${failed} başarısız.`);
  if (failed > 0 && exitCode === BACKFILL_EXIT.ok) exitCode = BACKFILL_EXIT.failures;
  return exitCode;
}
