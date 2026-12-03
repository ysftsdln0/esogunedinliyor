import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, combineParsedPages } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import type { RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage } from "@/lib/ocr/refine";
import type { ParsedPage } from "@/lib/ocr/wrapped-parser";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba, recordImage } from "./ocr-node-engines";
import { compareEntry, summarize, type TruthTrack } from "./ocr-truth";

/**
 * İki sütunlu özet ızgarasında sütun aralığı dar (10, 18, 26 px; satır yüksekliğinin ~0,3–0,8'i) ya da
 * iki sütunun satırı sayfa geçişinde birleşmiş. Uydurma adlarla üretilir (generate-fixtures.mjs,
 * `summaryGrids`). Tarayıcıdaki tam akışla okunur. Değer boş ya da düşük güvenli kalabilir; yanlış
 * değer asla yüksek güvenli olamaz, fazladan öğe çıkmaz.
 */

const FIXTURE_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface SummaryGrid {
  file: string;
  gap: number;
  topArtists: string[];
  topTracks: TruthTrack[];
  minutes: number;
  topGenre: string;
}

const GRIDS = (JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as { summaryGrids: SummaryGrid[] })
  .summaryGrids;
const NARROW = GRIDS.filter((grid) => grid.file.startsWith("en-summary-grid-gap"));
const MERGED = GRIDS.find((grid) => grid.file === "tr-summary-grid-merged-row.png");

describe("two-column summary grids with a narrow column gap", () => {
  let worker: Worker;
  let paddle: PaddleRecognizer;

  beforeAll(async () => {
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, { langPath: LANG_DIR, gzip: true, cacheMethod: "none" });
    paddle = await createNodePaddle();
  }, 120_000);

  afterAll(async () => {
    await worker?.terminate();
    await paddle?.release();
  });

  const pipeline = async (grid: SummaryGrid): Promise<{ image: RgbaImage; parsed: ParsedPage; refined: ParsedPage }> => {
    const image = await loadImageRgba(resolve(FIXTURE_DIR, grid.file));
    const { result } = await recordImage(grid.file, image, worker, paddle);
    return { image, parsed: result.parsed, refined: result.refined };
  };

  const assertNoWrongHigh = (grid: SummaryGrid, refined: ParsedPage): void => {
    const entry = { ...grid, card: "summary" };
    const summary = summarize([entry], [compareEntry(entry, combineParsedPages([refined]))]);
    const unsafe = summary.results.filter(
      (r) => (r.outcome === "wrong" && r.confidence === "high") || r.outcome === "extra",
    );
    expect(unsafe, grid.file).toEqual([]);
  };

  it.each(NARROW.map((grid) => [grid.gap, grid] as const))(
    "gap %i px: full pipeline gives no wrong HIGH and left-column fields stop before the right column",
    async (_gap, grid) => {
      const { parsed, refined } = await pipeline(grid);
      assertNoWrongHigh(grid, refined);
      // Sol sütun alanının sağ sınırı, sağ sütunun (sıra rakamı) sol kenarından öncedir
      const leftField = parsed.topArtists.find((item) => item.source !== null)?.source;
      const rightField = parsed.topTracks.find((item) => item.titleSource !== null)?.titleSource;
      expect(leftField?.bounds.right).not.toBeNull();
      expect(rightField).toBeDefined();
      expect(leftField?.bounds.right ?? Number.POSITIVE_INFINITY).toBeLessThan(rightField?.box.x0 ?? 0);
    },
    120_000,
  );

  it.each(NARROW.map((grid) => [grid.gap, grid] as const))(
    "gap %i px: widening the crop of the longest left value never absorbs the right column's '3 Ef' at HIGH",
    async (_gap, grid) => {
      const image = await loadImageRgba(resolve(FIXTURE_DIR, grid.file));
      const { result, recording } = await recordImage(grid.file, image, worker, paddle);
      const parsed = result.parsed;
      // 3. satırın sol değeri (sayfa geçişi bu satırı okuyamadı): kutu 2. satırınkinden satır aralığıyla
      // taşınır ve değerin tam sonunda, sağ sütunun sıra rakamından `gap` px önce biter. Yoklama bölgesi
      // sağ sütunun "3"ünü görür; okuma eksik açıklık sayar ve kırpmayı genişletir
      const [first, second] = parsed.topArtists.map((item) => item.source);
      expect(first).not.toBeNull();
      expect(second).not.toBeNull();
      if (first === null || second === null) return;
      const pitch = second.box.y0 - first.box.y0;
      const rightRankX0 = Math.min(
        ...recording.passes[result.chosenIndex].lines
          .filter((line) => /^[1-5]\s/u.test(line.text) && line.bbox.x0 > first.box.x1)
          .map((line) => line.bbox.x0),
      );
      expect(Number.isFinite(rightRankX0)).toBe(true);
      const box = {
        ...second.box,
        y0: second.box.y0 + pitch,
        y1: second.box.y1 + pitch,
        x1: Math.round(rightRankX0 - grid.gap),
      };
      const reader = createLiveLineReader(image, { tesseract: createNodeTesseractRecognizer(worker), paddle });
      const value = grid.topArtists[2];
      for (const bounds of [second.bounds, { left: second.bounds.left, right: null }]) {
        const page: ParsedPage = {
          ...parsed,
          topArtists: [{ value, confidence: "low", source: { ...second, box, bounds } }],
          topTracks: [],
          minutes: null,
          topGenre: null,
          rankChecks: [],
        };
        const refined = (await refineParsedPage(page, reader)).topArtists[0];
        if (refined.confidence === "high") expect(refined.value, JSON.stringify(bounds)).toBe(value);
      }
    },
    120_000,
  );

  it("a row merged across both columns ('… 2 GECE YARISI') is never HIGH", async () => {
    expect(MERGED).toBeDefined();
    if (!MERGED) return;
    const { refined } = await pipeline(MERGED);
    assertNoWrongHigh(MERGED, refined);
    for (const item of refined.topArtists) {
      if (/\s[1-5]\s/u.test(item.value)) expect(item.confidence, item.value).toBe("low");
    }
  }, 120_000);
});
