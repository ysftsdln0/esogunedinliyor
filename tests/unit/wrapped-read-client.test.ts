import { describe, expect, it, vi } from "vitest";
import { ERROR_MESSAGES, IMAGE_READ_BUSY_RETRY_AFTER_SECONDS, IMAGE_READ_PATH } from "@/lib/upload-contract";
import type { ImageReadErrorCode, ImageReadResult } from "@/lib/upload-contract";
import {
  READ_REQUEST_TIMEOUT_MS, combineWithTimeout, parseImageReadBody, readWrappedImage, readWrappedImageWithRetry,
} from "@/lib/wrapped-read/client";
import { EMPTY_READ_PAGE, type ReadPage } from "@/lib/wrapped-read/types";
import { IMAGE_READ_DEADLINE_MS, IMAGE_READ_MAX_WAIT_MS } from "@/server/image-read";

const PAGE = { ...EMPTY_READ_PAGE, isWrapped: true, cardKinds: ["summary"], topArtists: ["Kestane Ritim"] };
const BLOB = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });

function hangingFetch() {
  return vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  })) as unknown as typeof fetch;
}

describe("parseImageReadBody", () => {
  it("accepts a well-formed success body", () => {
    expect(parseImageReadBody({ ok: true, data: { page: PAGE } })).toEqual({ ok: true, data: { page: PAGE } });
  });

  it("maps malformed pages and unknown error codes to read_failed", () => {
    const failed = { ok: false, error: { code: "read_failed", message: ERROR_MESSAGES.read_failed } };
    expect(parseImageReadBody({ ok: true, data: { page: { ...PAGE, topArtists: [1] } } })).toEqual(failed);
    expect(parseImageReadBody({ ok: true, data: { page: { ...PAGE, cardKinds: ["other"] } } })).toEqual(failed);
    expect(parseImageReadBody({ ok: false, error: { code: "something_else" } })).toEqual(failed);
    expect(parseImageReadBody(null)).toEqual(failed);
    expect(parseImageReadBody("x")).toEqual(failed);
  });

  it("uses the local message for known codes and keeps a sane retry hint", () => {
    expect(parseImageReadBody({ ok: false, error: { code: "rate_limited", message: "<b>server text</b>", retryAfterSeconds: 2.2 } }))
      .toEqual({ ok: false, error: { code: "rate_limited", message: ERROR_MESSAGES.rate_limited, retryAfterSeconds: 3 } });
  });
});

