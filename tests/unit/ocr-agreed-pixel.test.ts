import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { NO_BOUNDS, type RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage } from "@/lib/ocr/refine";
import type { ParsedPage } from "@/lib/ocr/wrapped-parser";
import { FIXTURE_DIR, inkBox, loadLayout, union, type LayoutRects } from "./ocr-layout-fixture";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba } from "./ocr-node-engines";

/**
 * İki motorun uzlaştığı okuma da pikselle denetlenir (canlı Tesseract + Paddle; uydurma dizgeler,
 * `agreedPixelLines`, generate-fixtures.mjs). Sayfa geçişi satırın bütün kelimelerini kapsar. daf207d'de:
 * Georgia 60 "Pınar rn" → "Pinar rn" (serifli "ı" gövdesi nokta testine girmiyordu), Georgia 44 /
 * Helvetica 40 / Arial 32 "McIlgaz" → "Mcllgaz", Futura 64 "sus" → "SUS" yüksek güvenliydi. Yanlış değer
 * asla yüksek güvenli olmaz.
 */

const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface Row {
  font: string;
  size: number;
  words: string[];
}

const DATA = (
  JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as {
    agreedPixelLines: { file: string; layout: string; rows: Row[] };
  }
).agreedPixelLines;

describe("agreed readings are checked against the pixels (live engines)", () => {
  let worker: Worker;
  let paddle: PaddleRecognizer;
  let image: RgbaImage;
  let rects: LayoutRects;

  beforeAll(async () => {
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, { langPath: LANG_DIR, gzip: true, cacheMethod: "none" });
    paddle = await createNodePaddle();
    image = await loadImageRgba(resolve(FIXTURE_DIR, DATA.file));
    rects = loadLayout(DATA.layout);
  }, 120_000);

  afterAll(async () => {
    await worker?.terminate();
    await paddle?.release();
  });

  it.each(DATA.rows.map((row, r) => [`${row.font} ${row.size}`, row.words.join(" "), r] as const))(
    "%s: '%s' is never a wrong value at HIGH",
    async (_font, full, r) => {
      const words = DATA.rows[r].words;
      const ink = union(...words.map((_, w) => inkBox(image, rects, `r${r}w${w}`)));
      const box = { x0: ink.x0 - 1, y0: ink.y0 - 1, x1: ink.x1 + 1, y1: ink.y1 + 1 };
      const page: ParsedPage = {
        cardKind: "top_artists",
        topArtists: [
          { value: full, confidence: "low", source: { box, rankInferred: false, layoutLow: false, bounds: NO_BOUNDS, pageConfidence: 90 } },
        ],
        topTracks: [],
        minutes: null,
        topGenre: null,
        year: null,
        rankChecks: [],
      };
      const reader = createLiveLineReader(image, { tesseract: createNodeTesseractRecognizer(worker), paddle });
      const item = (await refineParsedPage(page, reader)).topArtists[0];
      expect(item.confidence === "high" && item.value !== full, JSON.stringify(item)).toBe(false);
    },
    120_000,
  );
});
