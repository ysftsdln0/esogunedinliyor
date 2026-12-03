import { OCR_LIMITS } from "./assets";
import type { RgbaImage } from "./line-image";

export interface ScaledDimensions {
  width: number;
  height: number;
}

export interface PrimaryPreprocessResult {
  data: Uint8ClampedArray;
  inverted: boolean;
  medianLuminance: number;
  /** `suppressLargeGraphicRegions` ile boyanan bölge sayısı (maske kapalıysa 0) */
  maskedRegions: number;
}

export interface PreprocessVariantOptions {
  /** Büyük grafik bölgelerini (kapak, şerit) arka plan tonuyla boya; varsayılan `true` */
  suppressGraphics?: boolean;
}

/**
 * İkinci OCR geçişinin ön işleme biçimi. Görsel başına en fazla iki Tesseract geçişi koşar;
 * birinci geçiş her zaman maskeli gri geçiştir.
 */
export type SecondPassVariant = "accent-masked" | "accent-unmasked" | "primary-unmasked";

export interface PreprocessedImage {
  width: number;
  height: number;
  primary: Blob;
  hasChromaticContent: boolean;
  /** Birinci geçişte maskelenen bölge sayısı */
  primaryMaskedRegions: number;
  /** İkinci geçiş yapılabilecekse biçimi; yoksa `null` */
  secondPassVariant: SecondPassVariant | null;
  createSecondary: () => Promise<Blob>;
  /** Ölçeklenmiş orijinal RGBA (alan kırpmaları buradan okunur; ön işlemden geçmez) */
  original: RgbaImage;
}

/**
 * İkinci geçişin biçimini seçer. Maskeleme hiçbir zaman tek geçiş olmamalı: birinci geçiş bir
 * bölgeyi boyadıysa (büyük kalın rakamlar, düz renkli panel üstündeki yazı da silinmiş olabilir)
 * ikinci geçiş maskesiz koşar. Renkli görselde renk vurgusu, gri görselde maskesiz gri geçiş
 * kullanılır. Gri ve maskelenmemiş görselde ikinci geçiş birinciyle aynı olacağından koşmaz.
 */
