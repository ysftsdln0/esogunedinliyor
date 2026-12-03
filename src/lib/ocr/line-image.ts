import type { OcrBbox } from "./types";

/**
 * Satır (alan) yeniden okuma için saf piksel işlemleri. Tarayıcıda ve Node testlerinde aynı kod
 * çalışır: canvas, sharp veya başka bir görüntü kütüphanesi kullanılmaz.
 */

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface GrayImage {
  width: number;
  height: number;
  /** 0 = mürekkep (koyu), 255 = arka plan (beyaz) */
  data: Uint8Array;
}

/** Bağlı bileşenin kutusu (kırpma çerçevesinde, x1/y1 hariç) ve piksel sayısı */
export interface InkComponent {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
  /**
   * Dar bileşenin üst kısmında ince bir boğaz satırı (ör. i/İ noktası kenar yumuşatmasıyla gövdeye
   * bağlanmış) varsa boğazın y'si; yoksa `null`. Gövde tepesi = boğazın altı.
   */
  neckY: number | null;
}

/**
 * Bir alan kırpmasının piksel kanıtı. Piksel içermez: yalnız ikili mürekkep bileşenlerinin
 * kutuları. Boşluk ve nokta (ı/i, I/İ) kararları yalnız buradan çıkarılır; böylece CI'da kayıtlı
 * kanıtla aynı karar yeniden üretilebilir.
 */
export interface LineEvidence {
  width: number;
  height: number;
  /** Sayfa geçişinin satır kutusu (kırpma çerçevesinde) */
  lineBox: OcrBbox;
  components: InkComponent[];
  /**
   * Kırpmanın sağına/soluna taşan yoklama bölgesinin mürekkep bileşenleri (kırpma çerçevesinde; x
   * negatif olabilir). Kırpmanın dışında kalan bir kelimeyi (sayfa geçişinin düşürdüğü) görmek için
   * kullanılır. Yoksa metnin tamamının kırpmada olduğu doğrulanamaz.
   */
  context?: InkContext;
}

/** Yoklama bölgesi: yatay aralık (kırpma çerçevesinde) ve bileşenleri */
export interface InkContext {
  x0: number;
  x1: number;
  components: InkComponent[];
  /**
   * Bölgenin kenarı KANITLI bir sınırla (`hard`: aynı satırın sıra rakamı, yan sütunun aynı satırdaki
   * ilk glifi) mı kesildi? Kanıtlı sınırda metin bitmek zorundadır; açık kenarda (görsel kenarı,
   * yoklama genişliği) metin bölgenin dışına sürebilir. Eski kayıtlarda yoktur: açık kenar sayılır.
   */
  bounded?: { left: boolean; right: boolean };
  /**
   * TAHMİNİ (`soft`) sınırların konumu (kırpma çerçevesinde). Yoklama bu sınırların ötesine açık kenar
   * olarak en az bir zincir aralığı uzanır; değer zinciri sınırı geçiyorsa metin eksiktir (okuma ve
   * genişletme sınırı geçemez). Eski kayıtlarda yoktur.
   */
  soft?: { left: number | null; right: number | null };
}

/**
 * Sınırın türü:
 * - `hard`: aynı satırın sayfa geçişi glif kutularından çıkan kanıt (satırın kendi sıra rakamı, yan
 *   sütunun aynı satırdaki ilk glifi). Metin orada biter: yoklama sınırda durur, sınıra değen mürekkep
 *   metni eksik yapar.
 * - `soft`: satırlar arası tahmin (iki sütunlu kartta sütun kenarı, dakika/tür sütunu). Yalnız OKUNANI
 *   sınırlar (kırpma ve genişletme geçmez), YOKLANANI asla: yoklama sınırın ötesine açık kenar olarak
 *   uzanır.
 *
 * Değişmez: bir sütun sınırı okunanı sınırlayabilir, denetleneni asla. Tamlık yoklamasını yalnız satır
 * başına glif kanıtı bitirebilir.
 */
export type BoundKind = "hard" | "soft";

/**
 * Alanın yatay sınırları (kaynak görsel koordinatı): solda sıra sütununun sağ kenarı, iki sütunlu
 * kartta yan sütunun kenarı gibi. `null`: sınır yok (görsel kenarı); tür o zaman anlamsızdır.
 */
