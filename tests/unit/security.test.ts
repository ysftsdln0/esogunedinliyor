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
import { contentFingerprint, isContentHashConflict, outlierReasons, submitSchema } from "../../src/server/upload";
import { ENTRY_METHODS, MOCK_TURNSTILE_TOKEN_PREFIX, mockTurnstileToken } from "../../src/lib/upload-contract";
import { entryMethods } from "../../src/server/schema";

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
    expect(() => getTurnstileVerifier()).toThrow(ConfigError);
    expect(() => getMusicCatalog()).toThrow(ConfigError);
  });

  it("uses mock clients outside production when MOCK_EXTERNAL=1", () => {
    vi.stubEnv("MOCK_EXTERNAL", "1");
    vi.stubEnv("NODE_ENV", "test");
    expect(getTurnstileVerifier()).toBe(mockTurnstileVerifier);
    expect(getMusicCatalog()).toBe(mockCatalog);
  });

  it("does not fall back to mocks when real keys are missing", () => {
    vi.stubEnv("MOCK_EXTERNAL", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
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
    const key = rateLimitKey("submit", "203.0.113.9");
    expect(key.startsWith("submit:")).toBe(true);
    expect(key).not.toContain("203.0.113.9");
    expect(rateLimitKey("submit", "203.0.113.9")).toBe(key);
    expect(rateLimitKey("turnstile", "203.0.113.9")).not.toBe(key);
    expect(rateLimitKey("login", "203.0.113.9")).not.toBe(key);
    expect(rateLimitKey("rejected", "203.0.113.9")).not.toBe(key);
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

describe("turnstile", () => {
  const respond = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));

  it("accepts success, rejects failure and fails closed on network errors", async () => {
    const ok = respond({ success: true });
    expect(await createTurnstileVerifier("secret", { fetchImpl: ok }).verify("token", "submit")).toEqual({ ok: true });
    const sent = ok.mock.calls[0][1]?.body;
    expect(sent instanceof URLSearchParams && sent.get("remoteip")).toBe(null);

    expect(await createTurnstileVerifier("secret", { fetchImpl: respond({ success: false }) }).verify("token", "submit"))
      .toEqual({ ok: false, reason: "rejected" });
    expect(await createTurnstileVerifier("secret", { fetchImpl: respond({}, 500) }).verify("token", "submit"))
      .toEqual({ ok: false, reason: "unavailable" });
    const offline = vi.fn<typeof fetch>(async () => { throw new TypeError("fetch failed"); });
    expect(await createTurnstileVerifier("secret", { fetchImpl: offline }).verify("token", "submit"))
      .toEqual({ ok: false, reason: "unavailable" });
    expect(await createTurnstileVerifier("secret", { fetchImpl: ok }).verify("", "submit")).toEqual({ ok: false, reason: "missing" });
  });

  it("validates hostname and action from Siteverify", async () => {
    const strict = (body: unknown) => createTurnstileVerifier("secret", {
      fetchImpl: respond(body), expectedHostname: "wrapped.example", strictAction: true,
    });
    expect(await strict({ success: true, hostname: "wrapped.example", action: "submit" }).verify("t", "submit")).toEqual({ ok: true });
    const mismatch = { ok: false, reason: "mismatch" };
    expect(await strict({ success: true, hostname: "evil.test", action: "submit" }).verify("t", "submit")).toEqual(mismatch);
    expect(await strict({ success: true, action: "submit" }).verify("t", "submit")).toEqual(mismatch);
    expect(await strict({ success: true, hostname: "wrapped.example", action: "parse" }).verify("t", "submit")).toEqual(mismatch);
    expect(await strict({ success: true, hostname: "wrapped.example", action: "" }).verify("t", "submit")).toEqual(mismatch);
    expect(await strict({ success: true, hostname: "wrapped.example" }).verify("t", "submit")).toEqual(mismatch);

    const lenient = (body: unknown) => createTurnstileVerifier("secret", { fetchImpl: respond(body) });
    expect(await lenient({ success: true, hostname: "example.com", action: "" }).verify("t", "submit")).toEqual({ ok: true });
    expect(await lenient({ success: true, hostname: "example.com", action: "parse" }).verify("t", "submit")).toEqual(mismatch);
  });

  it("checks the APP_ORIGIN hostname and exact action in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MOCK_EXTERNAL", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    vi.stubEnv("APP_ORIGIN", "https://wrapped.example");
    const fetchMock = respond({ success: true, hostname: "staging.wrapped.example", action: "submit" });
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(await getTurnstileVerifier().verify("t", "submit")).toEqual({ ok: false, reason: "mismatch" });
      fetchMock.mockImplementation(async () => Response.json({ success: true, hostname: "wrapped.example", action: "submit" }));
      expect(await getTurnstileVerifier().verify("t", "submit")).toEqual({ ok: true });
      vi.stubEnv("APP_ORIGIN", "");
      expect(() => getTurnstileVerifier()).toThrow(ConfigError);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("mock turnstile", () => {
  it("honors the action encoded in mock widget tokens", async () => {
    expect(await mockTurnstileVerifier.verify(mockTurnstileToken("submit", 2), "submit")).toEqual({ ok: true });
    // Kaldırılan okuma widget'ının tokenı gibi başka bir action için üretilmiş token reddedilir.
    expect(await mockTurnstileVerifier.verify(`${MOCK_TURNSTILE_TOKEN_PREFIX}parse:1`, "submit")).toEqual({ ok: false, reason: "mismatch" });
    expect(await mockTurnstileVerifier.verify("mock-turnstile:", "submit")).toEqual({ ok: false, reason: "mismatch" });
  });

  it("keeps plain test tokens, the fail token and empty tokens working", async () => {
    expect(await mockTurnstileVerifier.verify("ok", "submit")).toEqual({ ok: true });
    expect(await mockTurnstileVerifier.verify("mock-turnstile-fail", "submit")).toEqual({ ok: false, reason: "rejected" });
    expect(await mockTurnstileVerifier.verify("", "submit")).toEqual({ ok: false, reason: "missing" });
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
        return Response.json({ artists: { items: [{ id: "a1", name: "Sezen Aksu", images: [{ url: "https://i.scdn.co/image/ab6761610000e5eb0a1b2c3d4e5f60718293a4b5" }] }] } });
      }
      return Response.json({ tracks: { items: [] } });
    });
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl, now: () => now.getTime() });
    expect(await catalog.searchArtist("Sezen Aksu")).toEqual({
      status: "found", item: { spotifyId: "a1", name: "Sezen Aksu", imageUrl: "https://i.scdn.co/image/ab6761610000e5eb0a1b2c3d4e5f60718293a4b5" },
    });
    expect(await catalog.searchTrack("Yok Böyle Şarkı", "Sezen Aksu")).toEqual({ status: "not_found" });
    expect(tokenRequests).toBe(1);
  });

  it("returns the primary artist and accepts artwork only from https://i.scdn.co/image/<hex>", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("https://accounts.spotify.com")) return Response.json({ access_token: "tok", expires_in: 3600 });
      if (url.includes("type=artist")) {
        return Response.json({ artists: { items: [{ id: "a1", name: "Tarkan", images: [
          { url: "http://i.scdn.co/image/ab67616d0000b273" }, { url: "https://i.scdn.co.evil.test/image/ab67616d0000b273" },
          { url: "javascript:alert(1)" }, { url: "https://i.scdn.co/image/not-hex-id" },
        ] }] } });
      }
      return Response.json({ tracks: { items: [{
        id: "t1", name: "Kuzu Kuzu", artists: [{ name: "Tarkan" }, { name: "Konuk" }],
        album: { images: [{ url: "https://evil.test/cover.jpg" }, { url: "https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5" }] },
      }] } });
    });
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl, now: () => now.getTime() });
    expect(await catalog.searchArtist("Tarkan")).toEqual({
      status: "found", item: { spotifyId: "a1", name: "Tarkan", imageUrl: null },
    });
    expect(await catalog.searchTrack("Kuzu Kuzu", "Tarkan")).toEqual({
      status: "found", item: { spotifyId: "t1", title: "Kuzu Kuzu", primaryArtist: "Tarkan", imageUrl: "https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5" },
    });
    expect(safeArtworkUrl([{ url: "https://user:pw@i.scdn.co/image/ab67616d0000b273" }])).toBeNull();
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

