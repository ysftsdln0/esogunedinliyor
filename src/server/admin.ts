import "server-only";

import { and, asc, count, desc, eq, gt, gte, isNull, lte, sql } from "drizzle-orm";
import { REVEAL_AT } from "../config/site";
import type {
  Dashboard, DashboardClassYear, DashboardDepartment, DashboardFaculty, HourlyBucket, PipelineHealth, RecentSubmission,
} from "../lib/upload-contract";
import type { Db } from "./db";
import { recordEvent } from "./events";
import { artists, departments, events, faculties, submissionArtists, submissions } from "./schema";
import { compareRank, readArtistCounts, readTrackCounts } from "./stats";
import { departmentVisibility, GROUP_MINIMUM } from "./stats-math";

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
    .map((row) => ({ ...row, avgMinutes: row.participants > 0 ? row.avgMinutes : null, belowThreshold: row.participants < GROUP_MINIMUM }))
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
  const visibility = departmentVisibility(rows, new Map(facultyRows.map(({ id, participants }) => [id, participants])));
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
