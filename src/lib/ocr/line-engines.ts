import {
  buildPaddleInput,
  encodeGrayPng,
  prepareLineCrop,
  scaleGrayForTesseract,
  type HorizontalBounds,
  type LineCrop,
  type PaddleTensorInput,
  type RgbaImage,
} from "./line-image";
import type { EngineReading, GlyphBox, LineReading } from "./line-merge";
import type { OcrBbox } from "./types";

/**
 * Alan kırpmasını iki motorla okuyan bağdaştırıcılar. Motorların kendisi dışarıdan verilir:
 * tarayıcıda Tesseract worker'ı ve onnxruntime-web oturumu, Node testlerinde aynı kütüphanelerin
 * Node girişleri. Böylece birleştirme ve kırpma kodu her iki ortamda birebir aynıdır.
 */

/** Tesseract satır modu parametreleri (yalnız bu `recognize` çağrısı için; sonra geri alınır) */
export const TESSERACT_LINE_PARAMS = {
  tessedit_pageseg_mode: "7",
  preserve_interword_spaces: "1",
  user_defined_dpi: "300",
} as const;

/** Okunamayan sıra rakamı için tek karakter modu ve beyaz liste */
export const TESSERACT_RANK_DIGIT_PARAMS = {
  tessedit_pageseg_mode: "10",
  tessedit_char_whitelist: "12345",
  user_defined_dpi: "300",
} as const;

/**
 * Aynı kırpmanın beyaz listesiz tek karakter okuması. Aynı motor, aynı PNG olduğundan bağımsız kanıt
 * DEĞİLDİR; yalnız Paddle yüklenemediğinde yapılır ve sırayı doğrulamaz (alan düşük güvenli kalır).
 */
export const TESSERACT_RANK_FREE_PARAMS = {
  tessedit_pageseg_mode: "10",
  user_defined_dpi: "300",
} as const;

/**
 * Sıra sütunu kırpmasının okumaları. Sıra yalnız beyaz listeli Tesseract okuması o rakamı verir VE
 * bağımsız motor Paddle tam olarak aynı tek rakamı okursa doğrulanmış sayılır. Paddle yüklü değilse
 * beyaz listesiz Tesseract okuması yapılır; ama aynı motorun aynı görüntüsü olduğundan bu zayıf
 * kanıttır ve sırayı doğrulamaz.
 */
export interface RankDigitReading {
  /** Beyaz listeli (1–5) tek karakter okuması; güven < 60 ya da rakam değilse `null` */
  constrained: number | null;
  /** Beyaz listesiz tek karakter okumasının metni (kırpılmış); yalnız Paddle yokken okunur */
  free: string | null;
  /** Paddle okumasının metni (kırpılmış); Paddle yoksa ya da okuyamadıysa `null` */
  paddle: string | null;
  /** Paddle yüklüydü ve bu kırpmada çalıştı (`paddle` metni bağımsız kanıttır) */
  paddleAvailable: boolean;
}

/** Sıra doğrulaması: `confirmed` yalnız bağımsız motorla; `weak` yalnız aynı motorun okumalarıyla */
export type RankDigitVerdict = "confirmed" | "weak" | "unconfirmed";

