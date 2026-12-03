import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as ort from "onnxruntime-web";
import type { Worker } from "tesseract.js";
import {
  computeScaledDimensions,
  hasChromaticContent,
  parseWrappedPage,
  preprocessRgbaColorAccent,
  preprocessRgbaPrimary,
  selectSecondPassVariant,
  tesseractPageToOcrPage,
  type OcrPage,
  type ParsedPage,
} from "@/lib/ocr";
import type {
  LineEngines,
  PaddleRecognizer,
  RankDigitReading,
  TesseractLineData,
} from "@/lib/ocr/line-engines";
import type { RgbaImage } from "@/lib/ocr/line-image";
import type { LineReading } from "@/lib/ocr/line-merge";
import { parsePaddleCharset } from "@/lib/ocr/paddle-runtime";
import { createLiveLineReader, recognizePagePasses } from "@/lib/ocr/pipeline";
import { boxKey, lineKey, refineParsedPage, type LineReader } from "@/lib/ocr/refine";
import { encodeRgbaToPng } from "./ocr-helpers";

/**
 * Node testleri için tarayıcıdakiyle aynı motorlar (tesseract.js worker'ı, onnxruntime-web wasm) ve
 * aynı görsel akışı (`recognizePagePasses` → `parseWrappedPage` → `refineParsedPage`). Kayıt modu
 * motor çıktılarını (yalnız metin, kutu, güven; piksel yok) saklar; oynatma modu bunları görselsiz
 * yeniden kullanır.
 */

export const PADDLE_DIR = resolve(process.cwd(), "public", "ocr", "paddle");

