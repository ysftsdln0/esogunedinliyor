import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { OCR_LANGS, combineParsedPages, parseWrappedOcr, type OcrPage } from "@/lib/ocr";
import { isCloseNameMatch, recognizeLikeRunOcr, type RecognizedPass } from "./ocr-helpers";
import { createNodePaddle, loadImageRgba, recordImage } from "./ocr-node-engines";

const FIXTURE_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const REAL_DIR = resolve(FIXTURE_DIR, "real-2026");
// Sahibin görselleri yerelde local/user/ altında (eski düzen: doğrudan local/)
const REAL_LOCAL_DIR = existsSync(resolve(REAL_DIR, "local", "user"))
  ? resolve(REAL_DIR, "local", "user")
  : resolve(REAL_DIR, "local");
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface Synthetic2026Manifest {
  en2026TopSongs: { file: string; topTracks: { title: string; artist: string }[] };
  en2026TopArtists: { file: string; topArtists: string[]; cardGlobalFanNumbers: string[] };
  enBigBoldMinutes: { file: string; minutes: number };
  enPanelTopArtists: { file: string; topArtists: string[] };
}

interface Real2026Manifest {
  topSongs: { image: string; topTracks: { title: string; artist: string }[] };
  topArtists: { image: string; topArtists: string[] };
  summary: {
    image: string;
    topArtists: string[];
    topTracks: string[];
    minutes: number;
    topGenre: string;
  };
}

const SYNTHETIC = JSON.parse(
  readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8"),
) as Synthetic2026Manifest;
const REAL = JSON.parse(
  readFileSync(resolve(REAL_DIR, "expected.json"), "utf8"),
) as Real2026Manifest;

const REAL_IMAGES = [REAL.topSongs.image, REAL.topArtists.image, REAL.summary.image];
const hasLocalRealScreenshots = REAL_IMAGES.every((name) => existsSync(resolve(REAL_LOCAL_DIR, name)));

function fraction(hits: number, total: number): number {
  return total === 0 ? 0 : hits / total;
}

function digitsOf(value: string): number {
  return Number.parseInt(value.replace(/\D/g, ""), 10);
}