describe("readWrappedImage", () => {
  it("posts the JPEG to the same-origin read path without caching", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true, data: { page: PAGE } })) as unknown as typeof fetch;
    const result = await readWrappedImage(BLOB, undefined, { fetchImpl });
    expect(result).toEqual({ ok: true, data: { page: PAGE } });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe(IMAGE_READ_PATH);
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", cache: "no-store", body: BLOB });
    expect(init.headers).toEqual({ "Content-Type": "image/jpeg" });
  });

  it("reads the JSON error body of a non-2xx response", async () => {
    const fetchImpl = vi.fn(async () => Response.json(
      { ok: false, error: { code: "read_unavailable", message: "x" } }, { status: 503 },
    )) as unknown as typeof fetch;
    expect(await readWrappedImage(BLOB, undefined, { fetchImpl }))
      .toMatchObject({ ok: false, error: { code: "read_unavailable", message: ERROR_MESSAGES.read_unavailable } });
  });

  it("turns network errors, non-JSON bodies and timeouts into read_failed", async () => {
    const network = vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
    expect(await readWrappedImage(BLOB, undefined, { fetchImpl: network })).toMatchObject({ ok: false, error: { code: "read_failed" } });
    const html = vi.fn(async () => new Response("<html>bad gateway</html>", { status: 502 })) as unknown as typeof fetch;
    expect(await readWrappedImage(BLOB, undefined, { fetchImpl: html })).toMatchObject({ ok: false, error: { code: "read_failed" } });
    expect(await readWrappedImage(BLOB, undefined, { fetchImpl: hangingFetch(), timeoutMs: 10 }))
      .toMatchObject({ ok: false, error: { code: "read_failed" } });
  });

  it("rethrows a caller abort as AbortError", async () => {
    const controller = new AbortController();
    const pending = readWrappedImage(BLOB, controller.signal, { fetchImpl: hangingFetch() });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const aborted = new AbortController();
    aborted.abort();
    await expect(readWrappedImage(BLOB, aborted.signal, { fetchImpl: hangingFetch() })).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("combineWithTimeout", () => {
  it("aborts on timeout and reports it, and cleans up its listener", async () => {
    const outer = new AbortController();
    const combined = combineWithTimeout(outer.signal, 5);
    await vi.waitFor(() => expect(combined.signal.aborted).toBe(true));
    expect(combined.timedOut()).toBe(true);
    combined.dispose();
  });

  it("follows the caller signal without counting it as a timeout", () => {
    const outer = new AbortController();
    const combined = combineWithTimeout(outer.signal, 60_000);
    outer.abort();
    expect(combined.signal.aborted).toBe(true);
    expect(combined.timedOut()).toBe(false);
    combined.dispose();
  });
});

describe("readWrappedImageWithRetry", () => {
  const page: ReadPage = { ...EMPTY_READ_PAGE, isWrapped: true, cardKinds: ["summary"], topArtists: ["Kestane Ritim"] };
  const ok: ImageReadResult = { ok: true, data: { page } };
  const fail = (code: ImageReadErrorCode, retryAfterSeconds?: number): ImageReadResult => ({
    ok: false,
    error: { code, message: ERROR_MESSAGES[code], ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}) },
  });

  function scripted(results: ImageReadResult[]) {
    const readOnce = vi.fn(async () => results.shift() ?? ok);
    const sleep = vi.fn(async () => undefined);
    return { readOnce, sleep };
  }

  it("uses a 55 s per-image timeout, above the server worst case of 15 s queue + 30 s read", () => {
    expect(READ_REQUEST_TIMEOUT_MS).toBe(55_000);
    expect(READ_REQUEST_TIMEOUT_MS).toBeGreaterThan(IMAGE_READ_MAX_WAIT_MS + IMAGE_READ_DEADLINE_MS);
  });

  it("parses read_busy with its retry hint", () => {
    expect(parseImageReadBody({ ok: false, error: { code: "read_busy", retryAfterSeconds: 5 } }))
      .toEqual(fail("read_busy", 5));
    expect(ERROR_MESSAGES.read_busy).toBe("Şu an çok yoğun. Birkaç saniye sonra tekrar dene.");
  });

  it("retries read_busy up to twice, honoring Retry-After", async () => {
    const { readOnce, sleep } = scripted([fail("read_busy", 5), fail("read_busy", 3), ok]);
    expect(await readWrappedImageWithRetry(BLOB, undefined, { readOnce, sleep })).toEqual(ok);
    expect(readOnce).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((call) => (call as unknown[])[0])).toEqual([5_000, 3_000]);
  });

  it("gives up after two busy or rate-limited retries", async () => {
    const { readOnce, sleep } = scripted([fail("rate_limited", 10), fail("read_busy", 5), fail("read_busy", 5)]);
    expect(await readWrappedImageWithRetry(BLOB, undefined, { readOnce, sleep })).toEqual(fail("read_busy", 5));
    expect(readOnce).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((call) => (call as unknown[])[0])).toEqual([10_000, 5_000]);
  });

  it.each(["rate_limited", "read_busy"] as const)("returns %s at once when Retry-After is longer than 10 s", async (code) => {
    const { readOnce, sleep } = scripted([fail(code, 1800), ok]);
    expect(await readWrappedImageWithRetry(BLOB, undefined, { readOnce, sleep })).toEqual(fail(code, 1800));
    expect(readOnce).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("stops retrying when a later attempt answers with a long Retry-After", async () => {
    const { readOnce, sleep } = scripted([fail("read_busy", 5), fail("rate_limited", 11), ok]);
    expect(await readWrappedImageWithRetry(BLOB, undefined, { readOnce, sleep })).toEqual(fail("rate_limited", 11));
    expect(readOnce).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls.map((call) => (call as unknown[])[0])).toEqual([5_000]);
  });

  it("still retries a short Retry-After twice", async () => {
    const { readOnce, sleep } = scripted([fail("rate_limited", 5), fail("rate_limited", 5), fail("rate_limited", 5)]);
    expect(await readWrappedImageWithRetry(BLOB, undefined, { readOnce, sleep })).toEqual(fail("rate_limited", 5));
    expect(readOnce).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((call) => (call as unknown[])[0])).toEqual([5_000, 5_000]);
  });

  it("uses the default wait when Retry-After is missing", async () => {
    const { readOnce, sleep } = scripted([fail("read_busy"), fail("rate_limited"), ok]);
    expect(await readWrappedImageWithRetry(BLOB, undefined, { readOnce, sleep })).toEqual(ok);
    expect(readOnce).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((call) => (call as unknown[])[0]))
      .toEqual([IMAGE_READ_BUSY_RETRY_AFTER_SECONDS * 1000, IMAGE_READ_BUSY_RETRY_AFTER_SECONDS * 1000]);
  });

  it("retries read_failed once", async () => {
    const twice = scripted([fail("read_failed"), fail("read_failed")]);
    expect(await readWrappedImageWithRetry(BLOB, undefined, twice)).toEqual(fail("read_failed"));
    expect(twice.readOnce).toHaveBeenCalledTimes(2);
    const once = scripted([fail("read_failed"), ok]);
    expect(await readWrappedImageWithRetry(BLOB, undefined, once)).toEqual(ok);
  });

  it.each(["invalid_image", "read_unavailable", "origin_rejected", "upload_closed", "server_misconfigured"] as const)(
    "does not retry %s",
    async (code) => {
      const { readOnce, sleep } = scripted([fail(code)]);
      expect(await readWrappedImageWithRetry(BLOB, undefined, { readOnce, sleep })).toEqual(fail(code));
      expect(readOnce).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    },
  );

  it("stops waiting and throws AbortError when the caller aborts during the back-off", async () => {
    const controller = new AbortController();
    const readOnce = vi.fn(async () => fail("read_busy", 5));
    const pending = readWrappedImageWithRetry(BLOB, controller.signal, { readOnce });
    await vi.waitFor(() => expect(readOnce).toHaveBeenCalledTimes(1));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(readOnce).toHaveBeenCalledTimes(1);
  });
});