export interface HorizontalBounds {
  left: number | null;
  right: number | null;
  leftKind: BoundKind;
  rightKind: BoundKind;
}

/** Sınırsız alan */
export const NO_BOUNDS: HorizontalBounds = { left: null, right: null, leftKind: "soft", rightKind: "soft" };

export interface LineCrop {
  /** Kaynak görseldeki kırpma bölgesi (tam sayı, x1/y1 hariç) */
  region: OcrBbox;
  /** Sayfa geçişinin satır kutusu (kırpma çerçevesinde) */
  lineBox: OcrBbox;
  /** Arka plan uzaklığı gri görüntüsü (kaynak ölçeğinde; mürekkep koyu) */
  gray: GrayImage;
  /** Kaynak renkli kırpma (Paddle girdisi için) */
  rgb: RgbaImage;
  evidence: LineEvidence;
}

/** Kırpma payları: satır yüksekliğine oranla */
export const CROP_PAD_X_RATIO = 0.3;
export const CROP_PAD_Y_RATIO = 0.2;
/**
 * Yoklama bölgesi: satır kutusunun iki yanında satır yüksekliğine oranla (sınırlarla kırpılır). Bir
 * zincir aralığından (≈ büyük harf boyu) belirgin geniş olmalı: açık kenara bir zincir aralığından
 * yakın biten metin eksik sayılır.
 */
export const PROBE_X_RATIO = 1.5;

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

/**
 * Satır kutusunu (kaynak görsel koordinatı) payla genişletip kırpar (pay `bounds` sınırlarını, türü
 * ne olursa olsun, geçmez); arka plan, kırpmanın 2 px'lik
 * kenar halkasının medyan rengidir. Gri değer = arka plana RGB uzaklığı (normalize, ters çevrilmiş):
 * metin rengi ne olursa olsun mürekkep koyu, zemin beyaz olur.
 */
