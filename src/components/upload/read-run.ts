import { loadAltcha } from "@/components/upload/altcha-loader";
import type { OcrStepError, SelectedImageStatus } from "@/components/upload/OcrStep";
import { preload } from "@/lib/cached-import";
import type { ActionError, ImageReadErrorCode, ImageReadResult } from "@/lib/upload-contract";
import { READ_CONFLICT_ERROR_CODE, hasAnyReadValue, hasReadConflict, readConflictStopMessage } from "@/lib/upload-form";
import { readWrappedImageWithRetry } from "@/lib/wrapped-read/client";
import { detectReadConflicts, mergeReadPages } from "@/lib/wrapped-read/merge";
import { isUnsupportedHeicFile, prepareImageForRead, readFileHeaderBytes } from "@/lib/wrapped-read/prepare-image";
import { cacheReadPage, evictReadRun, isReadablePage, type ReadCache } from "@/lib/wrapped-read/read-cache";
import { EMPTY_READ_PAGE, type OcrDraft, type ReadConflicts, type ReadPage } from "@/lib/wrapped-read/types";

/** Aynı anda okunan en fazla görsel. */
export const READ_CONCURRENCY = 3;

/** Okunacak görsel (2. adımdaki sırasıyla; `#N` = dizideki yeri + 1). */
export interface ReadRunImage {
  id: string;
  file: File;
}

/** Tarayıcı ve ağ bağımlılıkları; testler sahtesini verir. */
export interface ReadRunDeps {
  readHeader: (file: Blob) => Promise<Uint8Array | undefined>;
  isHeic: (file: File, header: Uint8Array | undefined) => boolean;
  prepare: (file: Blob) => Promise<Blob>;
  read: (image: Blob, signal: AbortSignal) => Promise<ImageReadResult>;
  /** 3. adımdaki bot doğrulaması modülü. */
  loadBotCheck: () => Promise<unknown>;
}

export const BROWSER_READ_RUN_DEPS: ReadRunDeps = {
  readHeader: readFileHeaderBytes,
  isHeic: isUnsupportedHeicFile,
  prepare: prepareImageForRead,
  read: readWrappedImageWithRetry,
  loadBotCheck: loadAltcha,
};

export interface ReadRunOptions {
  images: readonly ReadRunImage[];
  cache: ReadCache;
  /** Okumayı durdurur; ölümcül hata da bunu iptal eder (uçuştaki okumalar durur). */
  controller: AbortController;
  /** Bu okuma hâlâ en son okuma mı? (Yenisi başladıysa sonuçlar yazılmaz.) */
  isLatestRun: () => boolean;
  onStatuses: (statuses: ReadonlyMap<string, SelectedImageStatus>) => void;
  onProgress: (finished: number, total: number) => void;
  deps?: ReadRunDeps;
}

export type ReadRunOutcome =
  /** İptal edildi ya da yeni okuma başladı; sonuç yazılmaz. */
  | { kind: "stopped" }
  /** Seçilen görsellerin hepsi HEIC. */
  | { kind: "heic_only" }
  /** Okuma hizmeti, sınır ya da istek kapısı hatası (denemeler bitti); okuma durdu. */
  | { kind: "fatal"; error: ActionError<ImageReadErrorCode> }
  /** Hiçbir görselde değer okunmadı; bu okumanın görselleri önbellekten atıldı. */
  | { kind: "nothing_read" }
  /**
   * Görseller değer okudu ama birleştirmede çelişip hepsi boşaldı. Sayfalar
   * okunabilirdir ve önbellekte kalır: yanlış görsel kaldırılınca yeniden okuma bu
   * sayfaları yeniden göndermez (önbellekte olmayan boş görsel yine gönderilir).
   */
  | { kind: "conflict"; message: string }
  | { kind: "review"; draft: OcrDraft; conflicts: ReadConflicts; unreadableNotices: string[] };