export function selectSecondPassVariant(
  hasChromatic: boolean,
  primaryMaskedRegions: number,
): SecondPassVariant | null {
  if (hasChromatic) {
    return primaryMaskedRegions > 0 ? "accent-unmasked" : "accent-masked";
  }
  return primaryMaskedRegions > 0 ? "primary-unmasked" : null;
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
 * Dosyanın MIME türü, uzantısı veya ISO BMFF `ftyp` başlığı üzerinden
 * HEIC/HEIF olup olmadığını kontrol eder.
 */
export function isUnsupportedHeicFile(
  file: Pick<File, "type" | "name">,
  headerBytes?: Uint8Array,
): boolean {
  const mime = file.type.trim().toLowerCase();
  if (HEIC_MIME_TYPES.has(mime)) {
    return true;
  }
  if (/\.(heic|heif)$/i.test(file.name.trim())) {
    return true;
  }
  if (headerBytes && headerBytes.length >= 12) {
    const boxType = String.fromCharCode(
      headerBytes[4],
      headerBytes[5],
      headerBytes[6],
      headerBytes[7],
    );
    if (boxType === "ftyp") {
      const brand = String.fromCharCode(
        headerBytes[8],
        headerBytes[9],
        headerBytes[10],
        headerBytes[11],
      ).toLowerCase();
      if (HEIC_BRANDS.has(brand)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Genişliği en fazla `maxWidth` (varsayılan 1600 px) olacak şekilde orantılı boyut hesaplar.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxWidth: number = OCR_LIMITS.maxImageWidth,
): ScaledDimensions {
  if (width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  if (width <= maxWidth) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxWidth / width;
  return {
    width: Math.round(maxWidth),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function clampByte(value: number): number {
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

function percentileFromHistogram(
  histogram: Uint32Array,
  total: number,
  fraction: number,
): number {
  const target = Math.max(1, Math.floor(total * fraction));
  let acc = 0;
  for (let i = 0; i < 256; i += 1) {
    acc += histogram[i];
    if (acc >= target) {
      return i;
    }
  }
  return 255;
}

function stretchGrayscaleBuffer(gray: Uint8Array, histogram: Uint32Array): Uint8ClampedArray {
  const pixelCount = gray.length;
  const pLow = percentileFromHistogram(histogram, pixelCount, 0.02);
  const pHigh = percentileFromHistogram(histogram, pixelCount, 0.98);
  const range = pHigh - pLow;
  const out = new Uint8ClampedArray(pixelCount * 4);

  if (range < 16) {
    for (let i = 0; i < pixelCount; i += 1) {
      const v = gray[i];
      const offset = i * 4;
      out[offset] = v;
      out[offset + 1] = v;
      out[offset + 2] = v;
      out[offset + 3] = 255;
    }
    return out;
  }

  const invRange = 255 / range;
  for (let i = 0; i < pixelCount; i += 1) {
    const stretched = clampByte((gray[i] - pLow) * invRange);
    const offset = i * 4;
    out[offset] = stretched;
    out[offset + 1] = stretched;
    out[offset + 2] = stretched;
    out[offset + 3] = 255;
  }
  return out;
}

const GRAPHIC_INK_DELTA = 64;
const GRAPHIC_DENSE_CELL_RATIO = 0.9;
const GRAPHIC_MIN_SIDE_FRACTION = 0.085;
const GRAPHIC_MIN_FILL_RATIO = 0.4;
const GRAPHIC_MAX_RING_SOFTNESS = 30;

interface CellGrid {
  cell: number;
  cols: number;
  rows: number;
}

function forEachCellPixel(
  grid: CellGrid,
  width: number,
  height: number,
  cellIdx: number,
  visit: (offset: number) => void,
): void {
  const cx = cellIdx % grid.cols;
  const cy = (cellIdx - cx) / grid.cols;
  const x0 = cx * grid.cell;
  const y0 = cy * grid.cell;
  const x1 = Math.min(width, x0 + grid.cell);
  const y1 = Math.min(height, y0 + grid.cell);
  for (let y = y0; y < y1; y += 1) {
    let offset = (y * width + x0) * 4;
    for (let x = x0; x < x1; x += 1) {
      visit(offset);
      offset += 4;
    }
  }
}

function cellNeighbours(idx: number, grid: CellGrid): number[] {
  const cx = idx % grid.cols;
  const cy = (idx - cx) / grid.cols;
  const result: number[] = [];
  if (cx > 0) result.push(idx - 1);
  if (cx < grid.cols - 1) result.push(idx + 1);
  if (cy > 0) result.push(idx - grid.cols);
  if (cy < grid.rows - 1) result.push(idx + grid.cols);
  return result;
}

/**
 * Ön işlenmiş gri tonlu RGBA tamponunda (R=G=B) albüm kapağı, sanatçı kartı şeridi gibi
 * büyük, yoğun ve keskin kenarlı "metin olmayan" bölgeleri arka plan tonuyla boyar.
 *
 * - Görsel `cell×cell` hücrelere bölünür; piksellerinin ≥ %90'ı arka plandan belirgin farklı olan
 *   hücreler "yoğun" sayılır.
 * - Yoğun hücrelerin bağlı bileşenlerinden iki kenarı da görsel genişliğinin ≥ %8,5'i olan ve
 *   kutusunu ≥ %40 dolduranlar aday olur. Metin vuruşları ince olduğundan böyle bileşen oluşturmaz.
 * - Adayın çevresindeki hücrelerde "mürekkep olmayan" piksellerin arka plandan ortalama farkı
 *   (yumuşaklık) ≤ 30 olmalıdır: kapaklar keskin kenarlıdır, renk geçişli arka plan lekeleri ve
 *   fotoğraf kenarları yumuşaktır ve silinmez (yakınındaki başlık metni korunur).
 * - Bileşen kutu olarak değil, her hücre satırındaki en sol–en sağ yoğun hücre aralığı olarak
 *   boyanır; bir hücrelik çevrede yalnız mürekkep pikselleri silinir (kapak kenarı kırıntıları).
 *
 * Böylece Tesseract'ın satır bulma adımı kapakların yanındaki sıra numaralarını yanlış satırlara
 * bağlamaz. Girdi tamponunu yerinde değiştirir ve silinen bölge sayısını döner.
 */
export function suppressLargeGraphicRegions(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  const pixelCount = width * height;
  if (pixelCount === 0 || rgba.length < pixelCount * 4) {
    return 0;
  }

  const histogram = new Uint32Array(256);
  for (let i = 0; i < pixelCount; i += 1) {
    histogram[rgba[i * 4]] += 1;
  }
  const background = percentileFromHistogram(histogram, pixelCount, 0.5);
  const isInk = (offset: number): boolean =>
    Math.abs(rgba[offset] - background) > GRAPHIC_INK_DELTA;

  const cell = Math.max(4, Math.round(width / 135));
  const grid: CellGrid = { cell, cols: Math.ceil(width / cell), rows: Math.ceil(height / cell) };
  const cellCount = grid.cols * grid.rows;
  const dense = new Uint8Array(cellCount);

  for (let idx = 0; idx < cellCount; idx += 1) {
    let ink = 0;
    let area = 0;
    forEachCellPixel(grid, width, height, idx, (offset) => {
      area += 1;
      if (isInk(offset)) ink += 1;
    });
    if (area > 0 && ink / area >= GRAPHIC_DENSE_CELL_RATIO) {
      dense[idx] = 1;
    }
  }

  const minSideCells = Math.max(3, Math.ceil((width * GRAPHIC_MIN_SIDE_FRACTION) / cell));
  const visited = new Uint8Array(cellCount);
  const regions: number[][] = [];

  for (let start = 0; start < cellCount; start += 1) {
    if (dense[start] === 0 || visited[start] === 1) continue;

    visited[start] = 1;
    const stack: number[] = [start];
    const component: number[] = [];
    while (stack.length > 0) {
      const idx = stack.pop() ?? 0;
      component.push(idx);
      for (const n of cellNeighbours(idx, grid)) {
        if (dense[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          stack.push(n);
        }
      }
    }

    // Büyük bileşenlerde yayma (`Math.max(...xs)`) çağrı yığını sınırını aşabilir; düz döngü
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const idx of component) {
      const cx = idx % grid.cols;
      const cy = (idx - cx) / grid.cols;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
    }
    const boxW = maxX - minX + 1;
    const boxH = maxY - minY + 1;
    if (boxW < minSideCells || boxH < minSideCells) continue;
    if (component.length / (boxW * boxH) < GRAPHIC_MIN_FILL_RATIO) continue;

    const members = new Set(component);
    const ring = new Set<number>();
    for (const idx of component) {
      for (const n of cellNeighbours(idx, grid)) {
        if (!members.has(n)) ring.add(n);
      }
    }
    let softSum = 0;
    let softCount = 0;
    for (const idx of ring) {
      forEachCellPixel(grid, width, height, idx, (offset) => {
        if (!isInk(offset)) {
          softSum += Math.abs(rgba[offset] - background);
          softCount += 1;
        }
      });
    }
    const softness = softCount > 0 ? softSum / softCount : 0;
    if (softness > GRAPHIC_MAX_RING_SOFTNESS) continue;

    regions.push(component);
  }

  for (const component of regions) {
    const spans = new Map<number, { min: number; max: number }>();
    for (const idx of component) {
      const cx = idx % grid.cols;
      const cy = (idx - cx) / grid.cols;
      const span = spans.get(cy);
      if (span) {
        span.min = Math.min(span.min, cx);
        span.max = Math.max(span.max, cx);
      } else {
        spans.set(cy, { min: cx, max: cx });
      }
    }

    const filled = new Set<number>();
    for (const [cy, span] of spans) {
      for (let cx = span.min; cx <= span.max; cx += 1) {
        filled.add(cy * grid.cols + cx);
      }
    }

    const halo = new Set<number>();
    for (const [cy, span] of spans) {
      for (let ry = Math.max(0, cy - 1); ry <= Math.min(grid.rows - 1, cy + 1); ry += 1) {
        for (let cx = Math.max(0, span.min - 1); cx <= Math.min(grid.cols - 1, span.max + 1); cx += 1) {
          const idx = ry * grid.cols + cx;
          if (!filled.has(idx)) halo.add(idx);
        }
      }
    }

    const paint = (offset: number): void => {
      rgba[offset] = background;
      rgba[offset + 1] = background;
      rgba[offset + 2] = background;
    };
    for (const idx of filled) {
      forEachCellPixel(grid, width, height, idx, paint);
    }
    for (const idx of halo) {
      forEachCellPixel(grid, width, height, idx, (offset) => {
        if (isInk(offset)) paint(offset);
      });
    }
  }

  return regions.length;
}

/**
 * Görselde belirgin renkli bölgeler olup olmadığını örnekleyerek kontrol eder.
 * Siyah-beyaz görsellerde ikinci renk geçişini atlamak için kullanılır.
 */
export function hasChromaticContent(rgba: Uint8ClampedArray): boolean {
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount === 0) return false;
  const stride = Math.max(1, Math.floor(pixelCount / 4096));
  let sampled = 0;
  let chromatic = 0;
  for (let i = 0; i < pixelCount; i += stride) {
    const offset = i * 4;
    const r = rgba[offset];
    const g = rgba[offset + 1];
    const b = rgba[offset + 2];
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    sampled += 1;
    if (spread >= 36) {
      chromatic += 1;
    }
  }
  return sampled > 0 && chromatic / sampled >= 0.05;
}

/**
 * Birinci geçiş (saf piksel işleme):
 * 1) BT.601 gri tonlama
 * 2) Medyan parlaklık < 128 ise koyu zemini otomatik ters çevirme
 * 3) %2–%98 yüzdelik dilim doğrusal kontrast germe
 */
export function preprocessRgbaPrimary(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: PreprocessVariantOptions = {},
): PrimaryPreprocessResult {
  const pixelCount = width * height;
  const gray = new Uint8Array(pixelCount);
  const histogram = new Uint32Array(256);

  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4;
    const lum = Math.round(
      0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2],
    );
    gray[i] = lum;
    histogram[lum] += 1;
  }

  const medianLuminance = percentileFromHistogram(histogram, pixelCount, 0.5);
  const inverted = medianLuminance < 128;

  let finalHistogram = histogram;
  if (inverted) {
    finalHistogram = new Uint32Array(256);
    for (let i = 0; i < pixelCount; i += 1) {
      const inv = 255 - gray[i];
      gray[i] = inv;
      finalHistogram[inv] += 1;
    }
  }

  const data = stretchGrayscaleBuffer(gray, finalHistogram);
  const maskedRegions =
    options.suppressGraphics === false ? 0 : suppressLargeGraphicRegions(data, width, height);
  return { data, inverted, medianLuminance, maskedRegions };
}

/**
 * İkinci geçiş (renkli Wrapped kart bölgeleri için):
 * Baskın arka plan rengini nicemlenmiş RGB histogramından tahmin eder ve her pikselin
 * arka plan rengine Öklid uzaklığını tersleyip kontrast germe uygular. Böylece eş-parlaklıklı
 * renkli metinler (ör. mor/pembe zemin üstünde neon yeşil) koyu metin / beyaz zemine dönüşür.
 */
export function preprocessRgbaColorAccent(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: PreprocessVariantOptions = {},
): Uint8ClampedArray {
  const pixelCount = width * height;
  if (pixelCount === 0) {
    return new Uint8ClampedArray(0);
  }

  // 16x16x16 = 4096 renk kovası ile baskın arka plan rengini bul
  const bucketCounts = new Uint32Array(4096);
  const bucketSumR = new Float64Array(4096);
  const bucketSumG = new Float64Array(4096);
  const bucketSumB = new Float64Array(4096);

  const stride = Math.max(1, Math.floor(pixelCount / 16_384));
  let bestBucket = 0;
  let bestCount = 0;

  for (let i = 0; i < pixelCount; i += stride) {
    const offset = i * 4;
    const r = rgba[offset];
    const g = rgba[offset + 1];
    const b = rgba[offset + 2];
    const idx = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const nextCount = bucketCounts[idx] + 1;
    bucketCounts[idx] = nextCount;
    bucketSumR[idx] += r;
    bucketSumG[idx] += g;
    bucketSumB[idx] += b;
    if (nextCount > bestCount) {
      bestCount = nextCount;
      bestBucket = idx;
    }
  }

  const bgR = bestCount > 0 ? bucketSumR[bestBucket] / bestCount : 0;
  const bgG = bestCount > 0 ? bucketSumG[bestBucket] / bestCount : 0;
  const bgB = bestCount > 0 ? bucketSumB[bestBucket] / bestCount : 0;

  const maxDist = Math.sqrt(3 * 255 * 255);
  const gray = new Uint8Array(pixelCount);
  const histogram = new Uint32Array(256);

  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4;
    const dr = rgba[offset] - bgR;
    const dg = rgba[offset + 1] - bgG;
    const db = rgba[offset + 2] - bgB;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    // Arka plan → 255 (beyaz), yüksek renk kontrastlı metin → 0 (siyah)
    const v = clampByte(255 - (dist / maxDist) * 255);
    gray[i] = v;
    histogram[v] += 1;
  }

  const data = stretchGrayscaleBuffer(gray, histogram);
  if (options.suppressGraphics !== false) {
    suppressLargeGraphicRegions(data, width, height);
  }
  return data;
}

interface DecodedSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageLocally(file: File): Promise<DecodedSource | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      if (bitmap.width <= 0 || bitmap.height <= 0) {
        bitmap.close();
        return null;
      }
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Bazı tarayıcılar createImageBitmap yerine HTMLImageElement ile çözebilir.
    }
  }

  if (typeof Image === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return null;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = objectUrl;
    });
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      URL.revokeObjectURL(objectUrl);
      return null;
    }
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
}

