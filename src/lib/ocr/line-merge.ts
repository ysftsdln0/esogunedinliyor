import type { InkComponent, LineEvidence } from "./line-image";
import type { FieldConfidence } from "./types";

/**
 * İki OCR motorunun (Tesseract satır modu + PaddleOCR latin tanıyıcı) aynı alan kırpmasındaki
 * okumalarını karakter hizalamasıyla birleştirir. Kurallar geneldir; hiçbir ad veya dizgeye özel
 * istisna yoktur. Kararlar yalnız iki okumadan ve piksel kanıtından (`LineEvidence`) çıkarılır.
 *
 * Kurallar (sırasıyla):
 * 1. Eşit karakter korunur.
 * 2. Çubuk/i ailesi (I, l, 1, |, !, i, ı, İ) çelişkisi: nokta testi (gövdenin üstünde ayrı küçük
 *    bileşen) ve gövde yüksekliği belirler: noktalı+uzun = İ, noktalı+kısa = i, noktasız+kısa = ı.
 *    Noktasız uzun çubukta (I/l/1/|) varsayılan Paddle'dır, sonra büyük/küçük harf düzeni kuralı
 *    uygulanır; I ile l pikselde ayırt edilemediğinden bu karar düşük güvenlidir.
 * 3. Türkçe harf ile taban harfi (ş/s, ğ/g, ç/c, ö/o, ü/u ve büyükleri) çelişkisi: işaretli harf
 *    alınır; işaret pikselde (ayrı üst bileşen ya da taban çizgisinin altına sarkan çengel)
 *    doğrulanırsa yüksek güven korunur.
 * 4. Diğer çelişkiler: Türkçe harf içeren tarafın, yoksa Paddle'ın okuması alınır; düşük güven.
 * 5. Boşluk: motorlardan biri boşluk okuduysa ve o x konumundaki mürekkep aralığı kelime
 *    boyundaysa (≥ 0,22 × satır yüksekliği ve ≥ 1,8 × medyan harf arası) tutulur.
 * 6. "..." / "…" ile biten (kesilmiş) değer aynen bırakılır ve düşük güvenlidir.
 */

export interface GlyphBox {
  ch: string;
  /** Kırpma çerçevesinde yatay aralık */
  x0: number;
  x1: number;
}

export interface EngineReading {
  /** NFC metin; boşluklar kelime sınırlarıdır */
  text: string;
  /** 0–100 */
  confidence: number;
  /** Metindeki boşluk dışı her karakter için sırayla bir kutu */
  glyphs: GlyphBox[];
}

export interface LineReading {
  tesseract: EngineReading | null;
  paddle: EngineReading | null;
  evidence: LineEvidence;
}

export interface MergedLine {
  text: string;
  confidence: FieldConfidence;
  /** Karar gerekçeleri (rapor ve hata ayıklama için) */
  notes: string[];
}

/**
 * Boşluk eşikleri (gerçek görüntü derleminde ölçüldü; bkz. docs ve testler). `widest` iki karakter
 * merkezi arasındaki en geniş mürekkep aralığı, `line` satır kutusu yüksekliği, `glyph` satırın
 * medyan harf arası:
 * - kelime aralığı: (widest ≥ 0,23·line ve ≥ 1,75·glyph) ya da (≥ 3·glyph ve ≥ 0,09·line);
 * - kesin harf arası: widest < 1,3·glyph ya da (widest < 0,16·line ve < 3·glyph);
 * - arası belirsizdir: motorların okuması korunur, alan düşük güvenli olur.
 */
export const SPACE_WORD_LINE_RATIO = 0.23;
export const SPACE_WORD_GLYPH_RATIO = 1.75;
export const SPACE_WIDE_GLYPH_RATIO = 3;
export const SPACE_WIDE_LINE_RATIO = 0.09;
export const SPACE_NONE_GLYPH_RATIO = 1.3;
export const SPACE_NONE_LINE_RATIO = 0.16;

const BAR_FAMILY = new Set(["I", "l", "1", "|", "!", "i", "ı", "İ"]);
const BAR_GLYPHS = new Set(["I", "l", "1", "|"]);
const TURKISH_MARKED: Readonly<Record<string, string>> = {
  ş: "s",
  Ş: "S",
  ğ: "g",
  Ğ: "G",
  ç: "c",
  Ç: "C",
  ö: "o",
  Ö: "O",
  ü: "u",
  Ü: "U",
};
const TURKISH_SPECIFIC = /[ıİşŞğĞçÇöÖüÜ]/u;

