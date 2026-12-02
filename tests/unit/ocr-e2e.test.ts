import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  OCR_LANGS,
  parseWrappedOcr,
  preprocessRgbaPrimary,
  tesseractPageToOcrPage,
  type OcrPage,
} from "@/lib/ocr";
import { decodePngToRgba, encodeRgbaToPng, isCloseNameMatch } from "./ocr-helpers";

const FIXTURE_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface ExpectedManifest {
  trTopArtists: { file: string; year: number; topArtists: string[] };
  trTopSongs: { file: string; year: number; topTracks: { title: string; artist: string }[] };
  trMinutesGenre: { file: string; year: number; minutes: number; topGenre: string };
  enSummary: {
    file: string;
    year: number;
    topArtists: string[];
    topTracks: { title: string; artist: null }[];
    minutes: number;
    topGenre: string;
  };
  enColorfulMinutes: { file: string; year: number; minutes: number };
  notWrapped: { file: string };
}

const EXPECTED: ExpectedManifest = JSON.parse(
  readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8"),
) as ExpectedManifest;

function preprocessFixturePng(fileName: string): { buffer: Buffer; width: number; height: number } {
  const png = readFileSync(resolve(FIXTURE_DIR, fileName));
  const decoded = decodePngToRgba(png);
  const primary = preprocessRgbaPrimary(decoded.rgba, decoded.width, decoded.height);
  return {
    buffer: encodeRgbaToPng(primary.data, decoded.width, decoded.height),
    width: decoded.width,
    height: decoded.height,
  };
}

describe("real tesseract.js OCR end-to-end on synthetic Wrapped fixtures", () => {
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

  async function recognizeFixture(fileName: string): Promise<OcrPage> {
    const prepared = preprocessFixturePng(fileName);
    const result = await worker.recognize(prepared.buffer, {}, { text: true, blocks: true });
    return tesseractPageToOcrPage(result.data, prepared.width, prepared.height);
  }

  it(
    "reads Turkish Wrapped cards with >= 80% artist/track accuracy, exact minutes, and flags non-Wrapped image",
    async () => {
      const pages = [
        await recognizeFixture(EXPECTED.trTopArtists.file),
        await recognizeFixture(EXPECTED.trTopSongs.file),
        await recognizeFixture(EXPECTED.trMinutesGenre.file),
        await recognizeFixture(EXPECTED.notWrapped.file),
      ];

      const draft = parseWrappedOcr(pages);

      const artistExactMatches = EXPECTED.trTopArtists.topArtists.filter(
        (exp, idx) => draft.topArtists[idx]?.value === exp,
      ).length;
      const artistCloseMatches = EXPECTED.trTopArtists.topArtists.filter((exp, idx) =>
        isCloseNameMatch(draft.topArtists[idx]?.value, exp),
      ).length;

      const trackTitleExactMatches = EXPECTED.trTopSongs.topTracks.filter(
        (exp, idx) => draft.topTracks[idx]?.title === exp.title,
      ).length;
      const trackArtistExactMatches = EXPECTED.trTopSongs.topTracks.filter(
        (exp, idx) => draft.topTracks[idx]?.artist === exp.artist,
      ).length;

      expect(artistExactMatches / EXPECTED.trTopArtists.topArtists.length).toBeGreaterThanOrEqual(0.8);
      expect(artistCloseMatches / EXPECTED.trTopArtists.topArtists.length).toBe(1);
      expect(trackTitleExactMatches / EXPECTED.trTopSongs.topTracks.length).toBeGreaterThanOrEqual(0.8);
      expect(trackArtistExactMatches / EXPECTED.trTopSongs.topTracks.length).toBeGreaterThanOrEqual(0.8);
      expect(draft.minutes?.value).toBe(EXPECTED.trMinutesGenre.minutes);
      expect(draft.topGenre?.value).toBe(EXPECTED.trMinutesGenre.topGenre);
      expect(draft.year).toBe(EXPECTED.trTopArtists.year);
      expect(draft.unreadableImages).toEqual([3]);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    60_000,
  );

  it(
    "reads two-column English summary card with >= 80% artist/song accuracy and exact minutes",
    async () => {
      const page = await recognizeFixture(EXPECTED.enSummary.file);
      const draft = parseWrappedOcr([page]);

      const artistExactMatches = EXPECTED.enSummary.topArtists.filter(
        (exp, idx) => draft.topArtists[idx]?.value === exp,
      ).length;
      const artistCloseMatches = EXPECTED.enSummary.topArtists.filter((exp, idx) =>
        isCloseNameMatch(draft.topArtists[idx]?.value, exp),
      ).length;
      const trackExactMatches = EXPECTED.enSummary.topTracks.filter(
        (exp, idx) => draft.topTracks[idx]?.title === exp.title,
      ).length;

      expect(draft.recognizedCards).toEqual(["summary"]);
      expect(artistExactMatches / EXPECTED.enSummary.topArtists.length).toBeGreaterThanOrEqual(0.8);
      expect(artistCloseMatches / EXPECTED.enSummary.topArtists.length).toBe(1);
      expect(trackExactMatches / EXPECTED.enSummary.topTracks.length).toBeGreaterThanOrEqual(0.8);
      expect(draft.minutes?.value).toBe(EXPECTED.enSummary.minutes);
      expect(draft.topGenre?.value).toBe(EXPECTED.enSummary.topGenre);
      expect(draft.year).toBe(EXPECTED.enSummary.year);
      expect(draft.unreadableImages).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    60_000,
  );

  it(
    "reads colorful magenta/yellow English minutes card with exact minutes and year",
    async () => {
      const page = await recognizeFixture(EXPECTED.enColorfulMinutes.file);
      const draft = parseWrappedOcr([page]);

      expect(draft.recognizedCards).toEqual(["minutes"]);
      expect(draft.minutes?.value).toBe(EXPECTED.enColorfulMinutes.minutes);
      expect(draft.year).toBe(EXPECTED.enColorfulMinutes.year);
      expect(draft.unreadableImages).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    60_000,
  );
});