/**
 * Seçilen görselleri okutur ve birleştirir: HEIC ayıklanır, her görsel tarayıcıda
 * küçültülüp JPEG'e çevrilir (EXIF atılır), en fazla `READ_CONCURRENCY` görsel aynı
 * anda okunur. Önbellekte sayfası olan görsel yeniden gönderilmez; yalnız değer taşıyan
 * Wrapped sayfası önbelleğe girer (bkz. `read-cache.ts`). Tek görselin geçersiz olması
 * yalnız o görseli "okunamadı" yapar; denemeler bittikten sonraki okuma hizmeti, sınır
 * ya da istek kapısı hatası tüm okumayı durdurur.
 */
export async function runImageRead({
  images,
  cache,
  controller,
  isLatestRun,
  onStatuses,
  onProgress,
  deps = BROWSER_READ_RUN_DEPS,
}: ReadRunOptions): Promise<ReadRunOutcome> {
  const isCurrent = () => !controller.signal.aborted && isLatestRun();
  const setStatus = (id: string, status: SelectedImageStatus) => onStatuses(new Map([[id, status]]));

  const heicStatuses = new Map<string, SelectedImageStatus>();
  const heicNotices: string[] = [];
  const readableEntries: { item: ReadRunImage; displayIndex: number }[] = [];

  for (let i = 0; i < images.length; i += 1) {
    const item = images[i];
    const headerBytes = await deps.readHeader(item.file);
    if (!isCurrent()) return { kind: "stopped" };
    if (deps.isHeic(item.file, headerBytes)) {
      heicStatuses.set(item.id, "heic");
      heicNotices.push(`#${i + 1} (${item.file.name}) — HEIC biçimi desteklenmez`);
    } else {
      readableEntries.push({ item, displayIndex: i + 1 });
    }
  }

  if (heicStatuses.size > 0) onStatuses(heicStatuses);
  if (readableEntries.length === 0) return { kind: "heic_only" };

  // Okuma sürerken bot doğrulaması modülü de insin: 3. adım açıldığında çoğunlukla hazırdır.
  // Yalnız HEIC seçildiyse (okuma başlamaz) ya da okuma başlık denetiminde durduysa inmez.
  preload(deps.loadBotCheck);

  const total = readableEntries.length;
  onProgress(0, total);

  const pages: ReadPage[] = readableEntries.map(({ item }) => cache.get(item.id) ?? EMPTY_READ_PAGE);
  const pending = readableEntries.flatMap((entry, index) => (cache.has(entry.item.id) ? [] : [index]));
  const invalidIndices = new Set<number>();
  let fatal: ActionError<ImageReadErrorCode> | null = null;
  let finished = total - pending.length;
  let nextPending = 0;

  // Önbellekteki görseller beklemeden biter; önbellekte yalnız okunabilir sayfa vardır.
  if (finished > 0) {
    const cached = new Map<string, SelectedImageStatus>();
    for (const { item } of readableEntries) {
      if (cache.has(item.id)) cached.set(item.id, "done");
    }
    onStatuses(cached);
    onProgress(finished, total);
  }

  const finishOne = () => {
    finished += 1;
    if (isCurrent()) onProgress(finished, total);
  };

  const worker = async () => {
    while (fatal === null && nextPending < pending.length) {
      const index = pending[nextPending];
      nextPending += 1;
      const entry = readableEntries[index];
      if (!isCurrent()) return;
      setStatus(entry.item.id, "reading");

      let prepared: Blob;
      try {
        prepared = await deps.prepare(entry.item.file);
      } catch {
        // Tarayıcı görseli çözemedi ya da sınıra sığdıramadı: yalnız bu görsel okunamadı.
        if (!isCurrent()) return;
        invalidIndices.add(index);
        setStatus(entry.item.id, "unreadable");
        finishOne();
        continue;
      }
      if (!isCurrent() || fatal !== null) return;

      let result: ImageReadResult;
      try {
        result = await deps.read(prepared, controller.signal);
      } catch {
        // Yalnızca iptal fırlatır (öğrenci iptal etti ya da başka görselin hatası durdurdu).
        return;
      }
      if (!isCurrent()) return;

      if (result.ok) {
        pages[index] = result.data.page;
        cacheReadPage(cache, entry.item.id, result.data.page);
        setStatus(entry.item.id, isReadablePage(result.data.page) ? "done" : "unreadable");
      } else if (result.error.code === "invalid_image") {
        invalidIndices.add(index);
        setStatus(entry.item.id, "unreadable");
      } else {
        fatal ??= result.error;
        // Uçuştaki diğer okumalar da durur; sonuçları kullanılmaz.
        controller.abort();
        return;
      }
      finishOne();
    }
  };

  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, pending.length) }, () => worker()));
  if (!isLatestRun()) return { kind: "stopped" };
  if (fatal !== null) return { kind: "fatal", error: fatal };
  if (controller.signal.aborted) return { kind: "stopped" };

  const draft = mergeReadPages(pages);
  const runIds = readableEntries.map(({ item }) => item.id);

  // Kart tanınsa da (ör. bulanık görsel) hiçbir değer kalmadıysa 3. adım açılmaz.
  if (!hasAnyReadValue(draft)) {
    const conflicts = detectReadConflicts(pages, readableEntries.map((entry) => entry.displayIndex));
    // Değerler okundu ama görseller çelişti: sayfalar önbellekte kalır, öğrenci yanlış
    // görseli kaldırıp yeniden okutur ("Tekrar dene" aynı sayfaları yeniden birleştirirdi).
    if (hasReadConflict(conflicts)) return { kind: "conflict", message: readConflictStopMessage(conflicts) };
    // Gerçekten hiçbir değer yok: "Tekrar dene" bu görsellerin hepsini yeniden okutur.
    evictReadRun(cache, runIds);
    return { kind: "nothing_read" };
  }

  const unreadableNotices: string[] = [...heicNotices];
  readableEntries.forEach((entry, index) => {
    if (invalidIndices.has(index)) {
      unreadableNotices.push(`#${entry.displayIndex} (${entry.item.file.name}) — görsel okunamadı`);
    } else if (draft.unreadableImages.includes(index)) {
      unreadableNotices.push(`#${entry.displayIndex} (${entry.item.file.name}) — Wrapped / Recap / Replay kartı algılanamadı`);
    }
  });

  return {
    kind: "review",
    draft,
    conflicts: detectReadConflicts(pages, readableEntries.map((entry) => entry.displayIndex)),
    unreadableNotices,
  };
}