async function rgbaToPngBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Blob> {
  const copy = new Uint8ClampedArray(rgba);
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2D canvas bağlamı oluşturulamadı.");
    }
    const imageData = ctx.createImageData(width, height);
    imageData.data.set(copy);
    ctx.putImageData(imageData, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), "image/png");
    });
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) {
      throw new Error("Ön işlenmiş görsel oluşturulamadı.");
    }
    return blob;
  }

  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("OffscreenCanvas 2D bağlamı oluşturulamadı.");
    }
    const imageData = ctx.createImageData(width, height);
    imageData.data.set(copy);
    ctx.putImageData(imageData, 0, 0);
    return canvas.convertToBlob({ type: "image/png" });
  }

  throw new Error("Tarayıcı canvas desteği bulunamadı.");
}

function drawToRgba(
  source: CanvasImageSource,
  targetWidth: number,
  targetHeight: number,
): Uint8ClampedArray | null {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      return null;
    }
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
    const data = ctx.getImageData(0, 0, targetWidth, targetHeight).data;
    canvas.width = 0;
    canvas.height = 0;
    return data;
  }

  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return null;
    }
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
    return ctx.getImageData(0, 0, targetWidth, targetHeight).data;
  }

  return null;
}

/**
 * Bir görsel dosyasını tamamen tarayıcı içinde (sıfır ağ isteği) okur,
 * boyutlandırır ve OCR için ön işlenmiş PNG blob'ları üretir.
 * HEIC veya bozuk görsellerde `null` döner.
 */
