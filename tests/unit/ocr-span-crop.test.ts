import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, type OcrBbox } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { NO_BOUNDS, type RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage, type LineReader } from "@/lib/ocr/refine";
import type { DetailedArtist, ParsedPage } from "@/lib/ocr/wrapped-parser";
import { FIXTURE_DIR, inkBox, loadLayout, union, type LayoutRects } from "./ocr-layout-fixture";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba } from "./ocr-node-engines";

/**
 * Kırpma açıklığı (canlı Tesseract + Paddle, uydurma satırlar: `spanCropLines`, generate-fixtures.mjs):
 * - zincir okunan kırpmanın içinde olmalı: sayfa geçişi son kelimeyi düşürünce genişletilen kırpma bir
 *   glifi kesebilir ("mavi um" → kesik "m"), kesik glif motorların harfiyle örtüşüp açıklanmış görünür;
 * - düşmüş kelime taraması: ilk ya da son kelimesi düşürülen satır asla eksik değerle yüksek güvenli olmaz
 *   (tam değer yüksek güvenli olabilir);
 * - sondaki tek başına rakam ("KUZEY 3") sağında 3 × harf boyu içinde kelime varsa yüksek güvenli olmaz.
 */

const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface CropRow {
  id: string;
  words: string[];
  margins?: number[];
}

const DATA = (
  JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as {
    spanCropLines: { file: string; layout: string; rows: CropRow[] };
  }
).spanCropLines;

function artistPage(value: string, box: OcrBbox): ParsedPage {
  return {
    cardKind: "top_artists",
    topArtists: [
      { value, confidence: "low", source: { box, rankInferred: false, layoutLow: false, bounds: NO_BOUNDS, pageConfidence: 90 } },
    ],
    topTracks: [],
    minutes: null,
    topGenre: null,
    year: null,
    rankChecks: [],
  };
}

describe("span completeness on crops that cut or miss glyphs (live engines)", () => {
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

  const liveReader = (): LineReader => createLiveLineReader(image, { tesseract: createNodeTesseractRecognizer(worker), paddle });

  /** Sayfa geçişi kutusunun mürekkebe göre payları (px): üst, sağ, alt */
  interface BoxPad {
    top: number;
    right: number;
    bottom: number;
  }
  const TIGHT: BoxPad = { top: 1, right: 1, bottom: 1 };

  /** Satırın `keep` kelimelerinin sayfa geçişi kutusu (düşey aralık satırın tüm mürekkebi + pay) */
  function pageBox(r: number, keep: readonly number[], pad: BoxPad): OcrBbox {
    const boxes = DATA.rows[r].words.map((_, w) => inkBox(image, rects, `r${r}w${w}`));
    const row = union(...boxes);
    const kept = union(...keep.map((w) => boxes[w]));
    return { x0: kept.x0 - 1, y0: row.y0 - pad.top, x1: kept.x1 + pad.right, y1: row.y1 + pad.bottom };
  }

  async function refineKept(r: number, keep: readonly number[], pad: BoxPad = TIGHT): Promise<DetailedArtist> {
    const value = keep.map((w) => DATA.rows[r].words[w]).join(" ");
    const refined = await refineParsedPage(artistPage(value, pageBox(r, keep, pad)), liveReader());
    return refined.topArtists[0];
  }

  /**
   * Kutu paylarının küçük farkları yoklama ve kırpma kenarlarını kaydırır: genişletilen kırpmanın bir
   * glifi kestiği konumlar bunlardan biridir (98bbbb6'da "mavi um" → "mavi un" HIGH)
   */
  const PADS: BoxPad[] = [1, 3].flatMap((top) =>
    [0, 3].flatMap((right) => [2, 6].map((bottom) => ({ top, right, bottom }))),
  );

  const rowIndex = (id: string): number[] => DATA.rows.flatMap((row, r) => (row.id === id ? [r] : []));

  it.each([
    ["mavi um", rowIndex("cut-m")[0]],
    ["mavi bd", rowIndex("cut-d")[0]],
    ["mama lll", rowIndex("bars")[0]],
  ])("'%s' with the page box over the first word only: never a truncated or misread HIGH", async (full, r) => {
    expect(DATA.rows[r].words.join(" ")).toBe(full);
    for (const pad of PADS) {
      const item = await refineKept(r, [0], pad);
      expect(item.confidence === "high" && item.value !== full, `${JSON.stringify(pad)} ${JSON.stringify(item)}`).toBe(false);
    }
  }, 120_000);

  /** Düşmüş kelime taraması: her satırda ilk ya da son kelime düşürülür */
  const sweep = rowIndex("sweep").flatMap((r) => {
    const n = DATA.rows[r].words.length;
    const all = DATA.rows[r].words.map((_, w) => w);
    return [
      [`${DATA.rows[r].words.join(" ")} without the first word`, r, all.slice(1)] as const,
      [`${DATA.rows[r].words.join(" ")} without the last word`, r, all.slice(0, n - 1)] as const,
    ];
  });

  it("the dropped-word sweep covers at least 12 invented strings", () => {
    expect(rowIndex("sweep").length).toBeGreaterThanOrEqual(12);
    expect(sweep.length).toBeGreaterThanOrEqual(24);
  });

  it.each(sweep)("dropped word: %s is never a truncated HIGH", async (_label, r, keep) => {
    const full = DATA.rows[r].words.join(" ");
    const item = await refineKept(r, keep);
    if (process.env.OCR_DEBUG === "1") console.log(`sweep ${_label}: ${item.value} ${item.confidence}`);
    expect(item.confidence === "high" && item.value !== full, JSON.stringify(item)).toBe(false);
  }, 120_000);

  it.each(rowIndex("digit-gap").map((r) => [DATA.rows[r].margins?.[2] ?? 0, r] as const))(
    "'KUZEY 3' followed %s CSS px later by 'Vadi' (no column bound) is never HIGH",
    async (_gap, r) => {
      const item = await refineKept(r, [0, 1]);
      expect(item.confidence, JSON.stringify(item)).toBe("low");
    },
    120_000,
  );

  it("control: a trailing bare digit alone on its row stays HIGH ('Kestane 5')", async () => {
    const [r] = rowIndex("digit-alone");
    const item = await refineKept(r, [0, 1]);
    expect(item).toMatchObject({ value: "Kestane 5", confidence: "high" });
  }, 120_000);
});
