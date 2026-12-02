import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_COVER_BYTES, createCoverFetcher, getCoverFetcher, isAllowedCoverSource, mockCoverFetcher, sniffImageType, solidPng,
} from "../../src/server/covers";

const SOURCE = "https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);

function imageResponse(body: BodyInit | null, init: ResponseInit & { type?: string } = {}) {
  return new Response(body, { status: 200, headers: { "Content-Type": "image/jpeg" }, ...init });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("cover source allowlist", () => {
  it("accepts only https://i.scdn.co/image/<hex>", () => {
    expect(isAllowedCoverSource(SOURCE)).toBe(true);
    for (const url of [
      "http://i.scdn.co/image/ab67616d0000b273",
      "https://i.scdn.co.evil.test/image/ab67616d0000b273",
      "https://evil.test/image/ab67616d0000b273",
      "https://mosaic.scdn.co/image/ab67616d0000b273",
      "https://i.scdn.co:8443/image/ab67616d0000b273",
      "https://user:pw@i.scdn.co/image/ab67616d0000b273",
      "https://i.scdn.co/image/ab67616d0000b273?x=1",
      "https://i.scdn.co/image/ab67616d0000b273#x",
      "https://i.scdn.co/image/../admin",
      "https://i.scdn.co/image/AB67616D0000B273",
      "https://i.scdn.co/image/short",
      "https://i.scdn.co/other/ab67616d0000b273",
      "https://I.SCDN.CO/image/ab67616d0000b273",
      "javascript:alert(1)",
      "not a url",
      "",
    ]) {
      expect(isAllowedCoverSource(url), url).toBe(false);
    }
  });
});

describe("magic bytes", () => {
  it("recognises JPEG, PNG and WebP and rejects everything else", () => {
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(solidPng(2, [1, 2, 3]))).toBe("image/png");
    expect(sniffImageType(WEBP)).toBe("image/webp");
    expect(sniffImageType(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniffImageType(Buffer.from("GIF89a"))).toBeNull();
    expect(sniffImageType(Buffer.from("RIFF0000AVI "))).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe("cover fetcher", () => {
  it("downloads an allowed JPEG without redirects, credentials or referrer", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => imageResponse(JPEG));
    const result = await createCoverFetcher({ fetchImpl }).fetch(SOURCE);
    expect(result).toEqual({ ok: true, contentType: "image/jpeg", bytes: JPEG });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(SOURCE);
    expect(init).toMatchObject({ redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("never contacts a host outside the allowlist", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => imageResponse(JPEG));
    expect(await createCoverFetcher({ fetchImpl }).fetch("https://evil.test/image/ab67616d0000b273"))
      .toEqual({ ok: false, reason: "invalid_url" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects redirects, error statuses and wrong content types", async () => {
    const respond = (response: Response) => createCoverFetcher({ fetchImpl: async () => response }).fetch(SOURCE);
    expect(await respond(new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } })))
      .toEqual({ ok: false, reason: "redirect" });
    expect(await respond(new Response(null, { status: 404 }))).toEqual({ ok: false, reason: "http_status" });
    expect(await respond(imageResponse(JPEG, { headers: { "Content-Type": "image/svg+xml" } })))
      .toEqual({ ok: false, reason: "content_type" });
    expect(await respond(imageResponse(JPEG, { headers: {} }))).toEqual({ ok: false, reason: "content_type" });
  });

  it("verifies magic bytes against the declared type", async () => {
    const respond = (body: Buffer, type: string) => createCoverFetcher({
      fetchImpl: async () => imageResponse(new Uint8Array(body), { headers: { "Content-Type": type } }),
    }).fetch(SOURCE);
    expect(await respond(Buffer.from("<html>not an image</html>"), "image/jpeg")).toEqual({ ok: false, reason: "magic_bytes" });
    expect(await respond(solidPng(2, [0, 0, 0]), "image/jpeg")).toEqual({ ok: false, reason: "magic_bytes" });
    expect(await respond(WEBP, "image/webp; charset=binary")).toMatchObject({ ok: true, contentType: "image/webp" });
    expect(await respond(Buffer.alloc(0), "image/png")).toEqual({ ok: false, reason: "empty" });
  });

  it("enforces the 1 MiB cap from Content-Length and while streaming", async () => {
    const declared = createCoverFetcher({
      fetchImpl: async () => imageResponse(JPEG, { headers: { "Content-Type": "image/jpeg", "Content-Length": String(MAX_COVER_BYTES + 1) } }),
    });
    expect(await declared.fetch(SOURCE)).toEqual({ ok: false, reason: "too_large" });

    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(pulled === 1 ? new Uint8Array(JPEG) : new Uint8Array(64 * 1024));
      },
    });
    const streamed = createCoverFetcher({ fetchImpl: async () => imageResponse(endless) });
    expect(await streamed.fetch(SOURCE)).toEqual({ ok: false, reason: "too_large" });
    expect(pulled * 64 * 1024).toBeLessThan(MAX_COVER_BYTES + 3 * 64 * 1024);

    const exact = Buffer.concat([JPEG, Buffer.alloc(MAX_COVER_BYTES - JPEG.length)]);
    const atLimit = createCoverFetcher({ fetchImpl: async () => imageResponse(new Uint8Array(exact)) });
    expect(await atLimit.fetch(SOURCE)).toMatchObject({ ok: true });
  });

  it("times out and reports network failures without throwing", async () => {
    const hanging = createCoverFetcher({
      timeoutMs: 20,
      fetchImpl: (_input, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
    });
    expect(await hanging.fetch(SOURCE)).toEqual({ ok: false, reason: "timeout" });
    const offline = createCoverFetcher({ fetchImpl: async () => { throw new TypeError("fetch failed"); } });
    expect(await offline.fetch(SOURCE)).toEqual({ ok: false, reason: "network" });
  });

  it("uses the offline mock fetcher only with MOCK_EXTERNAL=1 outside production", async () => {
    vi.stubEnv("MOCK_EXTERNAL", "1");
    vi.stubEnv("NODE_ENV", "test");
    expect(getCoverFetcher()).toBe(mockCoverFetcher);
    const mock = await mockCoverFetcher.fetch(SOURCE);
    expect(mock.ok && sniffImageType(mock.bytes)).toBe("image/png");
    expect(await mockCoverFetcher.fetch("https://evil.test/x")).toEqual({ ok: false, reason: "invalid_url" });
    vi.stubEnv("MOCK_EXTERNAL", "");
    expect(getCoverFetcher()).not.toBe(mockCoverFetcher);
  });
});
