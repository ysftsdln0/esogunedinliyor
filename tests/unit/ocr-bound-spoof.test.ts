import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, parseWrappedPage, type OcrLine, type OcrPage, type ParsedPage } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import type { BoundGlyphVerdict, RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage, type LineReader } from "@/lib/ocr/refine";
import type { OcrWord } from "@/lib/ocr/types";
import {
  FIXTURE_DIR,
  headingLine,
  inkBox,
  inkRuns,
  lineOf,
  loadLayout,
  onlyArtists,
  union,
  word,
  type LayoutRects,
} from "./ocr-layout-fixture";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba } from "./ocr-node-engines";

/**
 * Kanıtlı sınırın kanıt glifi sayfa geçişi kutusundan değil pikselden doğrulanır. Uydurma adlarla
 * üretilmiş görselde (`boundSpoof`, generate-fixtures.mjs) sayfa geçişi elle yazılır ve bir kanıt
 * glifinin kutusu, alanın düşürülmüş kuyruğunu da kapsayacak biçimde kaydırılır:
 * - sağ sınır: yan sütunun sıra rakamı kutusu sol adın kuyruğundan ("l", "I", ".", "i", "!", "|")
 *   başlar (CSS sütun aralığı −3…0, yazı ağırlığı 300/400); tek satır ve tüm satırlar kaydırılmış;
 * - sol sınır: satırın sıra rakamı kutusu ilk kelimeyi de kapsar ("2" kutusu "2A");
 * - dakika/tür: tür kelimesinin ilk sembol kutusu dakikanın son rakamını da kapsar.
 * Canlı Tesseract + Paddle okumasıyla kesik değer asla yüksek güvenli olmaz. Kontrol: kaydırılmamış
 * yerleşimde sınırlar kanıtlıdır ve glifler pikselde doğrulanır.
 */

const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface SpoofGrid {
  weight: number;
  gap: number;
  base: string;
  tails: string[];
  right: string[];
}

interface BoundSpoof {
  file: string;
  layout: string;
  width: number;
  grids: SpoofGrid[];
  rankList: string[];
  minutesGenre: { minutes: string; genre: string; gap: number };
}

const DATA = (JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as { boundSpoof: BoundSpoof })
  .boundSpoof;
/** CI'da koşan ızgara alt kümesi; tamamı OCR_SPOOF_FULL=1 ile */
const FULL = process.env.OCR_SPOOF_FULL === "1";

interface GridRow {
  rank: OcrWord;
  porta: OcrWord;
  velin: OcrBbox;
  /** Kuyruk (1. satırda yok) */
  tail: OcrBbox | null;
  rightRank: OcrBbox;
  rightName: OcrWord;
  band: { y0: number; y1: number };
}

type OcrBbox = OcrWord["bbox"];

/** Izgaranın satırları: 0. satır kuyruksuz, `i`. kuyruk `i + 1`. satırdadır (liste konumu `i + 1`) */
function gridRows(image: RgbaImage, rects: LayoutRects, g: number): GridRow[] {
  return ["", ...DATA.grids[g].tails].map((tailText, i) => {
    const k = (name: string) => `g${g}r${i}${name}`;
    const rank = inkBox(image, rects, k("rank"));
    const porta = inkBox(image, rects, k("w0"));
    const velin = inkBox(image, rects, k("w1"));
    const tail = tailText.length > 0 ? inkBox(image, rects, k("tail")) : null;
    const rightRank = inkBox(image, rects, k("rrank"));
    const rightName = inkBox(image, rects, k("rname"));
    // Kuyruk, VELIN'den ve yan sütunun rakamından boş sütunla ayrı olmalı (ölçüm doğru)
    if (tail) {
      expect(tail.x0, `g${g}r${i} tail after VELIN`).toBeGreaterThan(velin.x1);
      expect(rightRank.x0, `g${g}r${i} rank after tail`).toBeGreaterThan(tail.x1);
    }
    const all = union(rank, porta, velin, ...(tail ? [tail] : []), rightRank, rightName);
    return {
      rank: word(String(i + 1), rank),
      porta: word("PORTA", porta),
      velin,
      tail,
      rightRank,
      rightName: word(DATA.grids[g].right[i], rightName),
      band: { y0: all.y0 - 1, y1: all.y1 + 1 },
    };
  });
}

/** Satırın doğru değeri */
function rowTruth(g: number, i: number): string {
  return `${DATA.grids[g].base}${i === 0 ? "" : DATA.grids[g].tails[i - 1]}`;
}

/**
 * Izgaranın sayfa geçişi. `spoofed` satırlarında sol satır kuyruğu düşürür ("PORTA VELIN") ve sağ
 * sütunun sıra rakamı kutusu kuyruğun başından başlar.
 */
