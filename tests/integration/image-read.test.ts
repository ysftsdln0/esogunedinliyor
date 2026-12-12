import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { UPLOAD_CLOSES_AT } from "../../src/config/site";
import { WaitingSemaphore } from "../../src/server/bounded";
import {
  ImageReaderError, createMockReader, type GeminiWrappedRead, type ImageReaderFailure, type WrappedImageReader,
  type WrappedImageReaderBundle,
} from "../../src/server/gemini";
import {
  DAILY_BUDGET_SUBJECT, IMAGE_READ_CONCURRENCY, IMAGE_READ_DEADLINE_MS, IMAGE_READ_MAX_WAIT_MS, IMAGE_READ_MAX_WAITING,
  readWrappedImageCore, sniffImageType, type ImageReadContext,
} from "../../src/server/image-read";
import { IMAGE_READ_BURST, TokenBucketLimiter } from "../../src/server/memory-rate-limit";
import { rateLimitKey, rateLimitSubject } from "../../src/server/rate-limit";
import { events, rateLimits } from "../../src/server/schema";
import { ERROR_MESSAGES } from "../../src/lib/upload-contract";
import { connectTestDb } from "./database";
import { BASE_NOW, resetUploadTables, stubUploadEnv } from "./upload-fixtures";

const { db, close } = connectTestDb();
afterAll(() => close());

const IP = "198.51.100.31";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const WEBP = new Uint8Array([...Array.from("RIFF", (c) => c.charCodeAt(0)), 0, 0, 0, 0, ...Array.from("WEBP", (c) => c.charCodeAt(0))]);

/** Okunan değer olaya ya da günlüğe sızmamalı; bu adlar her iki yerde de aranır. */
const ARTIST = "Kestane Ritim";
const TRACK = "Pusula Yolu";
const GENRE = "Kumsal Pop";

const READ: GeminiWrappedRead = {
  isWrapped: true,
  cardKinds: ["summary"],
  year: 2026,
  topArtists: [{ rank: 1, name: ARTIST, legible: true }, { rank: 2, name: "Lacivert…", legible: true }],
  topTracks: [{ rank: 1, title: TRACK, titleLegible: true, artist: null, artistLegible: false }],
  minutes: { value: 41_234, legible: true },
  topGenre: { value: GENRE, legible: true },
};

function fakeReader(behavior: () => Promise<GeminiWrappedRead>, model = "gemini-3.5-flash-lite", fallback = false) {
  // Gerçek okuyucu gibi her (simüle) Gemini çağrısından önce bütçe kancası çağrılır.
  const read = vi.fn<WrappedImageReader["read"]>(async (_input, _signal, options) => {
    await options?.beforeCall?.();
    if (fallback) await options?.beforeCall?.();
    return { read: await behavior(), model, fallback };
  });
  const bundle: WrappedImageReaderBundle = { reader: { read }, model, dailyImageLimit: 1_000 };
  return { bundle, read };
}

async function dailyBudgetCount(): Promise<number> {
  const [row] = await db.select({ count: rateLimits.count }).from(rateLimits)
    .where(eq(rateLimits.key, rateLimitKey("image_read_daily", DAILY_BUDGET_SUBJECT)));
  return row?.count ?? 0;
}

/** Gerçek okuyucunun çağrı öncesi davranışını taşıyan sahte okuyucu. */
function createMockBundle() {
  const bundle: WrappedImageReaderBundle = { reader: createMockReader(), model: "mock-reader", dailyImageLimit: 10 };
  return { bundle };
}

function failingReader(reason: ImageReaderFailure) {
  return fakeReader(async () => { throw new ImageReaderError(reason, 503); });
}

let burstLimiter: TokenBucketLimiter;
let slots: WaitingSemaphore;
let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  stubUploadEnv();
  await resetUploadTables(db);
  burstLimiter = new TokenBucketLimiter(IMAGE_READ_BURST);
  slots = new WaitingSemaphore(2, 2);
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function context(reader: WrappedImageReaderBundle | null, overrides: Partial<ImageReadContext> = {}): ImageReadContext {
  return { db, now: BASE_NOW, ip: IP, reader, burstLimiter, slots, ...overrides };
}

