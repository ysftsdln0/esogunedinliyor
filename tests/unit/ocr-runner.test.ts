import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HIGH_CONFIDENCE_THRESHOLD,
  OCR_ASSET_PATHS,
  OCR_LANGS,
  OcrError,
  type OcrProgress,
} from "@/lib/ocr";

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

import {
  runOcr,
  shouldRunColorSecondPass,
  splitLineAtWideGaps,
  tesseractPageToOcrPage,
} from "@/lib/ocr/run-ocr";
import type { Page as TesseractPage } from "tesseract.js";

/** Mürekkepsiz orijinal görsel: alan kırpmalarında motor çağrılmaz, değerler sayfa okumasından düşük güvenle kalır */
function blankImage(width: number, height: number) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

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
        primaryMaskedRegions: 0,
        secondPassVariant: null,
        createSecondary: vi.fn(),
        original: blankImage(1080, 1920),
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

    // Node'da Paddle yüklenmez ve kırpma bölgesi boştur: değer sayfa okumasından gelir ama ikinci
    // motor doğrulamadığı için asla yüksek güvenli değildir
    expect(draft.minutes).toEqual({ value: 41250, confidence: "low" });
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
      primaryMaskedRegions: 0,
      secondPassVariant: "accent-masked",
      createSecondary,
        original: blankImage(1080, 1920),
    });

    const controller = new AbortController();
    const draft = await runOcr([makeDummyFile("colorful.png")], {
      onProgress: () => {},
      signal: controller.signal,
    });

    expect(createSecondary).toHaveBeenCalledTimes(1);
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(draft.topGenre).toEqual({ value: "Anadolu Rock", confidence: "low" });
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it("runs the colour pass when a dedicated top-songs card yields fewer than five rows", async () => {
    const terminate = vi.fn().mockResolvedValue(undefined);
    const createSecondary = vi.fn().mockResolvedValue(new Blob(["pass2"], { type: "image/png" }));
    const fiveRows = [
      { text: "My Top Songs", confidence: 94, y: 100 },
      { text: "1 Alpha Road", confidence: 92, y: 200 },
      { text: "2 Beta Lane", confidence: 92, y: 280 },
      { text: "3 Gamma Way", confidence: 92, y: 360 },
      { text: "4 Delta Street", confidence: 92, y: 440 },
      { text: "5 Echo Park", confidence: 92, y: 520 },
    ];
    const recognize = vi
      .fn()
      .mockResolvedValueOnce(makeTesseractResult(fiveRows.slice(0, 4)))
      .mockResolvedValueOnce(makeTesseractResult(fiveRows));

    mockCreateWorker.mockResolvedValue({ recognize, terminate });
    mockPreprocessImageFile.mockResolvedValueOnce({
      width: 1080,
      height: 1920,
      primary: new Blob(["pass1"], { type: "image/png" }),
      hasChromaticContent: true,
      primaryMaskedRegions: 0,
      secondPassVariant: "accent-masked",
      createSecondary,
        original: blankImage(1080, 1920),
    });

    const draft = await runOcr([makeDummyFile("songs.png")], {
      onProgress: () => {},
      signal: new AbortController().signal,
    });

    expect(recognize).toHaveBeenCalledTimes(2);
    expect(draft.topTracks.map((t) => t.title)).toEqual([
      "Alpha Road",
      "Beta Lane",
      "Gamma Way",
      "Delta Street",
      "Echo Park",
    ]);
  });

  it("re-reads a grayscale image without the graphic mask when masking may have erased content", async () => {
    const terminate = vi.fn().mockResolvedValue(undefined);
    const createSecondary = vi.fn().mockResolvedValue(new Blob(["unmasked"], { type: "image/png" }));
    // Maskeli geçiş kalın dev rakamları sildi; maskesiz geçiş sayıyı okur
    const recognize = vi
      .fn()
      .mockResolvedValueOnce(makeTesseractResult([{ text: "Minutes Listened", confidence: 95, y: 300 }]))
      .mockResolvedValueOnce(
        makeTesseractResult([
          { text: "Minutes Listened", confidence: 95, y: 300 },
          { text: "48,275", confidence: 93, y: 360 },
        ]),
      );

    mockCreateWorker.mockResolvedValue({ recognize, terminate });
    mockPreprocessImageFile.mockResolvedValueOnce({
      width: 1080,
      height: 1920,
      primary: new Blob(["masked"], { type: "image/png" }),
      hasChromaticContent: false,
      primaryMaskedRegions: 1,
      secondPassVariant: "primary-unmasked",
      createSecondary,
        original: blankImage(1080, 1920),
    });

    const draft = await runOcr([makeDummyFile("minutes.png")], {
      onProgress: () => {},
      signal: new AbortController().signal,
    });

    expect(createSecondary).toHaveBeenCalledTimes(1);
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(draft.minutes).toEqual({ value: 48275, confidence: "low" });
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
      primaryMaskedRegions: 0,
      secondPassVariant: null,
      createSecondary: vi.fn(),
        original: blankImage(800, 1200),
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

describe("tesseract line conversion", () => {
  const word = (text: string, x0: number, x1: number, y0 = 100, y1 = 130, confidence = 90) => ({
    text,
    confidence,
    bbox: { x0, y0, x1, y1 },
  });

  it("splits words separated by a gap wider than 1.5× the median word height", () => {
    const segments = splitLineAtWideGaps([
      word("1", 84, 107),
      word("Kanye", 130, 262),
      word("West", 273, 387),
      word("1", 568, 591, 100, 130, 80),
      word("TOPSHOTTA", 611, 890, 100, 130, 100),
    ]);
    expect(segments?.map((s) => s.text)).toEqual(["1 Kanye West", "1 TOPSHOTTA"]);
    expect(segments?.[0].bbox).toEqual({ x0: 84, y0: 100, x1: 387, y1: 130 });
    expect(segments?.[1].confidence).toBe(90);
    expect(splitLineAtWideGaps([word("  ", 0, 10)])).toBeNull();
    expect(splitLineAtWideGaps([word("Drake,", 373, 475), word("Young", 484, 584)])).toBeNull();
  });

  it("drops album-cover remnants (tall, symbol-only, or tiny low-confidence words) and re-splits", () => {
    // Gerçek 2026 kartı: "5 > =a Prens" → sıra rakamı ve şarkı adı ayrı satırlar
    const cover = splitLineAtWideGaps([
      word("5", 82, 106, 1401, 1437, 95),
      word(">", 140, 184, 1354, 1424, 25),
      word("=a", 229, 270, 1403, 1418, 18),
      word("Prens", 322, 460, 1380, 1407, 96),
    ]);
    expect(cover?.map((s) => s.text)).toEqual(["5", "Prens"]);
    expect(cover?.[0].bbox).toEqual({ x0: 82, y0: 1401, x1: 106, y1: 1437 });

    // Kapak kenarı: sıra rakamı ile başlık arasında dev, düşük güvenli "WN"
    const tall = splitLineAtWideGaps([
      word("5", 83, 104, 1404, 1436, 96),
      word("WN", 136, 288, 1364, 1496, 48),
      word("Halcyon", 322, 473, 1384, 1418, 96),
    ]);
    expect(tall?.map((s) => s.text)).toEqual(["5", "Halcyon"]);

    // Güvenli ayraç ve gerçek kısa kelimeler korunur
    const kept = splitLineAtWideGaps([
      word("Simon", 100, 180, 100, 130, 92),
      word("&", 188, 200, 100, 130, 50),
      word("Garfunkel", 208, 330, 100, 130, 91),
    ]);
    expect(kept).toBeNull();
    expect(
      splitLineAtWideGaps([
        word("Ed", 100, 150, 100, 130, 90),
        word("×", 160, 180, 100, 130, 50),
        word("Sia", 190, 260, 100, 130, 90),
      ]),
    ).toBeNull();
  });

  it("caps confidence below high when a possibly-real short word next to the name was dropped", () => {
    // "DJ" düşük güvenle okundu ve atıldı: kalan "Snake" yüksek güvenli gösterilmemeli
    const dj = splitLineAtWideGaps([word("DJ", 100, 150, 100, 140, 25), word("Snake", 165, 300, 100, 140, 92)]);
    expect(dj?.map((s) => s.text)).toEqual(["Snake"]);
    expect(dj?.[0].confidence).toBeLessThan(HIGH_CONFIDENCE_THRESHOLD);

    // Kapak kırıntısı geniş boşlukla ayrıksa ("5 > =a   Prens") şarkı adının güveni korunur
    const cover = splitLineAtWideGaps([
      word("5", 82, 106, 1401, 1437, 95),
      word(">", 140, 184, 1354, 1424, 25),
      word("=a", 229, 270, 1403, 1418, 18),
      word("Prens", 322, 460, 1380, 1407, 96),
    ]);
    expect(cover?.find((s) => s.text === "Prens")?.confidence).toBe(96);
  });

  it("keeps normal word spacing on one line and preserves original line data when not split", () => {
    const data = {
      text: "My Top Songs",
      confidence: 91,
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  text: "My Top Songs\n",
                  confidence: 91,
                  bbox: { x0: 315, y0: 394, x1: 766, y1: 440 },
                  words: [word("My", 315, 419, 395, 439), word("Top", 430, 549, 395, 439), word("Songs", 562, 766, 394, 440)],
                },
                {
                  text: "23,079 Pop Rap",
                  confidence: 95,
                  bbox: { x0: 82, y0: 1599, x1: 859, y1: 1674 },
                  words: [
                    word("23,079", 82, 339, 1599, 1672),
                    word("Pop", 568, 707, 1600, 1674),
                    word("Rap", 724, 859, 1600, 1674),
                  ],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as Pick<TesseractPage, "blocks" | "text" | "confidence">;

    const page = tesseractPageToOcrPage(data, 1080, 1920);
    expect(page.lines.map((l) => l.text)).toEqual(["My Top Songs", "23,079", "Pop Rap"]);
    expect(page.lines[0]).toMatchObject({
      text: "My Top Songs",
      confidence: 91,
      bbox: { x0: 315, y0: 394, x1: 766, y1: 440 },
    });
    // Kelime kutuları satırla birlikte taşınır (sıra rakamı ile değerin ayrılması için)
    expect(page.lines[0].words?.map((w) => w.text)).toEqual(["My", "Top", "Songs"]);
  });

  it("asks for the colour pass only when the first draft is weak", () => {
    const base = {
      topArtists: [],
      topTracks: [],
      minutes: null,
      topGenre: null,
      year: null,
      unreadableImages: [],
    };
    const five = ["A1", "B2", "C3", "D4", "E5"];
    expect(
      shouldRunColorSecondPass({
        ...base,
        recognizedCards: ["top_artists"],
        topArtists: five.map((value) => ({ value, confidence: "high" as const })),
      }),
    ).toBe(false);
    // Beş sıra dolu: yalnız düşük güvenli öğe ikinci geçişi tetiklemez (düşük donanımda maliyet)
    expect(
      shouldRunColorSecondPass({
        ...base,
        recognizedCards: ["top_artists"],
        topArtists: five.map((value, idx) => ({ value, confidence: idx === 4 ? ("low" as const) : ("high" as const) })),
      }),
    ).toBe(false);
    // Okunamayan sıra için bırakılan boş yuva ikinci geçişi tetikler
    expect(
      shouldRunColorSecondPass({
        ...base,
        recognizedCards: ["top_artists"],
        topArtists: five.map((value, idx) => ({
          value: idx === 2 ? "" : value,
          confidence: idx === 2 ? ("low" as const) : ("high" as const),
        })),
      }),
    ).toBe(true);
    expect(
      shouldRunColorSecondPass({
        ...base,
        recognizedCards: ["top_tracks"],
        topTracks: five.slice(0, 3).map((title) => ({ title, artist: "X", confidence: "high" as const })),
      }),
    ).toBe(true);
  });
});
