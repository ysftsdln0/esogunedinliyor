import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { MAX_READ_IMAGE_BYTES, READ_IMAGE_TYPES } from "@/lib/upload-contract";

const mocks = vi.hoisted(() => ({
  guardRequest: vi.fn(),
  reportMisconfiguration: vi.fn(),
  readWrappedImageCore: vi.fn(),
  getWrappedImageReader: vi.fn(),
}));

class FakeConfigError extends Error {}

vi.mock("@/server/request-guard", () => ({
  guardRequest: mocks.guardRequest,
  reportMisconfiguration: mocks.reportMisconfiguration,
}));
vi.mock("@/server/image-read", () => ({
  readWrappedImageCore: mocks.readWrappedImageCore,
  isReadImageType: (value: string) => (READ_IMAGE_TYPES as readonly string[]).includes(value),
}));
vi.mock("@/server/gemini", () => ({ getWrappedImageReader: mocks.getWrappedImageReader }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/config", () => ({ getNow: () => new Date("2026-12-03T12:00:00Z"), ConfigError: FakeConfigError }));

const { POST } = await import("../../src/app/api/gorsel-oku/route");

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PAGE = { isWrapped: true, cardKinds: ["summary"], year: 2026, topArtists: [], topTracks: [], minutes: 1, topGenre: null };

function request(body: BodyInit | null, headers: Record<string, string> = {}): NextRequest {
  return new Request("http://localhost/api/gorsel-oku", {
    method: "POST",
    headers: { "content-type": "image/jpeg", origin: "http://localhost", ...headers },
    body,
  }) as unknown as NextRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guardRequest.mockResolvedValue({ ok: true, ip: "198.51.100.7" });
  mocks.getWrappedImageReader.mockReturnValue({ reader: {}, model: "mock-reader", dailyImageLimit: 10 });
  mocks.readWrappedImageCore.mockResolvedValue({ ok: true, data: { page: PAGE } });
});

describe("POST /api/gorsel-oku", () => {
  it("passes the bytes, type, client IP and abort signal to the core and returns no-store JSON", async () => {
    const response = await POST(request(JPEG));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, data: { page: PAGE } });
    const [context, input] = mocks.readWrappedImageCore.mock.calls[0];
    expect(context.ip).toBe("198.51.100.7");
    expect(Array.from(input.bytes as Uint8Array)).toEqual(Array.from(JPEG));
    expect(input.mimeType).toBe("image/jpeg");
    expect(input.signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects cross-origin requests before reading the body", async () => {
    mocks.guardRequest.mockResolvedValue({ ok: false, code: "origin_rejected" });
    const response = await POST(request(JPEG, { origin: "https://evil.example" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: "origin_rejected" } });
    expect(mocks.readWrappedImageCore).not.toHaveBeenCalled();
  });

  it.each(["text/plain", "multipart/form-data", "application/x-www-form-urlencoded", "image/gif", ""])(
    "requires an image content type (%j → 415)",
    async (contentType) => {
      const response = await POST(request(JPEG, { "content-type": contentType }));
      expect(response.status).toBe(415);
      expect(mocks.readWrappedImageCore).not.toHaveBeenCalled();
    },
  );

  it("rejects a body over the byte limit, declared or streamed", async () => {
    const big = new Uint8Array(MAX_READ_IMAGE_BYTES + 1);
    expect((await POST(request(big))).status).toBe(413);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_READ_IMAGE_BYTES));
        controller.enqueue(new Uint8Array(10));
        controller.close();
      },
    });
    const streamed = new Request("http://localhost/api/gorsel-oku", {
      method: "POST", headers: { "content-type": "image/jpeg" }, body: stream, duplex: "half",
    } as RequestInit & { duplex: "half" }) as unknown as NextRequest;
    expect((await POST(streamed)).status).toBe(413);
    expect(mocks.readWrappedImageCore).not.toHaveBeenCalled();
  });

  it("returns 413 for a declared content-length over the limit without reading the body", async () => {
    let pulled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled = true;
        controller.error(new Error("body must not be read"));
      },
    }, { highWaterMark: 0 });
    const declared = {
      headers: new Headers({
        "content-type": "image/jpeg",
        "content-length": String(MAX_READ_IMAGE_BYTES + 1),
        origin: "http://localhost",
      }),
      body,
      signal: new AbortController().signal,
    } as unknown as NextRequest;
    const response = await POST(declared);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: "invalid_image" } });
    expect(pulled).toBe(false);
    expect(body.locked).toBe(false);
    expect(mocks.readWrappedImageCore).not.toHaveBeenCalled();
  });

  it("reports a misconfigured reader as server_misconfigured", async () => {
    mocks.getWrappedImageReader.mockImplementation(() => { throw new FakeConfigError("gemini_config"); });
    const response = await POST(request(JPEG));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: "server_misconfigured" } });
    expect(mocks.reportMisconfiguration).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["rate_limited", 429],
    ["invalid_image", 400],
    ["read_failed", 502],
    ["read_unavailable", 503],
    ["read_busy", 503],
    ["upload_closed", 503],
  ])("maps %s to HTTP %i", async (code, status) => {
    const retryAfter: Record<string, number> = { rate_limited: 7, read_busy: 5 };
    mocks.readWrappedImageCore.mockResolvedValue({
      ok: false,
      error: { code, message: "x", ...(retryAfter[code] !== undefined ? { retryAfterSeconds: retryAfter[code] } : {}) },
    });
    const response = await POST(request(JPEG));
    expect(response.status).toBe(status);
    expect(response.headers.get("retry-after")).toBe(retryAfter[code] !== undefined ? String(retryAfter[code]) : null);
  });

  it("degrades to read_unavailable when the core throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.readWrappedImageCore.mockRejectedValue(new Error("DATABASE_URL missing"));
    const response = await POST(request(JPEG));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: "read_unavailable" } });
  });
});