interface TesseractBboxLike {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface TesseractSymbolLike {
  text: string;
  bbox: TesseractBboxLike;
}

interface TesseractWordLike {
  text: string;
  confidence: number;
  bbox: TesseractBboxLike;
  symbols?: readonly TesseractSymbolLike[] | null;
}

/** `RecognizeResult.data` içinden kullanılan alt küme */
export interface TesseractLineData {
  text: string;
  confidence: number;
  blocks?:
    | readonly {
        paragraphs: readonly {
          lines: readonly { words: readonly TesseractWordLike[] }[];
        }[];
      }[]
    | null;
}

export type TesseractImageRecognizer = (
  png: Uint8Array,
  params: Readonly<Record<string, string>>,
) => Promise<TesseractLineData>;

export interface PaddleRecognizer {
  /** NCHW float32 girdiyle modeli çalıştırır; çıktı [1, adım, sınıf] olasılıklarıdır */
  run(input: PaddleTensorInput): Promise<{ data: Float32Array; steps: number; classes: number }>;
  /** Sınıf 0 = CTC boş; 1..N sözlük; son sınıf boşluk */
  charset: readonly string[];
  /** Oturumu ve wasm belleğini bırakır */
  release(): Promise<void>;
}

export interface LineEngines {
  tesseract: TesseractImageRecognizer;
  paddle: PaddleRecognizer | null;
}

function toCropX(x: number, scale: number, offset: number): number {
  return (x - offset) / scale;
}

/** Tesseract satır çıktısını kırpma çerçevesindeki karakter kutularına çevirir */
export function tesseractToReading(
  data: TesseractLineData,
  scale: number,
  offset: number,
): EngineReading | null {
  const words: TesseractWordLike[] = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        words.push(...line.words);
      }
    }
  }
  if (words.length === 0) return null;
  const glyphs: GlyphBox[] = [];
  const parts: string[] = [];
  let confSum = 0;
  for (const word of words) {
    const text = word.text.normalize("NFC").replace(/\s+/gu, "");
    if (text.length === 0) continue;
    parts.push(text);
    confSum += Number.isFinite(word.confidence) ? word.confidence : 0;
    const chars = [...text];
    const symbols = word.symbols ?? [];
    const symbolChars: { ch: string; bbox: TesseractBboxLike }[] = [];
    for (const symbol of symbols) {
      for (const ch of [...symbol.text.normalize("NFC")]) {
        if (!/\s/u.test(ch)) symbolChars.push({ ch, bbox: symbol.bbox });
      }
    }
    if (symbolChars.length === chars.length) {
      for (const s of symbolChars) {
        glyphs.push({ ch: s.ch, x0: toCropX(s.bbox.x0, scale, offset), x1: toCropX(s.bbox.x1, scale, offset) });
      }
    } else {
      // Sembol kutusu yoksa kelime kutusu karakterlere eşit bölünür
      const x0 = toCropX(word.bbox.x0, scale, offset);
      const x1 = toCropX(word.bbox.x1, scale, offset);
      const step = (x1 - x0) / Math.max(1, chars.length);
      chars.forEach((ch, i) => glyphs.push({ ch, x0: x0 + step * i, x1: x0 + step * (i + 1) }));
    }
  }
  if (parts.length === 0) return null;
  return { text: parts.join(" "), confidence: confSum / parts.length, glyphs };
}

/** CTC açgözlü çözme: tekrarları ve boşları atar; her karakterin adım aralığından x kutusu çıkarır */
export function decodePaddleCtc(
  output: { data: Float32Array; steps: number; classes: number },
  charset: readonly string[],
  inputWidth: number,
  scale: number,
): EngineReading | null {
  const { data, steps, classes } = output;
  const stepWidth = inputWidth / Math.max(1, steps);
  let text = "";
  const glyphs: GlyphBox[] = [];
  const probs: number[] = [];
  let prev = -1;
  let current: { ch: string; first: number; last: number } | null = null;
  const flush = () => {
    if (current && current.ch !== " ") {
      glyphs.push({
        ch: current.ch,
        x0: (current.first * stepWidth) / scale,
        x1: ((current.last + 1) * stepWidth) / scale,
      });
    }
    current = null;
  };
  for (let s = 0; s < steps; s += 1) {
    let best = 0;
    let bestP = -Infinity;
    for (let c = 0; c < classes; c += 1) {
      const v = data[s * classes + c];
      if (v > bestP) {
        bestP = v;
        best = c;
      }
    }
    if (best === prev && current) {
      current.last = s;
      continue;
    }
    if (best !== prev) flush();
    prev = best;
    if (best === 0) continue;
    const ch = charset[best] ?? "";
    if (ch.length === 0) continue;
    for (const piece of [...ch.normalize("NFC")]) {
      text += piece;
      if (piece !== " ") probs.push(bestP);
    }
    current = { ch: ch.normalize("NFC"), first: s, last: s };
  }
  flush();
  const trimmed = text.replace(/\s+/gu, " ").trim();
  if (trimmed.length === 0) return null;
  // Çok karakterli sözlük girdisi kutuyu paylaşır; karakter sayısını hizala
  const expanded: GlyphBox[] = [];
  for (const g of glyphs) {
    for (const piece of [...g.ch]) expanded.push({ ch: piece, x0: g.x0, x1: g.x1 });
  }
  const mean = probs.length > 0 ? probs.reduce((a, b) => a + b, 0) / probs.length : 0;
  return { text: trimmed, confidence: Math.round(mean * 100), glyphs: expanded };
}

export interface LineReadResult {
  crop: LineCrop;
  reading: LineReading;
}

