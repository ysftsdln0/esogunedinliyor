import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { REVEAL_AT } from "../../src/config/site";
import { getDashboard } from "../../src/server/admin";
import { attemptLogin, verifySessionValue } from "../../src/server/admin-auth";
import { ADMIN_COOKIE } from "../../src/server/cookies";
import { hashPassword } from "../../src/server/password";
import { events, submissions } from "../../src/server/schema";
import { submitWrappedCore } from "../../src/server/upload";
import { connectTestDb } from "./database";
import {
  BASE_NOW, markLegacyManual, resetUploadTables, stubUploadEnv, submitContext, submitInput,
} from "./upload-fixtures";

const request = vi.hoisted(() => ({
  headers: new Headers(),
  cookies: new Map<string, string>(),
}));

vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({
    get: (name: string) => (request.cookies.has(name) ? { name, value: request.cookies.get(name) } : undefined),
    set: (name: string, value: string, options?: { maxAge?: number }) => {
      if (options?.maxAge === 0) request.cookies.delete(name);
      else request.cookies.set(name, value);
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); },
}));
vi.mock("next/server", () => ({ connection: async () => undefined }));

const { db, close } = connectTestDb();
const PASSWORD = "panel-parolasi-2026";
let passwordHash = "";

const actions = await import("../../src/server/actions/admin");
const session = await import("../../src/server/admin-session");

function loginForm(password: string) {
  const form = new FormData();
  form.set("password", password);
  return form;
}

function sameOrigin(ip = "203.0.113.5") {
  request.headers = new Headers({ host: "wrapped.test", origin: "https://wrapped.test", "x-real-ip": ip });
}

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD, 1024);
});

beforeEach(async () => {
  stubUploadEnv();
  vi.stubEnv("DATABASE_URL", process.env.TEST_DATABASE_URL ?? "");
  vi.stubEnv("ADMIN_PASSWORD_HASH", passwordHash);
  vi.stubEnv("TRUST_PROXY", "1");
  request.cookies.clear();
  sameOrigin();
  await resetUploadTables(db);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  const shared = (globalThis as typeof globalThis & { wrappedDb?: { $client: { end: () => Promise<void> } } }).wrappedDb;
  await shared?.$client.end();
  await close();
});

async function seedSubmissions(count: number, base = BASE_NOW, offset = 0) {
  const tokens: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const now = new Date(base.getTime() - index * 3_600_000);
    const ip = `198.51.100.${offset + index + 1}`;
    // Her dördüncü gönderim eski (elle giriş kapanmadan önceki) `manual` kayıt;
    // OCR gönderimlerinde index % 3 alan düzeltilmiş.
    const manual = index % 4 === 0;
    const { issuedToken } = await submitWrappedCore(submitContext(db, { now, ip }), submitInput({
      facultyId: index < 11 ? "tip" : "hukuk",
      departmentId: index < 11 ? "tip" : index === 11 ? "hukuk" : "hukuk-diger",
      classYear: index % 2 === 0 ? "1" : null,
      topArtists: index % 3 === 0 ? ["Tarkan", "Sezen Aksu"] : ["Sezen Aksu", "Duman"],
      minutes: 10_000 + offset + index,
      ocrCorrections: manual ? 0 : index % 3,
    }));
    if (!issuedToken) throw new Error("submit failed");
    if (manual) await markLegacyManual(db, issuedToken);
    tokens.push(issuedToken);
  }
  return tokens;
}

