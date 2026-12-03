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
 *    Yükseklik, gövdenin yerel taban çizgisinden ölçülür ve komşuların x-yüksekliği/büyük harf
 *    yüksekliğiyle karşılaştırılır; arada kalan boy karar vermez. Boy belirlenemeyen noktalı gövdede
 *    harf büyük/küçük harf düzeninden seçilir ama değer düşük güvenlidir. Noktasız uzun çubukta
 *    (I/l/1/|) varsayılan Paddle'dır, sonra büyük/küçük harf düzeni kuralı uygulanır; I ile l
 *    pikselde ayırt edilemediğinden bu karar düşük güvenlidir.
 * 3. Türkçe harf ile taban harfi (ş/s, ğ/g, ç/c, ö/o, ü/u ve büyükleri) çelişkisi: işaret pikselde
 *    (ayrı üst bileşen ya da yerel taban çizgisinin altına sarkan çengel) görülürse işaretli harf,
 *    yokluğu kesinse (iki motorun konumu aynı gövdede, gövde kendi boy sınıfında, işaret bölgesi
 *    kırpmada) taban harfi yüksek güvenle alınır. Diğer her durumda değer düşük güvenlidir.
 * 4. Diğer çelişkiler: Türkçe harf içeren tarafın, yoksa Paddle'ın okuması alınır; düşük güven.
 * 5. Boşluk: motorlardan biri boşluk okuduysa ve o x konumundaki mürekkep aralığı kelime
 *    boyundaysa (≥ 0,22 × satır yüksekliği ve ≥ 1,8 × medyan harf arası) tutulur. Tek motorun okuduğu
 *    boşluk pikselde doğrulanamazsa atılır ve değer düşük güvenlidir.
 * 6. "..." / "…" ile biten (kesilmiş) değer aynen bırakılır ve düşük güvenlidir.
 * 7. Çubuk glifleri (I, l, 1, |) iki motor uzlaşsa da pikselde ayırt edilemez (`barGlyphRisk`): yalnız
 *    çubuklardan oluşan en az iki karakterli belirteç ("II", "lll"), tek başına küçük "l" belirteci
 *    ("oya | Kum" → "oya l Kum"), kelime başındaki "Mc"/"Mac" önekinden hemen sonra çubuk ("McIlgaz" →
 *    "Mcllgaz") ve kelime içinde düzensiz büyük/küçük harfli çubuk (küçük harften sonra "I", tümü büyük
 *    harfli kelimede "l") düşük güvenlidir. Tek başına "I" belirteci (zamir) kurala girmez.
 * 8. İki motorun UZLAŞTIĞI harf de pikselle denetlenir (`verifyAgreedChar`): i/ı/I/İ/l noktası ve boyu,
 *    ç/ş/ğ/ö/ü işareti, biçimi büyük/küçük harfte aynı olan harflerin (c, o, s, u, v, w, x, z…) boyu. İki
 *    motorun konumunda da KESİN çelişki varsa değer düşük güvenlidir; değer asla yeniden yazılmaz, karar
 *    verilemeyen test uzlaşmayı düşürmez. İki motor bitişik okuduğu harflerin arasında açıkça kelime
 *    boyunda mürekkep aralığı varsa da ("mavirn") değer düşük güvenlidir.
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

/**
 * Boy sınıfı eşikleri. Boylar, her bileşenin kendi x konumundaki yerel taban çizgisinden ölçülür
 * (eğik fotoğrafta taban çizgisi satır boyunca kayar; tek bir medyan taban kullanılmaz):
 * - x-yüksekliği: komşu harf gövdelerinin en kısa boy kümesinin (en kısanın 1,15 katına kadar)
 *   medyanı; büyük harf/çıkıntı yüksekliği: x-yüksekliğinin en az 1,2 katı olan boyların medyanı;
 * - kısa gövde: boy ≤ 1,15 × x-yüksekliği ve ≤ 0,85 × büyük harf yüksekliği;
 * - uzun gövde: boy ≥ 0,9 × büyük harf yüksekliği ve ≥ 1,2 × x-yüksekliği;
 * - arada kalan ya da tek boy sınıflı satır: karar yok (`null`, değer düşük güvenli).
 */
export const X_HEIGHT_CLUSTER_RATIO = 1.15;
export const CAP_MIN_X_RATIO = 1.2;
export const SHORT_MAX_X_RATIO = 1.15;
export const SHORT_MAX_CAP_RATIO = 0.85;
export const TALL_MIN_CAP_RATIO = 0.9;
export const TALL_MIN_X_RATIO = 1.2;
/** Taban çizgisi eğimi sınırı (≈ 8,5°) */
const MAX_BASELINE_SLOPE = 0.15;