export function prepareLineCrop(
  image: RgbaImage,
  box: OcrBbox,
  bounds: HorizontalBounds | null = null,
): LineCrop | null {
  const lineH = Math.max(1, box.y1 - box.y0);
  const padX = Math.round(lineH * CROP_PAD_X_RATIO);
  const padY = Math.round(lineH * CROP_PAD_Y_RATIO);
  // Yatay pay bilinen sınırı (sıra sütunu) geçmez; kutunun kendisi kırpılmaz
  const L = clampInt(Math.max(box.x0 - padX, Math.min(box.x0, bounds?.left ?? 0)), 0, image.width);
  const T = clampInt(box.y0 - padY, 0, image.height);
  const R = clampInt(Math.min(box.x1 + padX, Math.max(box.x1, bounds?.right ?? image.width)), 0, image.width);
  const B = clampInt(box.y1 + padY, 0, image.height);
  const w = R - L;
  const h = B - T;
  if (w < 4 || h < 4) return null;

  const rgb = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const srcStart = ((y + T) * image.width + L) * 4;
    rgb.set(image.data.subarray(srcStart, srcStart + w * 4), y * w * 4);
  }

  const ringR: number[] = [];
  const ringG: number[] = [];
  const ringB: number[] = [];
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (y > 1 && y < h - 2 && x > 1 && x < w - 2) continue;
      const i = (y * w + x) * 4;
      ringR.push(rgb[i]);
      ringG.push(rgb[i + 1]);
      ringB.push(rgb[i + 2]);
    }
  }
  const bgR = median(ringR);
  const bgG = median(ringG);
  const bgB = median(ringB);

  const dist = new Float32Array(w * h);
  let maxD = 1;
  for (let k = 0; k < w * h; k += 1) {
    const i = k * 4;
    const d = Math.hypot(rgb[i] - bgR, rgb[i + 1] - bgG, rgb[i + 2] - bgB);
    dist[k] = d;
    if (d > maxD) maxD = d;
  }
  const gray = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k += 1) {
    gray[k] = 255 - Math.round((dist[k] / maxD) * 255);
  }

  // Piksel kanıtı için mürekkep ölçüsü: arka plandan metin rengine doğru izdüşüm. Arka plandan
  // uzak ama metin rengine zıt yöndeki pikseller (JPEG halesi, gölge) mürekkep sayılmaz.
  const order = Array.from(dist.keys()).sort((a, b) => dist[b] - dist[a]);
  const topCount = Math.max(1, Math.round(order.length * 0.05));
  const inkR: number[] = [];
  const inkG: number[] = [];
  const inkB: number[] = [];
  for (let k = 0; k < topCount; k += 1) {
    const i = order[k] * 4;
    inkR.push(rgb[i]);
    inkG.push(rgb[i + 1]);
    inkB.push(rgb[i + 2]);
  }
  const dirR = median(inkR) - bgR;
  const dirG = median(inkG) - bgG;
  const dirB = median(inkB) - bgB;
  const dirLen2 = Math.max(1, dirR * dirR + dirG * dirG + dirB * dirB);
  const inkAt = (r: number, g: number, b: number): number => {
    const proj = ((r - bgR) * dirR + (g - bgG) * dirG + (b - bgB) * dirB) / dirLen2;
    return proj <= 0 ? 0 : proj >= 1 ? 255 : Math.round(proj * 255);
  };
  const ink = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k += 1) {
    const i = k * 4;
    ink[k] = inkAt(rgb[i], rgb[i + 1], rgb[i + 2]);
  }

  const lineBox: OcrBbox = { x0: box.x0 - L, y0: box.y0 - T, x1: box.x1 - L, y1: box.y1 - T };

  // Yoklama bölgesi: aynı satır bandında, kutunun iki yanında satır yüksekliğinin PROBE_X_RATIO katı;
  // mürekkep ölçüsü kırpmanın zemin ve metin rengiyle aynıdır. Kanıtlı (`hard`) sınır yoklamayı
  // bitirir. Tahmini (`soft`) sınır yoklamayı BİTİRMEZ: bölge sınırın ötesine de PROBE_X_RATIO satır
  // yüksekliği (bir zincir aralığından geniş) uzanır, kenarı açık kenardır.
  const hardLeft = bounds !== null && bounds.left !== null && bounds.leftKind === "hard" ? bounds.left : null;
  const hardRight = bounds !== null && bounds.right !== null && bounds.rightKind === "hard" ? bounds.right : null;
  const softLeft = bounds !== null && bounds.left !== null && bounds.leftKind === "soft" ? bounds.left : null;
  const softRight = bounds !== null && bounds.right !== null && bounds.rightKind === "soft" ? bounds.right : null;
  const wantL = Math.min(box.x0, softLeft ?? box.x0) - lineH * PROBE_X_RATIO;
  const wantR = Math.max(box.x1, softRight ?? box.x1) + lineH * PROBE_X_RATIO;
  const probeL = clampInt(Math.max(hardLeft ?? 0, wantL), 0, image.width);
  const probeR = clampInt(Math.min(hardRight ?? image.width, wantR), 0, image.width);
  const bounded = {
    left: hardLeft !== null && hardLeft >= wantL,
    right: hardRight !== null && hardRight <= wantR,
  };
  const soft = {
    left: softLeft === null ? null : softLeft - L,
    right: softRight === null ? null : softRight - L,
  };
  let context: InkContext = { x0: 0, x1: 0, components: [] };
  if (probeR - probeL >= 1) {
    const pw = probeR - probeL;
    const probeInk = new Uint8Array(pw * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < pw; x += 1) {
        const i = ((y + T) * image.width + probeL + x) * 4;
        probeInk[y * pw + x] = inkAt(image.data[i], image.data[i + 1], image.data[i + 2]);
      }
    }
    const probeEvidence = computeLineEvidence({ width: pw, height: h, data: probeInk }, lineBox);
    const dx = probeL - L;
    context = {
      x0: dx,
      x1: dx + pw,
      components: probeEvidence.components.map((c) => ({ ...c, x0: c.x0 + dx, x1: c.x1 + dx })),
      bounded,
      ...(soft.left !== null || soft.right !== null ? { soft } : {}),
    };
  }
  const grayImage: GrayImage = { width: w, height: h, data: gray };
  return {
    region: { x0: L, y0: T, x1: R, y1: B },
    lineBox,
    gray: grayImage,
    rgb: { width: w, height: h, data: rgb },
    evidence: { ...computeLineEvidence({ width: w, height: h, data: ink }, lineBox), context },
  };
}

