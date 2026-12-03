import { describe, expect, it } from "vitest";
import {
  TESSERACT_RANK_DIGIT_PARAMS,
  TESSERACT_RANK_FREE_PARAMS,
  isRankDigitConfirmed,
  rankDigitVerdict,
  readRankDigit,
  type LineEngines,
  type PaddleRecognizer,
  type TesseractLineData,
} from "@/lib/ocr/line-engines";
import type { RgbaImage } from "@/lib/ocr/line-image";

/** Beyaz zeminde siyah dikey çubuk (sıra sütunundaki leke) */
function image(): RgbaImage {
  const width = 80;
  const height = 60;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 15; y < 45; y += 1) {
    for (let x = 36; x < 44; x += 1) {
      const i = (y * width + x) * 4;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
    }
  }
  return { width, height, data };
}

/** Paddle: her adımda aynı sınıfı veren sabit çıktı (sözlük: boş, "2", "|", boşluk) */
function paddleReading(classIndex: number): PaddleRecognizer {
  const charset = ["", "2", "|", " "];
  return {
    charset,
    run: async () => {
      const steps = 4;
      const data = new Float32Array(steps * charset.length);
      for (let s = 0; s < steps; s += 1) data[s * charset.length + (s === 1 ? classIndex : 0)] = 1;
      return { data, steps, classes: charset.length };
    },
    release: async () => {},
  };
}

function tesseract(byWhitelist: { constrained: TesseractLineData; free: TesseractLineData }, calls: string[]) {
  return async (_png: Uint8Array, params: Readonly<Record<string, string>>): Promise<TesseractLineData> => {
    const constrained = params.tessedit_char_whitelist !== undefined;
    calls.push(constrained ? "constrained" : "free");
    return constrained ? byWhitelist.constrained : byWhitelist.free;
  };
}

const box = { x0: 30, y0: 15, x1: 50, y1: 45 };

describe("rank digit re-read", () => {
  it("reads the rank crop with the whitelist and with Paddle; skips the same-engine free read when Paddle ran", async () => {
    const calls: string[] = [];
    const engines: LineEngines = {
      tesseract: tesseract(
        { constrained: { text: "2\n", confidence: 91 }, free: { text: "|\n", confidence: 80 } },
        calls,
      ),
      paddle: paddleReading(1),
    };
    const reading = await readRankDigit(image(), box, engines);
    expect(calls).toEqual(["constrained"]);
    expect(reading).toEqual({ constrained: 2, free: null, paddle: "2", paddleAvailable: true });
    expect(isRankDigitConfirmed(reading, 2)).toBe(true);
    expect(TESSERACT_RANK_FREE_PARAMS).not.toHaveProperty("tessedit_char_whitelist");
    expect(TESSERACT_RANK_DIGIT_PARAMS.tessedit_char_whitelist).toBe("12345");
  });

  it("does not confirm a blob the whitelist forced into a digit", async () => {
    const engines: LineEngines = {
      tesseract: tesseract(
        { constrained: { text: "2", confidence: 95 }, free: { text: "|", confidence: 70 } },
        [],
      ),
      paddle: paddleReading(2),
    };
    const reading = await readRankDigit(image(), box, engines);
    expect(reading).toEqual({ constrained: 2, free: null, paddle: "|", paddleAvailable: true });
    expect(isRankDigitConfirmed(reading, 2)).toBe(false);
  });

  it("drops a low-confidence whitelisted read and works without Paddle", async () => {
    const engines: LineEngines = {
      tesseract: tesseract({ constrained: { text: "2", confidence: 40 }, free: { text: "2", confidence: 90 } }, []),
      paddle: null,
    };
    const reading = await readRankDigit(image(), box, engines);
    expect(reading).toEqual({ constrained: null, free: "2", paddle: null, paddleAvailable: false });
    expect(isRankDigitConfirmed(reading, 2)).toBe(false);
    expect(isRankDigitConfirmed(null, 2)).toBe(false);
  });

  it("without Paddle the same-engine free read is weak evidence and never confirms the rank", async () => {
    const calls: string[] = [];
    const engines: LineEngines = {
      tesseract: tesseract({ constrained: { text: "2", confidence: 95 }, free: { text: "2", confidence: 90 } }, calls),
      paddle: null,
    };
    const reading = await readRankDigit(image(), box, engines);
    expect(calls).toEqual(["constrained", "free"]);
    expect(reading).toEqual({ constrained: 2, free: "2", paddle: null, paddleAvailable: false });
    expect(rankDigitVerdict(reading, 2)).toBe("weak");
    expect(isRankDigitConfirmed(reading, 2)).toBe(false);
  });

  it("with Paddle loaded, only Paddle's digit confirms; an agreeing free read does not", () => {
    expect(rankDigitVerdict({ constrained: 2, free: "2", paddle: "|", paddleAvailable: true }, 2)).toBe("unconfirmed");
    expect(rankDigitVerdict({ constrained: 2, free: "2", paddle: null, paddleAvailable: true }, 2)).toBe("unconfirmed");
    expect(rankDigitVerdict({ constrained: 2, free: null, paddle: "2", paddleAvailable: true }, 2)).toBe("confirmed");
    expect(rankDigitVerdict({ constrained: 3, free: null, paddle: "2", paddleAvailable: true }, 2)).toBe("unconfirmed");
  });
});
