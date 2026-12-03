import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, parseWrappedPage, type OcrBbox, type OcrLine, type OcrPage } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { NO_BOUNDS, type HorizontalBounds, type RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage, type LineReader } from "@/lib/ocr/refine";
import type { OcrWord } from "@/lib/ocr/types";
import type { DetailedArtist, ParsedPage } from "@/lib/ocr/wrapped-parser";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba, recordImage } from "./ocr-node-engines";

/**
 * Tahmini sütun sınırı okunanı sınırlar, denetleneni asla. Uydurma adlarla üretilmiş görsellerde
 * (generate-fixtures.mjs: `spanBoundLines`, `tailGrids`) sayfa geçişinin düşürdüğü kuyruk tahmini
 * sınırın ötesinde kalır; canlı Tesseract + Paddle okumasıyla alan kesik değerle yüksek güvenli olamaz.
 */

const FIXTURE_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface SpanBoundLines {
  file: string;
  rows: string[];
}

interface TailGrid {
  file: string;
  tail: string;
  topArtists: string[];
  topTracks: { title: string; artist: null }[];
}

const EXPECTED = JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as {
  spanBoundLines: SpanBoundLines;
  tailGrids: TailGrid[];
};

// ---------------------------------------------------------------------------
// Piksel ölçümü: koyu zemin, açık metin (R kanalı > 128)
// ---------------------------------------------------------------------------

function isInk(image: RgbaImage, x: number, y: number): boolean {
  return image.data[(y * image.width + x) * 4] > 128;
}

/** Mürekkep içeren satır bantları (yukarıdan aşağı) */
function rowBands(image: RgbaImage, x0 = 0, x1 = image.width): { y0: number; y1: number }[] {
  const bands: { y0: number; y1: number }[] = [];
  let start = -1;
  for (let y = 0; y <= image.height; y += 1) {
    let ink = false;
    if (y < image.height) {
      for (let x = x0; x < x1 && !ink; x += 1) ink = isInk(image, x, y);
    }
    if (ink && start < 0) start = y;
    if (!ink && start >= 0) {
      bands.push({ y0: start, y1: y });
      start = -1;
    }
  }
  return bands;
}

/** Bantta mürekkepli sütun öbekleri (`maxGap` px'e kadar boşluk aynı öbek) */
function inkRuns(image: RgbaImage, band: { y0: number; y1: number }, x0: number, x1: number, maxGap = 0): { x0: number; x1: number }[] {
  const runs: { x0: number; x1: number }[] = [];
  for (let x = x0; x < x1; x += 1) {
    let ink = false;
    for (let y = band.y0; y < band.y1 && !ink; y += 1) ink = isInk(image, x, y);
    if (!ink) continue;
    const last = runs[runs.length - 1];
    if (last && x - last.x1 <= maxGap) last.x1 = x + 1;
    else runs.push({ x0: x, x1: x + 1 });
  }
  return runs;
}

const softRight = (right: number): HorizontalBounds => ({ left: null, right, leftKind: "soft", rightKind: "soft" });

function artistPage(value: string, box: OcrBbox, bounds: HorizontalBounds): ParsedPage {
  return {
    cardKind: "top_artists",
    topArtists: [
      { value, confidence: "low", source: { box, rankInferred: false, layoutLow: false, bounds, pageConfidence: 90 } },
    ],
    topTracks: [],
    minutes: null,
    topGenre: null,
    year: null,
    rankChecks: [],
  };
}

