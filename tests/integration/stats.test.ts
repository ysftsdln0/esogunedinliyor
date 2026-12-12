import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { REVEAL_AT } from "../../src/config/site";
import {
  artists, coverImages, events, faculties, submissions, submissionArtists, submissionTracks, tracks,
} from "../../src/server/schema";
import { solidPng, storeCover } from "../../src/server/covers";
import { computeCampusStats, computePersonalStats } from "../../src/server/stats";
import { clearStatsFixtures, connectTestDb } from "./database";

const { db, close } = connectTestDb();
const reveal = new Date(REVEAL_AT);
const beforeReveal = new Date(reveal.getTime() - 1);
const createdAt = new Date("2026-11-27T12:00:00Z");

function submission(index: number, facultyId: string, flagged = false) {
  return {
    tokenHash: createHash("sha256").update(String(index)).digest(),
    facultyId,
    flagged,
    minutes: flagged ? 400_000 : (30 - index) * 1000,
    topGenre: index < 20 ? "Pop" : "Rock",
    entryMethod: "ocr" as const,
    createdAt,
  };
}

describe("Postgres migration", () => {
  beforeAll(async () => {
    await clearStatsFixtures(db);
  });

  it("installs pg_trgm and seeds ESOGÜ faculties", async () => {
    const [row] = await db.execute<{ similarity: number }>(sql`select similarity('isik', 'isik')`);
    expect(row.similarity).toBe(1);
    const facultyRows = await db.select({ id: faculties.id }).from(faculties);
    expect(facultyRows).toHaveLength(13);
    expect(facultyRows.map(({ id }) => id)).toContain("muhendislik-mimarlik");
    expect(await db.select().from(events)).toEqual([]);
  });
});

describe("live stats", () => {
  beforeAll(async () => {
    await clearStatsFixtures(db);
  });

  it("returns an empty live campus and a missing personal record", async () => {
    expect(await computeCampusStats(db, reveal)).toMatchObject({
      source: "live", participants: 0, totalMinutes: 0, avgMinutes: 0,
      topArtists: [], topTracks: [], genres: [], faculties: [], nicheArtists: [],
    });
    expect(await computePersonalStats(db, "00000000-0000-4000-8000-000000000000", reveal)).toBeNull();
  });

  it("hides aggregates for a campus below the privacy threshold", async () => {
    const [{ id }] = await db.insert(submissions).values(submission(0, "tip")).returning();
    try {
      expect(await computeCampusStats(db, reveal)).toMatchObject({
        participants: 1, totalMinutes: 0, avgMinutes: 0, faculties: [],
      });
      expect(await computePersonalStats(db, id, reveal)).toMatchObject({
        comparisonAvailable: false, listenerTopPercent: 100, tasteDistinctTopPercent: 100,
      });
    } finally {
      await clearStatsFixtures(db);
    }
  });
});

const fixedUuid = (prefix: string, index: number) =>
  `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`;