// ---------------------------------------------------------------------------
// Yeniden örnekleme: ayrık (separable) kübik çekirdek, küçültmede kenar yumuşatmalı (PIL BICUBIC gibi)
// ---------------------------------------------------------------------------

function cubicKernel(x: number): number {
  const a = -0.5;
  const t = Math.abs(x);
  if (t < 1) return ((a + 2) * t - (a + 3)) * t * t + 1;
  if (t < 2) return (((t - 5) * t + 8) * t - 4) * a;
  return 0;
}

interface ResampleTaps {
  start: Int32Array;
  count: Int32Array;
  weights: Float32Array;
  maxTaps: number;
}

function computeTaps(inSize: number, outSize: number): ResampleTaps {
  const scale = inSize / outSize;
  const filterScale = Math.max(1, scale);
  const support = 2 * filterScale;
  const maxTaps = Math.ceil(support) * 2 + 1;
  const start = new Int32Array(outSize);
  const count = new Int32Array(outSize);
  const weights = new Float32Array(outSize * maxTaps);
  for (let o = 0; o < outSize; o += 1) {
    const center = (o + 0.5) * scale;
    const lo = Math.max(0, Math.floor(center - support));
    const hi = Math.min(inSize, Math.ceil(center + support));
    let sum = 0;
    let n = 0;
    for (let i = lo; i < hi && n < maxTaps; i += 1) {
      const wgt = cubicKernel((i + 0.5 - center) / filterScale);
      weights[o * maxTaps + n] = wgt;
      sum += wgt;
      n += 1;
    }
    if (sum !== 0) {
      for (let k = 0; k < n; k += 1) weights[o * maxTaps + k] /= sum;
    }
    start[o] = lo;
    count[o] = n;
  }
  return { start, count, weights, maxTaps };
}

/** Kanal sayısı `channels` olan düz diziyi yeniden örnekler (değerler 0–255'e kırpılır) */
export function resampleChannels(
  src: ArrayLike<number>,
  width: number,
  height: number,
  channels: number,
  outW: number,
  outH: number,
): Float32Array {
  const tx = computeTaps(width, outW);
  const ty = computeTaps(height, outH);
  const tmp = new Float32Array(outW * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let o = 0; o < outW; o += 1) {
      const s = tx.start[o];
      const n = tx.count[o];
      for (let c = 0; c < channels; c += 1) {
        let acc = 0;
        for (let k = 0; k < n; k += 1) {
          acc += src[(y * width + s + k) * channels + c] * tx.weights[o * tx.maxTaps + k];
        }
        tmp[(y * outW + o) * channels + c] = acc;
      }
    }
  }
  const out = new Float32Array(outW * outH * channels);
  for (let o = 0; o < outH; o += 1) {
    const s = ty.start[o];
    const n = ty.count[o];
    for (let x = 0; x < outW; x += 1) {
      for (let c = 0; c < channels; c += 1) {
        let acc = 0;
        for (let k = 0; k < n; k += 1) {
          acc += tmp[((s + k) * outW + x) * channels + c] * ty.weights[o * ty.maxTaps + k];
        }
        out[(o * outW + x) * channels + c] = acc < 0 ? 0 : acc > 255 ? 255 : acc;
      }
    }
  }
  return out;
}

/** Tesseract satır girdisi: satır kutusu yüksekliği bu değere ölçeklenir */
export const TESSERACT_LINE_HEIGHT = 48;
const TESSERACT_BORDER_RATIO = 0.4;

export interface ScaledGray {
  image: GrayImage;
  /** Kırpma çerçevesinden girdi çerçevesine: x_in = x * scale + offset */
  scale: number;
  offset: number;
}