/**
 * İptalde ya da ölümcül hatada yarım kalan okumaların rozeti "Okunuyor…"da kalmaz:
 * `reading` olan görseller `pending`e döner, diğerleri aynen kalır.
 */
export function resetReadingImages<T extends { status: SelectedImageStatus }>(items: readonly T[]): T[] {
  return items.map((item) => (item.status === "reading" ? { ...item, status: "pending" } : item));
}

/**
 * Süren okumayı durdurur (iptal, "← Geri", yeni okuma): denetimi iptal edip bırakır,
 * yarım kalan rozetleri `resetBadges` ile "Bekliyor"a döndürür (bkz. `resetReadingImages`).
 * Süren okuma yoksa hiçbir şey yapmaz; rozetler bir önceki okumanın sonucunda kalır.
 */
export function abortReadRun(run: { current: AbortController | null }, resetBadges: () => void): void {
  const controller = run.current;
  if (controller === null) return;
  controller.abort();
  run.current = null;
  resetBadges();
}

export const NOTHING_READ_ERROR =
  "Seçilen görsellerde Wrapped / Recap / Replay kartı okunamadı. Daha net bir ekran görüntüsü seçip tekrar dene.";

/**
 * 3. adımı açmayan okuma sonucunun 2. adım hatası. `nothing_read`: görseller önbellekten
 * atıldı, "Tekrar dene" hepsini yeniden okutur. Çelişki: sayfalar önbellekte, yeniden
 * denemek aynı sonucu verir; "Tekrar dene" yoktur, öğrenci yanlış görseli kaldırır.
 */
export function readStopError(outcome: Extract<ReadRunOutcome, { kind: "nothing_read" | "conflict" }>): OcrStepError {
  return outcome.kind === "conflict"
    ? { code: READ_CONFLICT_ERROR_CODE, message: outcome.message, retryable: false }
    : { code: "nothing_read", message: NOTHING_READ_ERROR, retryable: true };
}