function input(bytes: Uint8Array = JPEG, mimeType = "image/jpeg", signal = new AbortController().signal) {
  return { bytes, mimeType, signal };
}

async function eventRows() {
  return db.select({ type: events.type, meta: events.meta }).from(events);
}

/** Olaylarda ve günlükte okunan değer ya da görsel baytı olmamalı. */
async function expectNoContentLeak() {
  const stored = JSON.stringify(await eventRows());
  const logged = errorLog.mock.calls.map((call: unknown[]) => call.map(String).join(" ")).join("\n");
  for (const text of [stored, logged]) {
    expect(text).not.toContain(ARTIST);
    expect(text).not.toContain(TRACK);
    expect(text).not.toContain(GENRE);
    expect(text).not.toContain("41234");
    expect(text).not.toContain(Buffer.from(JPEG).toString("base64"));
    expect(text).not.toContain(IP);
  }
}

describe("readWrappedImageCore", () => {
  it("returns the sanitized page and records only model, fallback, duration and wrapped flag", async () => {
    const { bundle, read } = fakeReader(async () => READ, "gemini-3.5-flash-lite", true);
    const result = await readWrappedImageCore(context(bundle), input());
    expect(result).toEqual({
      ok: true,
      data: {
        page: {
          isWrapped: true, cardKinds: ["summary"], year: 2026,
          topArtists: [ARTIST, ""], topTracks: [{ title: TRACK, artist: null }],
          minutes: 41_234, topGenre: GENRE,
        },
      },
    });
    expect(read).toHaveBeenCalledTimes(1);
    const [readerInput, signal, options] = read.mock.calls[0];
    expect(readerInput).toEqual({ bytes: JPEG, mimeType: "image/jpeg" });
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(options?.deadlineAt).toBeGreaterThan(Date.now());
    const rows = await eventRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("parse_ok");
    expect(Object.keys(rows[0].meta ?? {}).sort()).toEqual(["fallback", "model", "ms", "wrapped"]);
    expect(rows[0].meta).toMatchObject({ model: "gemini-3.5-flash-lite", fallback: true, wrapped: true });
    await expectNoContentLeak();
  });

  it("accepts PNG and WebP when the declared type matches the bytes", async () => {
    const { bundle } = fakeReader(async () => READ);
    expect((await readWrappedImageCore(context(bundle), input(PNG, "image/png"))).ok).toBe(true);
    expect((await readWrappedImageCore(context(bundle), input(WEBP, "image/webp"))).ok).toBe(true);
  });

  it.each([
    ["unknown magic bytes", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), "image/jpeg"],
    ["0xFF start that is not FF D8 FF", new Uint8Array([0xff, 0x00, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]), "image/jpeg"],
    ["FF D8 without the third FF", new Uint8Array([0xff, 0xd8, 0x00, 0xe0, 0, 0x10, 0x4a, 0x46]), "image/jpeg"],
    ["type mismatch", PNG, "image/jpeg"],
    ["unsupported type", JPEG, "image/gif"],
    ["empty body", new Uint8Array(0), "image/jpeg"],
    ["too large", new Uint8Array(900 * 1024 + 1).fill(0xff), "image/jpeg"],
  ])("rejects %s as invalid_image without calling the reader", async (_name, bytes, mimeType) => {
    const { bundle, read } = fakeReader(async () => READ);
    const result = await readWrappedImageCore(context(bundle), input(bytes, mimeType));
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_image" } });
    expect(read).not.toHaveBeenCalled();
    expect(await db.select().from(rateLimits)).toEqual([]);
  });

  it("returns read_unavailable without an event when reading is not configured", async () => {
    expect(await readWrappedImageCore(context(null), input())).toMatchObject({ ok: false, error: { code: "read_unavailable" } });
    expect(await eventRows()).toEqual([]);
  });

  it("returns upload_closed without spending the Gemini budget once uploads have ended", async () => {
    const { bundle, read } = fakeReader(async () => READ);
    const result = await readWrappedImageCore({ ...context(bundle), now: new Date(UPLOAD_CLOSES_AT) }, input());
    expect(result).toMatchObject({ ok: false, error: { code: "upload_closed", message: "Yüklemeler kapandı." } });
    expect(read).not.toHaveBeenCalled();
    expect(await db.select().from(rateLimits)).toHaveLength(0);
  });

  it("returns upload_closed before reading when the KVKK controller is missing", async () => {
    vi.stubEnv("KVKK_CONTROLLER_NAME", "");
    const { bundle, read } = fakeReader(async () => READ);
    expect(await readWrappedImageCore(context(bundle), input())).toMatchObject({ ok: false, error: { code: "upload_closed" } });
    expect(read).not.toHaveBeenCalled();
  });

  it("enforces the per-IP hourly limit and records a rate_limited event", async () => {
    const { bundle, read } = fakeReader(async () => READ);
    const ctx = context(bundle, { caps: { image_read: 2 } });
    expect((await readWrappedImageCore(ctx, input())).ok).toBe(true);
    expect((await readWrappedImageCore(ctx, input())).ok).toBe(true);
    const limited = await readWrappedImageCore(ctx, input());
    expect(limited).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    expect(limited.ok ? 0 : limited.error.retryAfterSeconds).toBeGreaterThan(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect((await eventRows()).filter((row) => row.type === "rate_limited")).toEqual([
      { type: "rate_limited", meta: { bucket: "image_read" } },
    ]);
    // Başka IP etkilenmez.
    expect((await readWrappedImageCore({ ...ctx, ip: "198.51.100.32" }, input())).ok).toBe(true);
  });

  it("enforces the in-memory burst limit before touching the database", async () => {
    const { bundle } = fakeReader(async () => READ);
    const tiny = new TokenBucketLimiter({ capacity: 1, refillPerMinute: 1, maxKeys: 10 });
    const ctx = context(bundle, { burstLimiter: tiny, clock: () => 1_000 });
    expect((await readWrappedImageCore(ctx, input())).ok).toBe(true);
    expect(await readWrappedImageCore(ctx, input())).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    const [row] = await db.select({ count: rateLimits.count }).from(rateLimits)
      .where(eq(rateLimits.key, rateLimitKey("image_read", rateLimitSubject(IP))));
    expect(row?.count).toBe(1);
  });

  it("sniffs JPEG only from the full FF D8 FF signature", () => {
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toBeNull();
    expect(sniffImageType(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });

  it("uses the launch capacity limits", () => {
    expect(IMAGE_READ_CONCURRENCY).toBe(48);
    expect(IMAGE_READ_MAX_WAITING).toBe(200);
    expect(IMAGE_READ_MAX_WAIT_MS).toBe(15_000);
    expect(IMAGE_READ_DEADLINE_MS).toBe(30_000);
    expect(IMAGE_READ_BURST).toMatchObject({ capacity: 120, refillPerMinute: 120 });
  });

  it("consumes the daily budget once per real Gemini call", async () => {
    const { bundle } = fakeReader(async () => READ);
    expect((await readWrappedImageCore(context(bundle), input())).ok).toBe(true);
    expect(await dailyBudgetCount()).toBe(1);
  });

  it("consumes 2 from the daily budget when the fallback model answers", async () => {
    const { bundle } = fakeReader(async () => READ, "gemini-3.6-flash", true);
    expect((await readWrappedImageCore(context(bundle), input())).ok).toBe(true);
    expect(await dailyBudgetCount()).toBe(2);
  });

  it("consumes no daily budget for invalid images", async () => {
    const { bundle } = fakeReader(async () => READ);
    await readWrappedImageCore(context(bundle), input(PNG, "image/jpeg"));
    expect(await dailyBudgetCount()).toBe(0);
  });

  it("stops before the fallback call when it would exceed the daily budget", async () => {
    const upstream = vi.fn(async () => READ);
    const { bundle } = fakeReader(upstream, "gemini-3.6-flash", true);
    const result = await readWrappedImageCore(context({ ...bundle, dailyImageLimit: 1 }), input());
    expect(result).toMatchObject({ ok: false, error: { code: "read_unavailable" } });
    expect(upstream).not.toHaveBeenCalled();
    expect(await eventRows()).toEqual([{ type: "parse_fail", meta: { reason: "daily_budget" } }]);
  });

  it("stops at the site-wide daily budget with read_unavailable", async () => {
    const upstream = vi.fn(async () => READ);
    const { bundle } = fakeReader(upstream);
    const ctx = context({ ...bundle, dailyImageLimit: 1 });
    expect((await readWrappedImageCore(ctx, input())).ok).toBe(true);
    const over = await readWrappedImageCore({ ...ctx, ip: "198.51.100.40" }, input());
    expect(over).toMatchObject({ ok: false, error: { code: "read_unavailable" } });
    expect(upstream).toHaveBeenCalledTimes(1);
    expect((await eventRows()).filter((row) => row.type === "parse_fail")).toEqual([
      { type: "parse_fail", meta: { reason: "daily_budget" } },
    ]);
  });

  it.each([
    ["quota", "read_unavailable"],
    ["config", "read_unavailable"],
    ["upstream", "read_failed"],
    ["timeout", "read_failed"],
    ["blocked", "read_failed"],
    ["invalid_response", "read_failed"],
  ] as const)("maps reader failure %s to %s with a parse_fail event", async (reason, code) => {
    const { bundle } = failingReader(reason);
    expect(await readWrappedImageCore(context(bundle), input())).toMatchObject({ ok: false, error: { code } });
    expect(await eventRows()).toEqual([{ type: "parse_fail", meta: { reason } }]);
    await expectNoContentLeak();
  });

  it("aborts the reader at the deadline and reports a timeout", async () => {
    const { bundle } = fakeReader(() => new Promise<GeminiWrappedRead>(() => undefined));
    bundle.reader.read = vi.fn<WrappedImageReader["read"]>((_input, signal) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    const result = await readWrappedImageCore(context(bundle, { deadlineMs: 20 }), input());
    expect(result).toMatchObject({ ok: false, error: { code: "read_failed" } });
    expect(await eventRows()).toEqual([{ type: "parse_fail", meta: { reason: "timeout" } }]);
  });

  it("propagates a client abort to the reader and writes no event", async () => {
    const controller = new AbortController();
    let readerSignal: AbortSignal | undefined;
    const { bundle } = fakeReader(async () => READ);
    bundle.reader.read = vi.fn<WrappedImageReader["read"]>((_input, signal) => new Promise((_, reject) => {
      readerSignal = signal;
      signal.addEventListener("abort", () => reject(new ImageReaderError("timeout", null)), { once: true });
    }));
    const pending = readWrappedImageCore(context(bundle), input(JPEG, "image/jpeg", controller.signal));
    await vi.waitFor(() => expect(readerSignal).toBeDefined());
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, error: { code: "read_failed" } });
    expect(readerSignal?.aborted).toBe(true);
    expect(await eventRows()).toEqual([]);
  });

  it("consumes no daily budget when the client aborts while waiting for a slot", async () => {
    const { bundle, read } = fakeReader(async () => READ);
    const full = new WaitingSemaphore(1, 1);
    const release = await full.acquire(1_000);
    const controller = new AbortController();
    const pending = readWrappedImageCore(
      context(bundle, { slots: full, maxWaitMs: 5_000 }), input(JPEG, "image/jpeg", controller.signal),
    );
    await vi.waitFor(() => expect(full.waitingCount).toBe(1));
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, error: { code: "read_failed" } });
    release?.();
    expect(read).not.toHaveBeenCalled();
    expect(await dailyBudgetCount()).toBe(0);
    expect(await eventRows()).toEqual([]);
  });

  it("consumes no daily budget when the client aborted before the Gemini call", async () => {
    const { bundle } = createMockBundle();
    const result = await readWrappedImageCore(context(bundle), input(JPEG, "image/jpeg", AbortSignal.abort()));
    expect(result).toMatchObject({ ok: false, error: { code: "read_failed" } });
    expect(await dailyBudgetCount()).toBe(0);
  });

  it("returns retryable read_busy with Retry-After when no slot frees up in time, consuming no budget", async () => {
    const { bundle, read } = fakeReader(async () => READ);
    const full = new WaitingSemaphore(1, 1);
    const release = await full.acquire(1_000);
    const result = await readWrappedImageCore(context(bundle, { slots: full, maxWaitMs: 10 }), input());
    release?.();
    expect(result).toEqual({
      ok: false,
      error: { code: "read_busy", message: ERROR_MESSAGES.read_busy, retryAfterSeconds: 5 },
    });
    expect(ERROR_MESSAGES.read_busy).toBe("Şu an çok yoğun. Birkaç saniye sonra tekrar dene.");
    expect(read).not.toHaveBeenCalled();
    expect(await dailyBudgetCount()).toBe(0);
    expect(await eventRows()).toEqual([{ type: "parse_fail", meta: { reason: "busy" } }]);
  });

  it("returns read_busy immediately when the waiting queue is full", async () => {
    const { bundle } = fakeReader(async () => READ);
    const full = new WaitingSemaphore(1, 0);
    const release = await full.acquire(1_000);
    const result = await readWrappedImageCore(context(bundle, { slots: full, maxWaitMs: 5_000 }), input());
    release?.();
    expect(result).toMatchObject({ ok: false, error: { code: "read_busy", retryAfterSeconds: 5 } });
  });

  describe("concurrency slot release", () => {
    // Tek yuva, bekleme kuyruğu yok: yuva bırakılmazsa sonraki okuma hemen read_busy döner.
    let single: WaitingSemaphore;
    beforeEach(() => {
      single = new WaitingSemaphore(1, 0);
    });

    async function expectSlotFree() {
      expect(single.activeCount).toBe(0);
      const { bundle } = fakeReader(async () => READ);
      const next = await readWrappedImageCore(context(bundle, { slots: single, maxWaitMs: 5_000 }), input());
      expect(next).toMatchObject({ ok: true });
      expect(single.activeCount).toBe(0);
    }

    it("frees the slot after the client aborts mid-read", async () => {
      const controller = new AbortController();
      const { bundle } = fakeReader(async () => READ);
      let started = false;
      bundle.reader.read = vi.fn<WrappedImageReader["read"]>((_input, signal) => new Promise((_, reject) => {
        started = true;
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      }));
      const pending = readWrappedImageCore(
        context(bundle, { slots: single, maxWaitMs: 5_000 }), input(JPEG, "image/jpeg", controller.signal),
      );
      await vi.waitFor(() => expect(started).toBe(true));
      expect(single.activeCount).toBe(1);
      controller.abort();
      expect(await pending).toMatchObject({ ok: false, error: { code: "read_failed" } });
      await expectSlotFree();
    });

    it("frees the slot after a successful read", async () => {
      const { bundle } = fakeReader(async () => READ);
      const result = await readWrappedImageCore(context(bundle, { slots: single, maxWaitMs: 5_000 }), input());
      expect(result).toMatchObject({ ok: true });
      await expectSlotFree();
    });

    it("frees the slot after an ImageReaderError", async () => {
      const { bundle } = failingReader("upstream");
      const result = await readWrappedImageCore(context(bundle, { slots: single, maxWaitMs: 5_000 }), input());
      expect(result).toMatchObject({ ok: false });
      await expectSlotFree();
    });

    it("frees the slot after a plain reader error", async () => {
      const { bundle } = fakeReader(async () => { throw new Error("beklenmeyen hata"); });
      const result = await readWrappedImageCore(context(bundle, { slots: single, maxWaitMs: 5_000 }), input());
      expect(result).toMatchObject({ ok: false, error: { code: "read_failed" } });
      await expectSlotFree();
    });
  });

  it("works end to end with the mock reader used by e2e tests", async () => {
    const bundle: WrappedImageReaderBundle = { reader: createMockReader(), model: "mock-reader", dailyImageLimit: 10 };
    const result = await readWrappedImageCore(context(bundle), input());
    expect(result.ok && result.data.page.topArtists).toHaveLength(5);
    expect((await eventRows())[0]).toMatchObject({ type: "parse_ok", meta: { model: "mock-reader", fallback: false } });
  });
});