function foldClass(ch: string): string {
  if (BAR_FAMILY.has(ch)) return "|";
  const base = TURKISH_MARKED[ch] ?? ch;
  return base.toLowerCase();
}

/** Metni, boşluk dışı karakterler ve her karakterden sonra boşluk gelip gelmediği olarak ayırır */
function splitGlyphs(reading: EngineReading): { chars: string[]; spaceAfter: boolean[] } {
  const chars: string[] = [];
  const spaceAfter: boolean[] = [];
  for (const ch of [...reading.text.normalize("NFC")]) {
    if (/\s/u.test(ch)) {
      if (chars.length > 0) spaceAfter[chars.length - 1] = true;
      continue;
    }
    chars.push(ch);
    spaceAfter.push(false);
  }
  return { chars, spaceAfter };
}

type AlignOp =
  | { kind: "pair"; t: number; p: number }
  | { kind: "tOnly"; t: number }
  | { kind: "pOnly"; p: number };

function substitutionCost(a: string, b: string): number {
  if (a === b) return 0;
  if (foldClass(a) === foldClass(b)) return 0.2;
  if (a.toLowerCase() === b.toLowerCase()) return 0.4;
  return 1;
}

/** En küçük düzenleme maliyetli hizalama (eşitlikte çift tercih edilir) */
function alignGlyphs(a: readonly string[], b: readonly string[]): AlignOp[] {
  const n = a.length;
  const m = b.length;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i += 1) cost[i][0] = i;
  for (let j = 1; j <= m; j += 1) cost[0][j] = j;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      cost[i][j] = Math.min(
        cost[i - 1][j - 1] + substitutionCost(a[i - 1], b[j - 1]),
        cost[i - 1][j] + 1,
        cost[i][j - 1] + 1,
      );
    }
  }
  const ops: AlignOp[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (
      i > 0 &&
      j > 0 &&
      Math.abs(cost[i][j] - (cost[i - 1][j - 1] + substitutionCost(a[i - 1], b[j - 1]))) < 1e-9
    ) {
      ops.push({ kind: "pair", t: i - 1, p: j - 1 });
      i -= 1;
      j -= 1;
    } else if (i > 0 && Math.abs(cost[i][j] - (cost[i - 1][j] + 1)) < 1e-9) {
      ops.push({ kind: "tOnly", t: i - 1 });
      i -= 1;
    } else {
      ops.push({ kind: "pOnly", p: j - 1 });
      j -= 1;
    }
  }
  return ops.reverse();
}

// ---------------------------------------------------------------------------
// Piksel kanıtı yardımcıları
// ---------------------------------------------------------------------------

