import { and, asc, count, countDistinct, eq, inArray, lte, sql } from "drizzle-orm";
import { REVEAL_AT, SITE } from "../config/site";
import type { CampusStats, DepartmentStats, FacultyStats, GenreShare, PersonalStats } from "../lib/types";
import { coverPathSql } from "./covers";
import type { Db } from "./db";
import { genreCanonicalKey } from "./normalize";
import { artists, departments, faculties, submissions, submissionArtists, submissionTracks, tracks } from "./schema";
import {
  compareRank, departmentVisibility, GENRE_MINIMUM, meetsGroupThreshold, ORG_GROUP_MINIMUM, selectNicheArtists, TOP_LIMIT,
  topPercent,
} from "./stats-math";

type ReadDb = Pick<Db, "select" | "selectDistinct">;

/**
 * Açılış sonrası kampüs istatistiği önbelleğinin etiketi (`src/lib/stats.ts`). Gönderim
 * kalıcı olarak silinince `updateTag` ile hemen düşürülür; aksi hâlde ~5 dk bekler.
 */
export const CAMPUS_STATS_CACHE_TAG = "campus-stats";
const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const included = (now: Date) => and(eq(submissions.flagged, false), lte(submissions.createdAt, now));

export function isCampusRevealed(now: Date): boolean {
  return now.getTime() >= Date.parse(REVEAL_AT);
}

function campusBase(now: Date, participants: number): CampusStats {
  return {
    source: "live",
    year: SITE.year,
    generatedAt: now.toISOString(),
    participants,
    totalMinutes: 0,
    avgMinutes: 0,
    topArtists: [],
    topTracks: [],
    genres: [],
    faculties: [],
    departments: [],
    nicheArtists: [],
  };
}

/**
 * `imageUrl` her zaman kendi sunucumuzdaki kapak yoludur (`/kapak/<id>`) veya `NULL`;
 * Spotify kaynak adresi (`artists.image_url`) istemciye hiç gönderilmez.
 */
const artistDetails = { name: artists.name, imageUrl: coverPathSql("artist", artists.id) };
const trackDetails = { title: tracks.title, artist: artists.name, imageUrl: coverPathSql("track", tracks.id) };
const artistCounts = {
  id: artists.id,
  ...artistDetails,
  listeners: countDistinct(submissionArtists.submissionId),
  firstPlaceCount: sql`count(*) filter (where ${submissionArtists.rank} = 1)`.mapWith(Number),
};
const trackCounts = {
  id: tracks.id,
  ...trackDetails,
  listeners: countDistinct(submissionTracks.submissionId),
  firstPlaceCount: sql`count(*) filter (where ${submissionTracks.rank} = 1)`.mapWith(Number),
};

export { compareRank };

export function readArtistCounts(db: ReadDb, now: Date) {
  return db.select(artistCounts)
    .from(submissionArtists)
    .innerJoin(submissions, eq(submissions.id, submissionArtists.submissionId))
    .innerJoin(artists, eq(artists.id, submissionArtists.artistId))
    .where(included(now))
    .groupBy(artists.id);
}

export function readTrackCounts(db: ReadDb, now: Date) {
  return db.select(trackCounts)
    .from(submissionTracks)
    .innerJoin(submissions, eq(submissions.id, submissionTracks.submissionId))
    .innerJoin(tracks, eq(tracks.id, submissionTracks.trackId))
    .innerJoin(artists, eq(artists.id, tracks.artistId))
    .where(included(now))
    .groupBy(tracks.id, artists.id);
}