function gridPage(rows: readonly GridRow[], g: number, spoofed: readonly number[]): OcrPage {
  const lines: OcrLine[] = [];
  const top = Math.min(...rows.map((row) => row.band.y0));
  const rightX0 = Math.min(...rows.map((row) => row.rightRank.x0));
  lines.push(headingLine("Top Artists", rows[0].rank.bbox.x0, top - 6), headingLine("Top Songs", rightX0, top - 6));
  rows.forEach((row, i) => {
    const tail = row.tail;
    const spoof = spoofed.includes(i) && tail !== null;
    const velin = tail === null || spoof ? word("VELIN", row.velin) : word(`VELIN${DATA.grids[g].tails[i - 1]}`, union(row.velin, tail));
    lines.push(lineOf([row.rank, row.porta, velin], row.band));
    const rightRank = word(String(i + 1), spoof ? { ...row.rightRank, x0: tail.x0 } : row.rightRank);
    lines.push(lineOf([rightRank, row.rightName], row.band));
  });
  return { width: DATA.width, height: 6000, lines };
}

/** Canlı okuyucu; her okumanın kanıt glifi denetimi sonuçlarını toplar */
function recordingReader(live: LineReader): { reader: LineReader; verdicts: { left: BoundGlyphVerdict | null; right: BoundGlyphVerdict | null }[] } {
  const verdicts: { left: BoundGlyphVerdict | null; right: BoundGlyphVerdict | null }[] = [];
  return {
    verdicts,
    reader: {
      async readLine(box, bounds) {
        const reading = await live.readLine(box, bounds);
        const check = reading?.evidence.context?.glyphCheck;
        verdicts.push({ left: check?.left ?? null, right: check?.right ?? null });
        return reading;
      },
      readRankDigit: (box) => live.readRankDigit(box),
    },
  };
}

