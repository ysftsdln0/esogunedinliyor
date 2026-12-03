import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { OcrBbox, OcrLine, ParsedPage } from "@/lib/ocr";
import type { RgbaImage } from "@/lib/ocr/line-image";
import type { OcrWord } from "@/lib/ocr/types";

/**
 * Üretilmiş fikstürlerin (`generate-fixtures.mjs`, `*.layout.json`) mürekkep ölçümü. Koyu zemin, açık
 * metin (R kanalı > 128). Öğenin mürekkep kutusu: öğenin CSS kutusunun satır bandında, merkezi CSS
 * kutusunun içinde kalan mürekkep sütun öbeklerinin birleşimi. Sayfa geçişi gibi elle yazılan satırlar
 * bu kutulardan kurulur.
 */

export const FIXTURE_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");

export type LayoutRects = Record<string, [number, number, number, number]>;

export function loadLayout(file: string): LayoutRects {
  return JSON.parse(readFileSync(resolve(FIXTURE_DIR, file), "utf8")) as LayoutRects;
}

function isInk(image: RgbaImage, x: number, y: number): boolean {
  return image.data[(y * image.width + x) * 4] > 128;
}

/** Bantta mürekkepli sütun öbekleri (boş sütunla ayrılan) */
export function inkRuns(image: RgbaImage, y0: number, y1: number, x0: number, x1: number): { x0: number; x1: number }[] {
  const runs: { x0: number; x1: number }[] = [];
  for (let x = Math.max(0, x0); x < Math.min(image.width, x1); x += 1) {
    let ink = false;
    for (let y = y0; y < y1 && !ink; y += 1) ink = isInk(image, x, y);
    if (!ink) continue;
    const last = runs[runs.length - 1];
    if (last && last.x1 === x) last.x1 = x + 1;
    else runs.push({ x0: x, x1: x + 1 });
  }
  return runs;
}

/** Öğenin mürekkep kutusu; öğede mürekkep yoksa hata */
export function inkBox(image: RgbaImage, rects: LayoutRects, key: string): OcrBbox {
  const rect = rects[key];
  if (!rect) throw new Error(`layout key missing: ${key}`);
  const [l, t, r, b] = rect;
  const runs = inkRuns(image, t, b, l - 12, r + 12).filter((run) => {
    const centre = (run.x0 + run.x1) / 2;
    return centre >= l && centre < r;
  });
  if (runs.length === 0) throw new Error(`no ink for ${key}`);
  const x0 = runs[0].x0;
  const x1 = runs[runs.length - 1].x1;
  let y0 = b;
  let y1 = t;
  for (let y = t; y < b; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (!isInk(image, x, y)) continue;
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + 1);
    }
  }
  return { x0, y0, x1, y1 };
}

export function union(...boxes: OcrBbox[]): OcrBbox {
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}

export function word(text: string, bbox: OcrBbox, symbols?: OcrWord["symbols"]): OcrWord {
  return { text, confidence: 92, bbox, ...(symbols ? { symbols } : {}) };
}

/** Kelimelerden satır: kutu kelimelerin birleşimi, düşey aralık `band` */
export function lineOf(words: readonly OcrWord[], band?: { y0: number; y1: number }): OcrLine {
  const box = union(...words.map((w) => w.bbox));
  return {
    text: words.map((w) => w.text).join(" "),
    confidence: 92,
    bbox: band ? { ...box, y0: band.y0, y1: band.y1 } : box,
    words: [...words],
  };
}

/** Mürekkepsiz başlık satırı (yalnız sayfa geçişi metni; kırpma ona bakmaz) */
export function headingLine(text: string, x0: number, y1: number): OcrLine {
  return { text, confidence: 92, bbox: { x0, y0: y1 - 30, x1: x0 + text.length * 16, y1 } };
}

/** Yalnız seçilen sanatçı alanlarını yeniden okutmak için sayfa (diğer alanlar boş) */
export function onlyArtists(page: ParsedPage, keep: readonly number[]): ParsedPage {
  return {
    ...page,
    topArtists: page.topArtists.map((item, i) => (keep.includes(i) ? item : { value: "", confidence: "low", source: null })),
    topTracks: [],
    minutes: null,
    topGenre: null,
    rankChecks: [],
  };
}
