import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionValue, verifySessionValue } from "../../src/server/admin-auth";
import { acceptTrack, trigramSimilarity } from "../../src/server/canonical";
import { UNKNOWN_CLIENT_IP, getClientIp } from "../../src/server/client-ip";
import { ConfigError, getAppOrigin, getAppSecret, getNow, isMockExternalEnabled } from "../../src/server/config";
import { hashPassword, isValidPasswordHash, verifyPassword } from "../../src/server/password";
import { rateLimitKey } from "../../src/server/rate-limit";
import { isSameOriginRequest } from "../../src/server/request-guard";
import { createSpotifyCatalog, getMusicCatalog, mockCatalog, safeArtworkUrl } from "../../src/server/spotify";
import { createTurnstileVerifier, getTurnstileVerifier, mockTurnstileVerifier } from "../../src/server/turnstile";
import { outlierReasons, verifyDraftToken } from "../../src/server/upload";
import { mockTurnstileToken } from "../../src/lib/upload-contract";
import { getVisionClient, mockVisionClient, sanitizeVisionOutput } from "../../src/server/vision";

const SECRET = "test-secret-0123456789-abcdefghijklmnop";
const now = new Date("2026-12-05T12:00:00Z");

beforeEach(() => {
  vi.stubEnv("APP_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("configuration", () => {
  it("requires a long APP_SECRET", () => {
    vi.stubEnv("APP_SECRET", "short");
    expect(() => getAppSecret()).toThrow(ConfigError);
  });

  it("honors NOW_OVERRIDE only when MOCK_EXTERNAL=1 outside production", () => {
    vi.stubEnv("NOW_OVERRIDE", "2026-12-13T12:00:00Z");
    vi.stubEnv("MOCK_EXTERNAL", "");
    expect(getNow().toISOString()).not.toBe("2026-12-13T12:00:00.000Z");

    vi.stubEnv("MOCK_EXTERNAL", "1");
    vi.stubEnv("NODE_ENV", "test");
    expect(getNow().toISOString()).toBe("2026-12-13T12:00:00.000Z");

    vi.stubEnv("NODE_ENV", "production");
    expect(() => getNow()).toThrow(ConfigError);
  });

  it("refuses MOCK_EXTERNAL in production and fails closed for every client", () => {
    vi.stubEnv("MOCK_EXTERNAL", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => isMockExternalEnabled()).toThrow(ConfigError);
    expect(() => getVisionClient()).toThrow(ConfigError);
    expect(() => getTurnstileVerifier()).toThrow(ConfigError);
    expect(() => getMusicCatalog()).toThrow(ConfigError);
  });

  it("uses mock clients outside production when MOCK_EXTERNAL=1", () => {
    vi.stubEnv("MOCK_EXTERNAL", "1");
    vi.stubEnv("NODE_ENV", "test");
    expect(getVisionClient()).toBe(mockVisionClient);
    expect(getTurnstileVerifier()).toBe(mockTurnstileVerifier);
    expect(getMusicCatalog()).toBe(mockCatalog);
  });

  it("does not fall back to mocks when real keys are missing", () => {
    vi.stubEnv("MOCK_EXTERNAL", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    expect(() => getVisionClient()).toThrow(ConfigError);
    expect(() => getTurnstileVerifier()).toThrow(ConfigError);
  });
});

describe("client IP", () => {
  const headers = (values: Record<string, string>) => new Headers(values);

  it("ignores forwarding headers unless TRUST_PROXY=1", () => {
    vi.stubEnv("TRUST_PROXY", "");
    expect(getClientIp(headers({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "1.2.3.4" }))).toBe(UNKNOWN_CLIENT_IP);
  });

  it("reads only X-Real-IP from the trusted proxy and validates it", () => {
    vi.stubEnv("TRUST_PROXY", "1");
    expect(getClientIp(headers({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "1.2.3.4" }))).toBe("203.0.113.9");
    expect(getClientIp(headers({ "x-forwarded-for": "1.2.3.4" }))).toBe(UNKNOWN_CLIENT_IP);
    expect(getClientIp(headers({ "x-real-ip": "not-an-ip" }))).toBe(UNKNOWN_CLIENT_IP);
    expect(getClientIp(headers({ "x-real-ip": "2001:DB8::1" }))).toBe("2001:db8::1");
  });

  it("never stores the raw IP in rate limit keys", () => {
    const key = rateLimitKey("parse", "203.0.113.9");
    expect(key.startsWith("parse:")).toBe(true);
    expect(key).not.toContain("203.0.113.9");
    expect(rateLimitKey("parse", "203.0.113.9")).toBe(key);
    expect(rateLimitKey("login", "203.0.113.9")).not.toBe(key);
  });
});

describe("origin check", () => {
  it("requires an Origin header matching the host", () => {
    expect(isSameOriginRequest(new Headers({ host: "wrapped.test" }))).toBe(false);
    expect(isSameOriginRequest(new Headers({ host: "wrapped.test", origin: "https://wrapped.test" }))).toBe(true);
    expect(isSameOriginRequest(new Headers({ host: "wrapped.test", origin: "https://evil.test" }))).toBe(false);
    expect(isSameOriginRequest(new Headers({ host: "wrapped.test", origin: "null" }))).toBe(false);
  });

  it("prefers APP_ORIGIN and only trusts X-Forwarded-Host behind the proxy", () => {
    vi.stubEnv("APP_ORIGIN", "https://wrapped.example");
    expect(isSameOriginRequest(new Headers({ host: "127.0.0.1:3000", origin: "https://wrapped.example" }))).toBe(true);
    expect(isSameOriginRequest(new Headers({ host: "127.0.0.1:3000", origin: "http://wrapped.example" }))).toBe(false);
    vi.stubEnv("APP_ORIGIN", "");
    const forwarded = new Headers({ host: "127.0.0.1:3000", "x-forwarded-host": "wrapped.example", origin: "https://wrapped.example" });
    expect(isSameOriginRequest(forwarded)).toBe(false);
    vi.stubEnv("TRUST_PROXY", "1");
    expect(isSameOriginRequest(forwarded)).toBe(true);
  });
});

describe("production fail-closed proxy and origin", () => {
  const reasonOf = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      return error instanceof ConfigError ? error.reason : "other";
    }
    return null;
  };
  const sameOrigin = (origin: string, extra: Record<string, string> = {}) =>
    isSameOriginRequest(new Headers({ host: "wrapped.example", origin, ...extra }));

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TRUST_PROXY", "1");
    vi.stubEnv("APP_ORIGIN", "https://wrapped.example");
  });

  it("requires APP_ORIGIN to be an absolute https origin", () => {
    expect(getAppOrigin()).toBe("https://wrapped.example");
    vi.stubEnv("APP_ORIGIN", "https://wrapped.example/");
    expect(getAppOrigin()).toBe("https://wrapped.example");
    for (const value of ["", "http://wrapped.example", "wrapped.example", "https://wrapped.example/panel",
      "https://wrapped.example?x=1", "https://user:pw@wrapped.example"]) {
      vi.stubEnv("APP_ORIGIN", value);
      expect(reasonOf(() => getAppOrigin())).toBe("app_origin");
      expect(reasonOf(() => sameOrigin("https://wrapped.example"))).toBe("app_origin");
    }
  });

  it("compares the full origin against APP_ORIGIN only, never Host or X-Forwarded-Host", () => {
    expect(sameOrigin("https://wrapped.example")).toBe(true);
    expect(sameOrigin("http://wrapped.example")).toBe(false);
    expect(sameOrigin("https://wrapped.example:8443")).toBe(false);
    expect(isSameOriginRequest(new Headers({
      host: "evil.test", "x-forwarded-host": "evil.test", origin: "https://evil.test",
    }))).toBe(false);
    vi.stubEnv("APP_ORIGIN", "https://wrapped.example:8443");
    expect(sameOrigin("https://wrapped.example:8443")).toBe(true);
    expect(sameOrigin("https://wrapped.example")).toBe(false);
  });

  it("requires TRUST_PROXY=1 and a valid X-Real-IP instead of a shared bucket", () => {
    expect(getClientIp(new Headers({ "x-real-ip": "203.0.113.9" }))).toBe("203.0.113.9");
    expect(reasonOf(() => getClientIp(new Headers({ "x-forwarded-for": "1.2.3.4" })))).toBe("client_ip");
    expect(reasonOf(() => getClientIp(new Headers({ "x-real-ip": "not-an-ip" })))).toBe("client_ip");
    vi.stubEnv("TRUST_PROXY", "");
    expect(reasonOf(() => getClientIp(new Headers({ "x-real-ip": "203.0.113.9" })))).toBe("trust_proxy");
  });

  it("keeps development workable without proxy settings", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("TRUST_PROXY", "");
    vi.stubEnv("APP_ORIGIN", "");
    expect(getClientIp(new Headers())).toBe(UNKNOWN_CLIENT_IP);
    expect(isSameOriginRequest(new Headers({ host: "localhost:3000", origin: "http://localhost:3000" }))).toBe(true);
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");
    expect(getAppOrigin()).toBe("http://localhost:3000");
  });
});