interface TextMetrics {
  /** Harf gövdelerinin en üstü (büyük harf/çıkıntı çizgisi) */
  capTop: number;
  /** Küçük harf gövdelerinin üstü */
  xTop: number;
  /** Taban çizgisi */
  baseline: number;
  bodies: InkComponent[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function lineHeightOf(evidence: LineEvidence): number {
  return Math.max(1, evidence.lineBox.y1 - evidence.lineBox.y0);
}

/** Satır bandıyla örtüşen, gürültü olmayan bileşenler */
function textComponents(evidence: LineEvidence): InkComponent[] {
  const lineH = lineHeightOf(evidence);
  const minArea = Math.max(2, (lineH * lineH) / 400);
  return evidence.components.filter(
    (c) =>
      c.area >= minArea &&
      c.y1 > evidence.lineBox.y0 - lineH * 0.1 &&
      c.y0 < evidence.lineBox.y1 + lineH * 0.1 &&
      c.y1 - c.y0 < lineH * 1.6,
  );
}

function textMetrics(evidence: LineEvidence): TextMetrics | null {
  const comps = textComponents(evidence);
  if (comps.length === 0) return null;
  const maxH = Math.max(...comps.map((c) => c.y1 - c.y0));
  const bodies = comps.filter((c) => c.y1 - c.y0 >= maxH * 0.4);
  if (bodies.length === 0) return null;
  const baseline = median(bodies.map((c) => c.y1));
  const capTop = Math.min(...bodies.map((c) => c.y0));
  const xTop = median(bodies.map((c) => c.y0));
  return { capTop, xTop: Math.max(capTop, xTop), baseline, bodies };
}

function overlapX(c: { x0: number; x1: number }, x0: number, x1: number): number {
  return Math.min(c.x1, x1) - Math.max(c.x0, x0);
}

export type CaseHint = "upper" | "lower" | null;

type DotResult = { dot: boolean; tall: boolean | null } | null;

/** Bileşenin harf gövdesi tepesi (boğazla bağlı nokta hariç) */
function bodyTop(c: InkComponent): number {
  return c.neckY ?? c.y0;
}

/**
 * Nokta testi. `cx` karakterin merkez x'idir. Gövde: bu x'e en yakın harf gövdesi bileşeni.
 * - Nokta: gövdenin üstünde, yatayda onunla örtüşen ayrı küçük bileşen ya da gövdenin üst
 *   kısmındaki ince boğaz (nokta kenar yumuşatmasıyla gövdeye bağlanmış).
 * - Uzun: gövdenin taban çizgisi üstündeki boyu, yakındaki (±3 satır yüksekliği) en uzun harf
 *   gövdesinin %85'ine ulaşıyor. Yakında iki ayrı boy sınıfı (x-yüksekliği ve büyük harf) yoksa
 *   `tall` = `null` (karar kelimenin diğer harflerinin büyük/küçük durumuna bırakılır).
 */
export function dotTest(evidence: LineEvidence, cx: number): DotResult {
  const result = dotTestAt(evidence, cx);
  return result ? { dot: result.dot, tall: result.tall } : null;
}

/** `dotTest` ile aynı; kararın dayandığı gövde bileşenini de döndürür */
function dotTestAt(
  evidence: LineEvidence,
  cx: number,
): { dot: boolean; tall: boolean | null; stem: InkComponent } | null {
  const metrics = textMetrics(evidence);
  if (!metrics) return null;
  const lineH = lineHeightOf(evidence);
  const halfW = Math.max(2, lineH * 0.12);
  const near = metrics.bodies
    .filter((c) => overlapX(c, cx - halfW, cx + halfW) > 0)
    .sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - cx) - Math.abs((b.x0 + b.x1) / 2 - cx));
  const stem = near[0];
  if (!stem) return null;
  // Gövde çubuk biçiminde değilse (bitişik harf öbeği, geniş harf) bu konumda karar verilemez
  if (stem.x1 - stem.x0 > (stem.y1 - bodyTop(stem)) * 0.6) return null;
  const neighbours = metrics.bodies.filter(
    (c) => c !== stem && Math.abs((c.x0 + c.x1) / 2 - cx) <= lineH * 3,
  );
  if (neighbours.length === 0) return null;
  const localBase = median(neighbours.map((c) => c.y1));
  const heights = neighbours.map((c) => localBase - bodyTop(c));
  const maxH = Math.max(...heights);
  const minH = Math.min(...heights);
  const span = Math.max(1, maxH);
  const top = bodyTop(stem);

  const separateDot = evidence.components.some(
    (c) =>
      c !== stem &&
      c.area >= 2 &&
      c.y1 <= top + 1 &&
      top - c.y1 <= span * 0.6 &&
      c.y1 - c.y0 <= span * 0.4 &&
      overlapX(c, Math.max(stem.x0, cx - halfW * 1.5), Math.min(stem.x1, cx + halfW * 1.5)) > 0,
  );
  const dot = separateDot || stem.neckY !== null;
  const twoClasses = maxH >= minH * 1.25;
  const tall = twoClasses ? localBase - top >= maxH * 0.85 : null;
  return { dot, tall, stem };
}

/**
 * Türkçe işaret testi: ğ/ö/ü için gövdenin üstünde ayrı küçük bileşen, ç/ş için taban çizgisinin
 * altına sarkan çengel (gövdeye bitişik ya da ayrı). `null`: karar verilemedi.
 */