async function readFacultyStats(db: ReadDb, now: Date): Promise<FacultyStats[]> {
  const eligible = db.select({
    ...facultiesColumns,
    participants: count(submissions.id).as("participants"),
    avgMinutes: sql`round(avg(${submissions.minutes}))`.mapWith(Number).as("avg_minutes"),
  })
    .from(faculties)
    .innerJoin(submissions, eq(submissions.facultyId, faculties.id))
    .where(included(now))
    .groupBy(faculties.id)
    .having(sql`count(*) >= ${ORG_GROUP_MINIMUM}`)
    .as("eligible_faculties");

  const [facultyRows, facultyArtists] = await Promise.all([
    // Katılımcı sayısı kartta kullanılmaz; fark saldırısına malzeme olmasın diye istemciye gitmez.
    db.select({ id: eligible.id, name: eligible.name, shortName: eligible.shortName, avgMinutes: eligible.avgMinutes })
      .from(eligible),
    db.select({ facultyId: submissions.facultyId, ...artistCounts })
      .from(submissionArtists)
      .innerJoin(submissions, eq(submissions.id, submissionArtists.submissionId))
      .innerJoin(eligible, eq(eligible.id, submissions.facultyId))
      .innerJoin(artists, eq(artists.id, submissionArtists.artistId))
      .where(included(now))
      .groupBy(submissions.facultyId, artists.id),
  ]);

  const leaders = new Map<string, (typeof facultyArtists)[number]>();
  for (const artist of facultyArtists.sort(compareRank)) {
    if (!leaders.has(artist.facultyId)) leaders.set(artist.facultyId, artist);
  }
  return facultyRows
    .map((faculty) => {
      const leader = leaders.get(faculty.id);
      return { ...faculty, topArtist: leader?.name ?? "", topArtistImageUrl: leader?.imageUrl ?? undefined };
    })
    .sort((a, b) => b.avgMinutes - a.avgMinutes || a.id.localeCompare(b.id));
}

const facultiesColumns = { id: faculties.id, name: faculties.name, shortName: faculties.shortName };

/**
 * `readFacultyStats` kalıbıyla bölümler; lider sanatçı `compareRank` ile. Hangi bölümün
 * yayımlanacağına `departmentVisibility` karar verir: `ORG_GROUP_MINIMUM` eşiği, "Diğer bölüm"
 * satırlarının (`<fakülte>-diger`) dışlanması ve fakülte farkından küçük bir artık grup
 * çıkmasın diye tamamlayıcı gizleme. Katılımcı sayısı istemciye gönderilmez.
 */
async function readDepartmentStats(db: ReadDb, now: Date): Promise<DepartmentStats[]> {
  const [departmentRows, facultyTotals] = await Promise.all([
    db.select({
      id: departments.id,
      name: departments.name,
      shortName: departments.shortName,
      facultyId: departments.facultyId,
      facultyShortName: faculties.shortName,
      participants: count(submissions.id),
      avgMinutes: sql`round(avg(${submissions.minutes}))`.mapWith(Number),
    })
      .from(departments)
      .innerJoin(faculties, eq(faculties.id, departments.facultyId))
      .innerJoin(submissions, eq(submissions.departmentId, departments.id))
      .where(included(now))
      .groupBy(departments.id, faculties.shortName),
    // Fakültenin tüm uygun gönderimleri: bölümü `NULL` olan eski gönderimler ve "Diğer bölüm" dahil.
    db.select({ facultyId: submissions.facultyId, participants: count() })
      .from(submissions)
      .where(included(now))
      .groupBy(submissions.facultyId),
  ]);

  const visibility = departmentVisibility(
    departmentRows,
    new Map(facultyTotals.map(({ facultyId, participants }) => [facultyId, participants])),
    ORG_GROUP_MINIMUM,
  );
  const published = departmentRows.filter(({ id }) => visibility.get(id) === "visible");
  if (published.length === 0) return [];

  const departmentArtists = await db.select({ departmentId: departments.id, ...artistCounts })
    .from(submissionArtists)
    .innerJoin(submissions, eq(submissions.id, submissionArtists.submissionId))
    .innerJoin(departments, eq(departments.id, submissions.departmentId))
    .innerJoin(artists, eq(artists.id, submissionArtists.artistId))
    .where(and(included(now), inArray(departments.id, published.map(({ id }) => id))))
    .groupBy(departments.id, artists.id);

  const leaders = new Map<string, (typeof departmentArtists)[number]>();
  for (const artist of departmentArtists.sort(compareRank)) {
    if (!leaders.has(artist.departmentId)) leaders.set(artist.departmentId, artist);
  }
  return published
    .sort((a, b) => b.avgMinutes - a.avgMinutes || a.id.localeCompare(b.id))
    .map(({ id, name, shortName, facultyShortName, avgMinutes }) => {
      const leader = leaders.get(id);
      return {
        id, name, shortName, facultyShortName, avgMinutes,
        topArtist: leader?.name ?? "", topArtistImageUrl: leader?.imageUrl ?? undefined,
      };
    });
}