describe("admin password and session", () => {
  it("hashes with scrypt and verifies in constant time", async () => {
    const hash = await hashPassword("doğru-parola-123", 1024);
    expect(hash).toMatch(/^scrypt:1024:8:1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]{43}$/);
    expect(hash).not.toContain("$");
    expect(isValidPasswordHash(hash)).toBe(true);
    expect(await verifyPassword("doğru-parola-123", hash)).toBe(true);
    expect(await verifyPassword("yanlis-parola-123", hash)).toBe(false);
    expect(await verifyPassword("doğru-parola-123", "scrypt:1024:8:1:abc")).toBe(false);
    expect(isValidPasswordHash("scrypt:3:8:1:abc:def")).toBe(false);
  });

  it("issues 8 hour HMAC sessions bound to the password hash", () => {
    const passwordHash = "scrypt:1024:8:1:salt:hash";
    const value = createSessionValue(now, passwordHash);
    expect(verifySessionValue(value, now, passwordHash)).toBe(true);
    expect(verifySessionValue(value, new Date(now.getTime() + 8 * 3_600_000 - 1), passwordHash)).toBe(true);
    expect(verifySessionValue(value, new Date(now.getTime() + 8 * 3_600_000), passwordHash)).toBe(false);
    expect(verifySessionValue(value, now, "scrypt:1024:8:1:other:hash")).toBe(false);
    expect(verifySessionValue(undefined, now, passwordHash)).toBe(false);
    expect(verifySessionValue(value, now, null)).toBe(false);

    const [version, expires, nonce, mac] = value.split(".");
    const extended = `${version}.${Number(expires) + 3_600_000}.${nonce}.${mac}`;
    expect(verifySessionValue(extended, now, passwordHash)).toBe(false);
    vi.stubEnv("APP_SECRET", `${SECRET}-rotated`);
    expect(verifySessionValue(value, now, passwordHash)).toBe(false);
  });
});

