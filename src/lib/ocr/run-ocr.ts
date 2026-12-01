import type { Page as TesseractPage, Worker as TesseractWorker } from "tesseract.js";
import { OCR_ASSET_PATHS, OCR_LANGS } from "./assets";
import { preprocessImageFile } from "./preprocess";
import {
  OcrError,
  type OcrDraft,
  type OcrLine,
  type OcrPage,
  type RunOcrOptions,
} from "./types";
import { parseWrappedOcr } from "./wrapped-parser";

const ABORTED_MESSAGE = "Görsel okuma iptal edildi.";
const NO_FILES_MESSAGE = "Okunacak ekran görüntüsü seçilmedi.";
const UNSUPPORTED_ENV_MESSAGE =
  "Bu tarayıcıda görsel okuma desteklenmiyor. Bilgilerini elle girebilirsin.";
const WORKER_INIT_FAILED_MESSAGE =
  "OCR motoru başlatılamadı. Sayfayı yenileyip tekrar dene ya da bilgileri elle gir.";
const OCR_FAILED_MESSAGE =
  "Görseller okunurken beklenmedik bir hata oluştu. Tekrar dene ya da bilgileri elle gir.";

/**
 * Tesseract `RecognizeResult.data` çıktısını saf ayrıştırıcının beklediği
 * `OcrPage` biçimine dönüştürür.
 */
export function tesseractPageToOcrPage(
  data: Pick<TesseractPage, "blocks" | "text" | "confidence">,
  width?: number,
  height?: number,
): OcrPage {
  const lines: OcrLine[] = [];

  if (Array.isArray(data.blocks) && data.blocks.length > 0) {
    for (const block of data.blocks) {
      for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          const text = line.text.replace(/\r?\n/g, " ").trim();
          if (text.length === 0) continue;
          lines.push({
            text,
            confidence: Number.isFinite(line.confidence) ? line.confidence : 0,
            bbox: {
              x0: line.bbox.x0,
              y0: line.bbox.y0,
              x1: line.bbox.x1,
              y1: line.bbox.y1,
            },
          });
        }
      }
    }
  } else if (typeof data.text === "string" && data.text.trim().length > 0) {
    const rawLines = data.text.split(/\r?\n/);
    const fallbackConf = Number.isFinite(data.confidence) ? data.confidence : 0;
    let y = 0;
    for (const raw of rawLines) {
      const text = raw.trim();
      if (text.length === 0) continue;
      lines.push({
        text,
        confidence: fallbackConf,
        bbox: { x0: 0, y0: y, x1: width ?? 1000, y1: y + 24 },
      });
      y += 32;
    }
  }

  return { lines, width, height };
}

function draftQualityScore(draft: OcrDraft): number {
  if (draft.recognizedCards.length === 0) return 0;
  let score = draft.recognizedCards.length * 10;
  for (const artist of draft.topArtists) {
    score += artist.confidence === "high" ? 10 : 5;
  }
  for (const track of draft.topTracks) {
    score += track.confidence === "high" ? 10 : 5;
    if (track.artist !== null) score += 6;
  }
  if (draft.minutes !== null) {
    score += draft.minutes.confidence === "high" ? 15 : 8;
  }
  if (draft.topGenre !== null) {
    score += draft.topGenre.confidence === "high" ? 12 : 6;
  }
  return score;
}

function shouldRunColorSecondPass(draft: OcrDraft): boolean {
  if (draft.recognizedCards.length === 0) {
    return true;
  }
  if (draft.recognizedCards.includes("summary")) {
    const incompleteSummary =
      draft.topArtists.length < 3 ||
      draft.topTracks.length < 3 ||
      draft.minutes === null ||
      draft.topGenre === null;
    if (incompleteSummary) return true;
  }

  const confidences = [
    ...draft.topArtists.map((a) => a.confidence),
    ...draft.topTracks.map((t) => t.confidence),
    ...(draft.minutes ? [draft.minutes.confidence] : []),
    ...(draft.topGenre ? [draft.topGenre.confidence] : []),
  ];
  return confidences.length > 0 && confidences.every((c) => c === "low");
}

type TesseractNamespace = typeof import("tesseract.js");
type TesseractDynamicImport = Partial<TesseractNamespace> & {
  default?: Partial<TesseractNamespace>;
};

function resolveTesseractExports(mod: TesseractDynamicImport): {
  createWorker: TesseractNamespace["createWorker"];
  oemLstmOnly: number;
} {
  const createWorker = mod.createWorker ?? mod.default?.createWorker;
  const oem = mod.OEM ?? mod.default?.OEM;
  if (typeof createWorker !== "function") {
    throw new Error("tesseract.js createWorker export bulunamadı.");
  }
  return {
    createWorker,
    oemLstmOnly: oem?.LSTM_ONLY ?? 1,
  };
}