describe("panel login", () => {
  it("is disabled without ADMIN_PASSWORD_HASH", async () => {
    vi.stubEnv("ADMIN_PASSWORD_HASH", "");
    expect(await actions.loginAdmin(null, loginForm(PASSWORD)))
      .toMatchObject({ ok: false, error: { code: "admin_disabled" } });
  });

  it("rejects a wrong password and sets no cookie", async () => {
    expect(await actions.loginAdmin(null, loginForm("yanlis-parola"))).toEqual({
      ok: false, error: { code: "invalid_credentials", message: "Parola hatalı." },
    });
    expect(request.cookies.has(ADMIN_COOKIE)).toBe(false);
  });

  it("sets a signed session cookie and redirects on success", async () => {
    await expect(actions.loginAdmin(null, loginForm(PASSWORD))).rejects.toThrow("REDIRECT:/panel");
    const value = request.cookies.get(ADMIN_COOKIE);
    expect(value).toBeDefined();
    expect(value).not.toContain(PASSWORD);
    expect(verifySessionValue(value, new Date(), passwordHash)).toBe(true);
    expect(await session.isAdminAuthenticated()).toBe(true);

    await expect(actions.logoutAdmin()).rejects.toThrow("REDIRECT:/panel/giris");
    expect(request.cookies.has(ADMIN_COOKIE)).toBe(false);
  });

  it("rejects cross-origin and Origin-less login posts", async () => {
    request.headers = new Headers({ host: "wrapped.test", origin: "https://evil.test" });
    expect(await actions.loginAdmin(null, loginForm(PASSWORD))).toMatchObject({ ok: false, error: { code: "origin_rejected" } });
    request.headers = new Headers({ host: "wrapped.test" });
    expect(await actions.loginAdmin(null, loginForm(PASSWORD))).toMatchObject({ ok: false, error: { code: "origin_rejected" } });
  });

  it("fails closed in production when the proxy or origin is misconfigured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ORIGIN", "https://wrapped.test");
    const misconfigured = { ok: false, error: { code: "server_misconfigured" } };

    request.headers = new Headers({ host: "wrapped.test", origin: "https://wrapped.test" });
    expect(await actions.loginAdmin(null, loginForm(PASSWORD))).toMatchObject(misconfigured);
    request.headers = new Headers({ host: "wrapped.test", origin: "https://wrapped.test", "x-real-ip": "bogus" });
    expect(await actions.fetchDashboard()).toMatchObject(misconfigured);

    sameOrigin();
    vi.stubEnv("TRUST_PROXY", "0");
    expect(await actions.loginAdmin(null, loginForm(PASSWORD))).toMatchObject(misconfigured);
    vi.stubEnv("TRUST_PROXY", "1");
    vi.stubEnv("APP_ORIGIN", "http://wrapped.test");
    expect(await actions.setFlagged({ submissionId: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b", flagged: true }))
      .toMatchObject(misconfigured);
    vi.stubEnv("APP_ORIGIN", "");
    expect(await actions.loginAdmin(null, loginForm(PASSWORD))).toMatchObject(misconfigured);

    const rows = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "server_misconfigured"));
    expect(rows.map(({ meta }) => meta.reason)).toEqual(["client_ip", "client_ip", "trust_proxy", "app_origin", "app_origin"]);
    expect(JSON.stringify(rows)).not.toContain("203.0.113");
    expect(request.cookies.has(ADMIN_COOKIE)).toBe(false);

    vi.stubEnv("APP_ORIGIN", "https://wrapped.test");
    request.headers = new Headers({ host: "evil.test", "x-forwarded-host": "evil.test", origin: "https://evil.test", "x-real-ip": "203.0.113.5" });
    expect(await actions.loginAdmin(null, loginForm(PASSWORD))).toMatchObject({ ok: false, error: { code: "origin_rejected" } });
    sameOrigin();
    await expect(actions.loginAdmin(null, loginForm(PASSWORD))).rejects.toThrow("REDIRECT:/panel");
  });

  it("limits login attempts to 5 per 15 minutes per IP", async () => {
    const context = { db, now: BASE_NOW, ip: "203.0.113.50" };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(await attemptLogin(context, "yanlis")).toEqual({ ok: false, code: "invalid_credentials" });
    }
    expect(await attemptLogin(context, PASSWORD)).toEqual({ ok: false, code: "rate_limited", retryAfterSeconds: 900 });
    expect(await attemptLogin({ ...context, ip: "203.0.113.51" }, PASSWORD)).toMatchObject({ ok: true });
    const later = new Date(BASE_NOW.getTime() + 15 * 60_000);
    expect(await attemptLogin({ ...context, now: later }, PASSWORD)).toMatchObject({ ok: true });
    const [event] = await db.select().from(events).where(eq(events.type, "rate_limited"));
    expect(event.meta).toEqual({ bucket: "login" });
  });
});

