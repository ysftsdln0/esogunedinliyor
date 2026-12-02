import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COVER_CONCURRENCY, backfillCovers, coverResponse, createCoverQueue, fetchAndStoreCovers, findMissingCovers,
  mockCoverFetcher, pruneUnreferencedCovers, sniffImageType, solidPng, storeCover, syncSubmissionCovers,
  type CoverFetcher,
} from "../../src/server/covers";
import { sha256 } from "../../src/server/crypto";
import { cleanupExpiredData } from "../../src/server/retention";
import {
  artists, coverImages, events, submissionArtists, submissions, submissionTracks, tracks,
} from "../../src/server/schema";
import { computePersonalStats } from "../../src/server/stats";
import { lockSubmissions } from "../../src/server/submit-lock";
import { submitWrappedCore } from "../../src/server/upload";
import { connectTestDb } from "./database";
import { BASE_NOW, resetUploadTables, stubUploadEnv, submitContext, submitInput } from "./upload-fixtures";

const { db, close } = connectTestDb();

beforeEach(async () => {
  stubUploadEnv();
  await resetUploadTables(db);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => close());

const failingFetcher: CoverFetcher = { async fetch() { return { ok: false, reason: "http_status" }; } };

async function submit(context: Parameters<typeof submitContext>[1] = {}, seed = 0) {
  const outcome = await submitWrappedCore(submitContext(db, context), submitInput({}, seed));
  if (!outcome.result.ok) throw new Error(`submit failed: ${JSON.stringify(outcome.result)}`);
  return outcome.result.data;
}

function requestCover(path: string, headers: Record<string, string> = {}) {
  const id = decodeURIComponent(path.split("/").pop() ?? "");
  return coverResponse(() => db, id, headers["If-None-Match"] ?? null);
}

describe("cover pipeline on submit", () => {
  it("downloads covers after the commit and serves them from /kapak/<id> only", async () => {
    const { personal } = await submit();
    const rows = await db.select({ kind: coverImages.kind, contentType: coverImages.contentType, bytes: coverImages.bytes, sha: coverImages.sha256 })
      .from(coverImages);
    // 5 sanatçı + 2 şarkı; şarkı sanatçıları zaten listede.
    expect(rows.filter(({ kind }) => kind === "artist")).toHaveLength(5);
    expect(rows.filter(({ kind }) => kind === "track")).toHaveLength(2);
    for (const row of rows) {
      expect(row.contentType).toBe("image/png");
      expect(sniffImageType(row.bytes)).toBe("image/png");
      expect(row.sha.equals(sha256(row.bytes))).toBe(true);
    }

    const paths = [...(personal?.topArtists ?? []), ...(personal?.topTracks ?? [])].map(({ imageUrl }) => imageUrl);
    expect(paths).toHaveLength(7);
    for (const path of paths) expect(path).toMatch(/^\/kapak\/[0-9a-f-]{36}$/);
    // Spotify kaynak adresi istemciye giden veride hiç yer almaz.
    expect(JSON.stringify(personal)).not.toContain("scdn");
  });

  it("keeps the submission and records an event when a download fails", async () => {
    const { personal } = await submit({ covers: failingFetcher });
    expect(await db.select().from(coverImages)).toEqual([]);
    expect(personal?.topArtists.every(({ imageUrl }) => imageUrl === undefined)).toBe(true);
    expect(await db.select({ id: submissions.id }).from(submissions)).toHaveLength(1);
    const failures = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "cover_fetch_fail"));
    expect(failures).toHaveLength(7);
    expect(failures[0].meta).toEqual({ kind: expect.stringMatching(/^(artist|track)$/), reason: "http_status" });
    expect(JSON.stringify(failures)).not.toMatch(/scdn|Sezen|Tarkan/);
  });

  it("waits only a bounded time and finishes slow downloads after the response", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slowFetcher: CoverFetcher = { async fetch(url) { await gate; return mockCoverFetcher.fetch(url); } };
    const deferred: Promise<unknown>[] = [];

    const started = performance.now();
    const { personal, cardPath } = await submit({
      covers: slowFetcher, coverWaitBudgetMs: 50, waitUntil: (work) => { deferred.push(work); },
    });
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(cardPath).toMatch(/^\/sen\//);
    expect(personal?.topArtists[0].imageUrl).toBeUndefined();
    expect(deferred).toHaveLength(1);

    release();
    await Promise.all(deferred);
    expect(await db.select().from(coverImages)).toHaveLength(7);
    const [submission] = await db.select({ id: submissions.id }).from(submissions);
    const later = await computePersonalStats(db, submission.id, BASE_NOW);
    expect(later?.topArtists[0].imageUrl).toMatch(/^\/kapak\//);
  });

  it("reuses stored covers instead of downloading again", async () => {
    await submit();
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    await submit({ covers: fetcher, ip: "198.51.100.8" }, 1);
    expect(fetcher.fetch).not.toHaveBeenCalled();
  });
});

