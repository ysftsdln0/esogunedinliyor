import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OCR_ASSET_PATHS, OCR_LANGS, OcrError, type OcrProgress } from "@/lib/ocr";

const mockCreateWorker = vi.fn();
const mockPreprocessImageFile = vi.fn();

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

import { runOcr } from "@/lib/ocr/run-ocr";

function makeDummyFile(name: string, type = "image/png"): File {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type });
}

function makeTesseractResult(lines: { text: string; confidence: number; y: number }[]) {
  return {
    jobId: "job-1",
    data: {
      text: lines.map((l) => l.text).join("\n"),
      confidence: 90,
      blocks: [
        {
          paragraphs: [
            {
              lines: lines.map((l) => ({
                text: l.text,
                confidence: l.confidence,
                bbox: { x0: 50, y0: l.y, x1: 600, y1: l.y + 32 },
              })),
            },
          ],
        },
      ],
    },
  };
}

describe("OCR asset paths", () => {
  it("points worker, core, and lang paths exclusively to same-origin /ocr/* assets (no CDN)", () => {
    for (const value of Object.values(OCR_ASSET_PATHS)) {
      expect(value.startsWith("/ocr/")).toBe(true);
      expect(value).not.toMatch(/^https?:\/\//i);
      expect(value).not.toContain("jsdelivr");
      expect(value).not.toContain("unpkg");
    }

    const root = resolve(process.cwd(), "public", "ocr");
    expect(existsSync(resolve(root, "worker.min.js"))).toBe(true);
    expect(existsSync(resolve(root, "core", "tesseract-core-lstm.wasm.js"))).toBe(true);
    expect(existsSync(resolve(root, "core", "tesseract-core-simd-lstm.wasm.js"))).toBe(true);
    expect(existsSync(resolve(root, "core", "tesseract-core-relaxedsimd-lstm.wasm.js"))).toBe(true);
    expect(existsSync(resolve(root, "lang", "tur.traineddata.gz"))).toBe(true);
    expect(existsSync(resolve(root, "lang", "eng.traineddata.gz"))).toBe(true);
  });
});

describe("runOcr", () => {
  beforeEach(() => {
    mockCreateWorker.mockReset();
    mockPreprocessImageFile.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses a single worker with same-origin paths, handles HEIC as unreadable, and terminates worker", async () => {
    const terminate = vi.fn().mockResolvedValue(undefined);
    const recognize = vi.fn().mockResolvedValue(
      makeTesseractResult([
        { text: "2026 WRAPPED", confidence: 95, y: 80 },
        { text: "Dinleme Dakikası", confidence: 94, y: 180 },
        { text: "41.250", confidence: 93, y: 260 },
      ]),
    );

    mockCreateWorker.mockResolvedValue({ recognize, terminate });
    mockPreprocessImageFile
      .mockResolvedValueOnce(null) // 0: HEIC / okunamayan dosya
      .mockResolvedValueOnce({
        width: 1080,
        height: 1920,
        primary: new Blob(["ok"], { type: "image/png" }),
        hasChromaticContent: false,
        createSecondary: vi.fn(),
      });

    const progressEvents: OcrProgress[] = [];
    const controller = new AbortController();

    const draft = await runOcr(
      [makeDummyFile("shot.heic", "image/heic"), makeDummyFile("minutes.png")],
      {
        onProgress: (p) => progressEvents.push(p),
        signal: controller.signal,
      },
    );

    expect(mockCreateWorker).toHaveBeenCalledTimes(1);
    expect(mockCreateWorker).toHaveBeenCalledWith(
      OCR_LANGS,
      1,
      expect.objectContaining({
        workerPath: "/ocr/worker.min.js",
        corePath: "/ocr/core",
        langPath: "/ocr/lang",
        workerBlobURL: false,
        gzip: true,
      }),
    );
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(recognize).toHaveBeenCalledWith(expect.any(Blob), {}, { text: true, blocks: true });
    expect(terminate).toHaveBeenCalledTimes(1);

    expect(draft.minutes).toEqual({ value: 41250, confidence: "high" });
    expect(draft.year).toBe(2026);
    expect(draft.unreadableImages).toEqual([0]);
    expect(draft.recognizedCards).toEqual(["minutes"]);
    expect(progressEvents.some((e) => e.imageIndex === 0 && e.ratio === 1)).toBe(true);
    expect(progressEvents.some((e) => e.imageIndex === 1 && e.ratio === 1)).toBe(true);
  });

  it("runs chromatic second pass when pass 1 misses the card and keeps the better pass", async () => {
    const terminate = vi.fn().mockResolvedValue(undefined);
    const secondaryBlob = new Blob(["pass2"], { type: "image/png" });
    const createSecondary = vi.fn().mockResolvedValue(secondaryBlob);

    const recognize = vi
      .fn()
      .mockResolvedValueOnce(makeTesseractResult([{ text: "noise", confidence: 40, y: 100 }]))
      .mockResolvedValueOnce(
        makeTesseractResult([
          { text: "Top Genre", confidence: 92, y: 150 },
          { text: "Anadolu Rock", confidence: 91, y: 240 },
        ]),
      );

    mockCreateWorker.mockResolvedValue({ recognize, terminate });
    mockPreprocessImageFile.mockResolvedValueOnce({
      width: 1080,
      height: 1920,
      primary: new Blob(["pass1"], { type: "image/png" }),
      hasChromaticContent: true,
      createSecondary,
    });

    const controller = new AbortController();
    const draft = await runOcr([makeDummyFile("colorful.png")], {
      onProgress: () => {},
      signal: controller.signal,
    });

    expect(createSecondary).toHaveBeenCalledTimes(1);
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(draft.topGenre).toEqual({ value: "Anadolu Rock", confidence: "high" });
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it("throws typed Turkish OcrError on empty files, abort, and worker init failure", async () => {
    const controller = new AbortController();
    await expect(
      runOcr([], { onProgress: () => {}, signal: controller.signal }),
    ).rejects.toMatchObject({
      name: "OcrError",
      code: "no_files",
    });

    controller.abort();
    await expect(
      runOcr([makeDummyFile("a.png")], { onProgress: () => {}, signal: controller.signal }),
    ).rejects.toMatchObject({
      name: "OcrError",
      code: "aborted",
    });

    // errorHandler ile gelen dil yükleme hatası asılı kalmamalı, worker_init_failed fırlatmalı
    mockCreateWorker.mockImplementationOnce(
      (_langs: string, _oem: number, options: { errorHandler?: (err: unknown) => void }) =>
        new Promise(() => {
          setTimeout(() => options.errorHandler?.("Network error while fetching tur.traineddata.gz"), 5);
        }),
    );

    const freshController = new AbortController();
    const err = await runOcr([makeDummyFile("a.png")], {
      onProgress: () => {},
      signal: freshController.signal,
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(OcrError);
    expect((err as OcrError).code).toBe("worker_init_failed");
    expect((err as OcrError).message).toMatch(/OCR motoru başlatılamadı/);
  });

  it("terminates the active worker when aborted mid-recognition", async () => {
    const terminate = vi.fn().mockResolvedValue(undefined);
    const controller = new AbortController();

    const recognize = vi.fn().mockImplementation(
      () =>
        new Promise(() => {
          controller.abort();
        }),
    );

    mockCreateWorker.mockResolvedValue({ recognize, terminate });
    mockPreprocessImageFile.mockResolvedValueOnce({
      width: 800,
      height: 1200,
      primary: new Blob(["ok"], { type: "image/png" }),
      hasChromaticContent: false,
      createSecondary: vi.fn(),
    });

    await expect(
      runOcr([makeDummyFile("slow.png")], {
        onProgress: () => {},
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      name: "OcrError",
      code: "aborted",
    });

    expect(terminate).toHaveBeenCalled();
  });
});
