import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseWrappedOcr, type OcrPage } from "@/lib/ocr";
import { draftQualityScore, shouldRunColorSecondPass } from "@/lib/ocr/run-ocr";
import { isCloseNameMatch } from "./ocr-helpers";

// Sahibin gerçek Spotify Wrapped 2026 ekran görüntülerinin Tesseract satır dökümleri
// (görseller depoya girmez; yalnız metin + bbox + güven). Üretim: OCR_DUMP_REAL=1 ile
// tests/unit/ocr-2026-e2e.test.ts yerel testi.
const REAL_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr", "real-2026");

interface RealDump extends OcrPage {
  image: string;
  pass: "primary" | "accent";
  chosenByRunOcr: boolean;
}

interface RealManifest {
  topSongs: { topTracks: { title: string; artist: string }[] };
  topArtists: { topArtists: string[] };
  summary: { topArtists: string[]; topTracks: string[]; minutes: number; topGenre: string };
}

function loadDump(name: string): RealDump {
  return JSON.parse(readFileSync(resolve(REAL_DIR, name), "utf8")) as RealDump;
}

const EXPECTED = JSON.parse(
  readFileSync(resolve(REAL_DIR, "expected.json"), "utf8"),
) as RealManifest;

const songsPrimary = loadDump("top-songs.primary.json");
const songsAccent = loadDump("top-songs.accent.json");
const artistsPrimary = loadDump("top-artists.primary.json");
const artistsAccent = loadDump("top-artists.accent.json");
const summaryPrimary = loadDump("summary.primary.json");

describe("parser on real Spotify Wrapped 2026 OCR dumps", () => {
  it("reads staggered top-songs rows: rank gutter, title, and comma-separated artist line", () => {
    const draft = parseWrappedOcr([songsAccent]);
    const expected = EXPECTED.topSongs.topTracks;

    expect(draft.recognizedCards).toEqual(["top_tracks"]);
    expect(draft.topTracks.map((t) => t.title)).toEqual(expected.map((t) => t.title));
    expect(draft.topTracks[2]).toEqual({
      title: "It's Up",
      artist: "Drake, Young Thug, 21 Savage",
      confidence: "high",
    });
    for (const [idx, exp] of expected.entries()) {
      expect(isCloseNameMatch(draft.topTracks[idx]?.artist, exp.artist)).toBe(true);
    }
    expect(draft.topTracks.every((t) => t.confidence === "high")).toBe(true);
  });

  it("infers an unreadable rank digit ('=') from the rank column only with low confidence", () => {
    expect(songsPrimary.lines.some((line) => line.text === "=")).toBe(true);
    const draft = parseWrappedOcr([songsPrimary]);
    const expected = EXPECTED.topSongs.topTracks;

    expect(draft.topTracks.map((t) => t.title)).toEqual(expected.map((t) => t.title));
    expect(draft.topTracks.map((t) => t.confidence)).toEqual(["high", "high", "high", "low", "high"]);
    expect(draft.topTracks[3]).toMatchObject({ title: "muamma", artist: "LilZey" });
    expect(draft.topTracks[4]).toEqual({ title: "Prens", artist: "Jefe", confidence: "high" });

    // Çıkarılan sıralar düşük güvenli olduğu için tarayıcı renk geçişini de dener ve daha iyisini seçer
    expect(shouldRunColorSecondPass(draft)).toBe(true);
    expect(draftQualityScore(parseWrappedOcr([songsAccent]))).toBeGreaterThan(draftQualityScore(draft));
  });

  it("takes the centred ranked list under the artist cards, ignoring card names and fan numbers", () => {
    for (const dump of [artistsPrimary, artistsAccent]) {
      const draft = parseWrappedOcr([dump]);
      expect(draft.recognizedCards).toEqual(["top_artists"]);
      expect(draft.topArtists.map((a) => a.value)).toEqual(EXPECTED.topArtists.topArtists);
      expect(draft.minutes).toBeNull();
    }

    // Birinci geçişte "Ouzo" düşük güvenli okunur → renk geçişi denenir ve tamamı yüksek güvenli olan seçilir
    const primaryDraft = parseWrappedOcr([artistsPrimary]);
    const accentDraft = parseWrappedOcr([artistsAccent]);
    expect(shouldRunColorSecondPass(primaryDraft)).toBe(true);
    expect(accentDraft.topArtists.every((a) => a.confidence === "high")).toBe(true);
    expect(shouldRunColorSecondPass(accentDraft)).toBe(false);
    expect(draftQualityScore(accentDraft)).toBeGreaterThan(draftQualityScore(primaryDraft));
  });

  it("never turns artist-card fan numbers into minutes, even without a recognised heading", () => {
    const withoutHeading: OcrPage = {
      ...artistsPrimary,
      lines: artistsPrimary.lines.filter((line) => !/top\s*artists/i.test(line.text)),
    };
    const draft = parseWrappedOcr([withoutHeading]);
    expect(draft.minutes).toBeNull();
    expect(draft.topArtists).toEqual([]);
    expect(draft.unreadableImages).toEqual([0]);
  });

  it("splits the two-column summary into artists, songs, minutes, and genre", () => {
    const draft = parseWrappedOcr([summaryPrimary]);
    const expected = EXPECTED.summary;

    expect(draft.recognizedCards).toEqual(["summary"]);
    expect(draft.topArtists.map((a) => a.value)).toEqual(expected.topArtists);
    for (const [idx, title] of expected.topTracks.entries()) {
      expect(isCloseNameMatch(draft.topTracks[idx]?.title, title)).toBe(true);
    }
    expect(draft.topTracks.every((t) => t.artist === null)).toBe(true);
    expect(draft.minutes).toEqual({ value: expected.minutes, confidence: "high" });
    expect(draft.topGenre).toEqual({ value: expected.topGenre, confidence: "high" });
  });

  it("combines the three real cards into a complete draft (artists from songs card)", () => {
    const chosen = [songsPrimary, songsAccent, artistsPrimary, artistsAccent, summaryPrimary].filter(
      (dump) => dump.chosenByRunOcr,
    );
    expect(chosen.map((dump) => dump.image)).toEqual(["top-songs.png", "top-artists.png", "summary.png"]);

    const draft = parseWrappedOcr(chosen);
    const expectedTracks = EXPECTED.topSongs.topTracks;

    expect(draft.topArtists.map((a) => a.value)).toEqual(EXPECTED.topArtists.topArtists);
    expect(draft.topTracks.map((t) => t.title)).toEqual(expectedTracks.map((t) => t.title));
    for (const [idx, exp] of expectedTracks.entries()) {
      expect(isCloseNameMatch(draft.topTracks[idx]?.artist, exp.artist)).toBe(true);
    }
    expect(draft.minutes?.value).toBe(EXPECTED.summary.minutes);
    expect(draft.topGenre?.value).toBe(EXPECTED.summary.topGenre);
    expect(draft.recognizedCards).toEqual(["top_tracks", "top_artists", "summary"]);
    expect(draft.unreadableImages).toEqual([]);
  });
});