export async function createNodePaddle(dir: string = PADDLE_DIR): Promise<PaddleRecognizer> {
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(readFileSync(resolve(dir, "rec.onnx")), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  const charset = parsePaddleCharset(readFileSync(resolve(dir, "dict.txt"), "utf8"));
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  return {
    charset,
    async run(input) {
      const tensor = new ort.Tensor("float32", input.data, [1, 3, input.height, input.width]);
      const out = await session.run({ [inputName]: tensor });
      const result = out[outputName];
      const data = result.data;
      if (!(data instanceof Float32Array)) throw new Error("Paddle çıktısı float32 değil.");
      tensor.dispose();
      return { data, steps: result.dims[1], classes: result.dims[2] };
    },
    release: () => session.release(),
  };
}

export function createNodeTesseractRecognizer(worker: Worker): LineEngines["tesseract"] {
  return async (png, params) => {
    const res = await worker.recognize(Buffer.from(png), { ...params }, { text: true, blocks: true });
    return res.data as TesseractLineData;
  };
}

/** Görseli tarayıcıdaki gibi en fazla `maxImageWidth` genişliğe ölçekleyip RGBA olarak çözer */
export async function loadImageRgba(path: string): Promise<RgbaImage> {
  const { default: sharp } = await import("sharp");
  const image = sharp(readFileSync(path)).rotate();
  const meta = await image.metadata();
  const dims = computeScaledDimensions(meta.width ?? 0, meta.height ?? 0);
  const buf = await image.resize(dims.width, dims.height).ensureAlpha().raw().toBuffer();
  return { width: dims.width, height: dims.height, data: new Uint8ClampedArray(buf) };
}

/** Görsel başına kayıt: sayfa geçişleri ve alan kırpma okumaları */
export interface ImageRecording {
  file: string;
  passes: OcrPage[];
  lines: Record<string, LineReading | null>;
  digits: Record<string, RankDigitReading | null>;
}

export interface ImageResult {
  parsed: ParsedPage;
  refined: ParsedPage;
  chosenIndex: number;
}

async function runPipeline(
  passes: readonly OcrPage[],
  reader: LineReader,
): Promise<ImageResult> {
  const chosen = await recognizePagePasses({
    primary: async () => passes[0],
    secondary: passes.length > 1 ? async () => passes[1] : null,
  });
  const parsed = parseWrappedPage(chosen.chosen);
  const refined = await refineParsedPage(parsed, reader);
  return { parsed, refined, chosenIndex: chosen.chosenIndex };
}

/** Sayfa geçişleri: birinci geçiş ve (yapılabiliyorsa) her zaman ikinci geçiş */
async function recognizePasses(image: RgbaImage, worker: Worker): Promise<OcrPage[]> {
  const { width, height, data } = image;
  const primaryPre = preprocessRgbaPrimary(data, width, height);
  const pass1 = await worker.recognize(
    encodeRgbaToPng(primaryPre.data, width, height),
    {},
    { text: true, blocks: true },
  );
  const passes: OcrPage[] = [tesseractPageToOcrPage(pass1.data, width, height)];
  const variant = selectSecondPassVariant(hasChromaticContent(data), primaryPre.maskedRegions);
  if (variant !== null) {
    const secondData =
      variant === "primary-unmasked"
        ? preprocessRgbaPrimary(data, width, height, { suppressGraphics: false }).data
        : preprocessRgbaColorAccent(data, width, height, {
            suppressGraphics: variant !== "accent-unmasked",
          });
    const pass2 = await worker.recognize(
      encodeRgbaToPng(secondData, width, height),
      {},
      { text: true, blocks: true },
    );
    passes.push(tesseractPageToOcrPage(pass2.data, width, height));
  }
  return passes;
}

/**
 * Canlı okuma ve kayıt. İkinci geçiş (yapılabiliyorsa) her zaman çalıştırılır ve saklanır; seçim
 * `recognizePagePasses` ile tarayıcıdaki kuralla yapılır, böylece oynatma da aynı seçimi yeniden
 * hesaplayabilir.
 */
export async function recordImage(
  file: string,
  image: RgbaImage,
  worker: Worker,
  paddle: PaddleRecognizer | null,
  cache: ImageRecording | null = null,
): Promise<{ result: ImageResult; recording: ImageRecording }> {
  const passes = cache ? cache.passes : await recognizePasses(image, worker);
  const live = createLiveLineReader(image, {
    tesseract: createNodeTesseractRecognizer(worker),
    paddle,
  });
  const recording: ImageRecording = { file, passes, lines: {}, digits: {} };
  const reader: LineReader = {
    async readLine(box, bounds) {
      const key = lineKey(box, bounds);
      const reading =
        cache && key in cache.lines ? cache.lines[key] : await live.readLine(box, bounds);
      recording.lines[key] = reading;
      return reading;
    },
    async readRankDigit(box) {
      const key = boxKey(box);
      const digit =
        cache && key in cache.digits ? cache.digits[key] : await live.readRankDigit(box);
      recording.digits[key] = digit;
      return digit;
    },
  };
  const result = await runPipeline(passes, reader);
  return { result, recording };
}

/** Kayıttan oynatma; kayıtta olmayan kutu `misses` listesine yazılır (yeniden kayıt gerekir) */
export async function replayImage(
  recording: ImageRecording,
): Promise<{ result: ImageResult; misses: string[] }> {
  const misses: string[] = [];
  const reader: LineReader = {
    async readLine(box, bounds) {
      const key = lineKey(box, bounds);
      if (!(key in recording.lines)) {
        misses.push(`line ${key}`);
        return null;
      }
      return recording.lines[key];
    },
    async readRankDigit(box) {
      const key = boxKey(box);
      if (!(key in recording.digits)) {
        misses.push(`digit ${key}`);
        return null;
      }
      return recording.digits[key];
    },
  };
  const result = await runPipeline(recording.passes, reader);
  return { result, misses };
}

/** Kayıtları JSON olarak yazar; ondalıklar iki basamağa yuvarlanır (piksel yok, yalnız metin/kutu) */
export function serializeRecordings(recordings: readonly ImageRecording[]): string {
  return `${JSON.stringify(recordings, (_key, value: unknown) =>
    typeof value === "number" && !Number.isInteger(value) ? Math.round(value * 100) / 100 : value,
  )}\n`;
}