describe("submission input", () => {
  const valid = {
    turnstileToken: "ok",
    facultyId: "fen",
    classYear: null,
    topArtists: ["Sezen Aksu", "Tarkan"],
    topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
    minutes: 42_000,
    topGenre: null,
    kvkkConsent: true,
    entryMethod: "ocr",
    ocrCorrections: 3,
  };
  const errorsOf = (input: Record<string, unknown>) => {
    const result = submitSchema.safeParse(input);
    const errors: Record<string, string> = {};
    // Sunucudaki `fieldErrors` gibi her alanın ilk hatası.
    if (!result.success) for (const { path, message } of result.error.issues) errors[path.join(".")] ??= message;
    return errors;
  };

  it("keeps the schema's entry methods in sync with the client contract", () => {
    expect([...entryMethods]).toEqual([...ENTRY_METHODS]);
  });

  it("accepts OCR and manual entries within bounds", () => {
    expect(submitSchema.safeParse(valid).success).toBe(true);
    expect(submitSchema.safeParse({ ...valid, entryMethod: "manual", ocrCorrections: 0 }).success).toBe(true);
    expect(submitSchema.safeParse({ ...valid, ocrCorrections: 20 }).success).toBe(true);
  });

  it("rejects out-of-range corrections, unknown entry methods and corrections on manual entries", () => {
    expect(errorsOf({ ...valid, ocrCorrections: 21 })).toEqual({ ocrCorrections: "Düzeltme sayısı en fazla 20 olabilir." });
    expect(errorsOf({ ...valid, ocrCorrections: -1 })).toEqual({ ocrCorrections: "Düzeltme sayısı 0'dan küçük olamaz." });
    expect(errorsOf({ ...valid, ocrCorrections: 1.5 })).toEqual({ ocrCorrections: "Düzeltme sayısı tam sayı olmalı." });
    expect(errorsOf({ ...valid, entryMethod: "vision" })).toEqual({ entryMethod: "Geçerli bir giriş yöntemi seç." });
    expect(errorsOf({ ...valid, entryMethod: "manual", ocrCorrections: 2 })).toEqual({ ocrCorrections: "Elle girişte düzeltme sayısı 0 olmalı." });
    expect(errorsOf({ ...valid, ocrCorrections: undefined })).toHaveProperty("ocrCorrections");
  });

  it("rejects repeated artists and tracks after normalization", () => {
    expect(errorsOf({ ...valid, topArtists: ["Sezen Aksu", "Tarkan", "SEZEN  AKSU"] }))
      .toEqual({ "topArtists.2": "Bu sanatçı listede zaten var." });
    expect(errorsOf({
      ...valid,
      topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }, { title: "gulumse", artist: "sezen aksu" }, { title: "Gülümse", artist: "Tarkan" }],
    })).toEqual({ "topTracks.1.title": "Bu şarkı listede zaten var." });
    expect(errorsOf({ ...valid, topTracks: [{ title: "Gülümse", artist: " " }] }))
      .toEqual({ "topTracks.0.artist": "Bu alan boş olamaz." });
  });
});

