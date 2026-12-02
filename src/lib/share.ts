export const SHARE_IMAGE_SIZE = { width: 1080, height: 1920 } as const;

export type ShareOutcome = "shared" | "downloaded" | "cancelled";

/** Paylaşım kartını 1080×1920 PNG'ye çevirir. */
export async function renderShareImage(node: HTMLElement): Promise<Blob> {
  const [{ getFontEmbedCSS, toBlob }] = await Promise.all([
    import("html-to-image"),
    document.fonts.ready,
  ]);

  const options = {
    ...SHARE_IMAGE_SIZE,
    pixelRatio: 1,
    // Kapaklar aynı origin'den, değişmez (`immutable`) yanıtlarla gelir; önbellek kırmaya gerek yok.
    fontEmbedCSS: await getFontEmbedCSS(node),
  };

  // İlk geçiş, bazı tarayıcılarda (özellikle Safari) font ve görsellerin
  // klonlanmış DOM'a tam yüklenmesini sağlar; asıl çıktı ikinci geçiştir.
  await toBlob(node, options);
  const blob = await toBlob(node, options);
  if (!blob) {
    throw new Error("Görsel oluşturulamadı.");
  }
  return blob;
}

export function canShareFile(file: File): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  );
}

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export class ShareActivationError extends Error {
  constructor() {
    super("Paylaşım için yeniden dokunmak gerekiyor.");
    this.name = "ShareActivationError";
  }
}

/**
 * Web Share API dosya paylaşımını destekliyorsa paylaşım sayfasını açar,
 * desteklemiyorsa PNG'yi indirir.
 *
 * Görsel üretimi uzun sürünce tarayıcı kullanıcı etkileşimini "unutabilir";
 * bu durumda `ShareActivationError` fırlatılır ve arayüz ikinci bir dokunuş ister.
 */
export async function shareOrDownload(
  file: File,
  text: string,
): Promise<ShareOutcome> {
  if (!canShareFile(file)) {
    downloadFile(file);
    return "downloaded";
  }
  try {
    await navigator.share({ files: [file], text });
    return "shared";
  } catch (error) {
    if (error instanceof DOMException) {
      if (error.name === "AbortError") return "cancelled";
      if (error.name === "NotAllowedError") throw new ShareActivationError();
    }
    throw error;
  }
}