describe("populated campus", () => {
  const artistAId = fixedUuid("10000000", 1);
  const artistBId = fixedUuid("10000000", 2);
  const flaggedArtistId = fixedUuid("10000000", 3);
  const trackAId = fixedUuid("20000000", 1);
  const trackBId = fixedUuid("20000000", 2);
  const firstId = fixedUuid("30000000", 0);
  const flaggedId = fixedUuid("30000000", 29);

  beforeAll(async () => {
    await clearStatsFixtures(db);
    await db.insert(artists).values([
      { id: artistAId, name: "Sanatçı A", nameNorm: "sanatci a" },
      { id: artistBId, name: "Sanatçı B", nameNorm: "sanatci b", imageUrl: "https://i.scdn.co/image/ab6761610000e5eb0000000000000000000000bb" },
      { id: flaggedArtistId, name: "Sanatçı C", nameNorm: "sanatci c" },
    ]);
    await db.insert(tracks).values([
      { id: trackAId, title: "Şarkı A", titleNorm: "sarki a", artistId: artistAId },
      { id: trackBId, title: "Şarkı B", titleNorm: "sarki b", artistId: artistBId },
    ]);
    await storeCover(db, { kind: "artist", refId: artistBId }, { contentType: "image/png", bytes: solidPng(2, [1, 2, 3]) });
    const people = Array.from({ length: 30 }, (_, index) => ({
      ...submission(index, index < 10 ? "tip" : index < 19 ? "fen" : "egitim", index === 29),
      id: fixedUuid("30000000", index),
    }));
    await db.insert(submissions).values(people);
    await db.insert(submissionArtists).values(people.slice(0, 10).flatMap(({ id }) => {
      const isFirst = id === firstId;
      return [
        { submissionId: id, artistId: isFirst ? artistAId : artistBId, rank: 1 },
        { submissionId: id, artistId: isFirst ? artistBId : artistAId, rank: 2 },
        { submissionId: id, artistId: artistAId, rank: 3 },
      ];
    }).concat({ submissionId: flaggedId, artistId: flaggedArtistId, rank: 1 }));
    await db.insert(submissionTracks).values(people.slice(0, 10).flatMap(({ id }) => [
      { submissionId: id, trackId: id === firstId ? trackAId : trackBId, rank: 1 },
      { submissionId: id, trackId: id === firstId ? trackBId : trackAId, rank: 2 },
    ]));
  });

  it("counts each listener once and breaks ties by first-place votes", async () => {
    const campus = await computeCampusStats(db, reveal);
    const [cover] = await db.select({ id: coverImages.id }).from(coverImages).where(eq(coverImages.refId, artistBId));
    expect(campus.participants).toBe(29);
    expect(campus.totalMinutes).toBe(464_000);
    expect(campus.avgMinutes).toBe(16_000);
    expect(campus.topArtists).toMatchObject([
      { rank: 1, name: "Sanatçı B", listeners: 10, firstPlaceCount: 9, topListShare: 10 / 29 },
      { rank: 2, name: "Sanatçı A", listeners: 10, firstPlaceCount: 1, topListShare: 10 / 29 },
    ]);
    expect(campus.topTracks.map(({ title }) => title)).toEqual(["Şarkı B", "Şarkı A"]);
    // Fen 9 kişiyle fakülte eşiğinin (5) üstünde; ortalama dakikaya göre azalan.
    expect(campus.faculties.map(({ id }) => id)).toEqual(["tip", "fen", "egitim"]);
    expect(campus.faculties[0]).toMatchObject({
      avgMinutes: 25_500, topArtist: "Sanatçı B",
      // Spotify kaynak adresi değil, kendi sunucumuzdaki kapak yolu.
      topArtistImageUrl: `/kapak/${cover.id}`,
    });
    expect(campus.topArtists[0].imageUrl).toBe(`/kapak/${cover.id}`);
    expect(campus.topArtists[1].imageUrl).toBeUndefined();
    expect(JSON.stringify(campus)).not.toContain("scdn");
    expect(campus.genres).toEqual([]);
    expect(campus.nicheArtists).toEqual([]);
  });

  it("returns only the participant count one millisecond before reveal", async () => {
    expect(await computeCampusStats(db, beforeReveal)).toMatchObject({
      participants: 29, totalMinutes: 0, avgMinutes: 0,
      topArtists: [], topTracks: [], genres: [], faculties: [], nicheArtists: [],
    });
    expect((await computeCampusStats(db, reveal)).topArtists).toHaveLength(2);
  });

  it("shows genres at 30 nonempty unflagged submissions", async () => {
    const [{ id: blankId }] = await db.insert(submissions)
      .values({ ...submission(30, "tip"), topGenre: " \t " }).returning();
    const [{ id: rockId }] = await db.insert(submissions)
      .values({ ...submission(31, "tip"), topGenre: "Rock ", minutes: 1, createdAt: new Date(reveal.getTime() + 1) })
      .returning();
    try {
      expect((await computeCampusStats(db, reveal)).genres).toEqual([]);
      await db.update(submissions).set({ createdAt }).where(eq(submissions.id, rockId));
      expect((await computeCampusStats(db, reveal)).genres).toEqual([
        { name: "Pop", share: 20 / 30 },
        { name: "Rock", share: 10 / 30 },
      ]);
    } finally {
      await db.delete(submissions).where(inArray(submissions.id, [blankId, rockId]));
    }
  });

  it("gives personal percentiles before reveal and the campus rank at reveal", async () => {
    const personal = await computePersonalStats(db, firstId, beforeReveal);
    expect(personal).toMatchObject({
      source: "live", facultyId: "tip", minutes: 30_000, topGenre: "Pop",
      listenerTopPercent: 4, tasteDistinctTopPercent: 10, campusPending: true,
      topArtist: { name: "Sanatçı A", campusRank: null },
      topTracks: [{ title: "Şarkı A" }, { title: "Şarkı B" }],
    });
    expect(await computePersonalStats(db, firstId, reveal)).toMatchObject({
      campusPending: false, topArtist: { name: "Sanatçı A", campusRank: 2 },
    });
  });

  it("keeps flagged personal cards while excluding them from cohort calculations", async () => {
    const [person] = await db.select().from(submissions).where(eq(submissions.id, flaggedId));
    expect(person.flagged).toBe(true);
    expect(await computePersonalStats(db, flaggedId, reveal)).toMatchObject({
      minutes: 400_000, topArtist: { name: "Sanatçı C", campusRank: null },
    });
  });

  it("groups genre variants case-insensitively in Turkish and picks the most frequent spelling", async () => {
    const spellings = [
      ...Array.from({ length: 22 }, () => "pop"),
      ...Array.from({ length: 2 }, () => "  POP  "),
      ...Array.from({ length: 5 }, () => "İndie"),
      ...Array.from({ length: 3 }, () => "indie"),
      ...Array.from({ length: 2 }, () => "İNDİE"),
      ...Array.from({ length: 4 }, () => "Türkçe   Rap"),
      ...Array.from({ length: 2 }, () => "türkçe rap"),
    ];
    const inserted = await db.insert(submissions).values(
      spellings.map((topGenre, index) => ({
        ...submission(100 + index, "fen"),
        minutes: 1000,
        topGenre,
      })),
    ).returning({ id: submissions.id });
    try {
      // populated campus has 29 unflagged submissions (20 "Pop", 9 "Rock") + 40 inserted = 69 total with genre:
      // pop/Pop/POP: 20 + 22 + 2 = 44 ("pop" = 22 vs "Pop" = 20 vs "POP" = 2 -> "pop" wins)
      // indie: 5 + 3 + 2 = 10 ("İndie" = 5 wins)
      // rock: 9
      // türkçe rap: 4 + 2 = 6 ("Türkçe Rap" = 4 wins)
      expect((await computeCampusStats(db, reveal)).genres).toEqual([
        { name: "pop", share: 44 / 69 },
        { name: "Diğer", share: 15 / 69 },
        { name: "İndie", share: 10 / 69 },
      ]);
    } finally {
      await db.delete(submissions).where(inArray(submissions.id, inserted.map(({ id }) => id)));
    }
  });

  it("drops a combined group under 10 and divides by the published total", async () => {
    const [extra] = await db.insert(submissions).values({
      ...submission(190, "fen"), minutes: 1000, topGenre: "Pop",
    }).returning({ id: submissions.id });
    try {
      // 30 genre submissions, 21 Pop and 9 Rock.
      expect((await computeCampusStats(db, reveal)).genres).toEqual([{ name: "Pop", share: 1 }]);
      await db.update(submissions).set({ topGenre: "DİĞER" }).where(eq(submissions.id, extra.id));
      expect((await computeCampusStats(db, reveal)).genres).toEqual([
        { name: "Pop", share: 20 / 30 },
        { name: "Diğer", share: 10 / 30 },
      ]);
    } finally {
      await db.delete(submissions).where(eq(submissions.id, extra.id));
    }
  });

  it("breaks exact listener and first-place ties deterministically by fixed UUID", async () => {
    const tieEarlyId = fixedUuid("00000001", 1);
    const tieLateId = fixedUuid("00000002", 2);
    const subIds = [fixedUuid("31000000", 1), fixedUuid("31000000", 2)];
    await db.insert(artists).values([
      { id: tieLateId, name: "Tie Late", nameNorm: "tie late" },
      { id: tieEarlyId, name: "Tie Early", nameNorm: "tie early" },
    ]);
    await db.insert(submissions).values(
      subIds.map((id, index) => ({ ...submission(200 + index, "fen"), id, minutes: 1000 })),
    );
    await db.insert(submissionArtists).values([
      { submissionId: subIds[0], artistId: tieLateId, rank: 1 },
      { submissionId: subIds[1], artistId: tieEarlyId, rank: 1 },
    ]);
    try {
      const campus = await computeCampusStats(db, reveal);
      const earlyIdx = campus.topArtists.findIndex(({ name }) => name === "Tie Early");
      const lateIdx = campus.topArtists.findIndex(({ name }) => name === "Tie Late");
      expect(earlyIdx).toBeGreaterThanOrEqual(0);
      expect(lateIdx).toBe(earlyIdx + 1);
    } finally {
      await db.delete(submissions).where(inArray(submissions.id, subIds));
      await db.delete(artists).where(inArray(artists.id, [tieEarlyId, tieLateId]));
    }
  });

  it("excludes flagged-only and 3-listener artists from nicheArtists", async () => {
    const nicheOneId = fixedUuid("11000000", 1);
    const nicheTwoId = fixedUuid("11000000", 2);
    const threeId = fixedUuid("11000000", 3);
    const flaggedOnlyId = fixedUuid("11000000", 4);
    const extraSubs = [
      { ...submission(210, "fen"), id: fixedUuid("32000000", 1), minutes: 1000 },
      { ...submission(211, "fen"), id: fixedUuid("32000000", 2), minutes: 1000 },
      { ...submission(212, "fen"), id: fixedUuid("32000000", 3), minutes: 1000 },
      { ...submission(213, "fen", true), id: fixedUuid("32000000", 4) },
    ];
    await db.insert(artists).values([
      { id: nicheOneId, name: "Niche One", nameNorm: "niche one" },
      { id: nicheTwoId, name: "Niche Two", nameNorm: "niche two" },
      { id: threeId, name: "Three Listeners", nameNorm: "three listeners" },
      { id: flaggedOnlyId, name: "Flagged Only Niche", nameNorm: "flagged only niche" },
    ]);
    await db.insert(submissions).values(extraSubs);
    await db.insert(submissionArtists).values([
      { submissionId: extraSubs[0].id, artistId: nicheOneId, rank: 1 },
      { submissionId: extraSubs[3].id, artistId: nicheOneId, rank: 2 },
      { submissionId: extraSubs[0].id, artistId: nicheTwoId, rank: 2 },
      { submissionId: extraSubs[1].id, artistId: nicheTwoId, rank: 1 },
      { submissionId: extraSubs[0].id, artistId: threeId, rank: 3 },
      { submissionId: extraSubs[1].id, artistId: threeId, rank: 2 },
      { submissionId: extraSubs[2].id, artistId: threeId, rank: 1 },
      { submissionId: extraSubs[3].id, artistId: flaggedOnlyId, rank: 1 },
    ]);
    try {
      const campus = await computeCampusStats(db, reveal);
      const byName = new Map(campus.nicheArtists.map((artist) => [artist.name, artist.listeners]));
      expect(byName.get("Niche One")).toBe(1);
      expect(byName.get("Niche Two")).toBe(2);
      expect(byName.has("Three Listeners")).toBe(false);
      expect(byName.has("Flagged Only Niche")).toBe(false);
    } finally {
      await db.delete(submissions).where(inArray(submissions.id, extraSubs.map(({ id }) => id)));
      await db.delete(artists).where(inArray(artists.id, [nicheOneId, nicheTwoId, threeId, flaggedOnlyId]));
    }
  });

  it("returns campusRank: null post-reveal when personal top artist ranks 11th", async () => {
    const extraArtists = Array.from({ length: 9 }, (_, i) => ({
      id: fixedUuid("12000000", i + 1),
      name: `Top Extra ${i + 1}`,
      nameNorm: `top extra ${i + 1}`,
    }));
    const extraSubs = Array.from({ length: 10 }, (_, i) => ({
      ...submission(220 + i, "fen"),
      id: fixedUuid("33000000", i + 1),
      minutes: 1000,
    }));
    await db.insert(artists).values(extraArtists);
    await db.insert(submissions).values(extraSubs);
    // extraArtists[0..7] each get 4 listeners (ranks 3..10), while extraArtists[8] gets 2 listeners (rank 11).
    const artistAssignments = [
      ...extraSubs.slice(0, 4).flatMap((sub) =>
        extraArtists.slice(0, 4).map((artist, rankIndex) => ({
          submissionId: sub.id, artistId: artist.id, rank: rankIndex + 1,
        }))),
      ...extraSubs.slice(4, 8).flatMap((sub) =>
        extraArtists.slice(4, 8).map((artist, rankIndex) => ({
          submissionId: sub.id, artistId: artist.id, rank: rankIndex + 1,
        }))),
      { submissionId: extraSubs[8].id, artistId: extraArtists[8].id, rank: 1 },
      { submissionId: extraSubs[9].id, artistId: extraArtists[8].id, rank: 2 },
    ];
    await db.insert(submissionArtists).values(artistAssignments);
    try {
      const campus = await computeCampusStats(db, reveal);
      expect(campus.topArtists).toHaveLength(10);
      expect(campus.topArtists.some(({ name }) => name === "Top Extra 9")).toBe(false);
      expect(await computePersonalStats(db, extraSubs[8].id, reveal)).toMatchObject({
        campusPending: false,
        topArtist: { name: "Top Extra 9", campusRank: null },
      });
    } finally {
      await db.delete(submissions).where(inArray(submissions.id, extraSubs.map(({ id }) => id)));
      await db.delete(artists).where(inArray(artists.id, extraArtists.map(({ id }) => id)));
    }
  });

  it("handles a submission with 0 tracks", async () => {
    const zeroTrackSubId = fixedUuid("34000000", 1);
    await db.insert(submissions).values({
      ...submission(240, "egitim"),
      id: zeroTrackSubId,
      minutes: 12_000,
    });
    await db.insert(submissionArtists).values({
      submissionId: zeroTrackSubId,
      artistId: artistBId,
      rank: 1,
    });
    try {
      const personal = await computePersonalStats(db, zeroTrackSubId, reveal);
      expect(personal).toMatchObject({
        source: "live",
        facultyId: "egitim",
        minutes: 12_000,
        topArtist: { name: "Sanatçı B", campusRank: 1 },
        topArtists: [{ name: "Sanatçı B" }],
        topTracks: [],
      });
      const campus = await computeCampusStats(db, reveal);
      expect(campus.participants).toBe(30);
      expect(campus.topArtists[0]).toMatchObject({ name: "Sanatçı B", listeners: 11, firstPlaceCount: 10 });
    } finally {
      await db.delete(submissions).where(eq(submissions.id, zeroTrackSubId));
    }
  });

  it("ignores flagged submissions when computing an eligible faculty's topArtist", async () => {
    const flaggedTipArtistId = fixedUuid("13000000", 1);
    const flaggedTipSubs = Array.from({ length: 12 }, (_, i) => ({
      ...submission(250 + i, "tip", true),
      id: fixedUuid("35000000", i + 1),
    }));
    await db.insert(artists).values({
      id: flaggedTipArtistId,
      name: "Flagged Tip Artist",
      nameNorm: "flagged tip artist",
    });
    await db.insert(submissions).values(flaggedTipSubs);
    await db.insert(submissionArtists).values(
      flaggedTipSubs.map(({ id }) => ({ submissionId: id, artistId: flaggedTipArtistId, rank: 1 })),
    );
    try {
      const campus = await computeCampusStats(db, reveal);
      const tipFaculty = campus.faculties.find(({ id }) => id === "tip");
      expect(tipFaculty).toMatchObject({
        id: "tip",
        avgMinutes: 25_500,
        topArtist: "Sanatçı B",
      });
    } finally {
      await db.delete(submissions).where(inArray(submissions.id, flaggedTipSubs.map(({ id }) => id)));
      await db.delete(artists).where(eq(artists.id, flaggedTipArtistId));
    }
  });
});

