import { describe, expect, it, vi } from "vitest";
import { ERROR_MESSAGES, IMAGE_READ_PATH } from "@/lib/upload-contract";
import { combineWithTimeout, parseImageReadBody, readWrappedImage } from "@/lib/wrapped-read/client";
import { EMPTY_READ_PAGE } from "@/lib/wrapped-read/types";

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