/** Kırpmayı satır yüksekliği ~48 px olacak şekilde ölçekler ve beyaz kenar ekler */
export function scaleGrayForTesseract(crop: LineCrop): ScaledGray {
  const lineH = Math.max(1, crop.lineBox.y1 - crop.lineBox.y0);
  const scale = TESSERACT_LINE_HEIGHT / lineH;
  const outW = Math.max(1, Math.round(crop.gray.width * scale));
  const outH = Math.max(1, Math.round(crop.gray.height * scale));
  const resized = resampleChannels(crop.gray.data, crop.gray.width, crop.gray.height, 1, outW, outH);
  const border = Math.round(TESSERACT_LINE_HEIGHT * TESSERACT_BORDER_RATIO);
  const W = outW + border * 2;
  const H = outH + border * 2;
  const data = new Uint8Array(W * H).fill(255);
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      data[(y + border) * W + x + border] = Math.round(resized[y * outW + x]);
    }
  }
  return { image: { width: W, height: H, data }, scale, offset: border };
}

// ---------------------------------------------------------------------------
// Gri PNG kodlama (sıkıştırmasız "stored" deflate blokları): bağımlılıksız ve deterministik
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function writeU32(out: Uint8Array, offset: number, value: number): void {
  out[offset] = (value >>> 24) & 0xff;
  out[offset + 1] = (value >>> 16) & 0xff;
  out[offset + 2] = (value >>> 8) & 0xff;
  out[offset + 3] = value & 0xff;
}

