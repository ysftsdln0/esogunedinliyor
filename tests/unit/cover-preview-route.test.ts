import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  guardRequest: vi.fn(),
  previewCoversCore: vi.fn(),
  after: vi.fn(),
}));

vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/server/request-guard", () => ({ guardRequest: mocks.guardRequest }));
vi.mock("@/server/cover-preview", () => ({ previewCoversCore: mocks.previewCoversCore }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/covers", () => ({ getCoverFetcher: () => ({}) }));
vi.mock("@/server/spotify", () => ({ getMusicCatalog: () => ({}) }));
vi.mock("@/server/config", () => ({ getNow: () => new Date("2026-12-05T12:00:00Z") }));

const { POST } = await import("../../src/app/api/kapak-onizleme/route");

function request(body: string, headers: Record<string, string> = {}): NextRequest {
  return new Request("http://localhost/api/kapak-onizleme", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost", ...headers },
    body,
  }) as unknown as NextRequest;
}

const validBody = JSON.stringify({ artists: ["Tarkan"], tracks: [] });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guardRequest.mockResolvedValue({ ok: true, ip: "198.51.100.7" });
  mocks.previewCoversCore.mockResolvedValue({ artists: ["/kapak/00000000-0000-4000-8000-000000000000"], tracks: [] });
});

describe("POST /api/kapak-onizleme", () => {
  it("passes the parsed body and client IP to the preview core and returns no-store JSON", async () => {
    const response = await POST(request(validBody));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ artists: ["/kapak/00000000-0000-4000-8000-000000000000"], tracks: [] });
    const [context, input] = mocks.previewCoversCore.mock.calls[0];
    expect(context.ip).toBe("198.51.100.7");
    expect(input).toEqual({ artists: ["Tarkan"], tracks: [] });
  });

  it("rejects cross-origin requests before reading the body", async () => {
    mocks.guardRequest.mockResolvedValue({ ok: false, code: "origin_rejected" });
    const response = await POST(request(validBody, { origin: "https://evil.example" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ artists: [], tracks: [] });
    expect(mocks.previewCoversCore).not.toHaveBeenCalled();
  });

  it.each([
    ["text/plain", 415],
    ["application/x-www-form-urlencoded", 415],
  ])("requires a JSON content type (%s → %i)", async (contentType, status) => {
    const response = await POST(request(validBody, { "content-type": contentType }));
    expect(response.status).toBe(status);
    expect(mocks.previewCoversCore).not.toHaveBeenCalled();
  });

  it("rejects oversized bodies and malformed JSON", async () => {
    expect((await POST(request(JSON.stringify({ artists: ["x".repeat(9_000)], tracks: [] })))).status).toBe(413);
    expect((await POST(request("{not json"))).status).toBe(400);
    expect(mocks.previewCoversCore).not.toHaveBeenCalled();
  });

  it("degrades to empty results when the server cannot run the preview", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.previewCoversCore.mockRejectedValue(new Error("DATABASE_URL missing"));
    const response = await POST(request(validBody));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ artists: [], tracks: [] });
  });
});
