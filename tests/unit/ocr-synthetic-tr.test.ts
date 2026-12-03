import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, combineParsedPages, type OcrDraft } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { createNodePaddle, loadImageRgba, recordImage } from "./ocr-node-engines";
import { compareEntry, formatSummary, summarize, type TruthEntry } from "./ocr-truth";

/**
 * Uydurma adlarla üretilmiş Türkçe 2026 düzenleri (generate-fixtures.mjs): tek sanatçı, tek şarkı,
 * albüm listesi, Spotify for Artists istatistikleri ve uygulama içi özet (kaplama düğmeleri, iki
 * satıra kayan etiket, "." binlik ayraç, kesik komşu kart). Tarayıcıdaki tam akışla okunur.
 */

const FIXTURE_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface Manifest {
  trSingleArtist: { file: string; topArtists: string[] };
  trSingleSong: { file: string; topTracks: { title: string; artist: string }[] };
  trTopAlbums: { file: string };
  trForArtists: { file: string };
  trInappSummary: {
    file: string;
    topArtists: string[];
    topTracks: { title: string; artist: null }[];
    minutes: number;
    topGenre: string;
  };
}

const EXPECTED = JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as Manifest;

describe("full pipeline on synthetic Turkish 2026 layouts", () => {
  let worker: Worker;
  let paddle: PaddleRecognizer;

  beforeAll(async () => {
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, {
      langPath: LANG_DIR,
      gzip: true,
      cacheMethod: "none",
    });
    paddle = await createNodePaddle();
  }, 120_000);

  afterAll(async () => {
    await worker?.terminate();
    await paddle?.release();
  });

  const read = async (file: string): Promise<OcrDraft> => {
    const image = await loadImageRgba(resolve(FIXTURE_DIR, file));
    const { result } = await recordImage(file, image, worker, paddle);
    return combineParsedPages([result.refined]);
  };

  const check = (entry: TruthEntry, draft: OcrDraft): void => {
    const summary = summarize([entry], [compareEntry(entry, draft)]);
    if (summary.exact !== summary.fields || summary.extras > 0) console.log(formatSummary(entry.file, summary));
    expect(summary.wrongHigh).toBe(0);
    expect(summary.results.filter((r) => r.outcome !== "exact")).toEqual([]);
  };

  it("single-artist card: the large name between the heading and the fan stats", async () => {
    const { file, topArtists } = EXPECTED.trSingleArtist;
    const draft = await read(file);
    expect(draft.recognizedCards).toEqual(["top_artists"]);
    check({ file, card: "top_artists", topArtists }, draft);
  }, 120_000);

  it("single-song card: title after the heading, artist on the next line, play count ignored", async () => {
    const { file, topTracks } = EXPECTED.trSingleSong;
    const draft = await read(file);
    expect(draft.recognizedCards).toEqual(["top_tracks"]);
    check({ file, card: "top_tracks", topTracks }, draft);
  }, 120_000);

  it("albums and Spotify for Artists cards yield nothing", async () => {
    for (const { file } of [EXPECTED.trTopAlbums, EXPECTED.trForArtists]) {
      const draft = await read(file);
      expect(draft.recognizedCards).toEqual([]);
      check({ file, card: "none" }, draft);
    }
  }, 120_000);

  it("in-app summary: chrome and the neighbour card are ignored, '.' is a thousands separator", async () => {
    const { file, topArtists, topTracks, minutes, topGenre } = EXPECTED.trInappSummary;
    const draft = await read(file);
    expect(draft.recognizedCards).toEqual(["summary"]);
    check({ file, card: "summary", topArtists, topTracks, minutes, topGenre }, draft);
  }, 120_000);
});