describe("content fingerprint", () => {
  const content = {
    topArtists: ["Sezen Aksu", "Tarkan"],
    topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
    minutes: 42_000,
  };

  it("is a keyed 32-byte digest that ignores spelling noise but not order or minutes", () => {
    const hash = contentFingerprint(content);
    expect(hash).toHaveLength(32);
    expect(hash.toString("latin1")).not.toContain("Sezen");
    expect(contentFingerprint({ ...content, topArtists: ["SEZEN  AKSU", "tarkan"] })).toEqual(hash);
    expect(contentFingerprint({ ...content, topArtists: ["Tarkan", "Sezen Aksu"] })).not.toEqual(hash);
    expect(contentFingerprint({ ...content, minutes: 42_001 })).not.toEqual(hash);
    expect(contentFingerprint({ ...content, topTracks: [{ title: "Gülümse", artist: "Tarkan" }] })).not.toEqual(hash);
    vi.stubEnv("APP_SECRET", `${SECRET}-rotated`);
    expect(contentFingerprint(content)).not.toEqual(hash);
  });

  it("recognizes only the content hash unique violation", () => {
    const pgError = (code: string, constraint: string) => Object.assign(new Error("duplicate key"), { code, constraint_name: constraint });
    expect(isContentHashConflict(new Error("wrapped", { cause: pgError("23505", "submissions_content_hash_unique") }))).toBe(true);
    expect(isContentHashConflict(pgError("23505", "submissions_token_hash_unique"))).toBe(false);
    expect(isContentHashConflict(pgError("23514", "submissions_content_hash_unique"))).toBe(false);
    expect(isContentHashConflict("23505")).toBe(false);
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