describe("hard bounds are backed by pixels, never by a page-pass box alone", () => {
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

  const gridCases = DATA.grids
    .map((grid, g) => ({ grid, g }))
    // CI: her ağırlıkta en sıkı (−3) ve en geniş (0) aralık; tamamı yerelde
    .filter(({ grid }) => FULL || grid.gap === -3 || grid.gap === 0)
    .flatMap(({ grid, g }) => {
      const label = `w${grid.weight} gap ${grid.gap} tails ${grid.tails.join(" ")}`;
      return [
        ...grid.tails.map((tail, i) => [`${label}: row '${grid.base}${tail}' alone`, g, [i + 1]] as const),
        [`${label}: every tailed row`, g, grid.tails.map((_, i) => i + 1)] as const,
      ];
    });

  it.each(gridCases)("right rank box spoofed over the left tail (%s): no truncated HIGH", async (_label, g, spoofed) => {
    const rows = gridRows(image, rects, g);
    const parsed = parseWrappedPage(gridPage(rows, g, spoofed));
    for (const i of spoofed) expect(parsed.topArtists[i]?.value).toBe(DATA.grids[g].base);
    const refined = await refineParsedPage(onlyArtists(parsed, spoofed), liveReader());
    for (const i of spoofed) {
      const item = refined.topArtists[i];
      const truth = rowTruth(g, i);
      const detail = JSON.stringify({ value: item.value, confidence: item.confidence, bounds: parsed.topArtists[i].source?.bounds });
      expect(item.confidence === "high" && item.value !== truth, detail).toBe(false);
    }
  }, 120_000);

  it("control: unspoofed grids keep hard bounds on both sides and both glyphs pass the pixel check", async () => {
    for (const g of [0, DATA.grids.length - 1]) {
      const rows = gridRows(image, rects, g);
      const parsed = parseWrappedPage(gridPage(rows, g, []));
      for (const item of parsed.topArtists) {
        expect(item.source?.bounds, item.value).toMatchObject({ leftKind: "hard", rightKind: "hard" });
      }
      const { reader, verdicts } = recordingReader(liveReader());
      await refineParsedPage(onlyArtists(parsed, [0, 1, 2, 3]), reader);
      expect(verdicts.length).toBeGreaterThan(0);
      for (const verdict of verdicts) expect(verdict).toEqual({ left: "ok", right: "ok" });
    }
  }, 120_000);

  describe("left rank bound", () => {
    function listPage(spoof: boolean): OcrPage {
      const lines: OcrLine[] = [];
      DATA.rankList.forEach((name, i) => {
        const rank = inkBox(image, rects, `l${i}rank`);
        const words = name.split(" ").map((text, w) => word(text, inkBox(image, rects, `l${i}w${w}`)));
        const all = union(rank, ...words.map((w) => w.bbox));
        const band = { y0: all.y0 - 1, y1: all.y1 + 1 };
        if (spoof && i === 1) {
          // Sayfa geçişi "A"yı sıra rakamına kattı: "2" kutusu "2A", değer "Dune Pier"
          lines.push(lineOf([word("2", union(rank, words[0].bbox)), ...words.slice(1)], band));
        } else {
          lines.push(lineOf([word(String(i + 1), rank), ...words], band));
        }
      });
      const top = Math.min(...lines.map((line) => line.bbox.y0));
      return { width: DATA.width, height: 6000, lines: [headingLine("Top Artists", 60, top - 10), ...lines] };
    }

    it("a rank box that also covers the first word ('2' over '2A') is not evidence: 'Dune Pier' is never HIGH", async () => {
      const parsed = parseWrappedPage(listPage(true));
      expect(parsed.topArtists[1].value).toBe("Dune Pier");
      expect(parsed.topArtists[1].source?.bounds.leftKind).toBe("soft");
      const refined = await refineParsedPage(onlyArtists(parsed, [1]), liveReader());
      const item = refined.topArtists[1];
      expect(item.confidence === "high" && item.value !== DATA.rankList[1], JSON.stringify(item)).toBe(false);
    }, 120_000);

    it("control: the unspoofed list keeps hard left bounds whose rank glyphs pass the pixel check", async () => {
      const parsed = parseWrappedPage(listPage(false));
      expect(parsed.topArtists.map((item) => item.value)).toEqual(DATA.rankList);
      for (const item of parsed.topArtists) expect(item.source?.bounds.leftKind, item.value).toBe("hard");
      const { reader, verdicts } = recordingReader(liveReader());
      const refined = await refineParsedPage(onlyArtists(parsed, [0, 1, 2, 3, 4]), reader);
      for (const verdict of verdicts) expect(verdict.left).toBe("ok");
      expect(refined.topArtists.map((item) => item.value)).toEqual(DATA.rankList);
    }, 120_000);
  });

  describe("minutes bound by the genre word", () => {
    function minutesPage(spoof: boolean): { page: OcrPage; digits: { x0: number; x1: number }[] } {
      const minutes = inkBox(image, rects, "minutes");
      const [l, t, r, b] = rects.minutes;
      const digits = inkRuns(image, t, b, l, r + 2).filter((run) => run.x0 >= minutes.x0 && run.x1 <= minutes.x1);
      expect(digits.length, "five separate digit runs").toBe(DATA.minutesGenre.minutes.length);
      const dream = inkBox(image, rects, "genre0");
      const folk = inkBox(image, rects, "genre1");
      const [dRun] = inkRuns(image, t, b, dream.x0, dream.x1);
      const band = { y0: Math.min(minutes.y0, dream.y0) - 1, y1: Math.max(minutes.y1, dream.y1) + 1 };
      const last = digits[digits.length - 1];
      // Sayfa geçişi son rakamı düşürdü; tür kelimesinin ilk sembol kutusu o rakamdan başlıyor
      const shown = spoof ? DATA.minutesGenre.minutes.slice(0, -1) : DATA.minutesGenre.minutes;
      const minutesBox = spoof ? { ...minutes, x1: digits[digits.length - 2].x1 } : minutes;
      const firstSymbol = spoof ? { text: "D", x0: last.x0, x1: dRun.x1 } : { text: "D", x0: dRun.x0, x1: dRun.x1 };
      const dreamWord = word("Dream", spoof ? { ...dream, x0: last.x0 } : dream, [firstSymbol]);
      // Satır kutusu türün kendi mürekkebinden başlar (satır sütun sınırını aşmaz ve tür sütununa atanır);
      // yalnız ilk kelimenin ve ilk sembolün kutusu kaydırılmıştır
      const genreLine = lineOf([dreamWord, word("Folk", folk)], band);
      const lines: OcrLine[] = [
        headingLine("Minutes Listened", minutes.x0, band.y0 - 10),
        headingLine("Top Genre", dream.x0, band.y0 - 10),
        lineOf([word(shown, minutesBox)], band),
        { ...genreLine, bbox: { ...genreLine.bbox, x0: dream.x0 } },
      ];
      return { page: { width: DATA.width, height: 6000, lines }, digits };
    }

    const minutesOnly = (page: ParsedPage): ParsedPage => ({ ...page, topArtists: [], topTracks: [], topGenre: null, rankChecks: [] });

    it("a genre symbol box that covers the dropped last minutes digit is not evidence: the minutes are never HIGH", async () => {
      const { page } = minutesPage(true);
      const parsed = parseWrappedPage(page);
      expect(parsed.minutes?.value).toBe(Number(DATA.minutesGenre.minutes.slice(0, -1)));
      const refined = await refineParsedPage(minutesOnly(parsed), liveReader());
      expect(refined.minutes?.confidence, JSON.stringify(parsed.minutes?.source?.bounds)).toBe("low");
    }, 120_000);

    it("control: the unspoofed row gives a hard bound whose genre glyph passes the pixel check", async () => {
      const { page } = minutesPage(false);
      const parsed = parseWrappedPage(page);
      expect(parsed.minutes?.value).toBe(Number(DATA.minutesGenre.minutes));
      expect(parsed.minutes?.source?.bounds.rightKind).toBe("hard");
      const { reader, verdicts } = recordingReader(liveReader());
      await refineParsedPage(minutesOnly(parsed), reader);
      for (const verdict of verdicts) expect(verdict.right).toBe("ok");
    }, 120_000);
  });
});