/** Kaynak görseldeki satır kutusunu kırpar ve iki motorla okur */
export async function readLineBox(
  image: RgbaImage,
  box: OcrBbox,
  engines: LineEngines,
  bounds: HorizontalBounds | null = null,
): Promise<LineReadResult | null> {
  const crop = prepareLineCrop(image, box, bounds);
  if (!crop) return null;
  // Mürekkep yoksa (boş bölge) motor çağrılmaz
  if (crop.evidence.components.length === 0) {
    return { crop, reading: { tesseract: null, paddle: null, evidence: crop.evidence } };
  }
  const scaled = scaleGrayForTesseract(crop);
  const png = encodeGrayPng(scaled.image);
  const [tessData, paddleReading] = await Promise.all([
    engines.tesseract(png, TESSERACT_LINE_PARAMS),
    (async (): Promise<EngineReading | null> => {
      if (!engines.paddle) return null;
      try {
        const input = buildPaddleInput(crop);
        const out = await engines.paddle.run(input);
        return decodePaddleCtc(out, engines.paddle.charset, input.width, input.scale);
      } catch {
        return null;
      }
    })(),
  ]);
  return {
    crop,
    reading: {
      tesseract: tesseractToReading(tessData, scaled.scale, scaled.offset),
      paddle: paddleReading,
      evidence: crop.evidence,
    },
  };
}

/**
 * Sıra rakamı kırpmasını tek karakter modunda 1–5 beyaz listesiyle ve (varsa) Paddle ile okur; Paddle
 * yoksa ya da çalışmadıysa beyaz listesiz Tesseract okuması da yapılır (zayıf kanıt). Karar
 * `rankDigitVerdict` / `isRankDigitConfirmed` ile verilir.
 */
export async function readRankDigit(
  image: RgbaImage,
  box: OcrBbox,
  engines: LineEngines,
): Promise<RankDigitReading | null> {
  const crop = prepareLineCrop(image, box);
  if (!crop) return null;
  const scaled = scaleGrayForTesseract(crop);
  const png = encodeGrayPng(scaled.image);
  const constrainedData = await engines.tesseract(png, TESSERACT_RANK_DIGIT_PARAMS);
  let paddle: string | null = null;
  let paddleAvailable = false;
  if (engines.paddle) {
    try {
      const input = buildPaddleInput(crop);
      const out = await engines.paddle.run(input);
      paddle = decodePaddleCtc(out, engines.paddle.charset, input.width, input.scale)?.text.trim() ?? null;
      paddleAvailable = true;
    } catch {
      paddle = null;
    }
  }
  // Beyaz listesiz okuma yalnız Paddle yokken (zayıf yedek kanıt; sırayı doğrulamaz)
  const free = paddleAvailable ? null : (await engines.tesseract(png, TESSERACT_RANK_FREE_PARAMS)).text.trim();
  const text = constrainedData.text.trim();
  const confident = Number.isFinite(constrainedData.confidence) && constrainedData.confidence >= 60;
  return {
    constrained: /^[1-5]$/.test(text) && confident ? Number.parseInt(text, 10) : null,
    free,
    paddle,
    paddleAvailable,
  };
}

/**
 * Sıra rakamı kararı. Beyaz listeli okuma beklenen rakamı vermeli; ardından:
 * - Paddle yüklüyse YALNIZ Paddle'ın aynı tek rakamı okuması doğrular (`confirmed`); beyaz listesiz
 *   Tesseract okuması aynı motorun aynı görüntüsüdür, bağımsız sayılmaz.
 * - Paddle yoksa beyaz listesiz okumanın aynı rakamı vermesi en fazla `weak`tir: sıra çıkarımı
 *   gerekçesi kalkmaz, alan düşük güvenli kalır.
 */
export function rankDigitVerdict(reading: RankDigitReading | null, rank: number): RankDigitVerdict {
  if (reading === null || reading.constrained !== rank) return "unconfirmed";
  const digit = String(rank);
  if (reading.paddleAvailable) return reading.paddle === digit ? "confirmed" : "unconfirmed";
  return reading.free === digit ? "weak" : "unconfirmed";
}

/** Sıra yalnız beyaz listeli okuma VE bağımsız motor (Paddle) aynı tek rakamı verirse doğrulanır */
export function isRankDigitConfirmed(reading: RankDigitReading | null, rank: number): boolean {
  return rankDigitVerdict(reading, rank) === "confirmed";
}
