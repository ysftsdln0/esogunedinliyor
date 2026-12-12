import "server-only";

import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import { REVEAL_AT } from "../config/site";
import type {
  Dashboard, DashboardClassYear, DashboardDepartment, DashboardFaculty, HourlyBucket, PipelineHealth, RecentSubmission,
  SubmissionFlagFilter, SubmissionListItem, SubmissionListPage,
} from "../lib/upload-contract";
import { findSubmissionIdByToken } from "./card-lookup";
import { isWellFormedToken } from "./crypto";
import type { Db } from "./db";
import { recordEvent } from "./events";
import { normalizeName } from "./normalize";
import { removeSubmissions } from "./retention";
import { artists, departments, events, faculties, submissionArtists, submissions, submissionTracks, tracks } from "./schema";
import { compareRank, readArtistCounts, readTrackCounts } from "./stats";
import { departmentVisibility, ORG_GROUP_MINIMUM } from "./stats-math";

const HOUR = 3_600_000;
const HOURLY_WINDOW = 72;
const TOP_LIMIT = 10;
const RECENT_LIMIT = 50;

const notFuture = (now: Date) => lte(submissions.createdAt, now);

async function readCounters(db: Db, now: Date): Promise<Dashboard["counters"]> {
  const since = (ms: number) => new Date(now.getTime() - ms);
  const [row] = await db.select({
    total: count(),
    last24h: sql`count(*) filter (where ${gt(submissions.createdAt, since(24 * HOUR))})`.mapWith(Number),
    last1h: sql`count(*) filter (where ${gt(submissions.createdAt, since(HOUR))})`.mapWith(Number),
    flagged: sql`count(*) filter (where ${submissions.flagged})`.mapWith(Number),
  }).from(submissions).where(notFuture(now));
  return { ...row, revealAt: new Date(REVEAL_AT).toISOString(), msUntilReveal: Math.max(0, Date.parse(REVEAL_AT) - now.getTime()) };
}

async function readHourly(db: Db, now: Date): Promise<HourlyBucket[]> {
  const currentHour = Math.floor(now.getTime() / HOUR) * HOUR;
  const start = new Date(currentHour - (HOURLY_WINDOW - 1) * HOUR);
  const hour = sql`floor(extract(epoch from ${submissions.createdAt}) / 3600)::bigint`.mapWith(Number);
  const rows = await db.select({ hour, count: count() })
    .from(submissions)
    .where(and(gte(submissions.createdAt, start), notFuture(now)))
    .groupBy(hour);
  const counts = new Map(rows.map((row) => [row.hour * HOUR, row.count]));
  return Array.from({ length: HOURLY_WINDOW }, (_, index) => {
    const time = start.getTime() + index * HOUR;
    return { hour: new Date(time).toISOString(), count: counts.get(time) ?? 0 };
  });
}

async function readFaculties(db: Db, now: Date): Promise<DashboardFaculty[]> {
  const rows = await db.select({
    id: faculties.id,
    name: faculties.name,
    shortName: faculties.shortName,
    participants: count(submissions.id),
    avgMinutes: sql<number | null>`round(avg(${submissions.minutes}))`.mapWith((value) => (value === null ? null : Number(value))),
  })
    .from(faculties)
    .leftJoin(submissions, and(
      eq(submissions.facultyId, faculties.id),
      eq(submissions.flagged, false),
      notFuture(now),
    ))
    .groupBy(faculties.id);
  return rows
    .map((row) => ({ ...row, avgMinutes: row.participants > 0 ? row.avgMinutes : null, belowThreshold: row.participants < ORG_GROUP_MINIMUM }))
    .sort((a, b) => b.participants - a.participants || a.name.localeCompare(b.name, "tr"));
}

/**
 * Tüm bölümler ("Diğer bölüm" dahil); işaretli olmayan gönderimlerle, katılımcıya göre azalan.
 * Hikâye durumu `withStoryVisibility` ile fakülte toplamlarına göre eklenir.
 */