/** İndirmeleri `release()` çağrılana kadar bekleten, eşzamanlılığı ve çağrıları sayan sahte indirici. */
function instrumentedFetcher(options: { delayMs?: number; gated?: boolean } = {}) {
  let release = () => {};
  const gate = options.gated ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve();
  const stats = { active: 0, peak: 0, calls: new Map<string, number>() };
  const fetcher: CoverFetcher = {
    async fetch(url) {
      stats.calls.set(url, (stats.calls.get(url) ?? 0) + 1);
      stats.active += 1;
      stats.peak = Math.max(stats.peak, stats.active);
      try {
        await gate;
        if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
        return await mockCoverFetcher.fetch(url);
      } finally {
        stats.active -= 1;
      }
    },
  };
  const totalCalls = () => [...stats.calls.values()].reduce((sum, count) => sum + count, 0);
  return { fetcher, stats, release: () => release(), totalCalls };
}

describe("process-wide cover queue", () => {
  it("never exceeds the global download cap under 50 parallel submits", async () => {
    const { fetcher, stats, totalCalls } = instrumentedFetcher({ delayMs: 5 });
    const coverQueue = createCoverQueue();
    const deferred: Promise<unknown>[] = [];
    const outcomes = await Promise.all(Array.from({ length: 50 }, (_, seed) => submitWrappedCore(
      submitContext(db, { covers: fetcher, coverQueue, coverWaitBudgetMs: 10, waitUntil: (work) => { deferred.push(work); } }),
      // Benzer adlar kanonik eşleşmede (pg_trgm ≥ 0,85) birleşmesin diye birbirine benzemeyen adlar.
      submitInput({ topArtists: [1, 2, 3, 4, 5].map((rank) => sha256(`${seed}:${rank}`).toString("hex").slice(0, 16)), topTracks: [] }, seed),
    )));
    expect(outcomes.every(({ result }) => result.ok)).toBe(true);
    await Promise.all(deferred);

    expect(stats.peak).toBeGreaterThan(1);
    expect(stats.peak).toBeLessThanOrEqual(COVER_CONCURRENCY);
    expect(totalCalls()).toBe(250);
    expect(await db.select({ id: coverImages.id }).from(coverImages)).toHaveLength(250);
    expect(coverQueue.activeCount).toBe(0);
    expect(coverQueue.pendingCount).toBe(0);
  });

  it("shares one download between concurrent submits of the same artist", async () => {
    const { fetcher, stats, release } = instrumentedFetcher({ gated: true });
    const coverQueue = createCoverQueue();
    const deferred: Promise<unknown>[] = [];
    const context = (ip: string) => submitContext(db, {
      covers: fetcher, coverQueue, ip, coverWaitBudgetMs: 10, waitUntil: (work) => { deferred.push(work); },
    });
    // Aynı sanatçı/şarkılar, farklı içerik (dakika): ikinci gönderim ilkinin indirmelerine katılır.
    const outcomes = await Promise.all([
      submitWrappedCore(context("198.51.100.20"), submitInput({}, 0)),
      submitWrappedCore(context("198.51.100.21"), submitInput({}, 1)),
    ]);
    expect(outcomes.every(({ result }) => result.ok)).toBe(true);
    expect(deferred).toHaveLength(2);

    release();
    await Promise.all(deferred);
    expect(stats.calls.size).toBe(7);
    expect([...stats.calls.values()].every((count) => count === 1)).toBe(true);
    expect(await db.select({ id: coverImages.id }).from(coverImages)).toHaveLength(7);
  });

  it("skips a queued cover that was stored while it waited", async () => {
    await submit({ covers: failingFetcher });
    const [submission] = await db.select({ id: submissions.id }).from(submissions);
    const artistRows = await db.select({ artistId: submissionArtists.artistId }).from(submissionArtists)
      .where(eq(submissionArtists.submissionId, submission.id));
    const targets = await findMissingCovers(db, { artistIds: artistRows.map(({ artistId }) => artistId), trackIds: [] });
    expect(targets).toHaveLength(5);

    const { fetcher, stats, release } = instrumentedFetcher({ gated: true });
    const coverQueue = createCoverQueue({ concurrency: 1 });
    const work = fetchAndStoreCovers(db, fetcher, targets, BASE_NOW, coverQueue);
    // İlk hedef indiriliyor; sıradaki ikinci hedefi başka bir yol saklıyor.
    await storeCover(db, targets[1], { contentType: "image/png", bytes: solidPng(4, [1, 2, 3]) });
    release();
    expect(await work).toEqual({ stored: 4, failed: 0 });
    expect(stats.calls.has(targets[1].sourceUrl)).toBe(false);
    expect(stats.calls.size).toBe(4);
  });

  it("drops new covers with a queue_full event when the pending queue is full", async () => {
    const { fetcher, release } = instrumentedFetcher({ gated: true });
    const coverQueue = createCoverQueue({ concurrency: 1, maxPending: 2 });
    const deferred: Promise<unknown>[] = [];
    const { cardPath } = await submit({
      covers: fetcher, coverQueue, coverWaitBudgetMs: 10, waitUntil: (work) => { deferred.push(work); },
    });
    expect(cardPath).toMatch(/^\/sen\//);

    // 7 hedef: 1 çalışıyor, 2 sırada, 4 düşürüldü.
    const dropped = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "cover_fetch_fail"));
    expect(dropped).toHaveLength(4);
    for (const { meta } of dropped) expect(meta).toEqual({ kind: expect.stringMatching(/^(artist|track)$/), reason: "queue_full" });
    expect(JSON.stringify(dropped)).not.toMatch(/scdn|Sezen|Tarkan/);

    release();
    await Promise.all(deferred);
    expect(await db.select({ id: coverImages.id }).from(coverImages)).toHaveLength(3);
    // Düşürülenleri backfill tamamlar.
    expect(await backfillCovers(db, mockCoverFetcher, BASE_NOW)).toEqual({ targets: 4, stored: 4, failed: 0 });
  });
});