describe("panel data access", () => {
  it("denies unauthenticated or tampered sessions", async () => {
    expect(await actions.fetchDashboard()).toMatchObject({ ok: false, error: { code: "unauthorized" } });
    expect(await session.getAdminDashboard()).toBeNull();
    request.cookies.set(ADMIN_COOKIE, "v1.9999999999999.nonce.forged");
    expect(await actions.fetchDashboard()).toMatchObject({ ok: false, error: { code: "unauthorized" } });
    expect(await actions.setFlagged({ submissionId: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b", flagged: true }))
      .toMatchObject({ ok: false, error: { code: "unauthorized" } });
  });

  it("toggles flagged with a valid session and same-origin request", async () => {
    await seedSubmissions(1, new Date(Date.now() - 60_000));
    const [{ id }] = await db.select({ id: submissions.id }).from(submissions);
    await expect(actions.loginAdmin(null, loginForm(PASSWORD))).rejects.toThrow("REDIRECT:/panel");

    request.headers = new Headers({ host: "wrapped.test", origin: "https://evil.test" });
    expect(await actions.setFlagged({ submissionId: id, flagged: true })).toMatchObject({ ok: false, error: { code: "origin_rejected" } });
    sameOrigin();

    expect(await actions.setFlagged({ submissionId: id, flagged: true })).toEqual({ ok: true, data: { submissionId: id, flagged: true } });
    expect((await db.select({ flagged: submissions.flagged }).from(submissions))[0].flagged).toBe(true);
    expect(await actions.setFlagged({ submissionId: id, flagged: false })).toMatchObject({ ok: true });
    expect((await db.select({ flagged: submissions.flagged }).from(submissions))[0].flagged).toBe(false);

    expect(await actions.setFlagged({ submissionId: "nope", flagged: true })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await actions.setFlagged({ submissionId: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b", flagged: true }))
      .toMatchObject({ ok: false, error: { code: "not_found" } });
    const flagEvents = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "flagged"));
    expect(flagEvents.map(({ meta }) => meta)).toEqual([{ source: "admin", flagged: true }, { source: "admin", flagged: false }]);

    const result = await actions.fetchDashboard();
    expect(result).toMatchObject({ ok: true, data: { counters: { total: 1 } } });
  });
});

describe("getDashboard", () => {
  it("summarises live data regardless of the reveal gate", async () => {
    await seedSubmissions(13);
    const [newest] = await db.select({ id: submissions.id }).from(submissions).where(eq(submissions.minutes, 10_000));
    await db.update(submissions).set({ flagged: true }).where(eq(submissions.id, newest.id));
    await db.insert(events).values([
      // Görsel okuma olayları yalnızca sayılır (okundu / hata); meta panele çıkmaz.
      { type: "parse_fail", meta: { reason: "vision_timeout" }, createdAt: BASE_NOW },
      { type: "parse_ok", meta: {}, createdAt: BASE_NOW },
      { type: "spotify_miss", meta: { kind: "artist", reason: "not_found" }, createdAt: BASE_NOW },
      { type: "duplicate_rejected", meta: { stage: "check" }, createdAt: BASE_NOW },
      { type: "duplicate_rejected", meta: { stage: "check" }, createdAt: new Date(BASE_NOW.getTime() - 25 * 3_600_000) },
    ]);
    expect(BASE_NOW.getTime()).toBeLessThan(Date.parse(REVEAL_AT));

    const dashboard = await getDashboard(db, BASE_NOW);
    expect(dashboard.counters).toEqual({
      total: 13, last24h: 13, last1h: 1, flagged: 1,
      revealAt: new Date(REVEAL_AT).toISOString(), msUntilReveal: Date.parse(REVEAL_AT) - BASE_NOW.getTime(),
    });

    expect(dashboard.hourly).toHaveLength(72);
    expect(dashboard.hourly.at(-1)).toEqual({ hour: "2026-12-05T12:00:00.000Z", count: 1 });
    expect(dashboard.hourly.reduce((sum, { count }) => sum + count, 0)).toBe(13);

    const tip = dashboard.faculties.find(({ id }) => id === "tip");
    const hukuk = dashboard.faculties.find(({ id }) => id === "hukuk");
    expect(tip).toMatchObject({ participants: 10, belowThreshold: false });
    expect(hukuk).toMatchObject({ participants: 2, avgMinutes: 10_012, belowThreshold: true });
    expect(dashboard.faculties.find(({ id }) => id === "ziraat")).toMatchObject({ participants: 0, avgMinutes: null, belowThreshold: true });
    expect(dashboard.faculties).toHaveLength(13);

    expect(dashboard.classYears).toEqual([{ classYear: "1", count: 6 }, { classYear: null, count: 6 }]);
    expect(dashboard.topArtists[0]).toEqual({ rank: 1, name: "Sezen Aksu", listeners: 12, firstPlaceCount: 8 });
    expect(dashboard.topArtists.map(({ name }) => name)).toEqual(["Sezen Aksu", "Duman", "Tarkan"]);
    expect(dashboard.topTracks[0]).toMatchObject({ rank: 1, title: "Gülümse", artist: "Sezen Aksu", listeners: 12 });

    // Spotify yalnızca yerel katalogda olmayan adlar için aranır: ilk gönderimde 2 sanatçı + 2 şarkı, sonra Duman.
    // 13 gönderimin 4'ü elle (0, 4, 8, 12); 9 OCR gönderiminde toplam 9 düzeltme.
    expect(dashboard.pipeline).toEqual({
      submissions: 13, ocrSubmissions: 9, manualSubmissions: 4, ocrShare: 9 / 13, avgOcrCorrections: 1,
      duplicateRejected: 1, rateLimited: 0, botCheckFail: 0,
      flagged: 0, spotifyLookups: 5, spotifyMisses: 1, spotifyMatchRate: 0.8,
      imageReads: 1, imageReadFailures: 1,
    });

    expect(dashboard.recent).toHaveLength(13);
    expect(dashboard.recent[0]).toMatchObject({
      minutes: 10_000, flagged: true, facultyShortName: "Tıp", departmentShortName: "Tıp", topArtist: "Tarkan", classYear: "1",
    });

    // Tüm bölümler ("Diğer bölüm" dahil) panelde; katılımcıya göre azalan, işaretliler hariç.
    expect(dashboard.departments).toHaveLength(65);
    expect(dashboard.departments.slice(0, 3)).toEqual([
      {
        id: "tip", name: "Tıp", shortName: "Tıp", facultyId: "tip", facultyShortName: "Tıp",
        participants: 10, avgMinutes: 10_006, storyVisibility: "visible",
      },
      {
        id: "hukuk-diger", name: "Diğer bölüm", shortName: "Diğer", facultyId: "hukuk", facultyShortName: "Hukuk",
        participants: 1, avgMinutes: 10_012, storyVisibility: "other",
      },
      {
        id: "hukuk", name: "Hukuk", shortName: "Hukuk", facultyId: "hukuk", facultyShortName: "Hukuk",
        participants: 1, avgMinutes: 10_011, storyVisibility: "below-threshold",
      },
    ]);
    expect(dashboard.departments.find(({ id }) => id === "bilgisayar-muhendisligi"))
      .toMatchObject({ participants: 0, avgMinutes: null, storyVisibility: "below-threshold" });
    expect(dashboard.departments.find(({ id }) => id === "tip-diger"))
      .toMatchObject({ participants: 0, storyVisibility: "other" });
    expect(dashboard.departmentUnspecified).toBe(0);
    expect(JSON.stringify(dashboard)).not.toMatch(/198\.51\.100/);
  });

  it("counts ALTCHA failures together with legacy Turnstile rows", async () => {
    const recent = new Date(BASE_NOW.getTime() - 3_600_000);
    await db.insert(events).values([
      { type: "bot_check_fail", createdAt: recent, meta: { stage: "submit", reason: "replayed" } },
      { type: "bot_check_fail", createdAt: recent, meta: { stage: "submit", reason: "expired" } },
      { type: "turnstile_fail", createdAt: recent, meta: { stage: "submit", reason: "rejected" } },
    ]);
    expect((await getDashboard(db, BASE_NOW)).pipeline.botCheckFail).toBe(3);
  });

  it("counts image reads and read failures from the last 24 hours", async () => {
    const recent = new Date(BASE_NOW.getTime() - 3_600_000);
    const old = new Date(BASE_NOW.getTime() - 25 * 3_600_000);
    await db.insert(events).values([
      { type: "parse_ok", createdAt: recent, meta: { model: "gemini-3.8-flash", fallback: false, ms: 900, wrapped: true } },
      { type: "parse_ok", createdAt: recent, meta: { model: "gemini-3.5-flash-lite", fallback: true, ms: 9_000, wrapped: true } },
      { type: "parse_fail", createdAt: recent, meta: { reason: "upstream" } },
      { type: "parse_ok", createdAt: old, meta: { model: "gemini-3.8-flash", fallback: false, ms: 900, wrapped: true } },
    ]);
    expect((await getDashboard(db, BASE_NOW)).pipeline).toMatchObject({ imageReads: 2, imageReadFailures: 1 });
  });

  it("counts only the last 24 hours of submissions in pipeline health", async () => {
    await seedSubmissions(2, new Date(BASE_NOW.getTime() - 23 * 3_600_000));
    await seedSubmissions(1, new Date(BASE_NOW.getTime() - 25 * 3_600_000), 50);
    const { pipeline } = await getDashboard(db, BASE_NOW);
    // Pencere içinde: index 0 (elle, 23 saat önce) ve index 1 (OCR, 1 düzeltme, 24 saat önce).
    expect(pipeline).toMatchObject({ submissions: 2, ocrSubmissions: 1, manualSubmissions: 1, ocrShare: 0.5, avgOcrCorrections: 1 });
  });

  it("badges departments hidden by complementary suppression like the story does", async () => {
    // 10 kişi Tıp + 1 kişi "Diğer": Tıp yayımlansa fakülte farkı tek kişiyi açığa çıkarırdı.
    await db.insert(submissions).values([
      ...Array.from({ length: 10 }, (_, index) => ({
        tokenHash: Buffer.alloc(32, index + 1), facultyId: "tip", departmentId: "tip",
        minutes: 1_000 + index, entryMethod: "manual" as const, createdAt: BASE_NOW,
      })),
      { tokenHash: Buffer.alloc(32, 50), facultyId: "tip", departmentId: "tip-diger", minutes: 9_999, entryMethod: "manual", createdAt: BASE_NOW },
    ]);
    const dashboard = await getDashboard(db, BASE_NOW);
    expect(dashboard.faculties.find(({ id }) => id === "tip")).toMatchObject({ participants: 11, belowThreshold: false });
    expect(dashboard.departments.find(({ id }) => id === "tip"))
      .toMatchObject({ participants: 10, storyVisibility: "complementary" });
    expect(dashboard.departments.find(({ id }) => id === "tip-diger"))
      .toMatchObject({ participants: 1, storyVisibility: "other" });
  });

  it("counts legacy submissions without a department as unspecified", async () => {
    await seedSubmissions(1);
    await db.insert(submissions).values([
      { tokenHash: Buffer.alloc(32, 1), facultyId: "fen", minutes: 100, entryMethod: "manual", createdAt: BASE_NOW },
      { tokenHash: Buffer.alloc(32, 2), facultyId: "fen", minutes: 200, entryMethod: "manual", createdAt: BASE_NOW, flagged: true },
    ]);
    const dashboard = await getDashboard(db, BASE_NOW);
    expect(dashboard.departmentUnspecified).toBe(1);
    expect(dashboard.departments.reduce((sum, { participants }) => sum + participants, 0)).toBe(1);
    const legacy = dashboard.recent.find(({ minutes }) => minutes === 100);
    expect(legacy).toMatchObject({ facultyShortName: "Fen", departmentShortName: null });
  });

  it("handles an empty database", async () => {
    const dashboard = await getDashboard(db, BASE_NOW);
    expect(dashboard.counters.total).toBe(0);
    expect(dashboard.hourly.every(({ count }) => count === 0)).toBe(true);
    expect(dashboard.topArtists).toEqual([]);
    expect(dashboard.recent).toEqual([]);
    expect(dashboard.departmentUnspecified).toBe(0);
    expect(dashboard.departments.every(({ participants, avgMinutes }) => participants === 0 && avgMinutes === null)).toBe(true);
    expect(dashboard.pipeline).toMatchObject({ submissions: 0, ocrShare: null, avgOcrCorrections: null });
    expect(dashboard.pipeline.spotifyMatchRate).toBeNull();
    expect(await db.execute(sql`select 1`)).toHaveLength(1);
  });
});
