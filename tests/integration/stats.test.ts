import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { REVEAL_AT } from "../../src/config/site";
import {
  artists, events, faculties, submissions, submissionArtists, submissionTracks, tracks,
} from "../../src/server/schema";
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
    createdAt,
  };
}

describe("Postgres migration", () => {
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

describe("populated campus", () => {
  let firstId: string;
  let flaggedId: string;

  beforeAll(async () => {
    await clearStatsFixtures(db);
    const [a, b, flaggedArtist] = await db.insert(artists).values([
      { name: "Sanatçı A", nameNorm: "sanatci a" },
      { name: "Sanatçı B", nameNorm: "sanatci b", imageUrl: "https://example.com/b.jpg" },
      { name: "Sanatçı C", nameNorm: "sanatci c" },
    ]).returning();
    const [trackA, trackB] = await db.insert(tracks).values([
      { title: "Şarkı A", titleNorm: "sarki a", artistId: a.id },
      { title: "Şarkı B", titleNorm: "sarki b", artistId: b.id },
    ]).returning();
    const people = await db.insert(submissions).values(
      Array.from({ length: 30 }, (_, index) =>
        submission(index, index < 10 ? "tip" : index < 19 ? "fen" : "egitim", index === 29)),
    ).returning();
    firstId = people[0].id;
    flaggedId = people[29].id;
    await db.insert(submissionArtists).values(people.slice(0, 10).flatMap(({ id }) => {
      const isFirst = id === firstId;
      return [
        { submissionId: id, artistId: isFirst ? a.id : b.id, rank: 1 },
        { submissionId: id, artistId: isFirst ? b.id : a.id, rank: 2 },
        { submissionId: id, artistId: a.id, rank: 3 },
      ];
    }).concat({ submissionId: flaggedId, artistId: flaggedArtist.id, rank: 1 }));
    await db.insert(submissionTracks).values(people.slice(0, 10).flatMap(({ id }) => [
      { submissionId: id, trackId: id === firstId ? trackA.id : trackB.id, rank: 1 },
      { submissionId: id, trackId: id === firstId ? trackB.id : trackA.id, rank: 2 },
    ]));
  });

  it("counts each listener once and breaks ties by first-place votes", async () => {
    const campus = await computeCampusStats(db, reveal);
    expect(campus.participants).toBe(29);
    expect(campus.totalMinutes).toBe(464_000);
    expect(campus.avgMinutes).toBe(16_000);
    expect(campus.topArtists).toMatchObject([
      { rank: 1, name: "Sanatçı B", listeners: 10, firstPlaceCount: 9, topListShare: 10 / 29 },
      { rank: 2, name: "Sanatçı A", listeners: 10, firstPlaceCount: 1, topListShare: 10 / 29 },
    ]);
    expect(campus.topTracks.map(({ title }) => title)).toEqual(["Şarkı B", "Şarkı A"]);
    expect(campus.faculties.map(({ id }) => id)).toEqual(["tip", "egitim"]);
    expect(campus.faculties[0]).toMatchObject({
      participants: 10, avgMinutes: 25_500, topArtist: "Sanatçı B",
      topArtistImageUrl: "https://example.com/b.jpg",
    });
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
        { name: "İndie", share: 10 / 69 },
        { name: "Rock", share: 9 / 69 },
        { name: "Türkçe Rap", share: 6 / 69 },
      ]);
    } finally {
      await db.delete(submissions).where(inArray(submissions.id, inserted.map(({ id }) => id)));
    }
  });
});

afterAll(async () => {
  await close();
});