describe("department stats", () => {
  const leaderId = fixedUuid("40000000", 1);
  const runnerUpId = fixedUuid("40000000", 2);
  let row = 0;
  /** `count` gönderim; her birinde sanatçılar verilen sırayla (1. sıra ilk öğe). */
  function members(departmentId: string | null, facultyId: string, count: number, minutes: number, artistIds: string[], flagged = false) {
    return Array.from({ length: count }, () => {
      row += 1;
      return {
        submission: { ...submission(500 + row, facultyId, flagged), id: fixedUuid("41000000", row), departmentId, minutes },
        artistIds,
      };
    });
  }

  beforeAll(async () => {
    await clearStatsFixtures(db);
    await db.insert(artists).values([
      { id: leaderId, name: "Bölüm Lideri", nameNorm: "bolum lideri" },
      { id: runnerUpId, name: "Bölüm İkincisi", nameNorm: "bolum ikincisi" },
    ]);
    const people = [
      // 12 kişi, ort. 20 000 dk; lider sanatçı açık ara.
      ...members("bilgisayar-muhendisligi", "muhendislik-mimarlik", 12, 20_000, [leaderId]),
      // 10 kişi, ort. 30 000 dk; iki sanatçı eşit dinleyici, 1. sıra oyu bağı çözer.
      ...members("makine-muhendisligi", "muhendislik-mimarlik", 7, 30_000, [runnerUpId, leaderId]),
      ...members("makine-muhendisligi", "muhendislik-mimarlik", 3, 30_000, [leaderId, runnerUpId]),
      // İşaretli gönderim ne sayıya ne ortalamaya girer.
      ...members("makine-muhendisligi", "muhendislik-mimarlik", 1, 500_000, [leaderId], true),
      // Eşiği geçse de "Diğer bölüm" hikâyede gösterilmez.
      ...members("muhendislik-mimarlik-diger", "muhendislik-mimarlik", 10, 50_000, [leaderId]),
      // Tam eşikte (5 kişi) bölüm yayımlanır; 4 kişilik bölüm gizli.
      ...members("kimya", "fen", 5, 60_000, [leaderId]),
      ...members("fizik", "fen", 4, 65_000, [leaderId]),
      // Bölüm alanından önceki gönderimler bölüm istatistiğine girmez.
      ...members(null, "fen", 10, 70_000, [leaderId]),
    ];
    await db.insert(submissions).values(people.map(({ submission: value }) => value));
    await db.insert(submissionArtists).values(people.flatMap(({ submission: value, artistIds }) =>
      artistIds.map((artistId, index) => ({ submissionId: value.id, artistId, rank: index + 1 }))));
  });

  afterAll(async () => {
    await clearStatsFixtures(db);
  });

  it("publishes departments at the organisation minimum (5), hides catch-all rows and picks the leader by rank", async () => {
    const campus = await computeCampusStats(db, reveal);
    expect(campus.departments).toEqual([
      {
        id: "kimya", name: "Kimya", shortName: "Kimya",
        facultyShortName: "Fen", avgMinutes: 60_000,
        topArtist: "Bölüm Lideri", topArtistImageUrl: undefined,
      },
      {
        id: "makine-muhendisligi", name: "Makine Mühendisliği", shortName: "Makine Müh.",
        facultyShortName: "Mühendislik", avgMinutes: 30_000,
        topArtist: "Bölüm İkincisi", topArtistImageUrl: undefined,
      },
      {
        id: "bilgisayar-muhendisligi", name: "Bilgisayar Mühendisliği", shortName: "Bilgisayar Müh.",
        facultyShortName: "Mühendislik", avgMinutes: 20_000,
        topArtist: "Bölüm Lideri", topArtistImageUrl: undefined,
      },
    ]);
    // Fakülte istatistiği bölümsüz eski satırları saymaya devam eder.
    expect(campus.faculties.map(({ id }) => id).sort()).toEqual(["fen", "muhendislik-mimarlik"]);
    // Fakülte ve bölüm katılımcı sayıları fark saldırısına malzeme olmasın diye istemciye gitmez.
    for (const group of [...campus.faculties, ...campus.departments]) expect(group).not.toHaveProperty("participants");
  });

  it("keeps departments behind the reveal gate", async () => {
    expect((await computeCampusStats(db, beforeReveal)).departments).toEqual([]);
  });
});