describe("real tesseract.js OCR on Spotify Wrapped 2026 layouts", () => {
  let worker: Worker;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("OCR çalışma anında hiçbir ağ/CDN isteği yapmamalı!");
    });
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, {
      langPath: LANG_DIR,
      gzip: true,
      cacheMethod: "none",
    });
  }, 60_000);

  afterAll(async () => {
    await worker?.terminate();
    fetchSpy?.mockRestore();
  });

  it(
    "reads the staggered 2026 'My Top Songs' card with titles and artist lines",
    async () => {
      const { chosen } = await recognizeLikeRunOcr(
        worker,
        readFileSync(resolve(FIXTURE_DIR, SYNTHETIC.en2026TopSongs.file)),
      );
      const draft = parseWrappedOcr([chosen.page]);
      const expected = SYNTHETIC.en2026TopSongs.topTracks;

      const titleExact = expected.filter((exp, idx) => draft.topTracks[idx]?.title === exp.title).length;
      const artistExact = expected.filter((exp, idx) => draft.topTracks[idx]?.artist === exp.artist).length;
      const artistClose = expected.filter((exp, idx) =>
        isCloseNameMatch(draft.topTracks[idx]?.artist, exp.artist),
      ).length;

      expect(draft.recognizedCards).toEqual(["top_tracks"]);
      expect(draft.topTracks).toHaveLength(5);
      expect(fraction(titleExact, expected.length)).toBeGreaterThanOrEqual(0.8);
      expect(fraction(artistExact, expected.length)).toBeGreaterThanOrEqual(0.8);
      expect(artistClose).toBe(expected.length);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    90_000,
  );

  it(
    "reads the centred ranked list under 2026 artist cards without counting card names or fan numbers",
    async () => {
      const { chosen } = await recognizeLikeRunOcr(
        worker,
        readFileSync(resolve(FIXTURE_DIR, SYNTHETIC.en2026TopArtists.file)),
      );
      const draft = parseWrappedOcr([chosen.page]);
      const expected = SYNTHETIC.en2026TopArtists.topArtists;

      const exact = expected.filter((exp, idx) => draft.topArtists[idx]?.value === exp).length;
      const close = expected.filter((exp, idx) => isCloseNameMatch(draft.topArtists[idx]?.value, exp)).length;

      expect(draft.recognizedCards).toEqual(["top_artists"]);
      expect(draft.topArtists).toHaveLength(5);
      expect(fraction(exact, expected.length)).toBeGreaterThanOrEqual(0.8);
      expect(close).toBe(expected.length);
      expect(draft.minutes).toBeNull();
      const fanNumbers = SYNTHETIC.en2026TopArtists.cardGlobalFanNumbers.map(digitsOf);
      expect(fanNumbers).not.toContain(draft.minutes?.value);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    90_000,
  );

  // Kapak maskesi tek geçiş olmamalı: kalın dev rakamlar ve düz renkli panel üstündeki yazı
  // maskeli geçişte silinir, maskesiz ikinci geçiş okur
  it(
    "reads huge bold minute digits that the graphic mask would erase",
    async () => {
      const { chosen, passes } = await recognizeLikeRunOcr(
        worker,
        readFileSync(resolve(FIXTURE_DIR, SYNTHETIC.enBigBoldMinutes.file)),
      );
      const draft = parseWrappedOcr([chosen.page]);

      expect(passes.map((p) => p.pass)).toEqual(["primary", "primary-unmasked"]);
      expect(draft.minutes).toEqual({ value: SYNTHETIC.enBigBoldMinutes.minutes, confidence: "high" });
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    90_000,
  );

  it(
    "reads a ranked list printed on a solid colour panel",
    async () => {
      const { chosen, passes } = await recognizeLikeRunOcr(
        worker,
        readFileSync(resolve(FIXTURE_DIR, SYNTHETIC.enPanelTopArtists.file)),
      );
      const draft = parseWrappedOcr([chosen.page]);

      expect(passes).toHaveLength(2);
      expect(draft.recognizedCards).toEqual(["top_artists"]);
      expect(draft.topArtists.map((a) => a.value)).toEqual(SYNTHETIC.enPanelTopArtists.topArtists);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    90_000,
  );

  // Gerçek ekran görüntüleri depoya girmez; yalnız gitignore'daki yerel klasör varsa koşar.
  // OCR_DUMP_REAL=1 ile koşulursa satır dökümlerini tests/fixtures/ocr/real-2026/*.json olarak yazar.
  it.skipIf(!hasLocalRealScreenshots)(
    "reads the owner's real 2026 screenshots (local only) into a complete draft",
    async () => {
      const chosenPages: OcrPage[] = [];
      const allPasses: { image: string; passes: RecognizedPass[]; chosen: RecognizedPass["pass"] }[] = [];

      for (const image of REAL_IMAGES) {
        const result = await recognizeLikeRunOcr(worker, readFileSync(resolve(REAL_LOCAL_DIR, image)));
        chosenPages.push(result.chosen.page);
        allPasses.push({ image, passes: result.passes, chosen: result.chosen.pass });
      }

      if (process.env.OCR_DUMP_REAL === "1") {
        mkdirSync(REAL_DIR, { recursive: true });
        for (const { image, passes, chosen } of allPasses) {
          for (const { pass, page } of passes) {
            const name = `${image.replace(/\.png$/, "")}.${pass}.json`;
            const header = JSON.stringify({
              image,
              pass,
              chosenByRunOcr: pass === chosen,
              width: page.width,
              height: page.height,
            });
            const lines = page.lines.map((line) =>
              JSON.stringify({
                text: line.text,
                confidence: Math.round(line.confidence * 100) / 100,
                bbox: line.bbox,
              }),
            );
            // Satır başına bir OCR satırı: insan tarafından okunur ve diff'i küçük tutar
            const body = `${header.slice(0, -1)},"lines":[\n    ${lines.join(",\n    ")}\n  ]}`;
            JSON.parse(body);
            writeFileSync(resolve(REAL_DIR, name), `${body}\n`);
          }
        }
      }

      // Tarayıcıdaki tam akış (sayfa geçişi + alan kırpmalarının iki motorla yeniden okunması);
      // değerler harfi harfine karşılaştırılır
      const paddle = await createNodePaddle();
      const refined = [];
      for (const image of REAL_IMAGES) {
        const rgba = await loadImageRgba(resolve(REAL_LOCAL_DIR, image));
        const { result } = await recordImage(image, rgba, worker, paddle);
        refined.push(result.refined);
      }
      await paddle.release();
      const draft = combineParsedPages(refined);

      expect(chosenPages).toHaveLength(REAL_IMAGES.length);
      expect(draft.topArtists.map((a) => a.value)).toEqual(REAL.topArtists.topArtists);
      expect(draft.topTracks.map(({ title, artist }) => ({ title, artist }))).toEqual(
        REAL.topSongs.topTracks,
      );
      expect(draft.minutes?.value).toBe(REAL.summary.minutes);
      expect(draft.topGenre?.value).toBe(REAL.summary.topGenre);
      expect(draft.unreadableImages).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    180_000,
  );
});
