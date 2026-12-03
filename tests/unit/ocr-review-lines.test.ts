import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { NO_BOUNDS, type HorizontalBounds, type RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage } from "@/lib/ocr/refine";
import type { FieldSource, ParsedPage } from "@/lib/ocr/wrapped-parser";
import { FIXTURE_DIR, inkBox, loadLayout, union, type LayoutRects } from "./ocr-layout-fixture";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba } from "./ocr-node-engines";

/**
 * İnceleme bulgularının piksel yeniden üreticileri (canlı Tesseract + Paddle; uydurma dizgeler,
 * `reviewLines`, generate-fixtures.mjs). Her kesit yerel yoklama ailelerinin (P1–P7, ocr-local-probes) bir
 * kartını birebir çizer. Sayfa kutusu kalan kelimelerin mürekkebi ± 1 px'tir; liste vakalarında ise yoklama
 * kartının sayfa geçişinin kaynağıdır (değer, kutu, sıra rakamı sınırı ve glifi; kesitin konumuna kaydırılmış).
 * f3f18b3'te her vaka yanlış değeri yüksek güvenle veriyordu; yanlış değer asla yüksek güvenli olmaz.
 */

const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface Block {
  kind: "list" | "drop";
  font: string;
  size: number;
  rows: string[];
}

const DATA = (
  JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as {
    reviewLines: { file: string; layout: string; blocks: Block[] };
  }
).reviewLines;

interface Case {
  rule: string;
  block: number;
  row: number;
  /** Sayfa geçişinin okuduğu kelimeler (diğerleri düşmüş) */
  keep: number[];
  /** f3f18b3'te yüksek güvenli yanlış değer */
  was: string;
  /** Yoklama kartının sayfa geçişinden alan değeri ve kaynağı (yoksa mürekkep kutusu, sınırsız) */
  page?: { value: string; source: FieldSource };
}

/** Sıra rakamından kanıtlı sol sınır (yoklama kartının sayfa geçişi) */
function rankBound(left: number, glyph: { x0: number; y0: number; x1: number; y1: number }): HorizontalBounds {
  return { left, right: null, leftKind: "hard", rightKind: "soft", leftGlyph: glyph };
}

function pageSource(box: FieldSource["box"], bounds: HorizontalBounds, pageConfidence: number): FieldSource {
  return { box, rankInferred: false, layoutLow: false, bounds, pageConfidence };
}

const CASES: readonly Case[] = [
  { rule: "J2 a dropped closing-quote word is a significant mark in the span", block: 0, row: 0, keep: [0], was: "cemo" },
  {
    rule: "J3 ink of the row above is not the dot of a capital I",
    block: 1,
    row: 4,
    keep: [0],
    was: "İnalcı",
    page: {
      value: "Inalcı",
      source: pageSource({ x0: 174, y0: 904, x1: 306, y1: 947 }, rankBound(125, { x0: 97, y0: 906, x1: 121, y1: 946 }), 88),
    },
  },
  {
    rule: "J1/J3 an agreed i under a V arm needs a dot-shaped dot",
    block: 2,
    row: 3,
    keep: [0],
    was: "Tıkizay",
    page: {
      value: "Tıkızay",
      source: pageSource({ x0: 171, y0: 1467, x1: 355, y1: 1519 }, rankBound(126, { x0: 94, y0: 1468, x1: 121, y1: 1507 }), 91),
    },
  },
  { rule: "X2 the agreed letter's stem is found across its glyph box", block: 3, row: 2, keep: [0], was: "jivgopa" },
  { rule: "J6 ink fused with the row above blocks the span", block: 4, row: 0, keep: [0], was: "mor" },
  { rule: "X3 clipped pieces of the row above do not set the x-height", block: 5, row: 2, keep: [0], was: "sun" },
];

describe("review findings J1–J8, X2, X3: pixel reproducers (live engines)", () => {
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

  it.each(CASES.map((c) => [c.rule, c] as const))(
    "%s",
    async (_rule, c) => {
      const truth = DATA.blocks[c.block].rows[c.row];
      const words = truth.split(" ");
      const ink = union(...c.keep.map((w) => inkBox(image, rects, `b${c.block}r${c.row}w${w}`)));
      const box = { x0: ink.x0 - 1, y0: ink.y0 - 1, x1: ink.x1 + 1, y1: ink.y1 + 1 };
      const value = c.keep.map((w) => words[w]).join(" ");
      const page: ParsedPage = {
        cardKind: "top_artists",
        topArtists: [
          c.page
            ? { value: c.page.value, confidence: "low", source: c.page.source }
            : {
                value,
                confidence: "low",
                source: { box, rankInferred: false, layoutLow: false, bounds: NO_BOUNDS, pageConfidence: 90 },
              },
        ],
        topTracks: [],
        minutes: null,
        topGenre: null,
        year: null,
        rankChecks: [],
      };
      const reader = createLiveLineReader(image, { tesseract: createNodeTesseractRecognizer(worker), paddle });
      const item = (await refineParsedPage(page, reader)).topArtists[0];
      expect(item.confidence === "high" && item.value !== truth, JSON.stringify(item)).toBe(false);
    },
    120_000,
  );
});
