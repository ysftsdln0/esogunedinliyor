import { MAX_READ_IMAGE_BYTES } from "@/lib/upload-contract";

/**
 * Görseli okumaya göndermeden önce tarayıcıda hazırlar: çözer, uzun kenarı en
 * fazla `MAX_READ_LONG_SIDE` olacak şekilde küçültür (asla büyütmez) ve JPEG
 * olarak yeniden kodlar. Yeniden kodlama dosya meta verisini (EXIF, konum) atar;
 * sunucuya yalnızca piksellerden üretilen yeni JPEG gider.
 *
 * Saf kısımlar (`computeReadDimensions`, `encodeWithinLimit`) birim testlenebilir;
 * tarayıcı API'leri yalnızca `prepareImageForRead` içinde kullanılır.
 */

/** Gönderilen görselin uzun kenarı (px); ekran görüntüsü metni bu boyda net kalır. */
export const MAX_READ_LONG_SIDE = 2000;
/** Denenen JPEG kaliteleri (sırayla). */
export const JPEG_QUALITY_STEPS = [0.9, 0.82, 0.74] as const;
/** Kalite basamakları yetmezse boyut bu oranla küçültülür. */
export const SHRINK_FACTOR = 0.85;
/** En fazla küçültme turu (her turda tüm kalite basamakları denenir). */
export const MAX_SHRINK_ROUNDS = 6;

export interface Dimensions {
  width: number;
  height: number;
}

/** Görsel okunamadığında (çözülemedi, boş ya da sınır içine sığmadı) fırlatılır. */
export class ImagePrepareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImagePrepareError";
  }
}

/** Uzun kenar `maxLongSide`'ı geçmeyecek orantılı boyut; küçük görsel büyütülmez. */
export function computeReadDimensions(width: number, height: number, maxLongSide = MAX_READ_LONG_SIDE): Dimensions {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const longSide = Math.max(width, height);
  const scale = longSide > maxLongSide ? maxLongSide / longSide : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Verilen boyut ve kalitede JPEG üretir. */
export type JpegEncoder = (dimensions: Dimensions, quality: number) => Promise<Blob>;

/**
 * Önce kalite basamakları, yetmezse boyut `SHRINK_FACTOR` ile küçültülerek en
 * fazla `MAX_SHRINK_ROUNDS` tur denenir; `maxBytes` altına inen ilk çıktı döner.
 */
export async function encodeWithinLimit(
  start: Dimensions,
  encode: JpegEncoder,
  maxBytes = MAX_READ_IMAGE_BYTES,
): Promise<Blob> {
  let dimensions = start;
  for (let round = 0; round <= MAX_SHRINK_ROUNDS; round += 1) {
    for (const quality of JPEG_QUALITY_STEPS) {
      const blob = await encode(dimensions, quality);
      if (blob.size > 0 && blob.size <= maxBytes) return blob;
    }
    const next = {
      width: Math.max(1, Math.round(dimensions.width * SHRINK_FACTOR)),
      height: Math.max(1, Math.round(dimensions.height * SHRINK_FACTOR)),
    };
    if (next.width === dimensions.width && next.height === dimensions.height) break;
    dimensions = next;
  }
  throw new ImagePrepareError("image_too_large");
}

const HEIC_MIME_TYPES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

const HEIC_BRANDS = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "mif1",
  "msf1",
  "heim",
  "heis",
  "hevm",
  "hevs",
]);

/**
 * Dosyanın MIME türü, uzantısı veya ISO BMFF `ftyp` başlığı üzerinden HEIC/HEIF
 * olup olmadığını kontrol eder. HEIC tarayıcıların çoğunda çözülemez.
 */
export function isUnsupportedHeicFile(
  file: Pick<File, "type" | "name">,
  headerBytes?: Uint8Array,
): boolean {
  const mime = file.type.trim().toLowerCase();
  if (HEIC_MIME_TYPES.has(mime)) return true;
  if (/\.(heic|heif)$/i.test(file.name.trim())) return true;
  if (headerBytes && headerBytes.length >= 12) {
    const boxType = String.fromCharCode(headerBytes[4], headerBytes[5], headerBytes[6], headerBytes[7]);
    if (boxType === "ftyp") {
      const brand = String.fromCharCode(headerBytes[8], headerBytes[9], headerBytes[10], headerBytes[11]).toLowerCase();
      if (HEIC_BRANDS.has(brand)) return true;
    }
  }
  return false;
}

/** Dosyanın ilk 12 baytı (HEIC başlık denetimi için); okunamazsa `undefined`. */
export async function readFileHeaderBytes(file: Blob): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await file.slice(0, 12).arrayBuffer());
  } catch {
    return undefined;
  }
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decodeImage(file: Blob): Promise<DecodedImage | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
      }
      bitmap.close();
    } catch {
      // Bazı tarayıcılar seçenekli createImageBitmap'i desteklemez; <img> ile denenir.
    }
  }
  if (typeof Image === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new ImagePrepareError("decode_failed"));
      element.src = objectUrl;
    });
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      URL.revokeObjectURL(objectUrl);
      return null;
    }
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(objectUrl) };
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
}

function canvasEncoder(source: CanvasImageSource): JpegEncoder {
  return async ({ width, height }, quality) => {
    if (typeof OffscreenCanvas === "function") {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (!context) throw new ImagePrepareError("canvas_unavailable");
      context.drawImage(source, 0, 0, width, height);
      return canvas.convertToBlob({ type: "image/jpeg", quality });
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new ImagePrepareError("canvas_unavailable");
    context.drawImage(source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new ImagePrepareError("encode_failed");
    return blob;
  };
}

/**
 * Görseli okunmak üzere JPEG'e çevirir (en fazla `MAX_READ_IMAGE_BYTES`).
 * Çözülemeyen ya da sınıra sığmayan görselde `ImagePrepareError` fırlatır.
 */
export async function prepareImageForRead(file: Blob): Promise<Blob> {
  const decoded = await decodeImage(file);
  if (!decoded) throw new ImagePrepareError("decode_failed");
  try {
    const start = computeReadDimensions(decoded.width, decoded.height);
    if (start.width <= 0 || start.height <= 0) throw new ImagePrepareError("decode_failed");
    return await encodeWithinLimit(start, canvasEncoder(decoded.source));
  } finally {
    decoded.release();
  }
}