async function readGenres(db: ReadDb, now: Date): Promise<GenreShare[]> {
  const genre = sql<string>`btrim(regexp_replace(${submissions.topGenre}, '[[:space:]]+', ' ', 'g'))`;
  const rows = await db.select({ name: genre, participants: count() })
    .from(submissions)
    .where(and(included(now), sql`${submissions.topGenre} is not null and ${genre} <> ''`))
    .groupBy(genre);
  const cleanedRows = rows
    .map((row) => ({ name: row.name.normalize("NFKC").replace(/\s+/g, " ").trim(), participants: row.participants }))
    .filter((row) => row.name.length > 0);
  const total = cleanedRows.reduce((sum, row) => sum + row.participants, 0);
  if (!meetsGroupThreshold(total, GENRE_MINIMUM)) return [];

  const groups = new Map<string, { participants: number; spellings: Map<string, number> }>();
  for (const { name, participants } of cleanedRows) {
    const key = genreCanonicalKey(name);
    let group = groups.get(key);
    if (!group) {
      group = { participants: 0, spellings: new Map() };
      groups.set(key, group);
    }
    group.participants += participants;
    group.spellings.set(name, (group.spellings.get(name) ?? 0) + participants);
  }

  const published: { name: string; participants: number }[] = [];
  const otherName = "Diğer";
  const otherKey = genreCanonicalKey(otherName);
  let otherParticipants = 0;
  for (const [key, { participants, spellings }] of groups) {
    if (key === otherKey || !meetsGroupThreshold(participants)) {
      otherParticipants += participants;
      continue;
    }

    let bestName = "";
    let bestCount = -1;
    for (const [spelling, countForSpelling] of spellings) {
      if (countForSpelling > bestCount || (countForSpelling === bestCount && spelling < bestName)) {
        bestName = spelling;
        bestCount = countForSpelling;
      }
    }
    published.push({ name: bestName, participants });
  }

  if (meetsGroupThreshold(otherParticipants)) {
    published.push({ name: otherName, participants: otherParticipants });
  }
  const publishedTotal = published.reduce((sum, row) => sum + row.participants, 0);
  return published
    .map(({ name, participants }) => ({ name, share: participants / publishedTotal }))
    .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name, "tr"));
}

export async function computeCampusStats(db: Db, now: Date): Promise<CampusStats> {
  if (!isCampusRevealed(now)) {
    const [{ participants }] = await db.select({ participants: count() })
      .from(submissions).where(included(now));
    return campusBase(now, participants);
  }

  return db.transaction((tx) => readRevealedCampusStats(tx, now), snapshot);
}

/**
 * Açılış sonrası kampüs istatistiği; açılış saatini denetlemez. Tutarlı okuma için
 * çağıran tek bir anlık görüntü (transaction) sağlamalıdır. `computeCampusStats` ve
 * açılıştan önce de yayımlanacak sonucu görmesi gereken bakım betikleri (`seed:clone`) kullanır.
 */
export async function readRevealedCampusStats(db: ReadDb, now: Date): Promise<CampusStats> {
  const [{ participants, totalMinutes }] = await db.select({
    participants: count(),
    totalMinutes: sql`coalesce(sum(${submissions.minutes}), 0)`.mapWith(Number),
  }).from(submissions).where(included(now));
  const base = campusBase(now, participants);
  if (!meetsGroupThreshold(participants)) return base;

  const [artistRows, trackRows, genreShares, facultyStats, departmentStats] = await Promise.all([
    readArtistCounts(db, now),
    readTrackCounts(db, now),
    readGenres(db, now),
    readFacultyStats(db, now),
    readDepartmentStats(db, now),
  ]);
  return {
    ...base,
    totalMinutes,
    avgMinutes: Math.round(totalMinutes / participants),
    topArtists: artistRows.sort(compareRank).slice(0, TOP_LIMIT).map(
      ({ name, imageUrl, listeners, firstPlaceCount }, index) => ({
        rank: index + 1, name, imageUrl: imageUrl ?? undefined, listeners,
        topListShare: listeners / participants, firstPlaceCount,
      }),
    ),
    topTracks: trackRows.sort(compareRank).slice(0, TOP_LIMIT).map(
      ({ title, artist, imageUrl, listeners }, index) => ({
        rank: index + 1, title, artist, imageUrl: imageUrl ?? undefined, listeners,
        topListShare: listeners / participants,
      }),
    ),
    genres: genreShares,
    faculties: facultyStats,
    departments: departmentStats,
    // Niş köşe, katılımcı bilgisi paylaşmadan 1–2 dinleyicili sanatçıları gösteren istisnadır.
    nicheArtists: selectNicheArtists(artistRows, String(SITE.year)),
  };
}