describe("department complementary suppression", () => {
  let row = 0;
  function people(departmentId: string | null, facultyId: string, count: number, minutes: number) {
    return Array.from({ length: count }, () => {
      row += 1;
      return { ...submission(900 + row, facultyId), id: fixedUuid("42000000", row), departmentId, minutes };
    });
  }
  async function campusDepartmentsFor(rows: ReturnType<typeof people>) {
    await clearStatsFixtures(db);
    await db.insert(submissions).values(rows);
    return (await computeCampusStats(db, reveal)).departments.map(({ id }) => id);
  }

  afterAll(async () => {
    await clearStatsFixtures(db);
  });

  it("hides a department whose faculty residual would expose a single person", async () => {
    // Fakülte 13 kişi, bölüm 12 kişi: fark tek "Diğer" kişinin dakikasını verirdi.
    expect(await campusDepartmentsFor([...people("tip", "tip", 12, 30_000), ...people("tip-diger", "tip", 1, 90_000)]))
      .not.toContain("tip");
  });

  it("hides a department when legacy rows without a department form a small residual", async () => {
    expect(await campusDepartmentsFor([...people("tip", "tip", 12, 30_000), ...people(null, "tip", 2, 90_000)]))
      .not.toContain("tip");
  });

  it("publishes the department when the whole faculty chose it", async () => {
    expect(await campusDepartmentsFor(people("tip", "tip", 12, 30_000))).toEqual(["tip"]);
  });

  it("also hides the smallest visible department next to a below-threshold one", async () => {
    // 15 + 12 görünür, 4 kişi eşik altı → artık 4; en küçük görünür (makine, 12) da gizlenir.
    const departments = await campusDepartmentsFor([
      ...people("bilgisayar-muhendisligi", "muhendislik-mimarlik", 15, 20_000),
      ...people("makine-muhendisligi", "muhendislik-mimarlik", 12, 30_000),
      ...people("endustri-muhendisligi", "muhendislik-mimarlik", 4, 40_000),
    ]);
    expect(departments).toEqual(["bilgisayar-muhendisligi"]);
  });

  it("keeps a department when the residual is exactly the organisation minimum, hides it one below", async () => {
    expect(await campusDepartmentsFor([...people("tip", "tip", 12, 30_000), ...people("tip-diger", "tip", 5, 90_000)]))
      .toEqual(["tip"]);
    expect(await campusDepartmentsFor([...people("tip", "tip", 12, 30_000), ...people("tip-diger", "tip", 4, 90_000)]))
      .toEqual([]);
  });

  it("publishes a 5-person faculty and a 5-person department but hides a 4-person faculty", async () => {
    await clearStatsFixtures(db);
    await db.insert(submissions).values([
      ...people("bilgisayar-muhendisligi", "muhendislik-mimarlik", 12, 20_000),
      ...people("tip", "tip", 5, 40_000),
      ...people("hemsirelik", "saglik-bilimleri", 4, 50_000),
    ]);
    const campus = await computeCampusStats(db, reveal);
    expect(campus.participants).toBe(21);
    expect(campus.faculties.map(({ id }) => id)).toEqual(["tip", "muhendislik-mimarlik"]);
    expect(campus.departments.map(({ id }) => id)).toEqual(["tip", "bilgisayar-muhendisligi"]);
  });

  it("keeps every department when the residual reaches the group minimum", async () => {
    const departments = await campusDepartmentsFor([
      ...people("bilgisayar-muhendisligi", "muhendislik-mimarlik", 15, 20_000),
      ...people("makine-muhendisligi", "muhendislik-mimarlik", 12, 30_000),
      ...people("endustri-muhendisligi", "muhendislik-mimarlik", 4, 40_000),
      ...people("muhendislik-mimarlik-diger", "muhendislik-mimarlik", 6, 40_000),
    ]);
    expect(departments).toEqual(["makine-muhendisligi", "bilgisayar-muhendisligi"]);
  });
});

afterAll(async () => {
  await close();
});