interface TextMetrics {
  /** x konumundaki yerel taban çizgisi */
  baselineAt: (x: number) => number;
  bodies: InkComponent[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function centerX(c: { x0: number; x1: number }): number {
  return (c.x0 + c.x1) / 2;
}

function lineHeightOf(evidence: LineEvidence): number {
  return Math.max(1, evidence.lineBox.y1 - evidence.lineBox.y0);
}

/**
 * Satır bandıyla örtüşen, gürültü olmayan bileşenler. Kırpmanın üst kenarına değip satır kutusunun düşey
 * ortasından önce biten (ya da alt kenarına değip ortadan sonra başlayan) parça komşu satırın kesilmiş
 * glifidir: bu satırın gövdesi taban çizgisine, yani ortanın altına iner. Üst üste binen satırlarda bu
 * parçalar boy sınıflarını bozar (x-yüksekliği yarıya iner, zincir aralığı düşen kelimeye yetmez).
 */
function textComponents(evidence: LineEvidence): InkComponent[] {
  const lineH = lineHeightOf(evidence);
  const minArea = Math.max(2, (lineH * lineH) / 400);
  const midY = (evidence.lineBox.y0 + evidence.lineBox.y1) / 2;
  return evidence.components.filter(
    (c) =>
      c.area >= minArea &&
      c.y1 > evidence.lineBox.y0 - lineH * 0.1 &&
      c.y0 < evidence.lineBox.y1 + lineH * 0.1 &&
      c.y1 - c.y0 < lineH * 1.6 &&
      !(c.y0 <= 0 && c.y1 < midY) &&
      !(c.y1 >= evidence.height && c.y0 > midY),
  );
}

/**
 * Gövdelerin alt kenarlarından sağlam doğru uydurması (Siegel tekrarlı medyanı): her gövde için
 * yatayda yeterince uzak diğer gövdelere olan eğimlerin medyanı, sonra bunların medyanı. Gövdelerin
 * yarıya yakını sapkın olsa da (alt uzantılı harfler g, p, y, ç/ş çengeli; az harfli satır) eğim
 * bozulmaz. Kesişim, tabana oturan gövdelerin medyanından alınır.
 */
function fitBaseline(bodies: readonly InkComponent[], lineH: number): (x: number) => number {
  const points = bodies.map((c) => ({ x: centerX(c), y: c.y1 }));
  const perPoint: number[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const slopes: number[] = [];
    for (let j = 0; j < points.length; j += 1) {
      const dx = points[j].x - points[i].x;
      if (j !== i && Math.abs(dx) >= lineH * 0.5) slopes.push((points[j].y - points[i].y) / dx);
    }
    if (slopes.length > 0) perPoint.push(median(slopes));
  }
  const slope =
    perPoint.length > 0 ? Math.max(-MAX_BASELINE_SLOPE, Math.min(MAX_BASELINE_SLOPE, median(perPoint))) : 0;
  const residuals = points.map((p) => p.y - slope * p.x);
  const first = median(residuals);
  const onBase = residuals.filter((r) => r <= first + lineH * 0.12);
  const intercept = onBase.length > 0 ? median(onBase) : first;
  return (x: number) => intercept + slope * x;
}

function textMetrics(evidence: LineEvidence): TextMetrics | null {
  const comps = textComponents(evidence);
  if (comps.length === 0) return null;
  const maxH = Math.max(...comps.map((c) => c.y1 - c.y0));
  const bodies = comps.filter((c) => c.y1 - c.y0 >= maxH * 0.4);
  if (bodies.length === 0) return null;
  return { baselineAt: fitBaseline(bodies, lineHeightOf(evidence)), bodies };
}

function overlapX(c: { x0: number; x1: number }, x0: number, x1: number): number {
  return Math.min(c.x1, x1) - Math.max(c.x0, x0);
}

export type CaseHint = "upper" | "lower" | null;

/** Bileşenin harf gövdesi tepesi (boğazla bağlı nokta hariç) */
function bodyTop(c: InkComponent): number {
  return c.neckY ?? c.y0;
}

/** Gövdenin kendi x konumundaki yerel taban çizgisinden yüksekliği */
function heightAboveBase(metrics: TextMetrics, c: InkComponent, top: number = bodyTop(c)): number {
  return metrics.baselineAt(centerX(c)) - top;
}

interface HeightClasses {
  xHeight: number;
  /** Büyük harf/çıkıntı yüksekliği; komşularda yalnız tek boy sınıfı varsa `null` */
  capHeight: number | null;
}

/** Komşu gövde boylarından x-yüksekliği ve büyük harf yüksekliği */
function heightClasses(heights: readonly number[]): HeightClasses | null {
  const positive = heights.filter((h) => h > 0);
  if (positive.length === 0) return null;
  const minH = Math.min(...positive);
  const xHeight = median(positive.filter((h) => h <= minH * X_HEIGHT_CLUSTER_RATIO));
  const upper = positive.filter((h) => h >= xHeight * CAP_MIN_X_RATIO);
  return { xHeight, capHeight: upper.length > 0 ? median(upper) : null };
}

/** Gövde boyu sınıfı: `false` x-yüksekliğinde (kısa), `true` büyük harf boyunda, `null` belirsiz */
export function stemHeightClass(height: number, classes: HeightClasses): boolean | null {
  if (classes.capHeight === null) return null;
  if (height <= classes.xHeight * SHORT_MAX_X_RATIO && height <= classes.capHeight * SHORT_MAX_CAP_RATIO) {
    return false;
  }
  if (height >= classes.capHeight * TALL_MIN_CAP_RATIO && height >= classes.xHeight * TALL_MIN_X_RATIO) {
    return true;
  }
  return null;
}

/** Konumdaki gövdenin komşuları (±3 satır yüksekliği) ve boy sınıfları */
function neighbourClasses(
  metrics: TextMetrics,
  body: InkComponent,
  lineH: number,
): { classes: HeightClasses; heights: number[] } | null {
  const cx = centerX(body);
  // Kırpmanın üst kenarına değen gövdenin boyu bilinmez (kırpma kesmiş olabilir): sınıfı kurmaz
  const neighbours = metrics.bodies.filter(
    (c) => c !== body && c.y0 > 0 && Math.abs(centerX(c) - cx) <= lineH * 3,
  );
  if (neighbours.length === 0) return null;
  const heights = neighbours.map((c) => heightAboveBase(metrics, c));
  const classes = heightClasses(heights);
  return classes ? { classes, heights } : null;
}

type DotResult = { dot: boolean | null; tall: boolean | null } | null;

/**
 * Nokta adayının biçimi (J3): boyu ≤ 0,4 × harf boyu, genişliği gövdenin çizgi kalınlığının (alan / boy;
 * serifli gövdede kutu genişliğinden dardır) %50–%150'si ve genişliğinin en az yarısı gövdenin üstünde.
 * Kırpmanın ya da yoklamanın kenarına değen (kesilmiş) bileşen ve başka satırın glifine ait mürekkep asla
 * nokta değildir.
 */
const DOT_MAX_HEIGHT_RATIO = 0.4;
const DOT_WIDTH_TOLERANCE = 0.5;
const DOT_STEM_OVERLAP_RATIO = 0.5;
/** Noktanın alt kenarı gövde tepesinin en çok bu kadar (× harf boyu) üstünde */
const DOT_MAX_GAP_RATIO = 0.6;
/**
 * Başka satırın glifi: tamamı gövde tepesinin üstünde kalan, nokta boyundan büyük bileşen. Ona bu kadar
 * (× harf boyu) yakın küçük mürekkep (çengel, alt uzantı ucu, nokta, virgül) o glifin parçasıdır.
 */
const OTHER_ROW_TOUCH_RATIO = 0.25;

/**
 * Nokta/işaret aranan bileşenler: yoklama varsa onun bileşenleri ve kırpmanın kesilmemiş bileşenleri (kırpmanın
 * kestiği parçanın bütünü yoklamadadır), yoksa yalnız kırpmanınkiler
 */
interface MarkPool {
  comps: readonly InkComponent[];
  /** Bileşen havuzun kenarına değiyor (kesilmiş; gerçek biçimi bilinmez) */
  clipped: (c: InkComponent) => boolean;
  /** Havuz bu düşey konumu ve yatay aralığı görüyor mu */
  observes: (y: number, x0: number, x1: number) => boolean;
}

function markPool(evidence: LineEvidence): MarkPool {
  const ctx = evidence.context;
  const cropClipped = (c: InkComponent) =>
    c.y0 <= 0 || c.y1 >= evidence.height || c.x0 <= 0 || c.x1 >= evidence.width;
  if (ctx && ctx.components.length > 0) {
    const top = ctx.y0 ?? 0;
    const bottom = ctx.y1 ?? evidence.height;
    return {
      comps: [...ctx.components, ...evidence.components.filter((c) => !cropClipped(c))],
      clipped: (c) => c.y0 <= top || c.y1 >= bottom || c.x0 <= ctx.x0 || c.x1 >= ctx.x1,
      observes: (y, x0, x1) => y >= top && x0 >= ctx.x0 && x1 <= ctx.x1,
    };
  }
  return {
    comps: evidence.components,
    clipped: cropClipped,
    observes: (y, x0, x1) => y >= 0 && x0 >= 0 && x1 <= evidence.width,
  };
}

function boxGap(a: InkComponent, b: InkComponent): number {
  return Math.max(0, a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1);
}

/**
 * Küçük mürekkep başka satırın glifine mi ait? Tamamı `edge`in üstünde (`above`: üst satır) ya da altında
 * (`below`: alt satır) kalan nokta boyundan büyük bir bileşene `OTHER_ROW_TOUCH_RATIO` × harf boyundan
 * yakınsa ve kendi gövdesine (`own`) o gliften daha yakın değilse (üst satırın alt uzantısı, çengeli, virgülü;
 * alt satırın "İ" noktası, şapkası). Gövdesine daha yakın işaret bu satırındır: sıkı satır aralığında üst
 * satırın alt uzantısı "İ" noktasının çaprazında birkaç piksel ötede kalabilir.
 */
function belongsToOtherRow(
  c: InkComponent,
  own: InkComponent | null,
  comps: readonly InkComponent[],
  edge: number,
  span: number,
  side: "above" | "below" = "above",
): boolean {
  const ownGap = own === null ? Number.POSITIVE_INFINITY : boxGap(c, own);
  return comps.some(
    (g) =>
      g !== c &&
      g !== own &&
      g.y1 - g.y0 > span * DOT_MAX_HEIGHT_RATIO &&
      (side === "above" ? g.y1 <= edge + 1 : g.y0 >= edge - 1) &&
      boxGap(c, g) <= span * OTHER_ROW_TOUCH_RATIO &&
      boxGap(c, g) <= ownGap,
  );
}

/** Noktası aranan gövde bölgesi: yatay aralık, gövde tepesi ve çizgi kalınlığı (bilinmiyorsa `null`) */
interface StemRegion {
  x0: number;
  x1: number;
  top: number;
  /** Gövdenin ortalama çizgi kalınlığı (alan / boy); kaynaşmış gövdede bilinmez: nokta biçimi sınanamaz */
  stroke: number | null;
  /** Gövde kırpmanın üst kenarına değiyor: tepesi (ve penceresi) bilinmez */
  cut: boolean;
}

function stemRegion(stem: InkComponent): StemRegion {
  const top = bodyTop(stem);
  return { x0: stem.x0, x1: stem.x1, top, stroke: stem.area / Math.max(1, stem.y1 - top), cut: stem.y0 <= 0 };
}

/**
 * Gövdenin üstündeki nokta kanıtı. `dot`: `true` var, `false` KESİN yok, `null` karar yok. `possible`: nokta
 * olabilecek ama nokta sayılmayan mürekkep var; noktasız harf onunla kanıtlanamaz.
 * - var: boğaz (bağlı nokta) ya da pencerede nokta biçiminde, kesilmemiş, başka satıra ait olmayan ve alt
 *   kenarı gövdeye `DOT_MAX_GAP_RATIO` × harf boyundan yakın bileşen;
 * - kesin yok: gövde kırpmada kesilmemiş, `DOT_WINDOW_RATIO` × harf boyu pencere tamamen görülmüş ve
 *   pencerede nokta boyunda (≤ 0,4 × harf boyu) mürekkep yok. Nokta boyunda ama nokta sayılmayan mürekkep
 *   (kesilmiş, biçimsiz, başka satırın) kararı engeller. Nokta olmayan büyük mürekkep (V/Y kolu, j, harf
 *   gövdesi, üst satırın glifi) yalnız `strict` kipte engeller.
 * - olası nokta (`possible`): nokta sayılmayan nokta boyunda mürekkep ya da tamamı gövde tepesinin üstünde
 *   kalıp alt kenarı nokta bölgesine (`DOT_MAX_GAP_RATIO`) inen büyük mürekkep (gerçek nokta üst satırın alt
 *   uzantısına kaynamış olabilir).
 */
function dotAbove(
  evidence: LineEvidence,
  region: StemRegion,
  span: number,
  strict: boolean,
  stem: InkComponent | null,
): { dot: boolean | null; possible: boolean } {
  if (stem !== null && stem.neckY !== null) return { dot: true, possible: false };
  if (region.cut) return { dot: null, possible: false };
  const { top } = region;
  const pool = markPool(evidence);
  const windowTop = top - span * DOT_WINDOW_RATIO;
  let seen = false;
  let blocked = false;
  let possible = false;
  for (const c of pool.comps) {
    if (c === stem || c.area < 2 || overlapX(c, region.x0, region.x1) <= 0) continue;
    if (!(c.y1 > windowTop && c.y0 < top - 1)) continue;
    const above = c.y1 <= top + 1;
    const small = c.y1 - c.y0 <= span * DOT_MAX_HEIGHT_RATIO && above;
    if (!small) {
      if (strict) blocked = true;
      if (above && top - c.y1 <= span * DOT_MAX_GAP_RATIO) possible = true;
      continue;
    }
    const w = c.x1 - c.x0;
    const shaped =
      region.stroke !== null &&
      w >= region.stroke * (1 - DOT_WIDTH_TOLERANCE) &&
      w <= region.stroke * (1 + DOT_WIDTH_TOLERANCE) &&
      overlapX(c, region.x0, region.x1) >= w * DOT_STEM_OVERLAP_RATIO;
    const dot =
      shaped &&
      !pool.clipped(c) &&
      top - c.y1 <= span * DOT_MAX_GAP_RATIO &&
      !belongsToOtherRow(c, stem, pool.comps, top, span);
    if (dot) seen = true;
    else {
      possible = true;
      blocked = true;
    }
  }
  if (seen) return { dot: true, possible };
  const dot = blocked || !pool.observes(windowTop, region.x0, region.x1) ? null : false;
  return { dot, possible };
}

/**
 * Nokta testi. `cx` karakterin merkez x'idir. Gövde: bu x'e en yakın harf gövdesi bileşeni.
 * - Nokta: gövdenin üstünde, yatayda onunla örtüşen ayrı küçük bileşen ya da gövdenin üst
 *   kısmındaki ince boğaz (nokta kenar yumuşatmasıyla gövdeye bağlanmış).
 * - Uzun/kısa: gövdenin yerel taban çizgisinden boyu, komşu gövdelerin (±3 satır yüksekliği)
 *   x-yüksekliği ve büyük harf yüksekliğiyle karşılaştırılır (`stemHeightClass`). Yakında iki ayrı
 *   boy sınıfı yoksa ya da boy iki sınıfın arasındaysa `tall` = `null`.
 */
export function dotTest(evidence: LineEvidence, cx: number): DotResult {
  const result = dotTestAt(evidence, cx);
  return result ? { dot: result.dot, tall: result.tall } : null;
}

/**
 * `dotTest` ile aynı; kararın dayandığı gövde bileşenini de döndürür. Nokta kanıtı katıdır (`dotAbove`,
 * `strict`): çelişkili okumada "nokta yok" (`ı`) yüksek güven verebildiğinden pencerede herhangi bir
 * mürekkep kararı engeller.
 */
function dotTestAt(
  evidence: LineEvidence,
  cx: number,
): { dot: boolean | null; tall: boolean | null; stem: InkComponent } | null {
  const metrics = textMetrics(evidence);
  if (!metrics) return null;
  const lineH = lineHeightOf(evidence);
  const halfW = Math.max(2, lineH * 0.12);
  const near = metrics.bodies
    .filter((c) => overlapX(c, cx - halfW, cx + halfW) > 0)
    .sort((a, b) => Math.abs(centerX(a) - cx) - Math.abs(centerX(b) - cx));
  const stem = near[0];
  if (!stem) return null;
  // Gövde çubuk biçiminde değilse (bitişik harf öbeği, geniş harf) bu konumda karar verilemez
  if (stem.x1 - stem.x0 > (stem.y1 - bodyTop(stem)) * 0.6) return null;
  const scale = neighbourClasses(metrics, stem, lineH);
  if (!scale) return null;
  const span = Math.max(1, scale.classes.capHeight ?? Math.max(...scale.heights));
  const top = bodyTop(stem);
  const dot = dotAbove(evidence, stemRegion(stem), span, true, stem).dot;
  // Kırpmanın üst kenarına değen gövdenin boyu bilinmez
  const tall = stem.y0 > 0 ? stemHeightClass(heightAboveBase(metrics, stem, top), scale.classes) : null;
  return { dot, tall, stem };
}

/**
 * Türkçe işaret testi sonucu.
 * - `present`: işaret pikselde var (`true`), yok (`false`) ya da test yapılamadı (`null`).
 * - `certain`: "yok" kararı kesin mi? Yalnız gövde kendi boy sınıfındaysa (işaret gövdeye kaynamış
 *   olamaz), işaretin düşeceği bölge kırpmanın içindeyse ve gövde taban çizgisine oturuyorsa kesindir.
 */
export interface MarkResult {
  present: boolean | null;
  certain: boolean;
  body: InkComponent | null;
  /**
   * İşaret gövdeye bitişik mi görüldü (ç/ş: gövde taban çizgisinin altına sarkıyor)? Bitişik "çengel"
   * gövdeyi dikine kesen bir çizgi de olabilir ("$"): uzlaşılan işaretli harfte gövdenin boyu ayrıca
   * denetlenir (`contradictsAt`).
   */
  attached?: boolean;
  /**
   * İşaret olabilecek ama işaret sayılmayan mürekkep var (kesilmiş, başka satırın glifine yakın ya da
   * işaret bölgesine inen başka satır mürekkebi): taban harfi onunla kanıtlanamaz (J6).
   */
  possible?: boolean;
}

/**
 * Tek bir c/s/ç/ş gövdesi kendi boy sınıfının (küçük harfte x-yüksekliği, büyük harfte büyük harf
 * boyu; tek boy sınıflı satırda o sınıf) en çok ~1,3 katı genişliktedir. Daha geniş gövde birden çok
 * harfin kaynaşmasıdır. Komşu boy sınıfı kurulamıyorsa genişlik yargılanamaz; gövde kaynaşmış sayılır
 * (karar yok).
 */
export const FUSED_BODY_WIDTH_RATIO = 1.3;

function isFusedBody(body: InkComponent, isUpper: boolean, classes: HeightClasses | null): boolean {
  if (classes === null) return true;
  const reference = isUpper ? (classes.capHeight ?? classes.xHeight) : classes.xHeight;
  if (!(reference > 0)) return true;
  return body.x1 - body.x0 > reference * FUSED_BODY_WIDTH_RATIO;
}

/**
 * Türkçe işaret testi: ğ/ö/ü için gövdenin üstünde ayrı küçük bileşen, ç/ş için yerel taban
 * çizgisinin altına sarkan çengel (gövdeye bitişik ya da ayrı). c/s gövdesi tek harften genişse
 * (kaynaşmış harfler) test yapılmaz.
 */
export function markTest(evidence: LineEvidence, base: string, x0: number, x1: number): MarkResult {
  const none: MarkResult = { present: null, certain: false, body: null };
  const metrics = textMetrics(evidence);
  if (!metrics) return none;
  const lineH = lineHeightOf(evidence);
  const cx = (x0 + x1) / 2;
  const halfW = Math.max(2, (x1 - x0) / 2);
  const bodies = metrics.bodies
    .filter((c) => overlapX(c, cx - halfW, cx + halfW) > 0)
    .sort((a, b) => Math.abs(centerX(a) - cx) - Math.abs(centerX(b) - cx));
  const body = bodies[0];
  if (!body) return none;
  const bodyH = Math.max(1, body.y1 - body.y0);
  const scale = neighbourClasses(metrics, body, lineH);
  const span = Math.max(1, scale ? (scale.classes.capHeight ?? Math.max(...scale.heights)) : bodyH);
  const baseline = metrics.baselineAt(centerX(body));
  const lower = base.toLowerCase();
  const isUpper = base !== lower;
  const pool = markPool(evidence);

  if (lower === "c" || lower === "s") {
    // Gövde tek harften geniş (bitişik harf öbeği, ör. "sy"): taban çizgisinin altındaki mürekkep
    // komşu harfin alt uzantısı olabilir; çengel bu harfe yüklenemez, karar verilmez
    if (isFusedBody(body, isUpper, scale?.classes ?? null)) return none;
    if (body.y1 > baseline + span * 0.12) return { present: true, certain: true, body, attached: true };
    // Ayrı çengel: kesilmemiş ve alt satırın glifine (ör. "İ" noktası) ait olmayan mürekkep (J6)
    const minArea = Math.max(2, (lineH * lineH) / 400);
    let possibleBelow = false;
    for (const c of pool.comps) {
      if (c === body || c.area < minArea || c.y1 - c.y0 >= lineH * 1.6) continue;
      if (!(c.y0 >= body.y1 - 1 && c.y0 - body.y1 <= bodyH * 0.5 && overlapX(c, body.x0, body.x1) > 0)) continue;
      if (!pool.clipped(c) && !belongsToOtherRow(c, body, pool.comps, body.y1, span, "below")) {
        return { present: true, certain: true, body };
      }
      possibleBelow = true;
    }
    const certain =
      !possibleBelow &&
      scale !== null &&
      body.y1 <= baseline + span * 0.08 &&
      evidence.height - body.y1 >= span * 0.2;
    return { present: false, certain, body, possible: possibleBelow };
  }

  // Üst işaret: kesilmemiş ve üst satırın glifine ait olmayan küçük mürekkep (J6). Tamamı gövdenin üstünde
  // kalıp işaret bölgesine inen büyük mürekkep (üst satırın alt uzantısı) gerçek işareti örtebilir: olası
  let possible = false;
  for (const c of pool.comps) {
    if (c === body || c.area < 2 || overlapX(c, body.x0, body.x1) <= 0) continue;
    if (!(c.y1 <= body.y0 + 1 && body.y0 - c.y1 <= bodyH * 0.8)) continue;
    if (c.y1 - c.y0 > bodyH * 0.6) {
      possible = true;
      continue;
    }
    if (!pool.clipped(c) && !belongsToOtherRow(c, body, pool.comps, body.y0, span)) {
      return { present: true, certain: true, body };
    }
    possible = true;
  }
  // İşaret gövdeye kaynamışsa gövde kendi boy sınıfından uzun görünür; o zaman "yok" kesin değildir
  let certain = false;
  if (scale !== null) {
    const h = heightAboveBase(metrics, body, body.y0);
    const { xHeight, capHeight } = scale.classes;
    const fitsClass = isUpper
      ? h <= (capHeight ?? Math.max(...scale.heights)) * 1.1
      : capHeight !== null && h <= xHeight * SHORT_MAX_X_RATIO && h <= capHeight * SHORT_MAX_CAP_RATIO;
    const room = body.y0 >= Math.max(2, span * 0.2);
    certain = fitsClass && room && !possible;
  }
  return { present: false, certain, body, possible };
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

/**
 * Satırın kararlı harf boyu: gövde tepelerinin yerel taban çizgisinden yüksekliklerinden büyük harf
 * boyu (tek boy sınıflı satırda o sınıf). Alt uzantılar (g, p, y) ve satır kutusunun dikey payı bu
 * ölçüyü değiştirmez; sayfa satır kutusu yüksekliği ise alt uzantıya göre ~%25 oynar. Ölçülemezse
 * `null`.
 */
export function stableTextHeight(evidence: LineEvidence): number | null {
  const classes = lineHeightClasses(evidence);
  if (!classes) return null;
  const height = classes.capHeight ?? classes.xHeight;
  return height > 0 ? height : null;
}

/** Satırın yerel taban çizgisi (gövdelerin alt kenarlarından sağlam doğru); ölçülemezse `null` */
export function lineBaseline(evidence: LineEvidence): ((x: number) => number) | null {
  return textMetrics(evidence)?.baselineAt ?? null;
}

/**
 * Satırın tüm gövdelerinden boy sınıfları (x-yüksekliği ve büyük harf boyu; tek boy sınıflı satırda
 * `capHeight` = `null`). Ölçülemezse `null`.
 */
export function lineHeightClasses(evidence: LineEvidence): { xHeight: number; capHeight: number | null } | null {
  const metrics = textMetrics(evidence);
  if (!metrics) return null;
  const classes = heightClasses(metrics.bodies.map((c) => heightAboveBase(metrics, c)));
  return classes && classes.xHeight > 0 ? classes : null;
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

/**
 * İki motorun bitişik okuduğu harfler arasında AÇIKÇA kelime boyunda aralık: ≥ 0,23 × satır yüksekliği ve
 * ≥ 1,75 × medyan harf arası (kelime aralığının birinci koşulu). Sıkı aralıklı yazıda medyan harf arası
 * 1 px olabildiğinden "≥ 3 × harf arası" koşulu bitişik uzlaşmayı düşürmeye yetmez.
 */
function clearWordGap(m: GapMeasure): boolean {
  if (m.widest <= 0 || m.medianGap <= 0) return false;
  return m.widest >= m.lineHeight * SPACE_WORD_LINE_RATIO && m.widest >= m.medianGap * SPACE_WORD_GLYPH_RATIO;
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

/** Yalnız çubuk gliflerinden (I, l, 1, |) oluşan belirteç */
const BAR_ONLY_TOKEN = /^[Il1|]{2,}$/u;
/**
 * Kelime başındaki "Mc"/"Mac" önekinden hemen sonra çubuk glifi: "McIlgaz" ile "Mcllgaz" pikselde aynıdır ve
 * önekten sonra büyük harf düzenli olduğundan yanlış okumanın büyük/küçük harf düzeni de düzenli görünür
 */
const MC_BAR = /(?:^|[^\p{L}])Ma?c[Il1|]/u;

/**
 * Uzlaşılan değerde bile güvenilmeyen çubuk glifi (bkz. kural 7): çubukların I/l/1/| ayrımı pikselde
 * yapılamaz, iki motor aynı yanlış çubuğu okuyabilir ("Il" → "II", "KIRAN" → "KlRAN"). Dönüş: gerekçe ya
 * da `null`.
 * - (a) en az iki karakterli, yalnız çubuklardan oluşan belirteç;
 * - (b) kelime içinde düzensiz harf büyüklüğü: küçük harften hemen sonra büyük "I" ya da diğer
 *   harflerinin tümü büyük olan kelimede küçük "l".
 */
export function barGlyphRisk(text: string): string | null {
  for (const token of text.trim().split(/\s+/u)) {
    if (token.length === 0) continue;
    if (BAR_ONLY_TOKEN.test(token) || token === "l") return `bar-token:${token}`;
    if (MC_BAR.test(token)) return `bar-mc:${token}`;
    const chars = [...token];
    const others = chars.filter((c) => /\p{L}/u.test(c) && !BAR_GLYPHS.has(c));
    const allCaps = others.length > 0 && others.every(isUpper);
    for (let i = 0; i < chars.length; i += 1) {
      const prev = chars[i - 1];
      if (chars[i] === "I" && prev !== undefined && isLower(prev) && !BAR_GLYPHS.has(prev)) {
        return `bar-case:${token}`;
      }
      if (chars[i] === "l" && allCaps) return `bar-case:${token}`;
    }
  }
  return null;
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

/** Tek motorlu okumada (diğeri yok) metin aynen alınır ve düşük güvenlidir */
function singleEngine(reading: EngineReading, notes: string[]): MergedLine {
  const text = reading.text.normalize("NFC").replace(/\s+/gu, " ").trim();
  notes.push("single-engine");
  return { text, confidence: "low", notes };
}

const MARK_OF: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(TURKISH_MARKED).map(([marked, base]) => [base, marked]),
);

/** Uzlaşılan çubuk harfin (i/ı/I/İ/l) gövdesi: çubuk ya da serifli çubuk (genişlik ≤ bu oran × boy) */
const AGREED_STEM_WIDTH_RATIO = 0.8;
/**
 * Kesin nokta yokluğu: gövde tepesinin üstünde harf boyunun bu oranı kadar bölge görülmüş (kırpmada ya da
 * yoklamada) ve gövdenin yatay aralığında nokta boyunda mürekkep içermemeli
 */
const DOT_WINDOW_RATIO = 0.7;

/**
 * Uzlaşılan i/ı/I/İ/l konumunun piksel kanıtı. `dotTest`ten farkı: gövde biçimi serifli çubuğa izin verir
 * (Georgia "ı" gövdesi boyunun ~0,66'sı genişliğindedir; `dotTest` buna karar vermez) ve nokta kırpmanın
 * düşey payının üstünde de yoklama bileşenlerinde (`InkContext`) aranır. `dot`: `true` nokta var, `false`
 * nokta KESİN yok (pencere görüldü ve boş), `null` karar yok. `tall`: gövde boy sınıfı (`stemHeightClass`).
 */
function agreedStemEvidence(
  evidence: LineEvidence,
  glyph: GlyphBox,
): { stem: InkComponent; dot: boolean | null; possibleDot: boolean; tall: boolean | null } | null {
  const metrics = textMetrics(evidence);
  if (!metrics) return null;
  const lineH = lineHeightOf(evidence);
  const halfW = Math.max(2, lineH * 0.12);
  const cx = (glyph.x0 + glyph.x1) / 2;
  // Gövde: glif kutusuyla (ya da merkezin ±halfW çevresiyle) örtüşen ÇUBUK biçimli gövdelerin merkeze en
  // yakını. Motorun kutusu harften geniş olabilir ve merkezi komşu harfe düşebilir ("jıv": "i" kutusunun
  // merkezi "v" üstünde); o konumda test atlanırsa "iki konumda da çelişki" kuralı hiç sağlanmaz
  const isBar = (c: InkComponent) => c.x1 - c.x0 <= (c.y1 - bodyTop(c)) * AGREED_STEM_WIDTH_RATIO;
  const stem = metrics.bodies
    .filter(
      (c) => isBar(c) && (overlapX(c, cx - halfW, cx + halfW) > 0 || overlapX(c, glyph.x0, glyph.x1) > 0),
    )
    .sort((a, b) => Math.abs(centerX(a) - cx) - Math.abs(centerX(b) - cx))[0];
  if (!stem) {
    // Çubuk gövde yok: harf komşusuyla kaynaşmış olabilir ("ıv" sıkı harf aralığında tek bileşen). Kaynaşmış
    // gövdede noktanın biçimi sınanamaz ama glifin üstündeki pencere yine görülür: nokta boyunda mürekkep
    // yoksa nokta kesin yoktur, varsa noktasız harf kanıtlanamaz. Boy kararı verilmez.
    const body = metrics.bodies
      .filter((c) => overlapX(c, glyph.x0, glyph.x1) > 0)
      .sort((a, b) => Math.abs(centerX(a) - cx) - Math.abs(centerX(b) - cx))[0];
    if (!body) return null;
    const x0 = Math.max(body.x0, glyph.x0);
    const x1 = Math.min(body.x1, glyph.x1);
    if (x1 <= x0) return null;
    const fusedScale = neighbourClasses(metrics, body, lineH);
    const fusedSpan = Math.max(1, fusedScale ? (fusedScale.classes.capHeight ?? Math.max(...fusedScale.heights)) : body.y1 - body.y0);
    const region: StemRegion = { x0, x1, top: bodyTop(body), stroke: null, cut: body.y0 <= 0 };
    const { dot, possible } = dotAbove(evidence, region, fusedSpan, false, body);
    return { stem: body, dot, possibleDot: possible, tall: null };
  }
  const top = bodyTop(stem);
  const scale = neighbourClasses(metrics, stem, lineH);
  const span = Math.max(1, scale ? (scale.classes.capHeight ?? Math.max(...scale.heights)) : stem.y1 - top);
  const tall = scale && stem.y0 > 0 ? stemHeightClass(heightAboveBase(metrics, stem, top), scale.classes) : null;
  // Yokluk: pencere tamamen görüldü ve içinde NOKTA BOYUNDA (≤ 0,4 × harf boyu) mürekkep yok. Nokta olmayan
  // mürekkep (V/Y kolu, j, harf gövdesi, üst satırın ya da başlığın glifi) kararı engellemez: v6'da
  // pencerede herhangi bir mürekkep "karar yok" sayılıyordu ve iki motorun "ı" yerine okuduğu "i" yüksek
  // güvenli kalıyordu (F1). Nokta yalnız nokta biçimindeki, kesilmemiş ve başka satıra ait olmayan
  // bileşendir (F3: üst satırın kırpmada kesilmiş alt uzantısı "İ" noktası sanılıyordu)
  const { dot, possible } = dotAbove(evidence, stemRegion(stem), span, false, stem);
  return { stem, dot, possibleDot: possible, tall };
}

/**
 * Uzlaşılan harfin tek glif konumunda piksel denetimi (bkz. `verifyAgreedChar`). Dönüş: `true` piksel
 * harfle KESİN çelişiyor, `false` tutarlı ya da karar yok.
 * - `i`/`İ`: noktası kesin yok; `i` uzun ya da `İ` kısa gövde.
 * - `ı`/`I`/`l`: üstünde nokta var; `ı` uzun ya da `I`/`l` kısa gövde.
 * - Taban harfi (c, s, g, o, u ve büyükleri): işareti pikselde var.
 * - İşaretli harf: işareti bulunamadı (kesin olsun olmasın: uzlaşılan işaretli harf güvenilmez).
 */
function contradictsAt(ch: string, glyph: GlyphBox, evidence: LineEvidence): boolean {
  const marked = MARK_OF[ch];
  if (marked !== undefined) {
    // Taban harfi: işaret görüldü ya da işaret olabilecek mürekkep var (taban harfi kanıtlanamaz)
    const test = markTest(evidence, ch, glyph.x0, glyph.x1);
    return test.present === true || test.possible === true || caseShapeContradicts(ch, glyph, evidence);
  }
  const base = TURKISH_MARKED[ch];
  if (base !== undefined) {
    const test = markTest(evidence, base, glyph.x0, glyph.x1);
    if (test.present === false || caseShapeContradicts(ch, glyph, evidence)) return true;
    // Gövdeye bitişik çengel: gövde harfin boy sınıfını üstten aşıyorsa (dikine çizgi gövdenin üstünden de
    // taşar: Futura'da "$" iki motorca "Ş" okunur) ya da boy sınıfı kurulamıyorsa işaret doğrulanmış sayılmaz
    if (test.present === true && test.attached === true && test.body !== null) {
      return !bodyTopFitsCase(evidence, test.body, ch !== ch.toLowerCase());
    }
    return false;
  }
  if (ch === "i" || ch === "ı" || ch === "I" || ch === "İ" || ch === "l") {
    const test = agreedStemEvidence(evidence, glyph);
    if (!test) return false;
    const dotted = ch === "i" || ch === "İ";
    const shortLetter = ch === "i" || ch === "ı";
    // Noktasız harf, pencerede nokta olabilecek (nokta sayılmayan: başka satıra yakın, biçimsiz) mürekkep
    // varken kanıtlanamaz: o mürekkep gerçek nokta olabilir ("İ" noktası üst satırın alt uzantısına yakın)
    const dotContradicts = dotted ? test.dot === false : test.dot === true || test.possibleDot;
    return dotContradicts || (shortLetter ? test.tall === true : test.tall === false);
  }
  return caseShapeContradicts(ch, glyph, evidence);
}

/** Büyük harf gövdesinin tepesi en çok büyük harf boyunun bu katına uzanır (yuvarlak harf taşması) */
const CAP_TOP_OVERSHOOT_RATIO = 1.03;

/**
 * Gövdenin tepesi harf büyüklüğünün boy sınıfında mı? Büyük harf: yerel taban çizgisinden boyu ≤ 1,03 ×
 * komşuların büyük harf boyu; küçük harf: x-yüksekliği sınıfında. Komşu boy sınıfı kurulamıyorsa `false`.
 */
function bodyTopFitsCase(evidence: LineEvidence, body: InkComponent, upper: boolean): boolean {
  const metrics = textMetrics(evidence);
  if (!metrics) return false;
  const scale = neighbourClasses(metrics, body, lineHeightOf(evidence));
  if (!scale || scale.classes.capHeight === null) return false;
  if (body.y0 <= 0) return false;
  const h = heightAboveBase(metrics, body, body.y0);
  return upper
    ? h <= scale.classes.capHeight * CAP_TOP_OVERSHOOT_RATIO
    : h <= scale.classes.xHeight * SHORT_MAX_X_RATIO && h <= scale.classes.capHeight * SHORT_MAX_CAP_RATIO;
}

/**
 * Büyük ve küçük biçimi yalnız boyca ayrılan harfler (Futura'da küçük "s" büyük "S"nin küçültülmüşüdür:
 * iki motor "sus"u "SUS" okuyabilir)
 */
const CASE_SHAPE_LETTERS = new Set([..."cosuvwxzçöşü"]);
/** Tek harf gövdesi: genişlik ≤ bu oran × boy (daha genişi kaynaşmış harf öbeğidir) */
const CASE_SHAPE_WIDTH_RATIO = 1.6;

/**
 * Biçimi büyük/küçük harfte aynı olan harfin boyu harf büyüklüğüyle çelişiyor mu? Gövde glif konumuna en
 * yakın harf gövdesidir; komşu gövdelerde iki boy sınıfı kurulamıyorsa ya da gövde kaynaşmışsa karar yok.
 */
function caseShapeContradicts(ch: string, glyph: GlyphBox, evidence: LineEvidence): boolean {
  const lower = ch.toLowerCase();
  if (!CASE_SHAPE_LETTERS.has(lower)) return false;
  const metrics = textMetrics(evidence);
  if (!metrics) return false;
  const cx = (glyph.x0 + glyph.x1) / 2;
  const body = metrics.bodies
    .filter((c) => c.x0 <= cx && c.x1 >= cx)
    .sort((a, b) => Math.abs(centerX(a) - cx) - Math.abs(centerX(b) - cx))[0];
  if (!body || body.y0 <= 0 || body.x1 - body.x0 > (body.y1 - body.y0) * CASE_SHAPE_WIDTH_RATIO) return false;
  const scale = neighbourClasses(metrics, body, lineHeightOf(evidence));
  if (!scale) return false;
  const tall = stemHeightClass(heightAboveBase(metrics, body, body.y0), scale.classes);
  return ch === lower ? tall === true : tall === false;
}

/**
 * Değerin tüm harfleri biçimi büyük/küçük harfte aynı olan harflerse ve satırda iki boy sınıfı yoksa harf
 * büyüklüğü pikselden çıkarılamaz ("SUS" mu "sus" mu): değer düşük güvenlidir.
 */
function caseShapeAmbiguous(text: string, evidence: LineEvidence): boolean {
  const letters = [...text].filter((c) => /\p{L}/u.test(c));
  if (letters.length === 0 || !letters.every((c) => CASE_SHAPE_LETTERS.has(c.toLowerCase()))) return false;
  return lineHeightClasses(evidence)?.capHeight == null;
}

/**
 * Çelişen işaret çiftinin (ö/o, ş/s…) piksel kararı. İki motorun glif konumunda ayrı ayrı bakılır:
 * - `present`: işaret görüldü (tüm denenebilen konumlarda);
 * - `absent`: işaret yok ve kesin: iki konum da aynı gövdeye düşüyor, gövde kendi boy sınıfında,
 *   işaretin düşeceği bölge kırpmada;
 * - `absent-uncertain`: işaret görülmedi ama kanıt kesin değil (taban harfi, düşük güven);
 * - `unverified`: test yapılamadı ya da konumlar çelişti (işaretli harf, düşük güven).
 */
function markVerdict(
  evidence: LineEvidence,
  base: string,
  glyphs: readonly (GlyphBox | null)[],
): "present" | "absent" | "absent-uncertain" | "unverified" {
  const results = glyphs
    .filter((g): g is GlyphBox => g !== null)
    .map((g) => markTest(evidence, base, g.x0, g.x1))
    .filter((r) => r.present !== null);
  if (results.length === 0) return "unverified";
  if (results.every((r) => r.present === true)) return "present";
  if (!results.every((r) => r.present === false)) return "unverified";
  const sameBody = results.length === 2 && results[0].body === results[1].body;
  return sameBody && results.every((r) => r.certain) ? "absent" : "absent-uncertain";
}

/**
 * Motorların uzlaştığı harfin piksel denetimi (nokta: i/ı/I/İ/l; işaret: ş/s, ç/c, ğ/g, ö/o, ü/u). İki
 * motorun glif konumunda ayrı ayrı yapılır; yalnız İKİ konum da kesin çelişki gösterirse (motorların
 * karakter kutuları bir harf kayabilir: tek konum yetmez) harf pikselle çelişir: `false` döner ve değer
 * düşük güvenlidir. Değer ASLA yeniden yazılmaz; karar verilemeyen test uzlaşılan okumayı düşürmez.
 */
export function verifyAgreedChar(
  ch: string,
  glyphs: readonly (GlyphBox | null)[],
  evidence: LineEvidence,
): boolean {
  const present = glyphs.filter((g): g is GlyphBox => g !== null);
  if (present.length < 2) return true;
  return !present.every((g) => contradictsAt(ch, g, evidence));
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

  const ts = splitGlyphs(t);
  const ps = splitGlyphs(p);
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
        if (!verifyAgreedChar(ct, [gt, gp], evidence)) {
          low = true;
          notes.push(`pixel-contradicts:${ct}`);
        }
        out.push({ ch: ct, ...box(gt, gp), tIndex: op.t, pIndex: op.p, disputedBar: false });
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
        // Boy pikselden belirlenemezse büyük/küçük harf düzeni yalnız harfi seçer; tek başına
        // yüksek güven vermez
        const casing =
          test && test.dot && test.tall === null
            ? caseFromWord(ts.chars, ts.spaceAfter, op.t, ps.chars, op.p)
            : null;
        let ch: string;
        let disputedBar = false;
        if (test && test.dot && test.tall !== null) {
          ch = test.tall ? "İ" : "i";
          notes.push(`dot:${ct}/${cp}->${ch}`);
        } else if (test && test.dot && casing !== null) {
          ch = casing ? "İ" : "i";
          low = true;
          notes.push(`dot-casing:${ct}/${cp}->${ch}`);
        } else if (test && test.dot === false && test.tall === false) {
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
        const verdict = markVerdict(evidence, base, [gt, gp]);
        if (verdict === "absent" || verdict === "absent-uncertain") {
          out.push({ ch: base, ...box(gt, gp), tIndex: op.t, pIndex: op.p, disputedBar: false });
          if (verdict === "absent-uncertain") low = true;
          notes.push(`mark-${verdict}:${ct}/${cp}->${base}`);
        } else {
          out.push({ ch: marked, ...box(gt, gp), tIndex: op.t, pIndex: op.p, disputedBar: false });
          if (verdict === "unverified") low = true;
          notes.push(`mark${verdict === "unverified" ? "-unverified" : ""}:${ct}/${cp}->${marked}`);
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
    // İki motor da boşluk okumadı (ya da çift bir motorda yok): boşluk eklenmez. İki motor da bitişik
    // okuduysa ama aradaki mürekkep aralığı kelime boyundaysa ("mavirn") uzlaşma piksele aykırıdır
    if (tSpace !== true && pSpace !== true) {
      if (tSpace === false && pSpace === false) {
        if (clearWordGap(measureGap(evidence, (a.x0 + a.x1) / 2, (b.x0 + b.x1) / 2))) {
          low = true;
          notes.push(`space-missing@${i}`);
        }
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
      // Tek motorun okuduğu boşluk pikselde görülmedi: diğer motorun harf kutusu gerçek aralığı örtebilir
      // ("su ra" → Tesseract "sura", "r" kutusu aralığı kapsıyor, ölçülen aralık 0). Değer düşük güvenlidir
      low = true;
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
  if (caseShapeAmbiguous(text, evidence)) {
    notes.push("case-shape-ambiguous");
    low = true;
  }
  const barRisk = barGlyphRisk(text);
  if (barRisk !== null) {
    notes.push(barRisk);
    low = true;
  }
  return { text, confidence: low ? "low" : "high", notes };
}