describe("draft token", () => {
  it("rejects tampered or malformed tokens", () => {
    const id = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
    expect(verifyDraftToken(id)).toBeNull();
    expect(verifyDraftToken(`${id}.AAAA`)).toBeNull();
    expect(verifyDraftToken("not-a-uuid.sig")).toBeNull();
    expect(verifyDraftToken(`${id}.a.b`)).toBeNull();
  });
});

describe("turnstile", () => {
  const respond = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));

  it("accepts success, rejects failure and fails closed on network errors", async () => {
    const ok = respond({ success: true });
    expect(await createTurnstileVerifier("secret", { fetchImpl: ok }).verify("token", "parse")).toEqual({ ok: true });
    const sent = ok.mock.calls[0][1]?.body;
    expect(sent instanceof URLSearchParams && sent.get("remoteip")).toBe(null);

    expect(await createTurnstileVerifier("secret", { fetchImpl: respond({ success: false }) }).verify("token", "parse"))
      .toEqual({ ok: false, reason: "rejected" });
    expect(await createTurnstileVerifier("secret", { fetchImpl: respond({}, 500) }).verify("token", "parse"))
      .toEqual({ ok: false, reason: "unavailable" });
    const offline = vi.fn<typeof fetch>(async () => { throw new TypeError("fetch failed"); });
    expect(await createTurnstileVerifier("secret", { fetchImpl: offline }).verify("token", "parse"))
      .toEqual({ ok: false, reason: "unavailable" });
    expect(await createTurnstileVerifier("secret", { fetchImpl: ok }).verify("", "parse")).toEqual({ ok: false, reason: "missing" });
  });

  it("validates hostname and action from Siteverify", async () => {
    const strict = (body: unknown) => createTurnstileVerifier("secret", {
      fetchImpl: respond(body), expectedHostname: "wrapped.example", strictAction: true,
    });
    expect(await strict({ success: true, hostname: "wrapped.example", action: "parse" }).verify("t", "parse")).toEqual({ ok: true });
    expect(await strict({ success: true, hostname: "wrapped.example", action: "submit" }).verify("t", "submit")).toEqual({ ok: true });
    const mismatch = { ok: false, reason: "mismatch" };
    expect(await strict({ success: true, hostname: "evil.test", action: "parse" }).verify("t", "parse")).toEqual(mismatch);
    expect(await strict({ success: true, action: "parse" }).verify("t", "parse")).toEqual(mismatch);
    expect(await strict({ success: true, hostname: "wrapped.example", action: "submit" }).verify("t", "parse")).toEqual(mismatch);
    expect(await strict({ success: true, hostname: "wrapped.example", action: "" }).verify("t", "parse")).toEqual(mismatch);
    expect(await strict({ success: true, hostname: "wrapped.example" }).verify("t", "parse")).toEqual(mismatch);

    const lenient = (body: unknown) => createTurnstileVerifier("secret", { fetchImpl: respond(body) });
    expect(await lenient({ success: true, hostname: "example.com", action: "" }).verify("t", "parse")).toEqual({ ok: true });
    expect(await lenient({ success: true, hostname: "example.com", action: "submit" }).verify("t", "parse")).toEqual(mismatch);
  });

  it("checks the APP_ORIGIN hostname and exact action in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MOCK_EXTERNAL", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    vi.stubEnv("APP_ORIGIN", "https://wrapped.example");
    const fetchMock = respond({ success: true, hostname: "staging.wrapped.example", action: "parse" });
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(await getTurnstileVerifier().verify("t", "parse")).toEqual({ ok: false, reason: "mismatch" });
      fetchMock.mockImplementation(async () => Response.json({ success: true, hostname: "wrapped.example", action: "parse" }));
      expect(await getTurnstileVerifier().verify("t", "parse")).toEqual({ ok: true });
      vi.stubEnv("APP_ORIGIN", "");
      expect(() => getTurnstileVerifier()).toThrow(ConfigError);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("mock turnstile", () => {
  it("honors the action encoded in mock widget tokens", async () => {
    expect(await mockTurnstileVerifier.verify(mockTurnstileToken("parse", 1), "parse")).toEqual({ ok: true });
    expect(await mockTurnstileVerifier.verify(mockTurnstileToken("submit", 2), "submit")).toEqual({ ok: true });
    expect(await mockTurnstileVerifier.verify(mockTurnstileToken("parse", 1), "submit")).toEqual({ ok: false, reason: "mismatch" });
    expect(await mockTurnstileVerifier.verify(mockTurnstileToken("submit", 1), "parse")).toEqual({ ok: false, reason: "mismatch" });
    expect(await mockTurnstileVerifier.verify("mock-turnstile:", "parse")).toEqual({ ok: false, reason: "mismatch" });
  });

  it("keeps plain test tokens, the fail token and empty tokens working", async () => {
    expect(await mockTurnstileVerifier.verify("ok", "submit")).toEqual({ ok: true });
    expect(await mockTurnstileVerifier.verify("mock-turnstile-fail", "parse")).toEqual({ ok: false, reason: "rejected" });
    expect(await mockTurnstileVerifier.verify("", "parse")).toEqual({ ok: false, reason: "missing" });
  });
});

describe("spotify catalog", () => {
  it("caches the client-credentials token and maps search results", async () => {
    let tokenRequests = 0;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("https://accounts.spotify.com")) {
        tokenRequests += 1;
        return Response.json({ access_token: "tok", expires_in: 3600 });
      }
      if (url.includes("type=artist")) {
        return Response.json({ artists: { items: [{ id: "a1", name: "Sezen Aksu", images: [{ url: "https://i.scdn.co/image/a1" }] }] } });
      }
      return Response.json({ tracks: { items: [] } });
    });
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl, now: () => now.getTime() });
    expect(await catalog.searchArtist("Sezen Aksu")).toEqual({
      status: "found", item: { spotifyId: "a1", name: "Sezen Aksu", imageUrl: "https://i.scdn.co/image/a1" },
    });
    expect(await catalog.searchTrack("Yok Böyle Şarkı", "Sezen Aksu")).toEqual({ status: "not_found" });
    expect(tokenRequests).toBe(1);
  });

  it("returns the primary artist and accepts artwork only from https://i.scdn.co/", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("https://accounts.spotify.com")) return Response.json({ access_token: "tok", expires_in: 3600 });
      if (url.includes("type=artist")) {
        return Response.json({ artists: { items: [{ id: "a1", name: "Tarkan", images: [
          { url: "http://i.scdn.co/image/plain" }, { url: "https://i.scdn.co.evil.test/image/x" }, { url: "javascript:alert(1)" },
        ] }] } });
      }
      return Response.json({ tracks: { items: [{
        id: "t1", name: "Kuzu Kuzu", artists: [{ name: "Tarkan" }, { name: "Konuk" }],
        album: { images: [{ url: "https://evil.test/cover.jpg" }, { url: "https://i.scdn.co/image/t1" }] },
      }] } });
    });
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl, now: () => now.getTime() });
    expect(await catalog.searchArtist("Tarkan")).toEqual({
      status: "found", item: { spotifyId: "a1", name: "Tarkan", imageUrl: null },
    });
    expect(await catalog.searchTrack("Kuzu Kuzu", "Tarkan")).toEqual({
      status: "found", item: { spotifyId: "t1", title: "Kuzu Kuzu", primaryArtist: "Tarkan", imageUrl: "https://i.scdn.co/image/t1" },
    });
    expect(safeArtworkUrl([{ url: "https://user:pw@i.scdn.co/image/x" }])).toBeNull();
  });

  it("accepts a track only when title and primary artist both match the user's input", () => {
    const found = (title: string, primaryArtist: string | null) => ({
      status: "found" as const, item: { spotifyId: "t1", title, primaryArtist, imageUrl: "https://i.scdn.co/image/t1" },
    });
    expect(acceptTrack("gulumse", "sezen aksu", found("Gülümse", "Sezen Aksu")).status).toBe("found");
    expect(acceptTrack("gulumse", "sezen aksu", found("Gülümse", "SEZEN AKSU")).status).toBe("found");
    expect(acceptTrack("gulumse", "sezen aksu", found("Gülümse", "Tarkan"))).toEqual({ status: "not_found" });
    expect(acceptTrack("gulumse", "sezen aksu", found("Gülümse", null))).toEqual({ status: "not_found" });
    expect(acceptTrack("gulumse", "sezen aksu", found("Kuzu Kuzu", "Sezen Aksu"))).toEqual({ status: "not_found" });
    expect(acceptTrack("gulumse", "sezen aksu", { status: "unavailable" })).toEqual({ status: "unavailable" });
  });

  it("reports unavailable instead of throwing on network failure", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => { throw new DOMException("timeout", "TimeoutError"); });
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
  });
});

