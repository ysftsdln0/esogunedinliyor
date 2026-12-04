import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockCoverFetcher } from "../../src/server/covers";
import {
  BACKFILL_EXIT, MISSING_SPOTIFY_KEYS_MESSAGE, REMATCH_MAX_CONSECUTIVE_ERRORS, findRematchArtists, findRematchTracks,
  rematchSpotify, runCoversBackfill,
} from "../../src/server/spotify-rematch";
import { artists, coverImages, submissionArtists, submissionTracks, tracks } from "../../src/server/schema";
import { REMATCH_RETRY, createSpotifyCatalog, mockCatalog, type MusicCatalog } from "../../src/server/spotify";
import { submitWrappedCore } from "../../src/server/upload";
import { connectTestDb } from "./database";
import {
  BASE_NOW, FALLBACK_TRACK, WRAPPED_CREDIT_TRACKS, resetUploadTables, spotifyCreditCatalog, spotifyFallbackCatalog,
  stubUploadEnv, submitContext, submitInput, unavailableCatalogStub,
} from "./upload-fixtures";

const { db, close } = connectTestDb();
const LATER = new Date(BASE_NOW.getTime() + 86_400_000);
const TAKEN_COVER = "https://i.scdn.co/image/0123456789abcdef0123456789abcdef01234567";