export function encodeGrayPng(image: GrayImage): Uint8Array {
  const { width, height, data } = image;
  const rawLen = height * (width + 1);
  const raw = new Uint8Array(rawLen);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width + 1)] = 0;
    raw.set(data.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  const blockCount = Math.max(1, Math.ceil(rawLen / 65535));
  const zlibLen = 2 + rawLen + blockCount * 5 + 4;
  const zlib = new Uint8Array(zlibLen);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let p = 2;
  for (let b = 0; b < blockCount; b += 1) {
    const start = b * 65535;
    const len = Math.min(65535, rawLen - start);
    zlib[p] = b === blockCount - 1 ? 1 : 0;
    zlib[p + 1] = len & 0xff;
    zlib[p + 2] = (len >>> 8) & 0xff;
    zlib[p + 3] = ~len & 0xff;
    zlib[p + 4] = (~len >>> 8) & 0xff;
    p += 5;
    zlib.set(raw.subarray(start, start + len), p);
    p += len;
  }
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < rawLen; i += 1) {
    s1 = (s1 + raw[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  writeU32(zlib, p, ((s2 << 16) | s1) >>> 0);

  const chunks: { type: string; data: Uint8Array }[] = [];
  const ihdr = new Uint8Array(13);
  writeU32(ihdr, 0, width);
  writeU32(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = 0;
  chunks.push({ type: "IHDR", data: ihdr }, { type: "IDAT", data: zlib }, { type: "IEND", data: new Uint8Array(0) });

  const total = 8 + chunks.reduce((acc, c) => acc + 12 + c.data.length, 0);
  const out = new Uint8Array(total);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  let o = 8;
  for (const chunk of chunks) {
    writeU32(out, o, chunk.data.length);
    for (let i = 0; i < 4; i += 1) out[o + 4 + i] = chunk.type.charCodeAt(i);
    out.set(chunk.data, o + 8);
    writeU32(out, o + 8 + chunk.data.length, crc32(out, o + 4, o + 8 + chunk.data.length));
    o += 12 + chunk.data.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Piksel kanıtı: metin rengine izdüşümle ikilileştirme + 8-bağlı bileşenler
// ---------------------------------------------------------------------------

export interface InkImage {
  width: number;
  height: number;
  /** 0 = zemin, 255 = tam metin rengi */
  data: Uint8Array;
}

/** Mürekkep eşiği: metin rengine izdüşümün yarısı */
export const EVIDENCE_INK_THRESHOLD = 128;

/** Boğaz satırı en çok gövde genişliğinin bu oranı kadar güçlü mürekkep içerir */
const NECK_WIDTH_RATIO = 0.4;
/** Boğaz aramasında yalnız güçlü mürekkep (metin rengine izdüşüm ≥ %75) sayılır */
const NECK_STRONG_INK = 192;

/**
 * Dar ve uzun bileşende üst %45'lik bölgede, üstünde ve altında daha geniş güçlü mürekkep bulunan
 * ince satır arar (kenar yumuşatma köprüsü güçlü mürekkep içermez). Düz çubuklarda (I, l, 1) satır genişliği sabit olduğundan boğaz bulunmaz.
 */
function findNeck(
  labels: Int32Array,
  ink: Uint8Array,
  id: number,
  comp: InkComponent,
  w: number,
): number | null {
  const cw = comp.x1 - comp.x0;
  const ch = comp.y1 - comp.y0;
  if (ch < 6 || cw > ch * 0.6) return null;
  const counts: number[] = [];
  for (let y = comp.y0; y < comp.y1; y += 1) {
    let n = 0;
    for (let x = comp.x0; x < comp.x1; x += 1) {
      const idx = y * w + x;
      if (labels[idx] === id && ink[idx] >= NECK_STRONG_INK) n += 1;
    }
    counts.push(n);
  }
  const lower = counts.slice(Math.floor(ch * 0.45)).sort((a, b) => a - b);
  const stemWidth = lower[lower.length >> 1] ?? 0;
  if (stemWidth < 2) return null;
  const limit = Math.floor(ch * 0.45);
  for (let r = 1; r < limit; r += 1) {
    if (counts[r] > stemWidth * NECK_WIDTH_RATIO) continue;
    const above = Math.max(...counts.slice(0, r));
    if (above >= stemWidth * 0.6) return comp.y0 + r;
  }
  return null;
}

/** Kırpmanın mürekkep bileşenleri (8-bağlı) */
export function computeLineEvidence(inkImage: InkImage, lineBox: OcrBbox): LineEvidence {
  const { width: w, height: h, data } = inkImage;
  const isInk = (idx: number) => data[idx] >= EVIDENCE_INK_THRESHOLD;
  const labels = new Int32Array(w * h).fill(-1);
  const components: InkComponent[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start += 1) {
    if (labels[start] !== -1 || !isInk(start)) continue;
    const id = components.length;
    const comp: InkComponent = { x0: w, y0: h, x1: 0, y1: 0, area: 0, neckY: null };
    labels[start] = id;
    stack.push(start);
    while (stack.length > 0) {
      const idx = stack.pop() as number;
      const x = idx % w;
      const y = (idx - x) / w;
      comp.area += 1;
      if (x < comp.x0) comp.x0 = x;
      if (y < comp.y0) comp.y0 = y;
      if (x + 1 > comp.x1) comp.x1 = x + 1;
      if (y + 1 > comp.y1) comp.y1 = y + 1;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
          const n = ny * w + nx;
          if (labels[n] === -1 && isInk(n)) {
            labels[n] = id;
            stack.push(n);
          }
        }
      }
    }
    comp.neckY = findNeck(labels, data, id, comp, w);
    components.push(comp);
  }
  return { width: w, height: h, lineBox, components };
}

/** Paddle girdisi: kırpma yüksekliği 48 px, genişlik orantılı; BGR, (x/255 − 0,5)/0,5 */
export const PADDLE_INPUT_HEIGHT = 48;

export interface PaddleTensorInput {
  data: Float32Array;
  width: number;
  height: number;
  /** Kırpma çerçevesinden girdi çerçevesine ölçek */
  scale: number;
}

export function buildPaddleInput(crop: LineCrop): PaddleTensorInput {
  const { rgb } = crop;
  const scale = PADDLE_INPUT_HEIGHT / rgb.height;
  const outW = Math.max(8, Math.round(rgb.width * scale));
  const outH = PADDLE_INPUT_HEIGHT;
  const rgb3 = new Uint8Array(rgb.width * rgb.height * 3);
  for (let k = 0; k < rgb.width * rgb.height; k += 1) {
    rgb3[k * 3] = rgb.data[k * 4];
    rgb3[k * 3 + 1] = rgb.data[k * 4 + 1];
    rgb3[k * 3 + 2] = rgb.data[k * 4 + 2];
  }
  const resized = resampleChannels(rgb3, rgb.width, rgb.height, 3, outW, outH);
  const plane = outW * outH;
  const data = new Float32Array(3 * plane);
  for (let k = 0; k < plane; k += 1) {
    // BGR sırası
    data[k] = (resized[k * 3 + 2] / 255 - 0.5) / 0.5;
    data[plane + k] = (resized[k * 3 + 1] / 255 - 0.5) / 0.5;
    data[2 * plane + k] = (resized[k * 3] / 255 - 0.5) / 0.5;
  }
  return { data, width: outW, height: outH, scale: outW / rgb.width };
}