async function readDepartments(db: Db, now: Date): Promise<Omit<DashboardDepartment, "storyVisibility">[]> {
  const rows = await db.select({
    id: departments.id,
    name: departments.name,
    shortName: departments.shortName,
    facultyId: departments.facultyId,
    facultyShortName: faculties.shortName,
    participants: count(submissions.id),
    avgMinutes: sql<number | null>`round(avg(${submissions.minutes}))`.mapWith((value) => (value === null ? null : Number(value))),
  })
    .from(departments)
    .innerJoin(faculties, eq(faculties.id, departments.facultyId))
    .leftJoin(submissions, and(
      eq(submissions.departmentId, departments.id),
      eq(submissions.flagged, false),
      notFuture(now),
    ))
    .groupBy(departments.id, faculties.shortName);
  return rows
    .map((row) => ({ ...row, avgMinutes: row.participants > 0 ? row.avgMinutes : null }))
    .sort((a, b) => b.participants - a.participants
      || a.facultyShortName.localeCompare(b.facultyShortName, "tr")
      || a.name.localeCompare(b.name, "tr"));
}

/**
 * Panel rozetleri hikâyeyle aynı kuralı (`departmentVisibility`) kullanır; fakülte
 * toplamları `readFaculties` ile aynı filtreden (işaretsiz, gelecekte olmayan) gelir.
 */
function withStoryVisibility(
  rows: readonly Omit<DashboardDepartment, "storyVisibility">[],
  facultyRows: readonly DashboardFaculty[],
): DashboardDepartment[] {
  const visibility = departmentVisibility(
    rows,
    new Map(facultyRows.map(({ id, participants }) => [id, participants])),
    ORG_GROUP_MINIMUM,
  );
  return rows.map((row) => ({ ...row, storyVisibility: visibility.get(row.id) ?? "below-threshold" }));
}

/** Bölüm alanından önceki (bölümü `NULL`) işaretli olmayan gönderimler. */
async function readDepartmentUnspecified(db: Db, now: Date): Promise<number> {
  const [row] = await db.select({ count: count() })
    .from(submissions)
    .where(and(isNull(submissions.departmentId), eq(submissions.flagged, false), notFuture(now)));
  return row.count;
}

async function readClassYears(db: Db, now: Date): Promise<DashboardClassYear[]> {
  const rows = await db.select({ classYear: submissions.classYear, count: count() })
    .from(submissions)
    .where(and(eq(submissions.flagged, false), notFuture(now)))
    .groupBy(submissions.classYear);
  return rows.sort((a, b) => b.count - a.count
    || Number(a.classYear === null) - Number(b.classYear === null)
    || (a.classYear ?? "").localeCompare(b.classYear ?? ""));
}

async function readPipeline(db: Db, now: Date): Promise<PipelineHealth> {
  const since = new Date(now.getTime() - 24 * HOUR);
  const [eventRows, [entries]] = await Promise.all([
    db.select({
      type: events.type,
      total: count(),
      lookups: sql`coalesce(sum(case when ${events.meta}->>'spotifyLookups' ~ '^[0-9]+$' then (${events.meta}->>'spotifyLookups')::int end), 0)`.mapWith(Number),
    })
      .from(events)
      .where(and(gte(events.createdAt, since), lte(events.createdAt, now)))
      .groupBy(events.type),
    db.select({
      total: count(),
      ocr: sql`count(*) filter (where ${eq(submissions.entryMethod, "ocr")})`.mapWith(Number),
      manual: sql`count(*) filter (where ${eq(submissions.entryMethod, "manual")})`.mapWith(Number),
      avgCorrections: sql<number | null>`avg(${submissions.ocrCorrections}) filter (where ${eq(submissions.entryMethod, "ocr")})`
        .mapWith((value) => (value === null ? null : Number(value))),
    })
      .from(submissions)
      .where(and(gte(submissions.createdAt, since), notFuture(now))),
  ]);
  const of = (type: (typeof eventRows)[number]["type"]) => eventRows.find((row) => row.type === type);
  const total = (type: (typeof eventRows)[number]["type"]) => of(type)?.total ?? 0;

  const spotifyLookups = of("submit_ok")?.lookups ?? 0;
  const spotifyMisses = total("spotify_miss");
  return {
    submissions: entries.total,
    ocrSubmissions: entries.ocr,
    manualSubmissions: entries.manual,
    ocrShare: entries.total > 0 ? entries.ocr / entries.total : null,
    avgOcrCorrections: entries.ocr > 0 ? entries.avgCorrections : null,
    duplicateRejected: total("duplicate_rejected"),
    rateLimited: total("rate_limited"),
    // Eski Turnstile ret kayıtları 30 gün saklanır; geçiş süresince ikisi birlikte sayılır.
    botCheckFail: total("bot_check_fail") + total("turnstile_fail"),
    flagged: total("flagged"),
    spotifyLookups,
    spotifyMisses,
    spotifyMatchRate: spotifyLookups > 0 ? Math.max(0, 1 - spotifyMisses / spotifyLookups) : null,
    // Sunucu tarafı görsel okuma (Gemini): başarılı okuma ve hata (bütçe, meşguliyet dahil).
    imageReads: total("parse_ok"),
    imageReadFailures: total("parse_fail"),
  };
}