export function markTest(evidence: LineEvidence, base: string, x0: number, x1: number): boolean | null {
  const metrics = textMetrics(evidence);
  if (!metrics) return null;
  const cx = (x0 + x1) / 2;
  const halfW = Math.max(2, (x1 - x0) / 2);
  const bodies = metrics.bodies
    .filter((c) => overlapX(c, cx - halfW, cx + halfW) > 0)
    .sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - cx) - Math.abs((b.x0 + b.x1) / 2 - cx));
  const body = bodies[0];
  if (!body) return null;
  const bodyH = Math.max(1, body.y1 - body.y0);
  const span = Math.max(1, metrics.baseline - metrics.capTop);
  const lower = base.toLowerCase();
  if (lower === "c" || lower === "s") {
    if (body.y1 > metrics.baseline + span * 0.12) return true;
    const below = textComponents(evidence).some(
      (c) =>
        c !== body &&
        c.y0 >= body.y1 - 1 &&
        c.y0 - body.y1 <= bodyH * 0.5 &&
        overlapX(c, body.x0, body.x1) > 0,
    );
    return below;
  }
  const allComps = evidence.components.filter((c) => c.area >= 2);
  return allComps.some(
    (c) =>
      c !== body &&
      c.y1 <= body.y0 + 1 &&
      body.y0 - c.y1 <= bodyH * 0.8 &&
      c.y1 - c.y0 <= bodyH * 0.6 &&
      overlapX(c, body.x0, body.x1) > 0,
  );
}

interface InkGaps {
  gaps: { x0: number; x1: number }[];
  medianGap: number;
}

function inkGaps(evidence: LineEvidence): InkGaps {
  const comps = textComponents(evidence).sort((a, b) => a.x0 - b.x0);
  const intervals: { x0: number; x1: number }[] = [];
  for (const c of comps) {
    const last = intervals[intervals.length - 1];
    if (last && c.x0 <= last.x1) last.x1 = Math.max(last.x1, c.x1);
    else intervals.push({ x0: c.x0, x1: c.x1 });
  }
  const gaps: { x0: number; x1: number }[] = [];
  for (let k = 1; k < intervals.length; k += 1) {
    gaps.push({ x0: intervals[k - 1].x1, x1: intervals[k].x0 });
  }
  return { gaps, medianGap: median(gaps.map((g) => g.x1 - g.x0)) };
}

export interface GapMeasure {
  /** İki karakter merkezi arasındaki en geniş mürekkep aralığı (px) */
  widest: number;
  lineHeight: number;
  medianGap: number;
  /** Harf gövdelerinin medyan yüksekliği (x-yüksekliğine yakın) */
  bodyHeight: number;
}

export function measureGap(evidence: LineEvidence, leftCenter: number, rightCenter: number): GapMeasure {
  const { gaps, medianGap } = inkGaps(evidence);
  const within = gaps.filter((g) => g.x0 >= leftCenter - 1 && g.x1 <= rightCenter + 1);
  const widest = within.reduce((acc, g) => Math.max(acc, g.x1 - g.x0), 0);
  const metrics = textMetrics(evidence);
  const bodyHeight = metrics ? median(metrics.bodies.map((c) => c.y1 - bodyTop(c))) : lineHeightOf(evidence);
  return { widest, lineHeight: lineHeightOf(evidence), medianGap, bodyHeight };
}

export type GapVerdict = "word" | "uncertain" | "none";

/** İki karakter merkezi arasındaki mürekkep aralığı kelime aralığı mı? */
export function classifyGap(m: GapMeasure): GapVerdict {
  const line = m.widest / Math.max(1, m.lineHeight);
  const glyph = m.medianGap > 0 ? m.widest / m.medianGap : Number.POSITIVE_INFINITY;
  if (m.widest <= 0) return "none";
  if (
    (line >= SPACE_WORD_LINE_RATIO && glyph >= SPACE_WORD_GLYPH_RATIO) ||
    (glyph >= SPACE_WIDE_GLYPH_RATIO && line >= SPACE_WIDE_LINE_RATIO)
  ) {
    return "word";
  }
  if (glyph < SPACE_NONE_GLYPH_RATIO || (line < SPACE_NONE_LINE_RATIO && glyph < SPACE_WIDE_GLYPH_RATIO)) {
    return "none";
  }
  return "uncertain";
}

// ---------------------------------------------------------------------------
// Büyük/küçük harf düzeni kuralı (I/l)
// ---------------------------------------------------------------------------