describe("an estimated column bound limits what is read, never what is checked", () => {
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

  const liveReader = (image: RgbaImage): LineReader =>
    createLiveLineReader(image, { tesseract: createNodeTesseractRecognizer(worker), paddle });

  describe("direct refine on rendered lines (R1)", () => {
    const data = EXPECTED.spanBoundLines;
    let image: RgbaImage;
    let bands: { y0: number; y1: number }[];

    beforeAll(async () => {
      image = await loadImageRgba(resolve(FIXTURE_DIR, data.file));
      bands = rowBands(image);
    });

    /** Satırın kelime öbekleri (kelime arası > 8 px) */
    const words = (row: number) => inkRuns(image, bands[row], 0, image.width, 8);
    /** Sayfa geçişinin kutusu: satırın başından `endRow` satırının (kısa kopya) sonuna */
    const boxUntil = (row: number, endRow: number): OcrBbox => {
      const runs = words(row);
      const end = words(endRow);
      return { x0: runs[0].x0 - 1, y0: bands[row].y0 - 1, x1: end[end.length - 1].x1 + 1, y1: bands[row].y1 + 1 };
    };

    it("renders five separate rows with the expected words", () => {
      expect(bands.length).toBe(data.rows.length);
      expect(data.rows.map((_, row) => words(row).length)).toEqual(data.rows.map((text) => text.split(" ").length));
    });

    it("'NOVA KIRAN TEPE' with the page box ending after 'KIRAN': a soft bound in the word gap or at 'T' never gives HIGH", async () => {
      const reader = liveReader(image);
      const box = boxUntil(0, 2);
      const tepe = words(0)[2];
      const inGap = Math.round((box.x1 + tepe.x0) / 2);
      for (const right of [inGap, tepe.x0]) {
        const refined = (await refineParsedPage(artistPage("NOVA KIRAN", box, softRight(right)), reader)).topArtists[0];
        expect(refined.confidence, `soft right ${right}: ${refined.value}`).toBe("low");
      }
      // Kontrol: sınır yoksa genişletme düşen kelimeyi geri alır
      const free = (await refineParsedPage(artistPage("NOVA KIRAN", box, NO_BOUNDS), reader)).topArtists[0];
      expect(free).toMatchObject({ value: "NOVA KIRAN TEPE", confidence: "high" });
    }, 120_000);

    it("'NOVA KIRANLIK' with the page box ending after 'KIRAN' and a soft bound 2 px past it is never HIGH", async () => {
      const reader = liveReader(image);
      const box = boxUntil(1, 2);
      const refined = (await refineParsedPage(artistPage("NOVA KIRAN", box, softRight(box.x1 + 2)), reader)).topArtists[0];
      expect(refined.confidence, refined.value).toBe("low");
      // Kontrol (sınır yok): genişletme bu kuyruğu üç denemede geri alamıyor ve alan düşük güvenli kalıyor
      // (sınırdan bağımsız kapsam sınırı); kesik değer yine de yüksek güvenli olmaz
      const free = (await refineParsedPage(artistPage("NOVA KIRAN", box, NO_BOUNDS), reader)).topArtists[0];
      expect(free.confidence === "high" && free.value !== "NOVA KIRANLIK", free.value).toBe(false);
    }, 120_000);

    it("'Deniz Aksoy Band' with the page box ending after 'Aksoy' and a soft bound in the word gap is never HIGH", async () => {
      const reader = liveReader(image);
      const box = boxUntil(3, 4);
      const band = words(3)[2];
      const refined = (
        await refineParsedPage(artistPage("Deniz Aksoy", box, softRight(Math.round((box.x1 + band.x0) / 2))), reader)
      ).topArtists[0];
      expect(refined.confidence, refined.value).toBe("low");
      const free = (await refineParsedPage(artistPage("Deniz Aksoy", box, NO_BOUNDS), reader)).topArtists[0];
      expect(free).toMatchObject({ value: "Deniz Aksoy Band", confidence: "high" });
    }, 120_000);
  });

  describe("two-column summary through parseWrappedPage, tail dropped by the page pass (R2)", () => {
    type JunkVariant = "other-row-bbox" | "same-row-bbox" | "same-row-junk-word" | "same-row-junk-in-rank";

    /**
     * Sayfa geçişi gerçek görselden alınır; kuyruklu satırın kelimeleri (sayfa geçişi iki sütunu tek satır
     * okuyabilir) elle iki satıra yazılır: sol satır kuyruğu düşürülmüş ("NOVA KIRAN"), sağ satır sıra
     * rakamı ve adı. Ardından bir kırıntı sağ sütunun bir satır kutusunu sola taşır (`variant`): kayma,
     * tahmini sütun kenarı (en soldaki x eksi pay) kuyruğun 2 px önüne düşecek kadardır.
     */
    async function scenario(
      grid: TailGrid,
      variant: JunkVariant,
    ): Promise<{ parsed: ParsedPage; refined: DetailedArtist; shift: number }> {
      const image = await loadImageRgba(resolve(FIXTURE_DIR, grid.file));
      const { result, recording } = await recordImage(grid.file, image, worker, paddle);
      const page = recording.passes[result.chosenIndex];
      const heading = page.lines.find((line) => /^Top Songs$/u.test(line.text.trim()));
      if (!heading) throw new Error(`right heading not found: ${page.lines.map((l) => l.text).join(" | ")}`);
      const tailRow = grid.topArtists.indexOf(grid.tail) + 1;
      const rowLine = page.lines.find((line) => line.text.startsWith(`${tailRow} NOVA`));
      if (!rowLine) throw new Error(`tail row not found: ${page.lines.map((l) => l.text).join(" | ")}`);
      const rowLines = page.lines.filter(
        (line) => Math.min(line.bbox.y1, rowLine.bbox.y1) - Math.max(line.bbox.y0, rowLine.bbox.y0) > 0,
      );
      const rowWords = rowLines.flatMap((line) => line.words ?? []).sort((a, b) => a.bbox.x0 - b.bbox.x0);
      // Sağ sütunun sıra rakamı sayfa geçişinde kuyruğa yapışık okunabilir ("I2", "KIRANI2"): rakam,
      // addan önceki kelimenin son sembolüdür
      const title = grid.topTracks[tailRow - 1].title;
      const titleAt = rowWords.findIndex((word) => word.text === title);
      expect(titleAt, rowWords.map((word) => word.text).join(" ")).toBeGreaterThan(0);
      const titleWord = rowWords[titleAt];
      const glued = rowWords[titleAt - 1];
      const rankSymbol = glued.symbols?.[glued.symbols.length - 1];
      expect(rankSymbol?.text).toBe(String(tailRow));
      if (!rankSymbol) throw new Error("rank symbol");
      const rightRank: OcrWord = {
        text: rankSymbol.text,
        confidence: glued.confidence,
        bbox: { x0: rankSymbol.x0, y0: glued.bbox.y0, x1: rankSymbol.x1, y1: glued.bbox.y1 },
      };
      const rightWords: OcrWord[] = [rightRank, titleWord];
      const y0 = Math.min(...rowLines.map((line) => line.bbox.y0));
      const y1 = Math.max(...rowLines.map((line) => line.bbox.y1));

      // Kuyruk pikselden: değer bandında sağ sütunun rakamından önceki son mürekkep öbeği ("I")
      const nova = rowWords.find((word) => word.text === "NOVA");
      if (!nova) throw new Error("NOVA word");
      const runs = inkRuns(image, { y0, y1 }, nova.bbox.x0, rightRank.bbox.x0 - 1);
      const tail = runs[runs.length - 1];
      expect(tail.x1 - tail.x0, "tail is a single narrow letter").toBeLessThan(16);
      // Sol satır kuyruğu düşürür: kuyruktan önce biten semboller kalır
      const keptWords: OcrWord[] = rowWords.flatMap((word): OcrWord[] => {
        if (word.bbox.x0 >= tail.x0) return [];
        const symbols = word.symbols ?? [];
        const kept = symbols.filter((symbol) => symbol.x1 <= tail.x0);
        if (symbols.length === 0 || kept.length === symbols.length) return [word];
        if (kept.length === 0) return [];
        return [{ ...word, text: kept.map((symbol) => symbol.text).join(""), bbox: { ...word.bbox, x1: kept[kept.length - 1].x1 }, symbols: kept }];
      });
      expect(keptWords.map((word) => word.text)).toEqual([String(tailRow), "NOVA", "KIRAN"]);
      const leftLine: OcrLine = {
        text: keptWords.map((word) => word.text).join(" "),
        confidence: rowLine.confidence,
        bbox: { x0: keptWords[0].bbox.x0, y0, x1: keptWords[keptWords.length - 1].bbox.x1, y1 },
        words: keptWords,
      };
      // Ayrıştırıcının sütun kenarı payı: max(3, 0,12 × sağ sütun satır yüksekliği medyanı)
      const rightHeights = page.lines
        .filter((line) => line.bbox.x0 >= heading.bbox.x0 - 4 && /^[1-5]\s/u.test(line.text))
        .map((line) => line.bbox.y1 - line.bbox.y0)
        .sort((a, b) => a - b);
      const margin = Math.max(3, Math.round(rightHeights[rightHeights.length >> 1] * 0.12));
      // Tahmini kenar (kayan x eksi pay) kuyruğun 2 px önüne düşer
      const shiftedX0 = tail.x0 - 2 + margin;
      let rightLineWords: OcrWord[] = rightWords;
      if (variant === "same-row-junk-word") {
        rightLineWords = [{ text: "'", confidence: 40, bbox: { x0: shiftedX0, y0, x1: shiftedX0 + 4, y1: y0 + 8 } }, ...rightWords];
      } else if (variant === "same-row-junk-in-rank") {
        rightLineWords = [{ ...rightRank, bbox: { ...rightRank.bbox, x0: shiftedX0 } }, ...rightWords.slice(1)];
      }
      const rightLine: OcrLine = {
        text: rightWords.map((word) => word.text).join(" "),
        confidence: rowLine.confidence,
        bbox: { x0: variant === "other-row-bbox" ? rightRank.bbox.x0 : shiftedX0, y0, x1: rightWords[rightWords.length - 1].bbox.x1, y1 },
        words: rightLineWords,
      };
      const lines = page.lines.flatMap((line) => (line === rowLine ? [leftLine, rightLine] : rowLines.includes(line) ? [] : [line]));
      const otherRow = variant === "other-row-bbox" ? lines.find((line) => line.text.trim() === "5 Ok") : undefined;
      if (variant === "other-row-bbox" && !otherRow) throw new Error("row 5 right line not found");
      const edited: OcrPage = {
        ...page,
        lines: lines.map((line) => (line === otherRow ? { ...line, bbox: { ...line.bbox, x0: shiftedX0 } } : line)),
      };
      const parsed = parseWrappedPage(edited);
      // Kayan satır sağ sütuna atanmış olmalı (sütun sınırını aşan satır düşürülür): tahmini kenarı o kaydırır
      if (variant === "other-row-bbox") expect(parsed.topTracks[4]?.title).toBe(grid.topTracks[4].title);
      const refined = await refineParsedPage(parsed, liveReader(image));
      return { parsed, refined: refined.topArtists[tailRow - 1], shift: heading.bbox.x0 - shiftedX0 };
    }

    const cases = EXPECTED.tailGrids.flatMap((grid) =>
      (["other-row-bbox", "same-row-bbox", "same-row-junk-word", "same-row-junk-in-rank"] as const).map(
        (variant) => [grid.tail, variant, grid] as const,
      ),
    );

    it.each(cases)("'%s', %s: the dropped tail is never hidden, no truncated HIGH", async (tail, _variant, grid) => {
      const { parsed, refined, shift } = await scenario(grid, _variant);
      const tailRow = grid.topArtists.indexOf(tail);
      expect(parsed.topArtists[tailRow]?.value).toBe("NOVA KIRAN");
      const truncatedHigh = refined.confidence === "high" && refined.value !== tail;
      const detail = { value: refined.value, confidence: refined.confidence, shift, bounds: parsed.topArtists[tailRow]?.source?.bounds };
      if (process.env.OCR_DEBUG === "1") console.log(JSON.stringify(detail));
      expect(truncatedHigh, JSON.stringify(detail)).toBe(false);
    }, 120_000);
  });
});
