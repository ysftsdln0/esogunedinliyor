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

    // Beş sıranın tamamı dolu: ikinci geçiş sırayı düzeltemez, düşük donanımlı telefonda koşmaz
    expect(shouldRunColorSecondPass(draft)).toBe(false);
  });

  it("takes the centred ranked list under the artist cards, ignoring card names and fan numbers", () => {
    for (const dump of [artistsPrimary, artistsAccent]) {
      const draft = parseWrappedOcr([dump]);
      expect(draft.recognizedCards).toEqual(["top_artists"]);
      expect(draft.topArtists.map((a) => a.value)).toEqual(EXPECTED.topArtists.topArtists);
      expect(draft.minutes).toBeNull();
    }

    // Kart süslerinden okunan "3 KanyeWest" (güven 80) 3. sıra için rakip aday: liste düzenli
    // aralıklı olduğundan doğru satır seçilir ama 3. sıra yüksek güvenle gösterilmez. Kart süsleri
    // ikinci bir artan liste oluşturmadığından diğer sıralar yüksek güvenli kalır.
    for (const dump of [artistsPrimary, artistsAccent]) {
      const draft = parseWrappedOcr([dump]);
      expect(draft.topArtists.map((a) => a.confidence)).toEqual(["high", "high", "low", "high", "high"]);
      // Beş sıra dolu olduğundan yalnız düşük güvenli öğe ikinci geçişi tetiklemez
      expect(shouldRunColorSecondPass(draft)).toBe(false);
    }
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

  it("never shows the other summary column at high confidence when one heading is misread", () => {
    // Gerçek özet kartı: "Top Songs" başlığı "Tap Sengs" okunursa iki sütun da sanatçı bölümüne düşer
    const headingLost: OcrPage = {
      ...summaryPrimary,
      lines: summaryPrimary.lines.map((l) => (l.text === "Top Songs" ? { ...l, text: "Tap Sengs" } : l)),
    };
    // Sanatçı sütununda bir satırın güveni şarkı sütunundan düşük olsa bile sütunlar karışmaz
    const headingLostLowRow2: OcrPage = {
      ...headingLost,
      lines: headingLost.lines.map((l) => (l.text === "2 Jefe" ? { ...l, confidence: 80 } : l)),
    };
    const songTitles = new Set(EXPECTED.summary.topTracks);
    for (const page of [headingLost, headingLostLowRow2]) {
      const draft = parseWrappedOcr([page]);
      expect(draft.topArtists.map((a) => a.value)).toEqual(EXPECTED.summary.topArtists);
      expect(draft.topArtists.every((a) => a.confidence === "low")).toBe(true);
      expect(draft.topArtists.some((a) => songTitles.has(a.value))).toBe(false);
      expect(draft.topTracks).toEqual([]);
    }
  });

  it("combines the three real cards into a complete draft (artists from songs card)", () => {
    // runOcr ile aynı seçim: birinci geçiş; zayıfsa ve ikinci geçiş dökümü varsa puanı yüksek olan
    const pick = (primary: RealDump, second: RealDump | null): RealDump => {
      const firstDraft = parseWrappedOcr([primary]);
      if (second === null || !shouldRunColorSecondPass(firstDraft)) return primary;
      return draftQualityScore(parseWrappedOcr([second])) > draftQualityScore(firstDraft) ? second : primary;
    };
    const chosen = [
      pick(songsPrimary, songsAccent),
      pick(artistsPrimary, artistsAccent),
      pick(summaryPrimary, null),
    ];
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