beforeEach(async () => {
  stubUploadEnv();
  await resetUploadTables(db);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => close());

/** Spotify anahtarları yokken gelen gönderim: satırlar `spotify_id`/`image_url` olmadan yazılır. */
async function submitLegacy(seed = 0, overrides: Record<string, unknown> = {}) {
  const outcome = await submitWrappedCore(
    submitContext(db, { catalog: unavailableCatalogStub }),
    submitInput(overrides, seed),
  );
  if (!outcome.result.ok) throw new Error(`submit failed: ${JSON.stringify(outcome.result)}`);
}

/** Çağrıları sayan katalog; verilmeyen arama sahte kataloğa düşer. */
function spyCatalog(overrides: Partial<MusicCatalog> = {}) {
  const searchArtist = vi.fn<MusicCatalog["searchArtist"]>(overrides.searchArtist ?? mockCatalog.searchArtist);
  const searchTracks = vi.fn<MusicCatalog["searchTracks"]>(overrides.searchTracks ?? mockCatalog.searchTracks);
  const blockedUntil = vi.fn<MusicCatalog["blockedUntil"]>(overrides.blockedUntil ?? (() => null));
  return { searchArtist, searchTracks, blockedUntil };
}

function quietLog() {
  return { info: vi.fn<(message: string) => void>(), error: vi.fn<(message: string) => void>() };
}

async function linkSnapshot() {
  const [artistLinks, trackLinks] = await Promise.all([
    db.select().from(submissionArtists).orderBy(submissionArtists.submissionId, submissionArtists.rank),
    db.select().from(submissionTracks).orderBy(submissionTracks.submissionId, submissionTracks.rank),
  ]);
  return { artistLinks, trackLinks };
}

describe("covers:backfill Spotify re-match", () => {
  it("matches legacy rows with NULL spotify_id, then downloads their covers", async () => {
    await submitLegacy();
    expect(await db.select().from(artists).where(isNull(artists.imageUrl))).toHaveLength(5);
    const before = await linkSnapshot();

    const catalog = spyCatalog();
    const log = quietLog();
    const exitCode = await runCoversBackfill(db, { catalog, fetcher: mockCoverFetcher, now: LATER, log });

    expect(exitCode).toBe(BACKFILL_EXIT.ok);
    expect(log.info.mock.calls.map(([line]) => line)).toEqual([
      "Spotify eşleştirme: 7 aday, 7 eşleşti, 0 bulunamadı, 0 çakışma, 0 hata.",
      "Kapak doldurma: 7 eksik, 7 indirildi, 0 başarısız.",
    ]);
    expect(log.error).not.toHaveBeenCalled();

    const artistRows = await db.select().from(artists);
    const trackRows = await db.select().from(tracks);
    for (const row of [...artistRows, ...trackRows]) {
      expect(row.spotifyId).toMatch(/^mock(artist|track)[0-9a-f]{16}$/);
      expect(row.imageUrl).toMatch(/^https:\/\/i\.scdn\.co\/image\/[0-9a-f]{40}$/);
      expect(row.spotifyCheckedAt).toEqual(LATER);
    }
    const covers = await db.select({ kind: coverImages.kind }).from(coverImages);
    expect(covers.filter(({ kind }) => kind === "artist")).toHaveLength(5);
    expect(covers.filter(({ kind }) => kind === "track")).toHaveLength(2);
    // Gönderim bağlantıları ve satır sayıları değişmez.
    expect(await linkSnapshot()).toEqual(before);

    // Spotify'a yalnızca adlar gider; şarkı araması sanatçının adını kullanır.
    expect(catalog.searchArtist.mock.calls.map(([name]) => name).sort()).toEqual(
      ["Duman", "Manga", "Mor ve Ötesi", "Sezen Aksu", "Tarkan"],
    );
    expect(catalog.searchTracks.mock.calls.map(([{ title, artist }]) => [title, artist]).sort())
      .toEqual([["Gülümse", "Sezen Aksu"], ["Kuzu Kuzu", "Tarkan"]]);
  });

  it("is idempotent: a second run searches nothing and downloads nothing", async () => {
    await submitLegacy();
    await runCoversBackfill(db, { catalog: spyCatalog(), fetcher: mockCoverFetcher, now: LATER, log: quietLog() });
    const snapshot = await db.select().from(artists).orderBy(artists.id);

    const catalog = spyCatalog();
    const log = quietLog();
    expect(await runCoversBackfill(db, { catalog, fetcher: mockCoverFetcher, now: LATER, log })).toBe(BACKFILL_EXIT.ok);
    expect(log.info.mock.calls.map(([line]) => line)).toEqual([
      "Spotify eşleştirme: 0 aday, 0 eşleşti, 0 bulunamadı, 0 çakışma, 0 hata.",
      "Kapak doldurma: 0 eksik, 0 indirildi, 0 başarısız.",
    ]);
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(catalog.searchTracks).not.toHaveBeenCalled();
    expect(await db.select().from(artists).orderBy(artists.id)).toEqual(snapshot);
    expect(await db.select().from(coverImages)).toHaveLength(7);
  });

  it("skips a spotify_id already held by another row, counts the conflict and keeps both rows", async () => {
    await submitLegacy();
    const [owner] = await db.insert(artists)
      .values({ name: "Tarkan", nameNorm: "tarkan", spotifyId: "sp-tarkan", imageUrl: TAKEN_COVER })
      .returning({ id: artists.id });
    const before = await linkSnapshot();
    const catalog = spyCatalog({
      async searchArtist(name) {
        return name === "Tarkan"
          ? { status: "found", item: { spotifyId: "sp-tarkan", name: "Tarkan", imageUrl: TAKEN_COVER } }
          : mockCatalog.searchArtist(name);
      },
    });

    const summary = await rematchSpotify(db, catalog, { now: LATER });
    expect(summary).toEqual({ candidates: 7, matched: 6, notFound: 0, conflicts: 1, errors: 0, notAttempted: 0, blockedUntil: null });

    const tarkanRows = await db.select().from(artists).where(eq(artists.nameNorm, "tarkan")).orderBy(artists.spotifyId);
    expect(tarkanRows).toHaveLength(2);
    const legacy = tarkanRows.find(({ id }) => id !== owner.id);
    // Benzersiz kısıt korunur: çakışan satıra `spotify_id` yazılmaz, yalnızca kapak kaynağı ve işaret.
    expect(legacy).toMatchObject({ spotifyId: null, imageUrl: TAKEN_COVER, spotifyCheckedAt: LATER });
    expect(tarkanRows.find(({ id }) => id === owner.id)).toMatchObject({ spotifyId: "sp-tarkan", spotifyCheckedAt: null });
    expect(await linkSnapshot()).toEqual(before);
    expect(await findRematchArtists(db)).toEqual([]);

    // Çakışan satırın kapağı da mevcut hatla indirilir.
    const log = quietLog();
    await runCoversBackfill(db, { catalog, fetcher: mockCoverFetcher, now: LATER, log });
    const [stored] = await db.select({ id: coverImages.id }).from(coverImages)
      .where(eq(coverImages.refId, legacy?.id ?? ""));
    expect(stored).toBeDefined();
  });

  it("counts not-found and mismatched results, stamps them and does not search them again", async () => {
    await submitLegacy();
    const catalog = spyCatalog({
      async searchArtist(name) {
        if (name === "Duman") return { status: "not_found" };
        // Spotify'ın ilk sonucu girilen adla benzer değilse (gönderim kuralı) kabul edilmez.
        if (name === "Manga") return { status: "found", item: { spotifyId: "sp-other", name: "Başka Biri", imageUrl: null } };
        return mockCatalog.searchArtist(name);
      },
      async searchTracks(search) {
        return search.title === "Gülümse" ? { status: "not_found" } : mockCatalog.searchTracks(search);
      },
    });

    const summary = await rematchSpotify(db, catalog, { now: LATER });
    expect(summary).toEqual({ candidates: 7, matched: 4, notFound: 3, conflicts: 0, errors: 0, notAttempted: 0, blockedUntil: null });
    const [duman] = await db.select().from(artists).where(eq(artists.nameNorm, "duman"));
    expect(duman).toMatchObject({ spotifyId: null, imageUrl: null, spotifyCheckedAt: LATER, name: "Duman" });
    expect(await db.select().from(artists).where(eq(artists.spotifyId, "sp-other"))).toEqual([]);

    catalog.searchArtist.mockClear();
    catalog.searchTracks.mockClear();
    expect(await rematchSpotify(db, catalog, { now: LATER })).toMatchObject({ candidates: 0 });
    expect(catalog.searchArtist).not.toHaveBeenCalled();

    // `--retry-not-found`: işaretli satırlar yeniden aranır.
    const retried = await rematchSpotify(db, catalog, { now: LATER, retryChecked: true });
    expect(retried).toEqual({ candidates: 3, matched: 0, notFound: 3, conflicts: 0, errors: 0, notAttempted: 0, blockedUntil: null });
  });

  it("matches tracks the old rule rejected when re-run with --retry-not-found", async () => {
    await submitLegacy(0, { topTracks: WRAPPED_CREDIT_TRACKS });
    // Eski kural bu iki şarkıyı reddedip işaretlemişti; sanatçılar zaten eşleşmiş olsun.
    await rematchSpotify(db, mockCatalog, { now: BASE_NOW });
    await db.update(tracks).set({ spotifyId: null, imageUrl: null, spotifyCheckedAt: BASE_NOW });
    const catalog = spyCatalog(spotifyCreditCatalog);

    expect(await rematchSpotify(db, catalog, { now: LATER })).toMatchObject({ candidates: 0 });
    expect(catalog.searchTracks).not.toHaveBeenCalled();

    const retried = await rematchSpotify(db, catalog, { now: LATER, retryChecked: true });
    expect(retried).toEqual({ candidates: 2, matched: 2, notFound: 0, conflicts: 0, errors: 0, notAttempted: 0, blockedUntil: null });
    expect(catalog.searchTracks.mock.calls.map(([search]) => search).sort((x, y) => x.title.localeCompare(y.title))).toEqual([
      { kind: "fielded", title: "It's Up", artist: "Drake, Young Thug, 21 Savage" },
      { kind: "fielded", title: "muamma", artist: "Lil Zey" },
    ]);
    const rows = await db.select({ title: tracks.title, spotifyId: tracks.spotifyId, imageUrl: tracks.imageUrl }).from(tracks);
    expect(rows.sort((a, b) => a.title.localeCompare(b.title))).toEqual([
      { title: "It's Up (feat. Young Thug & 21 Savage)", spotifyId: "sp-its-up", imageUrl: expect.stringMatching(/^https:\/\/i\.scdn\.co\/image\//) },
      { title: "muamma - ulubatlı", spotifyId: "sp-muamma", imageUrl: expect.stringMatching(/^https:\/\/i\.scdn\.co\/image\//) },
    ]);
  });

  it("matches a checked row through the free-text fallback and downloads its cover", async () => {
    await submitLegacy(0, { topTracks: [FALLBACK_TRACK] });
    await rematchSpotify(db, mockCatalog, { now: BASE_NOW });
    // Önceki sürüm alan süzgeçli aramada sonuç bulamayıp satırı işaretlemişti.
    await db.update(tracks).set({ spotifyId: null, imageUrl: null, spotifyCheckedAt: BASE_NOW });
    const catalog = spyCatalog(spotifyFallbackCatalog);
    const log = quietLog();

    const exitCode = await runCoversBackfill(db, { catalog, fetcher: mockCoverFetcher, now: LATER, retryChecked: true, log });
    expect(exitCode).toBe(BACKFILL_EXIT.ok);
    expect(log.info.mock.calls[0][0]).toBe("Spotify eşleştirme: 1 aday, 1 eşleşti, 0 bulunamadı, 0 çakışma, 0 hata.");
    expect(catalog.searchTracks.mock.calls.map(([search]) => search)).toEqual([
      { kind: "fielded", title: "muamma", artist: "LilZey" },
      { kind: "text", title: "muamma", artist: "LilZey" },
    ]);
    const [row] = await db.select().from(tracks);
    expect(row).toMatchObject({ title: "muamma - ulubatlı", titleNorm: "muamma ulubatli", spotifyId: "sp-muamma", spotifyCheckedAt: LATER });
    const [stored] = await db.select({ id: coverImages.id }).from(coverImages)
      .where(and(eq(coverImages.kind, "track"), eq(coverImages.refId, row?.id ?? "")));
    expect(stored).toBeDefined();
  });

  it("does not stamp a row when the free-text fallback is unavailable", async () => {
    await submitLegacy(0, { topTracks: [FALLBACK_TRACK] });
    await rematchSpotify(db, mockCatalog, { now: BASE_NOW });
    await db.update(tracks).set({ spotifyId: null, imageUrl: null, spotifyCheckedAt: null });
    const catalog = spyCatalog({
      async searchTracks(search) { return search.kind === "fielded" ? { status: "not_found" } : { status: "unavailable" }; },
    });

    expect(await rematchSpotify(db, catalog, { now: LATER }))
      .toEqual({ candidates: 1, matched: 0, notFound: 0, conflicts: 0, errors: 1, notAttempted: 0, blockedUntil: null });
    expect(await db.select({ checked: tracks.spotifyCheckedAt }).from(tracks)).toEqual([{ checked: null }]);
  });

  it("leaves unreachable rows unstamped for the next run and stops after consecutive errors", async () => {
    await submitLegacy();
    const unavailable = spyCatalog({
      async searchArtist() { return { status: "unavailable" }; },
      async searchTracks() { return { status: "unavailable" }; },
    });
    const log = quietLog();
    const exitCode = await runCoversBackfill(db, { catalog: unavailable, fetcher: mockCoverFetcher, now: LATER, log });

    expect(exitCode).toBe(BACKFILL_EXIT.failures);
    expect(unavailable.searchArtist).toHaveBeenCalledTimes(REMATCH_MAX_CONSECUTIVE_ERRORS);
    expect(unavailable.searchTracks).not.toHaveBeenCalled();
    expect(log.info.mock.calls[0][0]).toBe(
      "Spotify eşleştirme: 7 aday, 0 eşleşti, 0 bulunamadı, 0 çakışma, 5 hata. "
      + "Spotify'a art arda ulaşılamadı; kalan 2 aday denenmedi. Spotify'a erişim düzelince "
      + "komutu bayraksız (--retry-not-found olmadan) yeniden çalıştırın; kalan adaylardan sürer.",
    );
    expect(await db.select().from(artists).where(isNull(artists.spotifyCheckedAt))).toHaveLength(5);

    // Spotify geri gelince aynı satırlar eşleşir.
    expect(await rematchSpotify(db, mockCatalog, { now: LATER })).toMatchObject({ candidates: 7, matched: 7, errors: 0 });
  });

  it("tells a --retry-not-found run stopped by consecutive errors to rerun without the flag", async () => {
    await submitLegacy();
    const missing = spyCatalog({
      async searchArtist() { return { status: "not_found" }; },
      async searchTracks() { return { status: "not_found" }; },
    });
    expect(await rematchSpotify(db, missing, { now: BASE_NOW })).toMatchObject({ candidates: 7, notFound: 7 });

    const unavailable = spyCatalog({
      async searchArtist() { return { status: "unavailable" }; },
      async searchTracks() { return { status: "unavailable" }; },
    });
    const log = quietLog();
    const exitCode = await runCoversBackfill(db, {
      catalog: unavailable, fetcher: mockCoverFetcher, now: LATER, log, retryChecked: true,
    });

    expect(exitCode).toBe(BACKFILL_EXIT.failures);
    expect(unavailable.searchArtist).toHaveBeenCalledTimes(REMATCH_MAX_CONSECUTIVE_ERRORS);
    expect(log.info.mock.calls[0][0]).toBe(
      "Spotify eşleştirme: 7 aday, 0 eşleşti, 0 bulunamadı, 0 çakışma, 5 hata. "
      + "Spotify'a art arda ulaşılamadı; kalan 2 aday denenmedi. Spotify'a erişim düzelince "
      + "komutu bayraksız (--retry-not-found olmadan) yeniden çalıştırın; kalan adaylardan sürer.",
    );
    // Bayraklı çalıştırma işaretleri silmişti: bayraksız çalıştırma hatalı ve denenmeyen 7 satırın hepsini arar.
    expect(await rematchSpotify(db, mockCatalog, { now: LATER }))
      .toEqual({ candidates: 7, matched: 7, notFound: 0, conflicts: 0, errors: 0, notAttempted: 0, blockedUntil: null });
  });

  it("stops at a Spotify quota block, leaves the rest unstamped and says when to retry", async () => {
    await submitLegacy();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const blockedAt = Date.parse("2026-12-03T17:28:00Z");
    const sleep = vi.fn(async () => {});
    let searches = 0;
    // Gerçek katalog, sahte Spotify: ilk sanatçı bulunur, ikinci arama kotaya takılır.
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.hostname === "accounts.spotify.com") return Response.json({ access_token: "tok", expires_in: 3600 });
      searches += 1;
      if (searches > 1) {
        return Response.json(
          { error: { status: 429, message: "Too many requests", reason: "QUOTA_EXCEEDED" } },
          { status: 429, headers: { "Retry-After": "14480" } },
        );
      }
      const name = url.searchParams.get("q") ?? "";
      return Response.json({ artists: { items: [{ id: "sp-first", name, images: [] }] } });
    });
    const catalog = createSpotifyCatalog(
      { clientId: "id", clientSecret: "secret" },
      { fetchImpl, now: () => blockedAt, retry: { ...REMATCH_RETRY, sleep } },
    );
    const log = quietLog();
    const exitCode = await runCoversBackfill(db, {
      catalog, fetcher: mockCoverFetcher, now: LATER, log, clock: () => blockedAt,
    });

    expect(exitCode).toBe(BACKFILL_EXIT.failures);
    expect(searches).toBe(2);
    expect(sleep).not.toHaveBeenCalled();
    // 17:28:00 + 14480 sn = 21:29:20 UTC; dakikaya yukarı yuvarlanır.
    expect(log.info.mock.calls[0][0]).toBe(
      "Spotify eşleştirme: 7 aday, 1 eşleşti, 0 bulunamadı, 0 çakışma, 1 hata. "
      + "Spotify kota/hız sınırına takıldı (429); eşleştirme durdu, kalan 5 aday denenmedi. "
      + "2026-12-03 21:30 UTC sonrasında (yaklaşık 242 dk sonra) komutu bayraksız (--retry-not-found olmadan) "
      + "yeniden çalıştırın; kalan adaylardan sürer.",
    );
    // Yalnızca gerçekten eşleşen satır işaretli; engelde kalan ve denenmeyenler değil.
    const stamped = [
      ...await db.select({ spotifyId: artists.spotifyId }).from(artists).where(isNotNull(artists.spotifyCheckedAt)),
      ...await db.select({ spotifyId: tracks.spotifyId }).from(tracks).where(isNotNull(tracks.spotifyCheckedAt)),
    ];
    expect(stamped).toEqual([{ spotifyId: "sp-first" }]);
    expect(await findRematchArtists(db)).toHaveLength(4);
    expect(await findRematchTracks(db)).toHaveLength(2);

    // Engel bitince bayraksız çalıştırma kalan 6 satırı arar.
    expect(await rematchSpotify(db, mockCatalog, { now: LATER }))
      .toEqual({ candidates: 6, matched: 6, notFound: 0, conflicts: 0, errors: 0, notAttempted: 0, blockedUntil: null });
  });

  it("resumes a blocked --retry-not-found run with plain runs instead of restarting from the first row", async () => {
    await submitLegacy();
    // Eski çalıştırma her satırı bulunamadı diye işaretlemiş olsun.
    const missing = spyCatalog({
      async searchArtist() { return { status: "not_found" }; },
      async searchTracks() { return { status: "not_found" }; },
    });
    expect(await rematchSpotify(db, missing, { now: BASE_NOW })).toMatchObject({ candidates: 7, notFound: 7 });

    // Pencere başına 3 arama kotası: 4. arama engele takılır (Spotify `429`).
    const until = Date.parse("2026-12-05T16:00:00Z");
    let used = 0;
    let blocked = false;
    const underQuota = async <T>(run: () => Promise<T>, unavailable: T): Promise<T> => {
      if (blocked || used >= 3) {
        blocked = true;
        return unavailable;
      }
      used += 1;
      return run();
    };
    const catalog = spyCatalog({
      searchArtist: (name) => underQuota(() => mockCatalog.searchArtist(name), { status: "unavailable" }),
      searchTracks: (search) => underQuota(() => mockCatalog.searchTracks(search), { status: "unavailable" }),
      blockedUntil: () => (blocked ? until : null),
    });
    const newWindow = () => { used = 0; blocked = false; };
    const searched = () => [
      ...catalog.searchArtist.mock.calls.map(([name]) => name),
      ...catalog.searchTracks.mock.calls.map(([{ title }]) => title),
    ];

    expect(await rematchSpotify(db, catalog, { now: LATER, retryChecked: true }))
      .toEqual({ candidates: 7, matched: 3, notFound: 0, conflicts: 0, errors: 1, notAttempted: 3, blockedUntil: until });
    const firstRun = searched().slice(0, 3);

    newWindow();
    catalog.searchArtist.mockClear();
    catalog.searchTracks.mockClear();
    expect(await rematchSpotify(db, catalog, { now: LATER }))
      .toEqual({ candidates: 4, matched: 3, notFound: 0, conflicts: 0, errors: 1, notAttempted: 0, blockedUntil: until });
    // Bayraksız çalıştırma ilk çalıştırmanın eşleştirdiği satırları yeniden aramaz.
    expect(searched().filter((name) => firstRun.includes(name))).toEqual([]);

    newWindow();
    expect(await rematchSpotify(db, catalog, { now: LATER }))
      .toEqual({ candidates: 1, matched: 1, notFound: 0, conflicts: 0, errors: 0, notAttempted: 0, blockedUntil: null });
    expect(await findRematchArtists(db)).toEqual([]);
    expect(await findRematchTracks(db)).toEqual([]);
    const unmatched = [
      ...await db.select({ id: artists.id }).from(artists).where(isNull(artists.spotifyId)),
      ...await db.select({ id: tracks.id }).from(tracks).where(isNull(tracks.spotifyId)),
    ];
    expect(unmatched).toEqual([]);
  });

  it("stops when the catalog reports a block and counts the rest as not attempted", async () => {
    await submitLegacy();
    const until = Date.parse("2026-12-05T16:00:00Z");
    let blocked = false;
    const catalog = spyCatalog({
      async searchArtist(name) {
        if (blocked) return { status: "unavailable" };
        blocked = true;
        return mockCatalog.searchArtist(name);
      },
      blockedUntil: () => (blocked ? until : null),
    });
    expect(await rematchSpotify(db, catalog, { now: LATER }))
      .toEqual({ candidates: 7, matched: 1, notFound: 0, conflicts: 0, errors: 0, notAttempted: 6, blockedUntil: until });
    expect(catalog.searchArtist).toHaveBeenCalledTimes(1);
    expect(catalog.searchTracks).not.toHaveBeenCalled();
  });

  it("keeps going after a single failure and retries only the failed row next time", async () => {
    await submitLegacy();
    const flaky = spyCatalog({
      async searchArtist(name) { return name === "Tarkan" ? { status: "unavailable" } : mockCatalog.searchArtist(name); },
    });
    expect(await rematchSpotify(db, flaky, { now: LATER }))
      .toEqual({ candidates: 7, matched: 6, notFound: 0, conflicts: 0, errors: 1, notAttempted: 0, blockedUntil: null });
    expect((await findRematchArtists(db)).map(({ name }) => name)).toEqual(["Tarkan"]);
    expect(await findRematchTracks(db)).toEqual([]);
  });

  it("fails with a clear message when Spotify keys are missing but still downloads known covers", async () => {
    await submitLegacy();
    // Kaynak adresi bilinen tek satır.
    await db.update(artists).set({ imageUrl: TAKEN_COVER }).where(eq(artists.nameNorm, "tarkan"));
    const log = quietLog();
    const exitCode = await runCoversBackfill(db, { catalog: null, fetcher: mockCoverFetcher, now: LATER, log });

    expect(exitCode).toBe(BACKFILL_EXIT.missingSpotifyKeys);
    expect(exitCode).not.toBe(0);
    expect(log.error.mock.calls).toEqual([[MISSING_SPOTIFY_KEYS_MESSAGE]]);
    expect(log.info.mock.calls).toEqual([["Kapak doldurma: 1 eksik, 1 indirildi, 0 başarısız."]]);
    expect(await db.select().from(artists).where(isNull(artists.spotifyCheckedAt))).toHaveLength(5);
  });

  it("ignores rows no submission references", async () => {
    await db.insert(artists).values({ name: "Yetim", nameNorm: "yetim" });
    const catalog = spyCatalog();
    expect(await rematchSpotify(db, catalog, { now: LATER })).toMatchObject({ candidates: 0 });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
  });
});