function isUpper(ch: string): boolean {
  return ch !== ch.toLowerCase() && ch === ch.toUpperCase();
}

function isLower(ch: string): boolean {
  return ch !== ch.toUpperCase() && ch === ch.toLowerCase();
}

/**
 * Çubuk glifi (I/l) için büyük/küçük harf düzeni kuralı:
 * - kelime içinde küçük harften sonra → "l";
 * - kelimenin baş büyük harfinden sonra ve kelimede başka büyük harf yoksa → "l";
 * - kelime başında: satır başlık düzenindeyse "I", tümüyle küçük harfliyse "l".
 * Kural uygulanamazsa `null`.
 */
export function casingRule(chars: readonly string[], spaceAfter: readonly boolean[], index: number): "I" | "l" | null {
  let start = index;
  while (start > 0 && !spaceAfter[start - 1]) start -= 1;
  let end = index;
  while (end < chars.length - 1 && !spaceAfter[end]) end += 1;
  const word = chars.slice(start, end + 1);
  const pos = index - start;
  const isLetterish = (c: string) => /\p{L}/u.test(c) && !BAR_GLYPHS.has(c);

  if (pos > 0) {
    const prev = word[pos - 1];
    if (isLower(prev) && !BAR_GLYPHS.has(prev)) return "l";
    if (pos === 1 && isUpper(prev)) {
      const others = word.filter((c, k) => k > 1 && /\p{L}/u.test(c));
      const realOthers = others.filter(isLetterish);
      const lineHasLower = chars.some((c, k) => k !== index && isLetterish(c) && isLower(c));
      if (
        others.length > 0 &&
        !realOthers.some(isUpper) &&
        (realOthers.some(isLower) || lineHasLower)
      ) {
        return "l";
      }
    }
    return null;
  }

  // Kelime başı: satırdaki diğer harflere ve diğer kelimelerin baş harflerine bak
  const otherLetters = chars.filter((c, k) => k !== index && isLetterish(c));
  if (otherLetters.length > 0 && !otherLetters.some(isUpper)) return "l";
  const otherInitials: string[] = [];
  let wordStart = 0;
  for (let k = 0; k < chars.length; k += 1) {
    const isEnd = spaceAfter[k] || k === chars.length - 1;
    if (!isEnd) continue;
    if (wordStart !== start) {
      const initial = chars.slice(wordStart, k + 1).find(isLetterish);
      if (initial !== undefined) otherInitials.push(initial);
    }
    wordStart = k + 1;
  }
  if (otherInitials.length > 0 && otherInitials.every(isUpper)) {
    // Başlık düzeni: kelimenin geri kalanı küçük harfli ya da kelime tek harfli
    const rest = word.slice(1).filter(isLetterish);
    if (rest.length === 0 || rest.some(isLower)) return "I";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Birleştirme
// ---------------------------------------------------------------------------

/**
 * Boy sınıfı pikselden çıkarılamadığında (satırda yalnız tek boy harf var), kelimenin iki motorun
 * aynı okuduğu diğer harflerinin büyük/küçük durumu kullanılır: hepsi büyükse uzun (İ), hepsi
 * küçükse kısa (i/ı). Karışık ya da harfsizse `null`.
 */
function caseFromWord(
  tChars: readonly string[],
  tSpaceAfter: readonly boolean[],
  tIndex: number,
  pChars: readonly string[],
  pIndex: number,
): boolean | null {
  let start = tIndex;
  while (start > 0 && !tSpaceAfter[start - 1]) start -= 1;
  let end = tIndex;
  while (end < tChars.length - 1 && !tSpaceAfter[end]) end += 1;
  const letters = tChars
    .slice(start, end + 1)
    .filter((c, k) => start + k !== tIndex && /\p{L}/u.test(c) && !BAR_FAMILY.has(c));
  const pSet = new Set(pChars.filter((_, k) => k !== pIndex));
  const agreed = letters.filter((c) => pSet.has(c));
  if (agreed.length === 0) return null;
  if (agreed.every(isUpper)) return true;
  if (agreed.every(isLower)) return false;
  return null;
}

interface OutChar {
  ch: string;
  x0: number;
  x1: number;
  tIndex: number | null;
  pIndex: number | null;
  /** Çubuk glifi Paddle varsayılanıyla seçildi (büyük/küçük harf kuralı uygulanabilir) */
  disputedBar: boolean;
}

function isTruncated(text: string): boolean {
  return /(?:\.\.\.|…)$/u.test(text.trim());
}

function glyphAt(reading: EngineReading | null, index: number | null): GlyphBox | null {
  if (!reading || index === null) return null;
  return reading.glyphs[index] ?? null;
}

function readingSpaces(reading: EngineReading): { chars: string[]; spaceAfter: boolean[] } {
  return splitGlyphs(reading);
}

/** Tek motorlu okumada (diğeri yok) metin aynen alınır ve düşük güvenlidir */
function singleEngine(reading: EngineReading, notes: string[]): MergedLine {
  const text = reading.text.normalize("NFC").replace(/\s+/gu, " ").trim();
  notes.push("single-engine");
  return { text, confidence: "low", notes };
}

const MARK_OF: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(TURKISH_MARKED).map(([marked, base]) => [base, marked]),
);

/** Tek glif konumunda piksel denetimi (bkz. `verifyAgreedChar`) */
function verifyAt(ch: string, glyph: GlyphBox, evidence: LineEvidence): string | null {
  const marked = MARK_OF[ch];
  if (marked !== undefined) {
    return markTest(evidence, ch, glyph.x0, glyph.x1) === true ? marked : ch;
  }
  const base = TURKISH_MARKED[ch];
  if (base !== undefined) {
    return markTest(evidence, base, glyph.x0, glyph.x1) === false ? null : ch;
  }
  if (ch === "i" || ch === "ı" || ch === "I" || ch === "İ") {
    const test = dotTest(evidence, (glyph.x0 + glyph.x1) / 2);
    if (!test) return ch;
    if (ch === "i" && !test.dot && test.tall === false) return "ı";
    if (ch === "ı" && test.dot && test.tall === false) return "i";
    if (ch === "I" && test.dot && test.tall === true) return "İ";
    if (ch === "İ" && !test.dot) return null;
  }
  return ch;
}

/**
 * Motorların uzlaştığı harfin piksel denetimi. Her iki motorun glif konumunda ayrı ayrı yapılır;
 * yalnız ikisi aynı çelişkiyi gösterirse sonuç değişir (motorların karakter kutuları bir harf
 * kayabilir). Dönüş: aynı harf (tutarlı), başka harf (pikselin gösterdiği harf) ya da `null`
 * (piksel çelişiyor ama doğru harf belirlenemiyor; harf korunur, değer düşük güvenlidir).
 */
export function verifyAgreedChar(
  ch: string,
  glyphs: readonly (GlyphBox | null)[],
  evidence: LineEvidence,
): string | null {
  const present = glyphs.filter((g): g is GlyphBox => g !== null);
  if (present.length < 2) return ch;
  const verdicts = present.map((g) => verifyAt(ch, g, evidence));
  const first = verdicts[0];
  return verdicts.every((v) => v === first) ? first : ch;
}

export function mergeLineReadings(reading: LineReading): MergedLine {
  const notes: string[] = [];
  const T = reading.tesseract && reading.tesseract.text.trim().length > 0 ? reading.tesseract : null;
  const P = reading.paddle && reading.paddle.text.trim().length > 0 ? reading.paddle : null;
  if (!T && !P) return { text: "", confidence: "low", notes: ["no-reading"] };
  if (!T && P) return singleEngine(P, notes);
  if (T && !P) return singleEngine(T, notes);
  const t = T as EngineReading;
  const p = P as EngineReading;

  const ts = readingSpaces(t);
  const ps = readingSpaces(p);
  const evidence = reading.evidence;
  let low = false;

  const out: OutChar[] = [];
  const ops = alignGlyphs(ts.chars, ps.chars);

  const box = (g: GlyphBox | null, fallback: GlyphBox | null): { x0: number; x1: number } => {
    const b = g ?? fallback;
    return b ? { x0: b.x0, x1: b.x1 } : { x0: 0, x1: 0 };
  };

  // Ardışık çelişkili işlemler bir blok olarak ele alınır
  let k = 0;
  while (k < ops.length) {
    const op = ops[k];
    if (op.kind === "pair") {
      const ct = ts.chars[op.t];
      const cp = ps.chars[op.p];
      const gt = glyphAt(t, op.t);
      const gp = glyphAt(p, op.p);
      if (ct === cp) {
        // İki motorun aynı okuduğu harf de pikselle denetlenir; çelişki varsa piksel kazanır ve
        // değer düşük güvenlidir
        const checked = verifyAgreedChar(ct, [gt, gp], evidence);
        if (checked !== ct) {
          low = true;
          notes.push(`pixel-contradicts:${ct}->${checked ?? ct}`);
        }
        out.push({ ch: checked ?? ct, ...box(gt, gp), tIndex: op.t, pIndex: op.p, disputedBar: false });
        k += 1;
        continue;
      }
      if (BAR_FAMILY.has(ct) && BAR_FAMILY.has(cp)) {
        // Önce Tesseract'ın karakter kutusu (sembol kutuları genelde daha isabetli), çubuk gövdeye
        // denk gelmezse Paddle'ın CTC adım konumu denenir
        const center = (g: GlyphBox | null) => (g ? (g.x0 + g.x1) / 2 : null);
        const cT = center(gt);
        const cP = center(gp);
        const atT = cT !== null ? dotTestAt(evidence, cT) : null;
        const atP = cP !== null ? dotTestAt(evidence, cP) : null;
        // İki motorun konumu farklı gövdelere düşüyorsa karakter kutuları kaymıştır (ör. Tesseract'ın
        // son harf kutusu komşu harfi kapsar): piksel kararı verilmez
        const test = atT && atP && atT.stem !== atP.stem ? null : (atT ?? atP);
        const tall = test ? (test.tall ?? caseFromWord(ts.chars, ts.spaceAfter, op.t, ps.chars, op.p)) : null;
        let ch: string;
        let disputedBar = false;
        if (test && test.dot && tall !== null) {
          ch = tall ? "İ" : "i";
          notes.push(`dot:${ct}/${cp}->${ch}`);
        } else if (test && !test.dot && tall === false) {
          ch = "ı";
          notes.push(`nodot-short:${ct}/${cp}->ı`);
        } else {
          // Değer düşük güvenlidir; yine de iki motordan birinin okuduğu harf kalır
          ch = BAR_GLYPHS.has(cp) ? cp : ct === "İ" ? "I" : ct;
          disputedBar = true;
          low = true;
          notes.push(`bar:${ct}/${cp}->${ch}${test ? "" : "(no-pixel-test)"}`);
        }
        out.push({ ch, ...box(gt, gp), tIndex: op.t, pIndex: op.p, disputedBar });
        k += 1;
        continue;
      }
      const baseT = TURKISH_MARKED[ct];
      const baseP = TURKISH_MARKED[cp];
      if ((baseT !== undefined && baseT === cp) || (baseP !== undefined && baseP === ct)) {
        const marked = baseT !== undefined ? ct : cp;
        const base = baseT !== undefined ? cp : ct;
        const ref = gt ?? gp;
        const verdict = ref ? markTest(evidence, base, ref.x0, ref.x1) : null;
        if (verdict === false) {
          out.push({ ch: base, ...box(gt, gp), tIndex: op.t, pIndex: op.p, disputedBar: false });
          notes.push(`mark-absent:${ct}/${cp}->${base}`);
        } else {
          out.push({ ch: marked, ...box(gt, gp), tIndex: op.t, pIndex: op.p, disputedBar: false });
          if (verdict === null) low = true;
          notes.push(`mark${verdict === null ? "-unverified" : ""}:${ct}/${cp}->${marked}`);
        }
        k += 1;
        continue;
      }
    }

    // Çelişki bloğu: eşit/çözülebilir çifte kadar olan işlemler
    const block: AlignOp[] = [];
    while (k < ops.length) {
      const cur = ops[k];
      if (cur.kind === "pair") {
        const ct = ts.chars[cur.t];
        const cp = ps.chars[cur.p];
        const resolvable =
          ct === cp ||
          (BAR_FAMILY.has(ct) && BAR_FAMILY.has(cp)) ||
          TURKISH_MARKED[ct] === cp ||
          TURKISH_MARKED[cp] === ct;
        if (resolvable && block.length > 0) break;
        if (resolvable) break;
      }
      block.push(cur);
      k += 1;
    }
    if (block.length === 0) {
      k += 1;
      continue;
    }
    const tIdx = block.flatMap((o) => (o.kind === "pair" || o.kind === "tOnly" ? [o.t] : []));
    const pIdx = block.flatMap((o) => (o.kind === "pair" || o.kind === "pOnly" ? [o.p] : []));
    const tSeg = tIdx.map((i) => ts.chars[i]).join("");
    const pSeg = pIdx.map((i) => ps.chars[i]).join("");
    low = true;
    const atEdge = out.length === 0 || k >= ops.length;
    const contentful = (s: string) => /[\p{L}\p{N}]/u.test(s);
    let useT: boolean;
    if (pSeg.length === 0) useT = !atEdge || contentful(tSeg);
    else if (tSeg.length === 0) useT = false;
    else useT = TURKISH_SPECIFIC.test(tSeg);
    if (pSeg.length === 0 && !useT) {
      notes.push(`drop-edge:${tSeg}`);
      continue;
    }
    if (tSeg.length === 0 && atEdge && !contentful(pSeg)) {
      notes.push(`drop-edge:${pSeg}`);
      continue;
    }
    notes.push(`conflict:${tSeg}|${pSeg}->${useT ? "T" : "P"}`);
    if (useT) {
      for (const i of tIdx) {
        out.push({ ch: ts.chars[i], ...box(glyphAt(t, i), null), tIndex: i, pIndex: null, disputedBar: false });
      }
    } else {
      for (const i of pIdx) {
        out.push({ ch: ps.chars[i], ...box(glyphAt(p, i), null), tIndex: null, pIndex: i, disputedBar: false });
      }
    }
  }

  // Boşluklar
  const spaceAfter: boolean[] = out.map(() => false);
  const hasSpaceBetween = (
    sp: { spaceAfter: boolean[] },
    left: number | null,
    right: number | null,
  ): boolean | null => {
    if (left === null || right === null || right <= left) return null;
    for (let i = left; i < right; i += 1) if (sp.spaceAfter[i]) return true;
    return false;
  };
  for (let i = 0; i < out.length - 1; i += 1) {
    const a = out[i];
    const b = out[i + 1];
    const tSpace = hasSpaceBetween(ts, a.tIndex, b.tIndex);
    const pSpace = hasSpaceBetween(ps, a.pIndex, b.pIndex);
    if (tSpace !== true && pSpace !== true) {
      if (tSpace === null || pSpace === null) {
        // Bir motorda bu çift yok: diğerinin boşluksuz okuması da tek kaynaktır
        continue;
      }
      continue;
    }
    const verdict = classifyGap(measureGap(evidence, (a.x0 + a.x1) / 2, (b.x0 + b.x1) / 2));
    const both = tSpace === true && pSpace === true;
    if (verdict === "word") {
      spaceAfter[i] = true;
      if (!both) notes.push(`space-verified@${i}`);
    } else if (verdict === "uncertain") {
      // Piksel kanıtı kesin değil: motor okuması korunur, değer düşük güvenlidir
      spaceAfter[i] = true;
      low = true;
      notes.push(`space-uncertain@${i}`);
    } else if (both) {
      spaceAfter[i] = false;
      low = true;
      notes.push(`space-rejected-both@${i}`);
    } else {
      notes.push(`space-rejected@${i}`);
    }
  }

  // Çubuk gliflerinde büyük/küçük harf düzeni kuralı
  const chars = out.map((c) => c.ch);
  out.forEach((c, i) => {
    if (!c.disputedBar) return;
    const rule = casingRule(chars, spaceAfter, i);
    if (rule !== null && rule !== chars[i] && (chars[i] === "I" || chars[i] === "l" || chars[i] === "|")) {
      notes.push(`casing:${chars[i]}->${rule}@${i}`);
      chars[i] = rule;
    }
  });

  let text = "";
  chars.forEach((ch, i) => {
    text += ch;
    if (spaceAfter[i] && i < chars.length - 1) text += " ";
  });
  text = text.normalize("NFC").trim();

  if (text.length === 0) return { text: "", confidence: "low", notes: [...notes, "empty"] };
  if (isTruncated(text)) {
    notes.push("truncated");
    low = true;
  }
  return { text, confidence: low ? "low" : "high", notes };
}
