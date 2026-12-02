export const SHARE_IMAGE_SIZE = { width: 1080, height: 1920 } as const;

export const SHARE_RENDER_TIMEOUT_MS = 15_000;
const FONT_READY_TIMEOUT_MS = 4_000;

export type ShareOutcome = "shared" | "downloaded" | "cancelled";

export class ShareRenderTimeoutError extends Error {
  constructor() {
    super("Görsel hazırlama zaman aşımına uğradı.");
    this.name = "ShareRenderTimeoutError";
  }
}

export class ShareActivationError extends Error {
  constructor() {
    super("Paylaşım için yeniden dokunmak gerekiyor.");
    this.name = "ShareActivationError";
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  signal?: AbortSignal,
  onTimeout?: () => void,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      finish(() => reject(new DOMException("Aborted", "AbortError")));
    };
    const timer = window.setTimeout(() => {
      finish(() => reject(new ShareRenderTimeoutError()));
      onTimeout?.();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}

function getErrorName(error: unknown): string | null {
  if (error instanceof Error) return error.name;
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name;
  }
  return null;
}

async function waitForFontsReady(signal: AbortSignal): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  try {
    await withTimeout(document.fonts.ready, FONT_READY_TIMEOUT_MS, signal);
  } catch (error) {
    if (getErrorName(error) === "AbortError") {
      throw error;
    }
  }
}

/**
 * Paylaşım kartını sınırlı bir süre içinde 1080×1920 PNG'ye çevirir.
 * Font, ağ veya `toBlob` adımları takılırsa `ShareRenderTimeoutError` fırlatır.
 */
export async function renderShareImage(
  node: HTMLElement,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Blob> {
  const timeoutMs = options.timeoutMs ?? SHARE_RENDER_TIMEOUT_MS;
  const controller = new AbortController();
  const externalSignal = options.signal;

  const forwardAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    externalSignal.addEventListener("abort", forwardAbort, { once: true });
  }

  const task = (async () => {
    const [{ getFontEmbedCSS, toBlob }] = await Promise.all([
      import("html-to-image"),
      waitForFontsReady(controller.signal),
    ]);

    if (controller.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const fetchRequestInit: RequestInit = { signal: controller.signal };
    const fontEmbedCSS = await getFontEmbedCSS(node, { fetchRequestInit });
    const renderOptions = {
      ...SHARE_IMAGE_SIZE,
      pixelRatio: 1,
      fetchRequestInit,
      fontEmbedCSS,
    };

    // İlk geçiş, bazı tarayıcılarda (özellikle Safari) font ve görsellerin
    // klonlanmış DOM'a tam yüklenmesini sağlar; asıl çıktı ikinci geçiştir.
    await toBlob(node, renderOptions);
    if (controller.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const blob = await toBlob(node, renderOptions);
    if (!blob || blob.size === 0) {
      throw new Error("Görsel oluşturulamadı.");
    }
    return blob;
  })();

  try {
    return await withTimeout(task, timeoutMs, externalSignal, () => {
      controller.abort(new ShareRenderTimeoutError());
    });
  } finally {
    externalSignal?.removeEventListener("abort", forwardAbort);
  }
}

function isMobileShareDevice(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  const coarsePointer =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  if (coarsePointer) return true;
  return (
    navigator.maxTouchPoints > 0 &&
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  );
}

export function canShareFile(file: File): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  );
}

export function shouldUseWebShare(file: File): boolean {
  return isMobileShareDevice() && canShareFile(file);
}

/**
 * Yalnızca dokunmatik/mobil Web Share ortamında ön-render yapılmalıdır;
 * masaüstü indirme akışı tıklama anında tetiklenir.
 */
export function canPreRenderWebShare(): boolean {
  if (!isMobileShareDevice() || typeof File === "undefined") {
    return false;
  }
  try {
    const probe = new File([new Uint8Array(1)], "esogu-wrapped.png", {
      type: "image/png",
    });
    return canShareFile(probe);
  } catch {
    return false;
  }
}

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Mobil dokunmatik cihazlarda Web Share API dosya paylaşımını açar;
 * masaüstünde (ve Web Share desteklemeyen ortamlarda) PNG'yi doğrudan indirir.
 */
export async function shareOrDownload(
  file: File,
  text: string,
): Promise<ShareOutcome> {
  if (!shouldUseWebShare(file)) {
    downloadFile(file);
    return "downloaded";
  }
  try {
    await navigator.share({ files: [file], text });
    return "shared";
  } catch (error) {
    const name = getErrorName(error);
    if (name === "AbortError") return "cancelled";
    if (name === "NotAllowedError") throw new ShareActivationError();
    downloadFile(file);
    return "downloaded";
  }
}
