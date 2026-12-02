import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockCoverFetcher, solidPng, type CoverFetcher } from "../../src/server/covers";
import { sha256 } from "../../src/server/crypto";
import {
  PREVIEW_COVER_TTL_MS, findPreviewCoverPaths, previewCoverResponse, runPreviewCoverJob, storePreviewCover,
} from "../../src/server/preview-covers";
import { cleanupExpiredData } from "../../src/server/retention";
import { coverPreviews, events } from "../../src/server/schema";
import { connectTestDb } from "./database";
import { BASE_NOW, resetUploadTables, stubUploadEnv } from "./upload-fixtures";

const { db, close } = connectTestDb();

beforeEach(async () => {
  stubUploadEnv();
  await resetUploadTables(db);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
afterAll(() => close());

const PREVIEW_PATH = /^\/kapak\/onizleme\/([0-9a-f-]{36})$/;
const image = { contentType: "image/png" as const, bytes: solidPng(4, [10, 20, 30]) };
const key = { kind: "artist" as const, spotifyId: "spotify-artist-1" };
const later = (ms: number) => new Date(BASE_NOW.getTime() + ms);

async function storedPath(at: Date = BASE_NOW): Promise<string> {
  const path = (await findPreviewCoverPaths(db, [key], at)).get("artist:spotify-artist-1");
  if (!path) throw new Error("önizleme kapağı yok");
  return path;
}

function idOf(path: string): string {
  const match = PREVIEW_PATH.exec(path);
  if (!match) throw new Error(`beklenmeyen yol: ${path}`);
  return match[1];
}

describe("/kapak/onizleme/[id] route", () => {
  it("serves cached bytes with an ETag, 304 on revalidation and caching bounded by the TTL", async () => {
    await storePreviewCover(db, key, image, BASE_NOW);
    const id = idOf(await storedPath());

    const response = await previewCoverResponse(() => db, id, null, BASE_NOW);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe(`public, max-age=${PREVIEW_COVER_TTL_MS / 1000}, immutable`);
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    const etag = response.headers.get("etag");
    expect(etag).toBe(`"${sha256(image.bytes).toString("base64url")}"`);
    expect(Buffer.from(await response.arrayBuffer()).equals(image.bytes)).toBe(true);

    const revalidated = await previewCoverResponse(() => db, id, etag, BASE_NOW);
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe("");
  });

  it("returns 404 for expired, unknown or malformed ids and 503 without details on database errors", async () => {
    await storePreviewCover(db, key, image, BASE_NOW);
    const id = idOf(await storedPath());
    expect((await previewCoverResponse(() => db, id, null, later(PREVIEW_COVER_TTL_MS))).status).toBe(404);
    expect((await previewCoverResponse(() => db, "00000000-0000-4000-8000-000000000000", null, BASE_NOW)).status).toBe(404);
    for (const bad of ["spotify-artist-1", "https%3A%2F%2Fi.scdn.co%2Fimage%2Fab", "../admin", ""]) {
      expect((await previewCoverResponse(() => db, bad, null, BASE_NOW)).status, bad).toBe(404);
    }
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = await previewCoverResponse(() => { throw new Error("db down postgres://secret"); }, id, null, BASE_NOW);
    expect(broken.status).toBe(503);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret");
  });
});

describe("preview cover cache", () => {
  it("keeps a live entry untouched and refreshes an expired one under a new id", async () => {
    await storePreviewCover(db, key, image, BASE_NOW);
    const first = await storedPath();
    await storePreviewCover(db, key, { contentType: "image/png", bytes: solidPng(4, [1, 1, 1]) }, later(60_000));
    expect(await storedPath()).toBe(first);

    const refreshedAt = later(PREVIEW_COVER_TTL_MS + 1);
    expect(await findPreviewCoverPaths(db, [key], refreshedAt)).toEqual(new Map());
    await storePreviewCover(db, key, { contentType: "image/png", bytes: solidPng(4, [2, 2, 2]) }, refreshedAt);
    const refreshed = await storedPath(refreshedAt);
    expect(refreshed).not.toBe(first);
    expect(await db.select().from(coverPreviews)).toHaveLength(1);
  });

  it("downloads through the shared fetcher once and records preview failures without names or URLs", async () => {
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    const target = { ...key, sourceUrl: "https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5" };
    expect(await runPreviewCoverJob(db, fetcher, target, BASE_NOW)).toBe("stored");
    expect(await runPreviewCoverJob(db, fetcher, target, BASE_NOW)).toBe("skipped");
    expect(fetcher.fetch).toHaveBeenCalledTimes(1);

    const failing: CoverFetcher = { async fetch() { return { ok: false, reason: "magic_bytes" }; } };
    expect(await runPreviewCoverJob(db, failing, { ...target, spotifyId: "other" }, BASE_NOW)).toBe("failed");
    const logged = await db.select({ type: events.type, meta: events.meta }).from(events);
    expect(logged).toEqual([{ type: "cover_fetch_fail", meta: { kind: "artist", reason: "magic_bytes", source: "preview" } }]);
  });

  it("is emptied of expired entries by the hourly retention job", async () => {
    await storePreviewCover(db, key, image, BASE_NOW);
    await storePreviewCover(db, { kind: "track", spotifyId: "spotify-track-1" }, image, later(60 * 60_000));

    await cleanupExpiredData(db, later(PREVIEW_COVER_TTL_MS - 1));
    expect(await db.select({ id: coverPreviews.id }).from(coverPreviews)).toHaveLength(2);
    await cleanupExpiredData(db, later(PREVIEW_COVER_TTL_MS));
    expect((await db.select({ kind: coverPreviews.kind }).from(coverPreviews))).toEqual([{ kind: "track" }]);
    await cleanupExpiredData(db, later(PREVIEW_COVER_TTL_MS + 60 * 60_000));
    expect(await db.select().from(coverPreviews)).toEqual([]);
  });

  it("enforces the size, type and key constraints in the database", async () => {
    const insert = (contentType: string, bytes: Buffer, spotifyId = "x") => db.execute(sql`insert into cover_previews
      (kind, spotify_id, content_type, bytes, sha256, expires_at)
      values ('artist', ${spotifyId}, ${contentType}, ${bytes}, ${sha256(bytes)}, now())`);
    await expect(insert("image/svg+xml", Buffer.from("<svg/>"))).rejects.toThrow();
    await expect(insert("image/png", Buffer.alloc(1_048_577))).rejects.toThrow();
    await expect(insert("image/png", image.bytes, "")).rejects.toThrow();
    await expect(insert("image/png", image.bytes, "x".repeat(65))).rejects.toThrow();
  });
});
