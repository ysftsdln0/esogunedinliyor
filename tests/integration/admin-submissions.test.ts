import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { count, eq } from "drizzle-orm";
import { getDashboard } from "../../src/server/admin";
import { findSubmissionIdByToken } from "../../src/server/card-lookup";
import { ADMIN_COOKIE } from "../../src/server/cookies";
import { hashPassword } from "../../src/server/password";
import {
  artists, coverImages, events, submissionArtists, submissions, submissionTracks, tracks,
} from "../../src/server/schema";
import { submitWrappedCore } from "../../src/server/upload";
import { connectTestDb } from "./database";
import { markLegacyManual, resetUploadTables, stubUploadEnv, submitContext, submitInput } from "./upload-fixtures";

const request = vi.hoisted(() => ({
  headers: new Headers(),
  cookies: new Map<string, string>(),
  updatedTags: [] as string[],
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
vi.mock("next/cache", () => ({
  updateTag: (tag: string) => { request.updatedTags.push(tag); },
}));

const { db, close } = connectTestDb();
const PASSWORD = "panel-parolasi-2026";
const UNKNOWN_ID = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let passwordHash = "";

const actions = await import("../../src/server/actions/admin");

function sameOrigin() {
  request.headers = new Headers({ host: "wrapped.test", origin: "https://wrapped.test", "x-real-ip": "203.0.113.5" });
}

async function login() {
  const form = new FormData();
  form.set("password", PASSWORD);
  await expect(actions.loginAdmin(null, form)).rejects.toThrow("REDIRECT:/panel");
}

/** İstanbul takvim günü (`YYYY-MM-DD`). */
function istanbulDay(date: Date): string {
  return new Date(date.getTime() + 3 * HOUR).toISOString().slice(0, 10);
}

interface Seed {
  token: string;
  id: string;
  createdAt: Date;
}

let seedCounter = 0;
async function seed(overrides: Record<string, unknown>, createdAt = new Date(Date.now() - 60_000)): Promise<Seed> {
  seedCounter += 1;
  // Eski `manual` kayıt: elle giriş kapalı olduğu için OCR olarak gönderilip işaretlenir.
  const { entryMethod, ...rest } = overrides;
  const legacyManual = entryMethod === "manual";
  const outcome = await submitWrappedCore(
    submitContext(db, { now: createdAt, ip: `198.51.100.${seedCounter}` }),
    submitInput(legacyManual ? rest : overrides, seedCounter),
  );
  if (!outcome.issuedToken) throw new Error(`submit failed: ${JSON.stringify(outcome.result)}`);
  if (legacyManual) await markLegacyManual(db, outcome.issuedToken);
  const id = await findSubmissionIdByToken(db, outcome.issuedToken);
  if (!id) throw new Error("seeded submission not found");
  return { token: outcome.issuedToken, id, createdAt };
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
  request.updatedTags = [];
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

async function rowCount(table: typeof submissionArtists | typeof submissionTracks, submissionId: string) {
  const [row] = await db.select({ n: count() }).from(table).where(eq(table.submissionId, submissionId));
  return row.n;
}

async function coverNames() {
  const artistCovers = await db.select({ name: artists.name }).from(coverImages)
    .innerJoin(artists, eq(artists.id, coverImages.refId)).where(eq(coverImages.kind, "artist"));
  const trackCovers = await db.select({ title: tracks.title }).from(coverImages)
    .innerJoin(tracks, eq(tracks.id, coverImages.refId)).where(eq(coverImages.kind, "track"));
  return {
    artists: artistCovers.map(({ name }) => name).sort(),
    tracks: trackCovers.map(({ title }) => title).sort(),
  };
}

describe("deleteSubmission", () => {
  it("deletes the submission, cascades its ranks, prunes orphaned covers and drops it from stats", async () => {
    const tarkan = await seed({
      topArtists: ["Tarkan", "Sezen Aksu"],
      topTracks: [{ title: "Kuzu Kuzu", artist: "Tarkan" }],
    });
    const sezen = await seed({
      topArtists: ["Sezen Aksu", "Duman"],
      topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
    });
    expect(await coverNames()).toEqual({ artists: ["Duman", "Sezen Aksu", "Tarkan"], tracks: ["Gülümse", "Kuzu Kuzu"] });
    await login();

    expect(await actions.deleteSubmission({ submissionId: tarkan.id, confirm: true }))
      .toEqual({ ok: true, data: { submissionId: tarkan.id } });

    expect(await db.select().from(submissions).where(eq(submissions.id, tarkan.id))).toEqual([]);
    expect(await rowCount(submissionArtists, tarkan.id)).toBe(0);
    expect(await rowCount(submissionTracks, tarkan.id)).toBe(0);
    expect(await rowCount(submissionArtists, sezen.id)).toBe(2);
    expect(await rowCount(submissionTracks, sezen.id)).toBe(1);
    // Tarkan ve "Kuzu Kuzu" artık hiçbir gönderimde yok; Sezen Aksu öbür gönderimde kaldığı için kapağı durur.
    expect(await coverNames()).toEqual({ artists: ["Duman", "Sezen Aksu"], tracks: ["Gülümse"] });
    // Katalog satırları (kişisel veri değil) kalır.
    expect(await db.select({ id: artists.id }).from(artists).where(eq(artists.name, "Tarkan"))).toHaveLength(1);

    // Token artık hiçbir karta açılmaz; kampüs istatistiği önbelleği düşürüldü.
    expect(await findSubmissionIdByToken(db, tarkan.token)).toBeNull();
    expect(request.updatedTags).toEqual(["campus-stats"]);

    const dashboard = await getDashboard(db, new Date());
    expect(dashboard.counters.total).toBe(1);
    expect(dashboard.recent.map(({ id }) => id)).toEqual([sezen.id]);
    expect(dashboard.topArtists.map(({ name }) => name)).toEqual(["Sezen Aksu", "Duman"]);
    expect(dashboard.topTracks.map(({ title }) => title)).toEqual(["Gülümse"]);

    const deletions = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "submission_deleted"));
    expect(deletions.map(({ meta }) => meta)).toEqual([{ source: "admin", coversPruned: 2 }]);
    const serialized = JSON.stringify(deletions);
    for (const secret of [tarkan.id, tarkan.token, "203.0.113", "198.51.100", "Tarkan", "Kuzu"]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("returns not_found for a repeated or unknown delete without writing another event", async () => {
    const { id } = await seed({});
    await login();
    expect(await actions.deleteSubmission({ submissionId: id, confirm: true })).toMatchObject({ ok: true });
    expect(await actions.deleteSubmission({ submissionId: id, confirm: true }))
      .toMatchObject({ ok: false, error: { code: "not_found", message: "Kayıt bulunamadı." } });
    expect(await actions.deleteSubmission({ submissionId: UNKNOWN_ID, confirm: true }))
      .toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(await db.select().from(events).where(eq(events.type, "submission_deleted"))).toHaveLength(1);
    expect(request.updatedTags).toEqual(["campus-stats"]);
  });

  it("handles two concurrent deletes of the same submission", async () => {
    const { id } = await seed({});
    await login();
    const results = await Promise.all([
      actions.deleteSubmission({ submissionId: id, confirm: true }),
      actions.deleteSubmission({ submissionId: id, confirm: true }),
    ]);
    expect(results.map((result) => (result.ok ? "ok" : result.error.code)).sort()).toEqual(["not_found", "ok"]);
    expect(await db.select().from(submissions)).toEqual([]);
  });

  it("rejects missing sessions, foreign origins and invalid input without deleting", async () => {
    const { id } = await seed({});

    expect(await actions.deleteSubmission({ submissionId: id, confirm: true }))
      .toMatchObject({ ok: false, error: { code: "unauthorized" } });
    request.cookies.set(ADMIN_COOKIE, "v1.9999999999999.nonce.forged");
    expect(await actions.deleteSubmission({ submissionId: id, confirm: true }))
      .toMatchObject({ ok: false, error: { code: "unauthorized" } });

    await login();
    request.headers = new Headers({ host: "wrapped.test", origin: "https://evil.test", "x-real-ip": "203.0.113.5" });
    expect(await actions.deleteSubmission({ submissionId: id, confirm: true }))
      .toMatchObject({ ok: false, error: { code: "origin_rejected" } });
    request.headers = new Headers({ host: "wrapped.test", "x-real-ip": "203.0.113.5" });
    expect(await actions.deleteSubmission({ submissionId: id, confirm: true }))
      .toMatchObject({ ok: false, error: { code: "origin_rejected" } });
    sameOrigin();

    for (const input of [
      { submissionId: "nope", confirm: true },
      { submissionId: id },
      { submissionId: id, confirm: false },
      { submissionId: id, confirm: "true" },
      { submissionId: id, confirm: true, extra: 1 },
      null,
      "x",
    ]) {
      expect(await actions.deleteSubmission(input)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }

    expect(await db.select({ id: submissions.id }).from(submissions)).toEqual([{ id }]);
    expect(await db.select().from(events).where(eq(events.type, "submission_deleted"))).toEqual([]);
    expect(request.updatedTags).toEqual([]);
  });
});

describe("listSubmissions", () => {
  const ITEM_KEYS = [
    "classYear", "createdAt", "departmentId", "departmentShortName", "entryMethod", "facultyId", "facultyShortName",
    "firstName", "flagged", "id", "lastName", "minutes", "topArtists", "topGenre", "topTracks",
  ];

  async function seedCatalog() {
    const now = Date.now();
    const newest = await seed({
      facultyId: "tip", departmentId: "tip", classYear: "1",
      topArtists: ["Sezen Aksu", "Tarkan"],
      topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
      entryMethod: "manual", ocrCorrections: 0,
      firstName: "Şükriye", lastName: "Öztürk-İnce",
    }, new Date(now - HOUR));
    const middle = await seed({
      facultyId: "hukuk", departmentId: "hukuk", classYear: null, firstName: "Ümit",
      topArtists: ["Duman", "Manga"],
      topTracks: [{ title: "Kuzu Kuzu", artist: "Tarkan" }],
    }, new Date(now - 3 * DAY));
    const oldest = await seed({
      facultyId: "hukuk", departmentId: "hukuk-diger",
      topArtists: ["Mor ve Ötesi"],
      topTracks: [],
    }, new Date(now - 10 * DAY));
    await db.update(submissions).set({ flagged: true }).where(eq(submissions.id, middle.id));
    return { newest, middle, oldest };
  }

  async function list(input: Record<string, unknown> = {}) {
    const result = await actions.listSubmissions(input);
    if (!result.ok) throw new Error(`list failed: ${result.error.code}`);
    return result.data;
  }

  it("lists newest first with ranks, entry method and flag state but no sensitive fields", async () => {
    const { newest, middle, oldest } = await seedCatalog();
    await login();
    const page = await list();
    expect(page).toMatchObject({ total: 3, page: 1, pageSize: 25, matchedByToken: false });
    expect(page.items.map(({ id }) => id)).toEqual([newest.id, middle.id, oldest.id]);
    expect(page.items[0]).toEqual({
      id: newest.id,
      createdAt: newest.createdAt.toISOString(),
      firstName: "Şükriye", lastName: "Öztürk-İnce",
      facultyId: "tip", facultyShortName: "Tıp",
      departmentId: "tip", departmentShortName: "Tıp",
      classYear: "1", minutes: expect.any(Number), topGenre: "Türkçe Pop",
      entryMethod: "manual", flagged: false,
      topArtists: ["Sezen Aksu", "Tarkan"],
      topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
    });
    expect(page.items[1]).toMatchObject({
      flagged: true, entryMethod: "ocr", classYear: null, topTracks: [{ title: "Kuzu Kuzu", artist: "Tarkan" }],
      firstName: "Ümit", lastName: null,
    });
    expect(page.items[2]).toMatchObject({ firstName: null, lastName: null });
    for (const item of page.items) expect(Object.keys(item).sort()).toEqual(ITEM_KEYS);

    const serialized = JSON.stringify(page);
    for (const secret of [newest.token, middle.token, oldest.token, "198.51.100", "203.0.113", "tokenHash", "contentHash"]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("filters by faculty, department, flag state and Istanbul date range", async () => {
    const { newest, middle, oldest } = await seedCatalog();
    await login();
    const ids = async (input: Record<string, unknown>) => (await list(input)).items.map(({ id }) => id);

    expect(await ids({ facultyId: "hukuk" })).toEqual([middle.id, oldest.id]);
    expect(await ids({ facultyId: "hukuk", departmentId: "hukuk-diger" })).toEqual([oldest.id]);
    expect(await ids({ flagged: "flagged" })).toEqual([middle.id]);
    expect(await ids({ flagged: "unflagged" })).toEqual([newest.id, oldest.id]);
    expect(await ids({ from: istanbulDay(middle.createdAt) })).toEqual([newest.id, middle.id]);
    expect(await ids({ to: istanbulDay(middle.createdAt) })).toEqual([middle.id, oldest.id]);
    expect(await ids({ from: istanbulDay(middle.createdAt), to: istanbulDay(middle.createdAt) })).toEqual([middle.id]);
    expect(await ids({ facultyId: "ziraat" })).toEqual([]);
    expect(await list({ facultyId: "ziraat" })).toMatchObject({ total: 0, items: [] });
  });

  it("searches normalized artist and track names", async () => {
    const { newest, middle, oldest } = await seedCatalog();
    await login();
    const ids = async (query: string) => (await list({ query })).items.map(({ id }) => id);

    expect(await ids("sezen")).toEqual([newest.id]);
    expect(await ids("  SEZEN   AKSU ")).toEqual([newest.id]);
    expect(await ids("mor ve otesi")).toEqual([oldest.id]);
    // Şarkı adı ve şarkının sanatçısı da aranır.
    expect(await ids("kuzu")).toEqual([middle.id]);
    expect(await ids("tarkan")).toEqual([newest.id, middle.id]);
    expect(await ids("tarkan feat. Biri")).toEqual([newest.id, middle.id]);
    // LIKE joker karakterleri normalize edilirken düşer; her şeyi eşleştirmez.
    expect(await ids("%_%")).toEqual([newest.id, middle.id, oldest.id]);
    expect(await ids("%a%x")).toEqual([]);
    expect(await ids("bulunmayan sanatçı")).toEqual([]);
    expect(await list({ query: "tarkan", facultyId: "hukuk" })).toMatchObject({ total: 1, items: [{ id: middle.id }] });
  });

  it("searches the optional submitter name ignoring case, Turkish letters and punctuation", async () => {
    const { newest, middle } = await seedCatalog();
    await login();
    const ids = async (query: string) => (await list({ query })).items.map(({ id }) => id);

    expect(await ids("Şükriye")).toEqual([newest.id]);
    expect(await ids("sukriye ozturk")).toEqual([newest.id]);
    expect(await ids("ÖZTÜRK-İNCE")).toEqual([newest.id]);
    expect(await ids("ozturk ince")).toEqual([newest.id]);
    expect(await ids("ümit")).toEqual([middle.id]);
    expect(await ids("UMIT")).toEqual([middle.id]);
    expect(await ids("Ümit Şükriye")).toEqual([]);
    expect(await list({ query: "ümit", facultyId: "tip" })).toMatchObject({ total: 0 });
  });

  it("returns names only to a signed-in admin and never in the dashboard or deletion event", async () => {
    const { newest } = await seedCatalog();
    const denied = await actions.listSubmissions({});
    expect(denied).toMatchObject({ ok: false, error: { code: "unauthorized" } });
    expect(JSON.stringify(denied)).not.toMatch(/Şükriye|Öztürk|Ümit/);

    await login();
    // Panel özeti (son gönderimler dahil) isim taşımaz; isim yalnızca gönderim listesinde.
    expect(JSON.stringify(await getDashboard(db, new Date()))).not.toMatch(/Şükriye|Öztürk|Ümit/);

    expect(await actions.deleteSubmission({ submissionId: newest.id, confirm: true })).toMatchObject({ ok: true });
    expect(await db.select({ id: submissions.id }).from(submissions).where(eq(submissions.firstName, "Şükriye"))).toEqual([]);
    expect(await list({ query: "şükriye" })).toMatchObject({ total: 0, items: [] });
    expect(JSON.stringify(await db.select().from(events))).not.toMatch(/Şükriye|Öztürk|Ümit/);
  });

  it("pages through results with stable totals", async () => {
    const { newest, middle, oldest } = await seedCatalog();
    await login();
    const first = await list({ pageSize: 2 });
    const second = await list({ pageSize: 2, page: 2 });
    const beyond = await list({ pageSize: 2, page: 3 });
    expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(first.items.map(({ id }) => id)).toEqual([newest.id, middle.id]);
    expect(second).toMatchObject({ total: 3, page: 2 });
    expect(second.items.map(({ id }) => id)).toEqual([oldest.id]);
    expect(beyond).toMatchObject({ total: 3, items: [] });
  });

  it("finds a submission by its /sen link or bare token and ignores other filters", async () => {
    const { middle } = await seedCatalog();
    await login();
    const eventsBefore = await db.select({ n: count() }).from(events);

    for (const query of [
      `https://wrapped.test/sen/${middle.token}`,
      `  /sen/${middle.token}?utm=x `,
      middle.token,
    ]) {
      const page = await list({ query, facultyId: "tip", flagged: "unflagged" });
      expect(page).toMatchObject({ total: 1, matchedByToken: true });
      expect(page.items.map(({ id }) => id)).toEqual([middle.id]);
    }

    // Biçimi doğru ama kayıtlı olmayan token: boş sonuç, ad araması yapılmaz.
    const unknownToken = "A".repeat(43);
    expect(await list({ query: `/sen/${unknownToken}` })).toMatchObject({ total: 0, items: [], matchedByToken: true });
    expect(await list({ query: unknownToken })).toMatchObject({ total: 0, items: [], matchedByToken: true });

    // Arama hiçbir olay yazmaz (token olaylara geçmez).
    expect(await db.select({ n: count() }).from(events)).toEqual(eventsBefore);
  });

  it("finds a deleted submission's token no more", async () => {
    const { middle } = await seedCatalog();
    await login();
    expect(await actions.deleteSubmission({ submissionId: middle.id, confirm: true })).toMatchObject({ ok: true });
    expect(await list({ query: `/sen/${middle.token}` })).toMatchObject({ total: 0, items: [] });
    expect(await list()).toMatchObject({ total: 2 });
  });

  it("rejects missing sessions, foreign origins and out-of-bounds input", async () => {
    await seedCatalog();
    expect(await actions.listSubmissions({})).toMatchObject({ ok: false, error: { code: "unauthorized" } });

    await login();
    request.headers = new Headers({ host: "wrapped.test", origin: "https://evil.test", "x-real-ip": "203.0.113.5" });
    expect(await actions.listSubmissions({})).toMatchObject({ ok: false, error: { code: "origin_rejected" } });
    sameOrigin();

    for (const input of [
      { pageSize: 51 },
      { pageSize: 0 },
      { page: 0 },
      { page: 1.5 },
      { page: 10_001 },
      { query: "x".repeat(201) },
      { facultyId: "Tıp; drop table" },
      { facultyId: "x".repeat(65) },
      { from: "2026-02-30" },
      { to: "05.12.2026" },
      { flagged: "maybe" },
      { tokenHash: "x" },
      "x",
    ]) {
      expect(await actions.listSubmissions(input)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
    expect(await actions.listSubmissions({ pageSize: 50, query: "x".repeat(200) })).toMatchObject({ ok: true });
    expect(await actions.listSubmissions(undefined)).toMatchObject({ ok: true, data: { total: 3 } });
  });
});