export async function preprocessImageFile(file: File): Promise<PreprocessedImage | null> {
  if (file.size <= 0) {
    return null;
  }

  let headerBytes: Uint8Array | undefined;
  try {
    const headerSlice = await file.slice(0, 16).arrayBuffer();
    headerBytes = new Uint8Array(headerSlice);
  } catch {
    return null;
  }

  if (isUnsupportedHeicFile(file, headerBytes)) {
    return null;
  }

  const decoded = await decodeImageLocally(file);
  if (!decoded) {
    return null;
  }

  try {
    const dims = computeScaledDimensions(decoded.width, decoded.height, OCR_LIMITS.maxImageWidth);
    if (dims.width <= 0 || dims.height <= 0) {
      return null;
    }
    const originalRgba = drawToRgba(decoded.source, dims.width, dims.height);
    if (!originalRgba) {
      return null;
    }

    const chromatic = hasChromaticContent(originalRgba);
    const primaryResult = preprocessRgbaPrimary(originalRgba, dims.width, dims.height);
    const primaryBlob = await rgbaToPngBlob(primaryResult.data, dims.width, dims.height);
    const secondPassVariant = selectSecondPassVariant(chromatic, primaryResult.maskedRegions);

    let secondaryCache: Blob | null = null;
    const createSecondary = async (): Promise<Blob> => {
      if (secondaryCache) {
        return secondaryCache;
      }
      const secondaryRgba =
        secondPassVariant === "primary-unmasked"
          ? preprocessRgbaPrimary(originalRgba, dims.width, dims.height, { suppressGraphics: false })
              .data
          : preprocessRgbaColorAccent(originalRgba, dims.width, dims.height, {
              suppressGraphics: secondPassVariant !== "accent-unmasked",
            });
      secondaryCache = await rgbaToPngBlob(secondaryRgba, dims.width, dims.height);
      return secondaryCache;
    };

    return {
      width: dims.width,
      height: dims.height,
      primary: primaryBlob,
      hasChromaticContent: chromatic,
      primaryMaskedRegions: primaryResult.maskedRegions,
      secondPassVariant,
      createSecondary,
      original: { width: dims.width, height: dims.height, data: originalRgba },
    };
  } catch {
    return null;
  } finally {
    decoded.cleanup();
  }
}