type MemberArtist = { submissionId: string; artistId: string };

function artistPopularity(memberships: readonly MemberArtist[]) {
  const listenerCounts = new Map<string, number>();
  const byPerson = new Map<string, string[]>();
  for (const { submissionId, artistId } of memberships) {
    listenerCounts.set(artistId, (listenerCounts.get(artistId) ?? 0) + 1);
    const list = byPerson.get(submissionId) ?? [];
    list.push(artistId);
    byPerson.set(submissionId, list);
  }

  const tasteScore = (ids: readonly string[]) =>
    ids.reduce((sum, id) => sum + (listenerCounts.get(id) ?? 0), 0) / ids.length;
  return { tasteScore, byPerson };
}

export async function computePersonalStats(
  db: Db,
  submissionId: string,
  now = new Date(),
): Promise<PersonalStats | null> {
  return db.transaction(async (tx) => {
    const [person] = await tx.select({
      facultyId: submissions.facultyId, minutes: submissions.minutes, topGenre: submissions.topGenre,
    }).from(submissions).where(and(eq(submissions.id, submissionId), lte(submissions.createdAt, now)));
    if (!person) return null;

    const [artistRows, trackRows, cohort] = await Promise.all([
      tx.select({ id: artists.id, ...artistDetails })
        .from(submissionArtists)
        .innerJoin(artists, eq(artists.id, submissionArtists.artistId))
        .where(eq(submissionArtists.submissionId, submissionId))
        .orderBy(asc(submissionArtists.rank)),
      tx.select(trackDetails)
        .from(submissionTracks)
        .innerJoin(tracks, eq(tracks.id, submissionTracks.trackId))
        .innerJoin(artists, eq(artists.id, tracks.artistId))
        .where(eq(submissionTracks.submissionId, submissionId))
        .orderBy(asc(submissionTracks.rank)),
      tx.select({ minutes: submissions.minutes }).from(submissions).where(included(now)),
    ]);

    const topArtists = artistRows.map(({ name, imageUrl }) => ({ name, imageUrl: imageUrl ?? undefined }));
    const topTracks = trackRows.map(({ title, artist, imageUrl }) => ({ title, artist, imageUrl: imageUrl ?? undefined }));
    const campusPending = !isCampusRevealed(now);
    const comparisonAvailable = meetsGroupThreshold(cohort.length);
    let tasteDistinctTopPercent = 100;
    let campusRank = null;
    if (comparisonAvailable && artistRows.length > 0) {
      const memberships = await tx.selectDistinct({
        submissionId: submissionArtists.submissionId, artistId: submissionArtists.artistId,
      }).from(submissionArtists)
        .innerJoin(submissions, eq(submissions.id, submissionArtists.submissionId))
        .where(included(now));
      const { tasteScore, byPerson } = artistPopularity(memberships);
      if (meetsGroupThreshold(byPerson.size)) {
        tasteDistinctTopPercent = topPercent(
          Array.from(byPerson.values(), tasteScore),
          tasteScore([...new Set(artistRows.map(({ id }) => id))]),
          "lower",
        );
      }
      if (!campusPending) {
        const ranks = (await readArtistCounts(tx, now)).sort(compareRank).slice(0, TOP_LIMIT);
        const index = ranks.findIndex(({ id }) => id === artistRows[0].id);
        if (index >= 0) campusRank = index + 1;
      }
    }

    return {
      source: "live",
      facultyId: person.facultyId,
      minutes: person.minutes,
      topGenre: person.topGenre?.normalize("NFKC").replace(/\s+/g, " ").trim() ?? "",
      listenerTopPercent: comparisonAvailable
        ? topPercent(cohort.map(({ minutes }) => minutes), person.minutes, "higher")
        : 100,
      topArtist: { ...(topArtists[0] ?? { name: "" }), campusRank },
      topArtists,
      topTracks,
      tasteDistinctTopPercent,
      campusPending,
      comparisonAvailable,
    };
  }, snapshot);
}
