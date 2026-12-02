import type { Page as TesseractPage, Worker as TesseractWorker } from "tesseract.js";
import { OCR_ASSET_PATHS, OCR_LANGS, OCR_LIMITS } from "./assets";
import { preprocessImageFile } from "./preprocess";
import {
  OcrError,
  type OcrBbox,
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

interface TesseractWordLike {
  text: string;
  confidence: number;
  bbox: OcrBbox;
}

const WIDE_GAP_HEIGHT_RATIO = 1.5;
const WIDE_GAP_MIN_PX = 8;

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function wordHeight(word: TesseractWordLike): number {
  return Math.max(1, word.bbox.y1 - word.bbox.y0);
}

function groupWordsByGap(words: readonly TesseractWordLike[]): TesseractWordLike[][] {
  if (words.length === 0) return [];
  const medianHeight = medianOf(words.map(wordHeight));
  const gapThreshold = Math.max(WIDE_GAP_MIN_PX, medianHeight * WIDE_GAP_HEIGHT_RATIO);

  const groups: TesseractWordLike[][] = [[words[0]]];
  let prevRight = words[0].bbox.x1;
  for (let i = 1; i < words.length; i += 1) {
    const current = groups[groups.length - 1];
    if (words[i].bbox.x0 - prevRight > gapThreshold) {
      groups.push([words[i]]);
      prevRight = words[i].bbox.x1;
    } else {
      current.push(words[i]);
      prevRight = Math.max(prevRight, words[i].bbox.x1);
    }
  }
  return groups;
}

const JUNK_MAX_CONFIDENCE = 70;
const JUNK_SHORT_MAX_CONFIDENCE = 30;
const SEPARATOR_WORD_RE = /^[-–—•·:&+/×]+$/;

/**
 * Kapak/fotoğraf kalıntısından okunan kelime kırıntısı mı? Yalnız çok kelimeli bir grupta
 * ve gruptaki diğer kelimelere göre değerlendirilir:
 * - harf/rakam içermeyen düşük güvenli simge (ayraçlar hariç): ">", "=", "*"
 * - diğerlerinin iki katından uzun ve düşük güvenli kelime (kapak kenarı): "WN", "="
 * - en çok iki karakterli ve çok düşük güvenli ya da çok küçük kelime: "=a", "e”", "yi"
 */
/**
 * Kırıntı türü: `symbol` (harf/rakamsız simge) ve `tall` (kapak kenarı) ad parçası olamaz;
 * `short` (en çok iki karakterli harf/rakam: "=a", "DJ") ise gerçek bir kelime de olabilir.
 */
type JunkKind = "symbol" | "tall" | "short";

function classifyJunkWord(
  word: TesseractWordLike,
  others: readonly TesseractWordLike[],
): JunkKind | null {
  const confidence = Number.isFinite(word.confidence) ? word.confidence : 0;
  if (confidence >= JUNK_MAX_CONFIDENCE || others.length === 0) return null;

  const text = word.text;
  const hasAlnum = /[\p{L}\p{N}]/u.test(text);
  if (!hasAlnum && !SEPARATOR_WORD_RE.test(text)) return "symbol";

  const othersMedianHeight = medianOf(others.map(wordHeight));
  if (wordHeight(word) > othersMedianHeight * 2) return "tall";

  const short = [...text].length <= 2;
  if (short && confidence < JUNK_SHORT_MAX_CONFIDENCE) return "short";
  if (short && wordHeight(word) < othersMedianHeight * 0.45) return "short";
  return null;
}

/**
 * Bitişiğindeki kısa kelimesi kırıntı diye atılmış satırın güven üst sınırı. Atılan kelime gerçek
 * adın parçası olabilir ("DJ Snake" → "Snake"); kalan metin yüksek güvenle gösterilmemeli.
 */
const DROPPED_WORD_CONFIDENCE_CAP = 74;

interface WordGroup {
  words: TesseractWordLike[];
  droppedJunk: boolean;
}

function dropJunkWords(group: readonly TesseractWordLike[]): {
  kept: TesseractWordLike[];
  droppedTextLike: TesseractWordLike[];
} {
  if (group.length < 2) return { kept: [...group], droppedTextLike: [] };
  const kept: TesseractWordLike[] = [];
  const droppedTextLike: TesseractWordLike[] = [];
  for (const word of group) {
    const kind = classifyJunkWord(
      word,
      group.filter((other) => other !== word),
    );
    if (kind === null) kept.push(word);
    else if (kind === "short") droppedTextLike.push(word);
  }
  if (kept.length === 0) return { kept: [...group], droppedTextLike: [] };
  return { kept, droppedTextLike };
}

/**
 * Atılan kısa kelime, kalan satıra normal kelime aralığıyla bitişik miydi? ("DJ Snake" → "Snake")
 * Kapak kırıntısı ile şarkı adı arasında geniş boşluk varsa ("5 > =a   Prens") satır etkilenmez.
 */
function touchesDroppedWord(
  words: readonly TesseractWordLike[],
  dropped: readonly TesseractWordLike[],
): boolean {
  if (dropped.length === 0 || words.length === 0) return false;
  const gapThreshold = Math.max(WIDE_GAP_MIN_PX, medianOf(words.map(wordHeight)) * WIDE_GAP_HEIGHT_RATIO);
  return dropped.some((junk) =>
    words.some((word) => {
      const horizontalGap = Math.max(junk.bbox.x0 - word.bbox.x1, word.bbox.x0 - junk.bbox.x1);
      const verticalOverlap =
        Math.min(junk.bbox.y1, word.bbox.y1) - Math.max(junk.bbox.y0, word.bbox.y0);
      return horizontalGap <= gapThreshold && verticalOverlap > 0;
    }),
  );
}

function wordsToLine(group: WordGroup): OcrLine {
  const { words } = group;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  let confidenceSum = 0;
  for (const word of words) {
    x0 = Math.min(x0, word.bbox.x0);
    y0 = Math.min(y0, word.bbox.y0);
    x1 = Math.max(x1, word.bbox.x1);
    y1 = Math.max(y1, word.bbox.y1);
    confidenceSum += Number.isFinite(word.confidence) ? word.confidence : 0;
  }
  const meanConfidence = confidenceSum / words.length;
  return {
    text: words.map((word) => word.text).join(" "),
    confidence: group.droppedJunk
      ? Math.min(meanConfidence, DROPPED_WORD_CONFIDENCE_CAP)
      : meanConfidence,
    bbox: { x0, y0, x1, y1 },
  };
}

/**
 * Tesseract'ın tek satır saydığı ama aralarında geniş yatay boşluk bulunan kelime gruplarını
 * ayrı satırlara böler. Spotify 2026 kartlarında sıra numarası ile şarkı adı arasında kapak
 * görseli, özet kartında ise iki sütun ("1 Kanye West   1 TOPSHOTTA") aynı satıra düşer.
 * Boşluk eşiği: satırdaki kelimelerin medyan yüksekliğinin 1,5 katı. Her grupta kapak kalıntısı
 * kırıntıları atılır ve grup yeniden bölünür. Satır bölünmez ve kırıntı yoksa `null` döner
 * (çağıran Tesseract'ın satır verisini aynen kullanır).
 */
export function splitLineAtWideGaps(words: readonly TesseractWordLike[]): OcrLine[] | null {
  const usable = words
    .map((word) => ({ ...word, text: word.text.replace(/\r?\n/g, " ").trim() }))
    .filter((word) => word.text.length > 0)
    .sort((a, b) => a.bbox.x0 - b.bbox.x0);
  if (usable.length === 0) return null;

  const result: WordGroup[] = [];
  let keptCount = 0;
  for (const group of groupWordsByGap(usable)) {
    const { kept, droppedTextLike } = dropJunkWords(group);
    keptCount += kept.length;
    for (const words of groupWordsByGap(kept)) {
      result.push({ words, droppedJunk: touchesDroppedWord(words, droppedTextLike) });
    }
  }

  const changed = result.length > 1 || keptCount !== usable.length;
  return changed ? result.map(wordsToLine) : null;
}

/**
 * Tesseract `RecognizeResult.data` çıktısını saf ayrıştırıcının beklediği
 * `OcrPage` biçimine dönüştürür. Kelime kutuları varsa geniş boşluklu satırlar bölünür.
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
          const words: readonly TesseractWordLike[] = Array.isArray(line.words) ? line.words : [];
          const segments = words.length > 1 ? splitLineAtWideGaps(words) : null;
          if (segments !== null) {
            lines.push(...segments);
            continue;
          }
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

/** Sıra konumunu korumak için bırakılan boş yuvalar (`""`) sayılmaz */
function filledCount(values: readonly string[]): number {
  return values.filter((value) => value.length > 0).length;
}

export function draftQualityScore(draft: OcrDraft): number {
  if (draft.recognizedCards.length === 0) return 0;
  let score = draft.recognizedCards.length * 10;
  for (const artist of draft.topArtists) {
    if (artist.value.length === 0) continue;
    score += artist.confidence === "high" ? 10 : 5;
  }
  for (const track of draft.topTracks) {
    if (track.title.length === 0) continue;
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

export function shouldRunColorSecondPass(draft: OcrDraft): boolean {
  if (draft.recognizedCards.length === 0) {
    return true;
  }
  // Tek liste kartında beşten az sıra okunduysa ya da arada boş sıra kaldıysa (ör. sıra rakamı kapak
  // yanında kayboldu) ikinci geçişi de dene; puanı yüksek olan seçilir. Yalnız düşük güvenli öğe ikinci
  // geçişi tetiklemez: tüm sıralar dolu olduğunda ikinci geçiş sırayı düzeltemez, düşük donanımlı
  // telefonda yalnız süre ekler.
  const weakDedicatedList =
    (draft.recognizedCards.includes("top_artists") &&
      filledCount(draft.topArtists.map((item) => item.value)) < OCR_LIMITS.maxListItems) ||
    (draft.recognizedCards.includes("top_tracks") &&
      filledCount(draft.topTracks.map((item) => item.title)) < OCR_LIMITS.maxListItems);
  if (weakDedicatedList) return true;
  if (draft.recognizedCards.includes("summary")) {
    const incompleteSummary =
      filledCount(draft.topArtists.map((item) => item.value)) < 3 ||
      filledCount(draft.topTracks.map((item) => item.title)) < 3 ||
      draft.minutes === null ||
      draft.topGenre === null;
    if (incompleteSummary) return true;
  }

  const confidences = [
    ...draft.topArtists.filter((a) => a.value.length > 0).map((a) => a.confidence),
    ...draft.topTracks.filter((t) => t.title.length > 0).map((t) => t.confidence),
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

      progressCeiling = prepared.secondPassVariant !== null ? 0.72 : 0.95;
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

        // İkinci geçiş: renkli görselde renk vurgusu, birinci geçiş maskelediyse maskesiz biçim
        // (bkz. `selectSecondPassVariant`); görsel başına en fazla iki Tesseract geçişi
        if (prepared.secondPassVariant !== null && shouldRunColorSecondPass(draft1)) {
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
