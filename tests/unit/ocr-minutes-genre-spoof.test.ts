import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, parseWrappedPage, type OcrLine, type OcrPage, type ParsedPage } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import type { RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage, type LineReader } from "@/lib/ocr/refine";
import { FIXTURE_DIR, headingLine, inkBox, inkRuns, lineOf, loadLayout, word, type LayoutRects } from "./ocr-layout-fixture";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba } from "./ocr-node-engines";

/**
 * Dakika sınırının tür kanıtı başlığa hizalı olmalı (canlı Tesseract + Paddle; uydurma "34821" ve
 * "Dream Folk", Helvetica 700 76 px, CSS aralığı 14/30/80; `minutesGenreSpoof`, generate-fixtures.mjs).
 * Sayfa geçişi dakikanın son rakamını düşürür ("3482"); tür kelimesinin kutusu beşinci rakamdan başlar ve
 * ilk sembol ("D") kutusu tam o rakamın üstündedir. Kutu tek glif kümesi kapsadığından piksel denetimi
 * geçer; daf207d'de sınır kanıtlı sayılıyor, "3482" HIGH çıkıyordu. Liste olmayan komşunun kanıt glifi
 * "Top Genre" başlığının metin sol kenarına max(2 px, 0,08 × satır yüksekliği) içinde hizalı ve en çok
 * 0,9 × satır yüksekliği genişliğinde olmalıdır; değilse sınır tahminidir.
 */

const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface SpoofData {
  file: string;
  layout: string;
  width: number;
  rows: { minutes: string; genre: string; gap: number }[];
}

const DATA = (JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as { minutesGenreSpoof: SpoofData })
  .minutesGenreSpoof;

describe("minutes bound by a spoofed genre symbol (live engines)", () => {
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

  /** Satırın elle yazılmış sayfa geçişi; `spoof`: son rakam düşer ve "D" kutusu o rakamın üstüne kayar */
  function rowPage(i: number, spoof: boolean): OcrPage {
    const row = DATA.rows[i];
    const minutes = inkBox(image, rects, `m${i}`);
    const [l, t, r, b] = rects[`m${i}`];
    const digits = inkRuns(image, t, b, l, r + 2).filter((run) => run.x0 >= minutes.x0 && run.x1 <= minutes.x1);
    expect(digits.length, "five separate digit runs").toBe(row.minutes.length);
    const dream = inkBox(image, rects, `g${i}w0`);
    const folk = inkBox(image, rects, `g${i}w1`);
    const [dRun] = inkRuns(image, t, b, dream.x0, dream.x1);
    const band = { y0: Math.min(minutes.y0, dream.y0) - 1, y1: Math.max(minutes.y1, dream.y1) + 1 };
    const last = digits[digits.length - 1];
    const shown = spoof ? row.minutes.slice(0, -1) : row.minutes;
    const minutesBox = spoof ? { ...minutes, x1: digits[digits.length - 2].x1 } : minutes;
    // Kaydırılmış "D" sembol kutusu yalnız son rakamı kapsar (tek küme; piksel denetimi geçer)
    const firstSymbol = spoof ? { text: "D", x0: last.x0, x1: last.x1 } : { text: "D", x0: dRun.x0, x1: dRun.x1 };
    const dreamWord = word("Dream", spoof ? { ...dream, x0: last.x0 } : dream, [firstSymbol]);
    const genreLine = lineOf([dreamWord, word(row.genre.split(" ")[1], folk)], band);
    const lines: OcrLine[] = [
      headingLine("Minutes Listened", minutes.x0, band.y0 - 10),
      headingLine("Top Genre", dream.x0, band.y0 - 10),
      lineOf([word(shown, minutesBox)], band),
      { ...genreLine, bbox: { ...genreLine.bbox, x0: dream.x0 } },
    ];
    return { width: DATA.width, height: 6000, lines };
  }

  const minutesOnly = (page: ParsedPage): ParsedPage => ({ ...page, topArtists: [], topTracks: [], topGenre: null, rankChecks: [] });

  it.each(DATA.rows.map((row, i) => [row.gap, i] as const))(
    "gap %s px: a 'D' symbol box sitting on the dropped fifth digit is not evidence; '3482' is never HIGH",
    async (_gap, i) => {
      const parsed = parseWrappedPage(rowPage(i, true));
      expect(parsed.minutes?.value).toBe(Number(DATA.rows[i].minutes.slice(0, -1)));
      expect(parsed.minutes?.source?.bounds.rightKind).toBe("soft");
      const refined = await refineParsedPage(minutesOnly(parsed), liveReader());
      expect(refined.minutes?.confidence, JSON.stringify(parsed.minutes?.source?.bounds)).toBe("low");
    },
    120_000,
  );

  it.each(DATA.rows.map((row, i) => [row.gap, i] as const))(
    "control, gap %s px: the unspoofed row keeps a hard bound and reads the minutes at HIGH",
    async (_gap, i) => {
      const parsed = parseWrappedPage(rowPage(i, false));
      expect(parsed.minutes?.source?.bounds.rightKind).toBe("hard");
      const refined = await refineParsedPage(minutesOnly(parsed), liveReader());
      expect(refined.minutes).toMatchObject({ value: Number(DATA.rows[i].minutes), confidence: "high" });
    },
    120_000,
  );
});
