import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Tarayıcı yolu (window ve Worker tanımlı): onnxruntime-web/Paddle yüklenemezse OCR hata vermez,
 * yalnız Tesseract ile devam eder ve hiçbir alan yüksek güvenli olmaz.
 */

const mockCreateWorker = vi.fn();
const mockPreprocessImageFile = vi.fn();
const mockLoadBrowserPaddle = vi.fn();

vi.mock("tesseract.js", () => ({
  OEM: { LSTM_ONLY: 1 },
  createWorker: (...args: unknown[]) => mockCreateWorker(...args),
}));

vi.mock("@/lib/ocr/preprocess", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ocr/preprocess")>();
  return {
    ...actual,
    preprocessImageFile: (...args: unknown[]) => mockPreprocessImageFile(...args),
  };
});

vi.mock("@/lib/ocr/paddle-runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ocr/paddle-runtime")>();
  return {
    ...actual,
    loadBrowserPaddle: (...args: unknown[]) => mockLoadBrowserPaddle(...args),
  };
});

import { runOcr } from "@/lib/ocr/run-ocr";

const WIDTH = 1080;
const HEIGHT = 1920;

/** Beyaz zemin; dakika satırının yerinde koyu mürekkep (kırpma okunur, motorlar çağrılır) */
function imageWithInk() {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255);
  for (let x = 60; x < 300; x += 1) {
    if (x % 40 >= 30) continue;
    for (let y = 264; y < 290; y += 1) {
      const i = (y * WIDTH + x) * 4;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
    }
  }
  return { width: WIDTH, height: HEIGHT, data };
}

function pageResult(lines: { text: string; y: number; x1?: number }[]) {
  return {
    jobId: "job",
    data: {
      text: lines.map((l) => l.text).join("\n"),
      confidence: 92,
      blocks: [
        {
          paragraphs: [
            {
              lines: lines.map((l) => ({
                text: l.text,
                confidence: 93,
                bbox: { x0: 50, y0: l.y, x1: l.x1 ?? 600, y1: l.y + 32 },
                words: [
                  {
                    text: l.text,
                    confidence: 93,
                    bbox: { x0: 50, y0: l.y, x1: l.x1 ?? 600, y1: l.y + 32 },
                  },
                ],
              })),
            },
          ],
        },
      ],
    },
  };
}

describe("runOcr in the browser when ORT/Paddle fails to load", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("Worker", class {});
    mockCreateWorker.mockReset();
    mockPreprocessImageFile.mockReset();
    mockLoadBrowserPaddle.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("falls back to Tesseract only, keeps every field LOW and raises no user-facing error", async () => {
    mockLoadBrowserPaddle.mockRejectedValue(new Error("onnxruntime-web: wasm yüklenemedi"));
    const recognize = vi.fn().mockImplementation(async (_image: unknown, params: Record<string, string>) =>
      params && params.tessedit_pageseg_mode
        ? pageResult([{ text: "41.250", y: 8, x1: 260 }])
        : pageResult([
            { text: "Dinleme Dakikası", y: 180 },
            { text: "41.250", y: 260, x1: 300 },
          ]),
    );
    const terminate = vi.fn().mockResolvedValue(undefined);
    mockCreateWorker.mockResolvedValue({ recognize, terminate });
    mockPreprocessImageFile.mockResolvedValue({
      width: WIDTH,
      height: HEIGHT,
      primary: new Blob(["pass1"], { type: "image/png" }),
      hasChromaticContent: false,
      primaryMaskedRegions: 0,
      secondPassVariant: null,
      createSecondary: async () => new Blob(["pass2"], { type: "image/png" }),
      original: imageWithInk(),
    });

    const draft = await runOcr([new File([new Uint8Array([1])], "dakika.png", { type: "image/png" })], {
      onProgress: () => {},
      signal: new AbortController().signal,
    });

    expect(mockLoadBrowserPaddle).toHaveBeenCalledTimes(1);
    expect(draft.minutes).toEqual({ value: 41250, confidence: "low" });
    // Alan kırpması gerçekten Tesseract'la yeniden okundu (tek motor → düşük güven)
    expect(recognize.mock.calls.some((call) => (call[1] as Record<string, string>).tessedit_pageseg_mode === "7")).toBe(
      true,
    );
    expect(terminate).toHaveBeenCalled();
  });
});