async function readRecent(db: Db, now: Date): Promise<RecentSubmission[]> {
  const rows = await db.select({
    id: submissions.id,
    createdAt: submissions.createdAt,
    facultyShortName: faculties.shortName,
    departmentShortName: departments.shortName,
    classYear: submissions.classYear,
    minutes: submissions.minutes,
    topArtist: artists.name,
    flagged: submissions.flagged,
  })
    .from(submissions)
    .innerJoin(faculties, eq(faculties.id, submissions.facultyId))
    .leftJoin(departments, eq(departments.id, submissions.departmentId))
    .leftJoin(submissionArtists, and(eq(submissionArtists.submissionId, submissions.id), eq(submissionArtists.rank, 1)))
    .leftJoin(artists, eq(artists.id, submissionArtists.artistId))
    .where(notFuture(now))
    .orderBy(desc(submissions.createdAt), asc(submissions.id))
    .limit(RECENT_LIMIT);
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

/**
 * Panel verisi. Açılış kapısından bağımsızdır; yalnızca oturum doğrulandıktan
 * sonra çağrılmalıdır (`getAdminDashboard` / `fetchDashboard`).
 */
export async function getDashboard(db: Db, now: Date): Promise<Dashboard> {
  const [
    counters, hourly, facultyRows, departmentRows, departmentUnspecified, classYears, artistRows, trackRows, pipeline, recent,
  ] = await Promise.all([
    readCounters(db, now),
    readHourly(db, now),
    readFaculties(db, now),
    readDepartments(db, now),
    readDepartmentUnspecified(db, now),
    readClassYears(db, now),
    readArtistCounts(db, now),
    readTrackCounts(db, now),
    readPipeline(db, now),
    readRecent(db, now),
  ]);
  return {
    generatedAt: now.toISOString(),
    counters,
    hourly,
    faculties: facultyRows,
    departments: withStoryVisibility(departmentRows, facultyRows),
    departmentUnspecified,
    classYears,
    topArtists: artistRows.sort(compareRank).slice(0, TOP_LIMIT).map(({ name, listeners, firstPlaceCount }, index) => ({
      rank: index + 1, name, listeners, firstPlaceCount,
    })),
    topTracks: trackRows.sort(compareRank).slice(0, TOP_LIMIT).map(({ title, artist, listeners, firstPlaceCount }, index) => ({
      rank: index + 1, title, artist, listeners, firstPlaceCount,
    })),
    pipeline,
    recent,
  };
}

/** Gönderimi işaretler/işareti kaldırır; bulunamazsa `false`. */
export async function setSubmissionFlagged(db: Db, submissionId: string, flagged: boolean): Promise<boolean> {
  const [row] = await db.update(submissions)
    .set({ flagged })
    .where(eq(submissions.id, submissionId))
    .returning({ id: submissions.id });
  if (!row) return false;
  await recordEvent(db, "flagged", { source: "admin", flagged });
  return true;
}

// ---------------------------------------------------------------------------
// Gönderim listesi ve kalıcı silme
// ---------------------------------------------------------------------------

const DAY = 24 * HOUR;
/** Panel günleri İstanbul saatiyle okunur (2016'dan beri sabit UTC+3). */
const ISTANBUL_OFFSET = "+03:00";
const CARD_PATH_TOKEN = /\/sen\/([A-Za-z0-9_-]{43})(?=$|[/?#])/;

export interface SubmissionListFilters {
  page: number;
  pageSize: number;
  facultyId?: string | null;
  departmentId?: string | null;
  query?: string | null;
  /** `YYYY-MM-DD`, İstanbul günü başı (dahil). */
  from?: string | null;
  /** `YYYY-MM-DD`, İstanbul günü sonu (dahil). */
  to?: string | null;
  flagged: SubmissionFlagFilter;
}

export type SubmissionQuery =
  | { kind: "none" }
  | { kind: "token"; token: string }
  | { kind: "text"; pattern: string };

/**
 * Arama kutusu: `/sen/<token>` linki (tam adres veya yol) ya da çıplak token ise
 * token araması; değilse sanatçı/şarkı adı veya gönderenin adı/soyadı
 * (`normalizeName` ile, katalogdaki `*_norm` sütunlarıyla aynı biçim). Token
 * hiçbir yere yazılmaz.
 */
export function parseSubmissionQuery(raw: string | null | undefined): SubmissionQuery {
  const value = raw?.trim() ?? "";
  if (!value) return { kind: "none" };
  const fromPath = CARD_PATH_TOKEN.exec(value)?.[1];
  if (fromPath) return { kind: "token", token: fromPath };
  if (isWellFormedToken(value)) return { kind: "token", token: value };
  const normalized = normalizeName(value);
  // `normalizeName` harf/rakam dışını boşluğa çevirir; LIKE joker karakterleri (%, _) kalmaz.
  return normalized ? { kind: "text", pattern: `%${normalized}%` } : { kind: "none" };
}

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00${ISTANBUL_OFFSET}`);
}

/** Ad araması için harf eşlemesi: Türkçe ve yaygın Latin aksanlı harfler → ASCII. */
const NAME_FOLD_FROM = "ÇĞİIÖŞÜÂÊÎÔÛÁÀÄÉÈËÍÌÏÓÒÚÙÑçğıöşüâêîôûáàäéèëíìïóòúùñ";
const NAME_FOLD_TO = "CGIIOSUAEIOUAAAEEEIIIOOUUNcgiosuaeiouaaaeeeiiioouun";

/**
 * Gönderenin "ad soyad"ı, `normalizeName` ile aynı biçime yaklaştırılır: aksanlı
 * harfler ASCII karşılığına, harf/rakam dışı (kesme işareti, tire, boşluk) tek
 * boşluğa, sonra küçük harfe. `lower()` DB yereline bağlı olduğundan `İ`/`I`
 * dahil büyük harfler önce `translate` ile çevrilir.
 */
const submitterNameNorm = sql`trim(regexp_replace(lower(translate(
  concat_ws(' ', ${submissions.firstName}, ${submissions.lastName}), ${NAME_FOLD_FROM}::text, ${NAME_FOLD_TO}::text
)), '[^[:alnum:]]+', ' ', 'g'))`;

/**
 * Sanatçılarından birinin adı, şarkılarından birinin adı/sanatçısı veya gönderenin
 * adı/soyadı eşleşen gönderimler (katalog için trigram index'leri).
 */
function matchesName(pattern: string): SQL {
  return sql`(${submitterNameNorm} like ${pattern} or exists (
    select 1 from ${submissionArtists}
    inner join ${artists} on ${artists.id} = ${submissionArtists.artistId}
    where ${submissionArtists.submissionId} = ${submissions.id} and ${artists.nameNorm} like ${pattern}
  ) or exists (
    select 1 from ${submissionTracks}
    inner join ${tracks} on ${tracks.id} = ${submissionTracks.trackId}
    inner join ${artists} on ${artists.id} = ${tracks.artistId}
    where ${submissionTracks.submissionId} = ${submissions.id}
      and (${tracks.titleNorm} like ${pattern} or ${artists.nameNorm} like ${pattern})
  ))`;
}

function listConditions(filters: SubmissionListFilters, now: Date, query: SubmissionQuery): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [notFuture(now)];
  if (filters.facultyId) conditions.push(eq(submissions.facultyId, filters.facultyId));
  if (filters.departmentId) conditions.push(eq(submissions.departmentId, filters.departmentId));
  if (filters.from) conditions.push(gte(submissions.createdAt, dayStart(filters.from)));
  if (filters.to) conditions.push(lt(submissions.createdAt, new Date(dayStart(filters.to).getTime() + DAY)));
  if (filters.flagged !== "all") conditions.push(eq(submissions.flagged, filters.flagged === "flagged"));
  if (query.kind === "text") conditions.push(matchesName(query.pattern));
  return conditions;
}

async function readListDetails(db: Db, ids: readonly string[]) {
  if (ids.length === 0) return { artistsBy: new Map<string, string[]>(), tracksBy: new Map<string, SubmissionListItem["topTracks"]>() };
  const [artistRows, trackRows] = await Promise.all([
    db.select({ submissionId: submissionArtists.submissionId, name: artists.name })
      .from(submissionArtists)
      .innerJoin(artists, eq(artists.id, submissionArtists.artistId))
      .where(inArray(submissionArtists.submissionId, [...ids]))
      .orderBy(asc(submissionArtists.submissionId), asc(submissionArtists.rank)),
    db.select({ submissionId: submissionTracks.submissionId, title: tracks.title, artist: artists.name })
      .from(submissionTracks)
      .innerJoin(tracks, eq(tracks.id, submissionTracks.trackId))
      .innerJoin(artists, eq(artists.id, tracks.artistId))
      .where(inArray(submissionTracks.submissionId, [...ids]))
      .orderBy(asc(submissionTracks.submissionId), asc(submissionTracks.rank)),
  ]);
  const artistsBy = new Map<string, string[]>();
  for (const { submissionId, name } of artistRows) {
    artistsBy.set(submissionId, [...(artistsBy.get(submissionId) ?? []), name]);
  }
  const tracksBy = new Map<string, SubmissionListItem["topTracks"]>();
  for (const { submissionId, title, artist } of trackRows) {
    tracksBy.set(submissionId, [...(tracksBy.get(submissionId) ?? []), { title, artist }]);
  }
  return { artistsBy, tracksBy };
}

/**
 * Panelin sayfalı gönderim listesi (en yeni önce). Yalnızca oturum doğrulandıktan
 * sonra çağrılmalıdır. Token özeti, içerik parmak izi ve IP hiçbir zaman seçilmez.
 * Token araması diğer filtreleri yok sayar; bulunamazsa boş sayfa döner.
 */
export async function listSubmissionsPage(db: Db, now: Date, filters: SubmissionListFilters): Promise<SubmissionListPage> {
  const query = parseSubmissionQuery(filters.query);
  const empty = { items: [], total: 0, page: filters.page, pageSize: filters.pageSize, matchedByToken: query.kind === "token" };

  let where: SQL | undefined;
  if (query.kind === "token") {
    const id = await findSubmissionIdByToken(db, query.token, now);
    if (!id) return empty;
    where = eq(submissions.id, id);
  } else {
    where = and(...listConditions(filters, now, query));
  }

  const [[{ total }], rows] = await Promise.all([
    db.select({ total: count() }).from(submissions).where(where),
    db.select({
      id: submissions.id,
      createdAt: submissions.createdAt,
      firstName: submissions.firstName,
      lastName: submissions.lastName,
      facultyId: submissions.facultyId,
      facultyShortName: faculties.shortName,
      departmentId: submissions.departmentId,
      departmentShortName: departments.shortName,
      classYear: submissions.classYear,
      minutes: submissions.minutes,
      topGenre: submissions.topGenre,
      entryMethod: submissions.entryMethod,
      flagged: submissions.flagged,
    })
      .from(submissions)
      .innerJoin(faculties, eq(faculties.id, submissions.facultyId))
      .leftJoin(departments, eq(departments.id, submissions.departmentId))
      .where(where)
      .orderBy(desc(submissions.createdAt), asc(submissions.id))
      .limit(filters.pageSize)
      .offset((filters.page - 1) * filters.pageSize),
  ]);
  if (total === 0) return empty;

  const { artistsBy, tracksBy } = await readListDetails(db, rows.map(({ id }) => id));
  return {
    ...empty,
    total,
    items: rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      topArtists: artistsBy.get(row.id) ?? [],
      topTracks: tracksBy.get(row.id) ?? [],
    })),
  };
}

/**
 * Gönderimi kalıcı olarak siler (panel, KVKK talebi). Saklama işiyle aynı yol
 * (`removeSubmissions`): tek transaction; sıralar CASCADE ile, token özeti ve içerik
 * parmak izi satırla birlikte gider, artık kullanılmayan kapaklar temizlenir.
 * Bulunamazsa (ör. ikinci kez silme) `false`. Olay meta'sı kişisel veri içermez.
 */
export async function deleteSubmissionById(db: Db, submissionId: string): Promise<boolean> {
  const { deleted, coversPruned } = await db.transaction((tx) => removeSubmissions(tx, eq(submissions.id, submissionId)));
  if (deleted === 0) return false;
  await recordEvent(db, "submission_deleted", { source: "admin", coversPruned });
  return true;
}