describe("/kapak/[id] route", () => {
  it("serves stored bytes with immutable caching and an ETag", async () => {
    await submit();
    const [cover] = await db.select().from(coverImages).limit(1);
    const response = await requestCover(`/kapak/${cover.id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const etag = response.headers.get("etag");
    expect(etag).toBe(`"${cover.sha256.toString("base64url")}"`);
    expect(Buffer.from(await response.arrayBuffer()).equals(cover.bytes)).toBe(true);

    const revalidated = await requestCover(`/kapak/${cover.id}`, { "If-None-Match": etag ?? "" });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe("");
    expect(revalidated.headers.get("etag")).toBe(etag);
  });

  it("returns 503 without details when the database is unavailable", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = await coverResponse(() => { throw new Error("db down postgres://secret"); }, "00000000-0000-4000-8000-000000000000", null);
    expect(broken.status).toBe(503);
    expect(await broken.text()).toBe("");
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret");
    logged.mockRestore();
  });

  it("returns 404 for unknown or malformed ids without touching any URL", async () => {
    const unknown = await requestCover("/kapak/00000000-0000-4000-8000-000000000000");
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("cache-control")).toBe("no-store");
    for (const id of ["not-a-uuid", "https%3A%2F%2Fi.scdn.co%2Fimage%2Fab", "../admin", ""]) {
      expect((await requestCover(`/kapak/${id}`)).status, id).toBe(404);
    }
  });
});

describe("cover backfill and retention", () => {
  async function legacySubmission(sourceUrl: string | null) {
    const [submission] = await db.insert(submissions).values({
      tokenHash: randomBytes(32), facultyId: "fen", minutes: 100, entryMethod: "manual", ocrCorrections: 0, createdAt: BASE_NOW,
    }).returning({ id: submissions.id });
    const [artist] = await db.insert(artists).values({
      name: "Eski Sanatçı", nameNorm: `eski sanatci ${randomBytes(4).toString("hex")}`, imageUrl: sourceUrl,
    }).returning({ id: artists.id });
    const [track] = await db.insert(tracks).values({
      title: "Eski Şarkı", titleNorm: "eski sarki", artistId: artist.id, imageUrl: sourceUrl,
    }).returning({ id: tracks.id });
    await db.insert(submissionArtists).values({ submissionId: submission.id, rank: 1, artistId: artist.id });
    await db.insert(submissionTracks).values({ submissionId: submission.id, rank: 1, trackId: track.id });
    return { submissionId: submission.id, artistId: artist.id, trackId: track.id };
  }

  it("backfills existing rows once and skips rows without a source", async () => {
    const legacy = await legacySubmission("https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5");
    await legacySubmission(null);
    // Gönderime bağlı olmayan sanatçı doldurulmaz.
    await db.insert(artists).values({
      name: "Bağsız", nameNorm: "bagsiz", imageUrl: "https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f6071829300ff",
    });

    expect(await backfillCovers(db, mockCoverFetcher, BASE_NOW)).toEqual({ targets: 2, stored: 2, failed: 0 });
    const stored = await db.select({ kind: coverImages.kind, refId: coverImages.refId }).from(coverImages);
    expect(stored).toEqual(expect.arrayContaining([
      { kind: "artist", refId: legacy.artistId }, { kind: "track", refId: legacy.trackId },
    ]));
    expect(await backfillCovers(db, mockCoverFetcher, BASE_NOW)).toEqual({ targets: 0, stored: 0, failed: 0 });

    const personal = await computePersonalStats(db, legacy.submissionId, BASE_NOW);
    expect(personal?.topArtists[0].imageUrl).toMatch(/^\/kapak\//);
  });

  it("records failures during backfill and retries them on the next run", async () => {
    await legacySubmission("https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5");
    expect(await backfillCovers(db, failingFetcher, BASE_NOW)).toEqual({ targets: 2, stored: 0, failed: 2 });
    expect(await db.select().from(events).where(eq(events.type, "cover_fetch_fail"))).toHaveLength(2);
    expect(await backfillCovers(db, mockCoverFetcher, BASE_NOW)).toMatchObject({ targets: 2, stored: 2 });
  });

  it("deletes covers no submission references any more", async () => {
    const kept = await legacySubmission("https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5");
    const image = { contentType: "image/png" as const, bytes: solidPng(4, [9, 9, 9]) };
    await storeCover(db, { kind: "artist", refId: kept.artistId }, image);
    await storeCover(db, { kind: "track", refId: kept.trackId }, image);
    const [orphan] = await db.insert(artists).values({ name: "Yetim", nameNorm: "yetim" }).returning({ id: artists.id });
    await storeCover(db, { kind: "artist", refId: orphan.id }, image);
    // Sanatçı kimliği şarkı kapağı olarak sayılmaz.
    await storeCover(db, { kind: "track", refId: kept.artistId }, image);

    await cleanupExpiredData(db, BASE_NOW);
    const remaining = await db.select({ kind: coverImages.kind, refId: coverImages.refId }).from(coverImages)
      .orderBy(sql`${coverImages.kind}`);
    expect(remaining).toEqual([{ kind: "artist", refId: kept.artistId }, { kind: "track", refId: kept.trackId }]);

    // Gönderim saklama süresi dolup silinince kapakları da gider.
    await cleanupExpiredData(db, new Date(BASE_NOW.getTime() + 366 * 86_400_000));
    expect(await db.select().from(coverImages)).toEqual([]);
  });

  it("enforces the size and type constraints in the database", async () => {
    const [artist] = await db.insert(artists).values({ name: "Kısıt", nameNorm: "kisit" }).returning({ id: artists.id });
    const insert = (contentType: string, bytes: Buffer) => db.execute(sql`insert into cover_images
      (kind, ref_id, content_type, bytes, sha256) values ('artist', ${artist.id}, ${contentType}, ${bytes}, ${sha256(bytes)})`);
    await expect(insert("image/svg+xml", Buffer.from("<svg/>"))).rejects.toThrow();
    await expect(insert("image/png", Buffer.alloc(1_048_577))).rejects.toThrow();
  });
});

describe("cover pruning vs a concurrent submission", () => {
  async function advisoryWaiters(): Promise<number> {
    const rows = await db.execute<{ count: number }>(sql`select count(*)::int as count from pg_locks
      where locktype = 'advisory' and not granted`);
    return rows[0]?.count ?? 0;
  }

  async function waitFor(condition: () => Promise<boolean>): Promise<void> {
    const deadline = Date.now() + 5_000;
    while (!(await condition())) {
      if (Date.now() > deadline) throw new Error("koşul 5 sn içinde gerçekleşmedi");
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
  }

  it("keeps a stored cover that a submission commits a reference to while pruning runs", async () => {
    // Kapağı saklı ama henüz hiçbir gönderimin başvurmadığı sanatçı (ör. eski bir önizleme).
    const [artist] = await db.insert(artists).values({
      name: "Yarış", nameNorm: "yaris", spotifyId: "race-artist",
      imageUrl: "https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5",
    }).returning({ id: artists.id });
    await storeCover(db, { kind: "artist", refId: artist.id }, { contentType: "image/png", bytes: solidPng(4, [7, 7, 7]) });

    // 1) Gönderim transaction'ı kilidi alıp sırayı yazar ama henüz commit etmez.
    let commitSubmit = () => {};
    const submitGate = new Promise<void>((resolve) => { commitSubmit = resolve; });
    let rowsWritten = () => {};
    const written = new Promise<void>((resolve) => { rowsWritten = resolve; });
    const submitTx = db.transaction(async (tx) => {
      await lockSubmissions(tx);
      const [submission] = await tx.insert(submissions).values({
        tokenHash: randomBytes(32), facultyId: "muhendislik-mimarlik", minutes: 1_000, entryMethod: "manual",
      }).returning({ id: submissions.id });
      await tx.insert(submissionArtists).values({ submissionId: submission.id, rank: 1, artistId: artist.id });
      rowsWritten();
      await submitGate;
    });
    await written;

    // 2) Budama başka bir bağlantıda başlar; commit'i bekletilir.
    let pruned: number | null = null;
    let commitPrune = () => {};
    const pruneGate = new Promise<void>((resolve) => { commitPrune = resolve; });
    const pruneTx = db.transaction(async (tx) => {
      pruned = await pruneUnreferencedCovers(tx);
      await pruneGate;
    });
    // Kilitsiz kodda silme hemen yapılır (commit edilmemiş); kilitle budama beklemededir.
    await waitFor(async () => pruned !== null || await advisoryWaiters() > 0);

    // 3) Gönderim commit eder ve gönderim akışındaki gibi kapak senkronunu çalıştırır.
    commitSubmit();
    await submitTx;
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    await syncSubmissionCovers(db, fetcher, { artistIds: [artist.id], trackIds: [] }, BASE_NOW, createCoverQueue());

    // 4) Budama commit eder; gönderimin kapağı yerinde kalmalı.
    commitPrune();
    await pruneTx;
    expect(pruned).toBe(0);
    const covers = await db.select({ id: coverImages.id }).from(coverImages).where(eq(coverImages.refId, artist.id));
    expect(covers).toHaveLength(1);
  });
});
