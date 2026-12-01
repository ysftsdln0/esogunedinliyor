import Anthropic from "@anthropic-ai/sdk";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb } from "../../src/server/db";
import { recordEvent } from "../../src/server/events";
import { normalizeImages, type NormalizedImage } from "../../src/server/images";
import { parseScreenshotsCore } from "../../src/server/upload";
import { createAnthropicVisionClient, type VisionClient } from "../../src/server/vision";

vi.mock("../../src/server/drafts", () => ({ deleteExpiredDrafts: vi.fn() }));
vi.mock("../../src/server/rate-limit", () => ({
  consumeRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
}));
vi.mock("../../src/server/events", () => ({ recordEvent: vi.fn() }));
vi.mock("../../src/server/images", () => ({
  readUploads: vi.fn().mockResolvedValue({ ok: true, images: [] }),
  normalizeImages: vi.fn(),
  findDuplicateIndexes: vi.fn().mockResolvedValue(new Set()),
}));

const { db, close } = createDb("postgres://unused:unused@127.0.0.1/unused");
const image: NormalizedImage = { jpeg: Buffer.from("mock"), width: 80, height: 80, hash: BigInt(0) };
const input = { images: [], turnstileToken: "ok", kvkkConsent: true };
const timeoutResult = {
  ok: false,
  error: { code: "vision_failed", message: "Görseller şu an okunamadı. Birkaç saniye sonra tekrar dene." },
};
const normalize = vi.mocked(normalizeImages);

function parse(vision: VisionClient) {
  return parseScreenshotsCore({
    db,
    now: new Date(),
    ip: "198.51.100.7",
    turnstile: { verify: async () => ({ ok: true }) },
    vision,
  }, input);
}

function sdkVision(fetch: typeof globalThis.fetch) {
  const client = new Anthropic({ apiKey: "test", fetch, logLevel: "off" });
  return createAnthropicVisionClient({ apiKey: "test", model: "test", client });
}

function delayNormalization(ms: number) {
  normalize.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
    return { ok: true, images: [image] };
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("KVKK_CONTROLLER_NAME", "Test");
  vi.stubEnv("KVKK_CONTACT", "test@example.com");
  normalize.mockResolvedValue({ ok: true, images: [image] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
afterAll(close);

describe("parse deadline", () => {
  it("returns the Turkish error when preprocessing alone consumes the budget", async () => {
    delayNormalization(56_000);
    vi.mocked(recordEvent).mockReturnValueOnce(new Promise<void>(() => {}));
    const read = vi.fn<VisionClient["read"]>();
    const result = parse({ read });

    await vi.advanceTimersByTimeAsync(55_000);

    expect(await result).toEqual(timeoutResult);
    expect(normalize.mock.lastCall?.[1]?.aborted).toBe(true);
    expect(read).not.toHaveBeenCalled();
    expect(recordEvent).toHaveBeenCalledWith(db, "parse_fail", { reason: "vision_timeout", status: null }, expect.any(Date));
  });

  it("aborts SDK backoff using the same deadline that started before preprocessing", async () => {
    delayNormalization(20_000);
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(
      JSON.stringify({ error: { message: "Test throttling" } }),
      { status: 429, headers: { "content-type": "application/json", "retry-after": "120" } },
    ));
    const result = parse(sdkVision(fetch));

    await vi.advanceTimersByTimeAsync(19_999);
    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(35_000);
    expect(await result).toEqual(timeoutResult);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("aborts an in-flight second attempt without starting a third", async () => {
    delayNormalization(20_000);
    let retrySignal: AbortSignal | null | undefined;
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockImplementationOnce(async () => new Response("Retry", {
        status: 500,
        headers: { "retry-after-ms": "1000" },
      }))
      .mockImplementationOnce(async (_, options) => {
        retrySignal = options?.signal;
        return new Promise<never>((_, reject) => {
          retrySignal?.addEventListener("abort", () => reject(retrySignal?.reason), { once: true });
        });
      });
    const result = parse(sdkVision(fetch));

    await vi.advanceTimersByTimeAsync(21_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(retrySignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(34_000);
    expect(await result).toEqual(timeoutResult);
    expect(retrySignal?.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