function createAbortError(): OcrError {
  return new OcrError("aborted", ABORTED_MESSAGE);
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Seçilen ekran görüntülerini tamamen tarayıcı içinde (tek Tesseract worker'ı ile
 * sırayla, aynı kökenli `/ocr/*` varlıklarını kullanarak) okur ve `OcrDraft` döner.
 *
 * - `tesseract.js` yalnızca bu fonksiyon çağrıldığında dinamik olarak içe aktarılır.
 * - HEIC veya okunamayan dosyalar hata fırlatmaz; indeksleri `unreadableImages` içine yazılır.
 * - İş bittiğinde veya iptal edildiğinde worker mutlaka sonlandırılır.
 */
export async function runOcr(files: File[], opts: RunOcrOptions): Promise<OcrDraft> {
  const { onProgress, signal } = opts;

  if (signal.aborted) {
    throw createAbortError();
  }
  if (files.length === 0) {
    throw new OcrError("no_files", NO_FILES_MESSAGE);
  }
  if (typeof window !== "undefined" && typeof Worker === "undefined") {
    throw new OcrError("unsupported_environment", UNSUPPORTED_ENV_MESSAGE);
  }

  let worker: TesseractWorker | null = null;
  let activeImageIndex = -1;
  let progressFloor = 0;
  let progressCeiling = 1;
  let lastReportedRatio = 0;

  const reportProgress = (imageIndex: number, ratio: number): void => {
    const clamped = clampRatio(ratio);
    const monotonic = imageIndex === activeImageIndex ? Math.max(lastReportedRatio, clamped) : clamped;
    lastReportedRatio = monotonic;
    try {
      onProgress({ imageIndex, ratio: monotonic });
    } catch {
      // Arayüz geri çağrısındaki hata OCR temizliğini bozmamalı
    }
  };

  let rejectAbort: ((reason: OcrError) => void) | null = null;
  const abortPromise = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  abortPromise.catch(() => {});

  const handleAbort = (): void => {
    if (worker) {
      const toTerminate = worker;
      worker = null;
      void toTerminate.terminate().catch(() => {});
    }
    rejectAbort?.(createAbortError());
  };

  signal.addEventListener("abort", handleAbort, { once: true });

  let rejectWorkerError: ((reason: unknown) => void) | null = null;
  const workerErrorPromise = new Promise<never>((_, reject) => {
    rejectWorkerError = reject;
  });
  workerErrorPromise.catch(() => {});

  try {
    let createWorkerFn: TesseractNamespace["createWorker"];
    let oemLstmOnly: number;
    try {
      const tesseractModule = (await Promise.race([
        import("tesseract.js"),
        abortPromise,
      ])) as TesseractDynamicImport;
      const resolved = resolveTesseractExports(tesseractModule);
      createWorkerFn = resolved.createWorker;
      oemLstmOnly = resolved.oemLstmOnly;
    } catch (err) {
      if (err instanceof OcrError) throw err;
      throw new OcrError("worker_init_failed", WORKER_INIT_FAILED_MESSAGE, { cause: err });
    }

    if (signal.aborted) {
      throw createAbortError();
    }

    try {
      const createdWorker = await Promise.race([
        createWorkerFn(OCR_LANGS, oemLstmOnly, {
          workerPath: OCR_ASSET_PATHS.workerPath,
          corePath: OCR_ASSET_PATHS.corePath,
          langPath: OCR_ASSET_PATHS.langPath,
          workerBlobURL: false,
          gzip: true,
          logger: (msg) => {
            if (activeImageIndex >= 0 && msg.status === "recognizing text") {
              const scaled = progressFloor + clampRatio(msg.progress) * (progressCeiling - progressFloor);
              reportProgress(activeImageIndex, scaled);
            }
          },
          errorHandler: (err: unknown) => {
            rejectWorkerError?.(err);
          },
        }),
        abortPromise,
        workerErrorPromise,
      ]);

      if (signal.aborted) {
        await createdWorker.terminate().catch(() => {});
        throw createAbortError();
      }
      worker = createdWorker;
    } catch (err) {
      if (err instanceof OcrError) throw err;
      throw new OcrError("worker_init_failed", WORKER_INIT_FAILED_MESSAGE, { cause: err });
    }

    const pages: OcrPage[] = [];

    for (let i = 0; i < files.length; i += 1) {
      if (signal.aborted) {
        throw createAbortError();
      }

      activeImageIndex = i;
      lastReportedRatio = 0;
      progressFloor = 0.05;
      progressCeiling = 0.95;
      reportProgress(i, 0);

      const prepared = await Promise.race([preprocessImageFile(files[i]), abortPromise]);
      if (signal.aborted) {
        throw createAbortError();
      }

      if (!prepared) {
        pages.push({ lines: [] });
        reportProgress(i, 1);
        continue;
      }

      progressCeiling = prepared.hasChromaticContent ? 0.72 : 0.95;
      reportProgress(i, 0.05);

      let chosenPage: OcrPage;
      try {
        const pass1Result = await Promise.race([
          worker.recognize(prepared.primary, {}, { text: true, blocks: true }),
          abortPromise,
          workerErrorPromise,
        ]);

        const page1 = tesseractPageToOcrPage(pass1Result.data, prepared.width, prepared.height);
        const draft1 = parseWrappedOcr([page1]);
        chosenPage = page1;

        if (prepared.hasChromaticContent && shouldRunColorSecondPass(draft1)) {
          if (signal.aborted) {
            throw createAbortError();
          }
          progressFloor = 0.74;
          progressCeiling = 0.98;
          const secondaryBlob = await Promise.race([prepared.createSecondary(), abortPromise]);
          const pass2Result = await Promise.race([
            worker.recognize(secondaryBlob, {}, { text: true, blocks: true }),
            abortPromise,
            workerErrorPromise,
          ]);
          const page2 = tesseractPageToOcrPage(pass2Result.data, prepared.width, prepared.height);
          const draft2 = parseWrappedOcr([page2]);
          if (draftQualityScore(draft2) > draftQualityScore(draft1)) {
            chosenPage = page2;
          }
        }
      } catch (err) {
        if (err instanceof OcrError) throw err;
        throw new OcrError("ocr_failed", OCR_FAILED_MESSAGE, { cause: err });
      }

      pages.push(chosenPage);
      reportProgress(i, 1);
    }

    if (signal.aborted) {
      throw createAbortError();
    }

    return parseWrappedOcr(pages);
  } finally {
    signal.removeEventListener("abort", handleAbort);
    activeImageIndex = -1;
    if (worker) {
      const toTerminate = worker;
      worker = null;
      await toTerminate.terminate().catch(() => {});
    }
  }
}