describe("vision output", () => {
  it("drops unreadable values and enforces limits instead of guessing", () => {
    expect(sanitizeVisionOutput({
      cards: ["top_artists"],
      topArtists: [" Sezen  Aksu ", "", "A", "B", "C", "D", "E"],
      topTracks: [{ title: "  ", artist: "X" }, { title: "Gülümse", artist: " " }],
      minutes: 12.5,
      topGenre: "  ",
      year: 1999,
      confidence: "medium",
    })).toEqual({
      cards: ["top_artists"],
      topArtists: ["Sezen Aksu", "A", "B", "C", "D"],
      topTracks: [{ title: "Gülümse", artist: null }],
      minutes: null,
      topGenre: null,
      year: null,
      confidence: "medium",
    });
  });
});

describe("outliers and matching", () => {
  it("flags implausible minutes and identical lists", () => {
    expect(outlierReasons({ minutes: 300_001, artistIds: ["a", "b"], trackIds: [] })).toEqual(["minutes"]);
    expect(outlierReasons({ minutes: 300_000, artistIds: ["a", "a", "a"], trackIds: ["t", "t"] }))
      .toEqual(["same_artists", "same_tracks"]);
    expect(outlierReasons({ minutes: 10, artistIds: ["a"], trackIds: ["t"] })).toEqual([]);
  });

  it("computes pg_trgm-compatible similarity", () => {
    expect(trigramSimilarity("sezen aksu", "sezen aksu")).toBe(1);
    expect(trigramSimilarity("sezen aksu", "sezen aksuu")).toBeGreaterThan(0.6);
    expect(trigramSimilarity("sezen aksu", "tarkan")).toBeLessThan(0.2);
  });
});
