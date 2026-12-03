import { isTextLikeComponent, type InkComponent, type LineEvidence } from "./line-image";
import { lineBaseline, lineHeightClasses, stableTextHeight, type GlyphBox, type LineReading } from "./line-merge";
import type { OcrBbox } from "./types";

/**
 * Metin açıklığı denetimi: alan kırpmasının, satırdaki metnin TAMAMINI kapsayıp kapsamadığını ve
 * kırpmadaki mürekkebin iki motorun tanıdığı harflerle açıklanıp açıklanmadığını ölçer. Sayfa
 * geçişi bir kelimeyi düşürdüyse ("Nu Genea" → "Genea") alan kutusu yalnız kalan kelimeyi kapsar;
 * iki motor kırpmada aynı eksik metni okur ve uzlaşma yüksek güven verirdi. Bu denetim kutunun iki
 * yanındaki yoklama bölgesine (`LineEvidence.context`) bakar.
 *
 * Kural (genel, ad/dizgeye özel değil):
 * - Metin benzeri bileşen: satır bandıyla (yüksekliğinin en az yarısı kadar) örtüşen, satır
 *   kutusundan belirgin uzun olmayan (≤ 1,25 × satır yüksekliği; kapak/görsel kenarı değil),
 *   gürültü eşiğinden büyük mürekkep.
 * - Uzun mürekkep de zincire girer (`isTallBandInk`): satır kutusu yalnız kalan kelimelerden çıkar;
 *   kelimeler yalnız x-yüksekliğindeki harflerden oluşuyorsa ("mor") kutu x-yüksekliği boyundadır ve
 *   parantez, köşeli parantez, eğik çizgi, `$`, `{}` 1,25 katı aşar. Düşmüş "(Live)" böyle görünmez
 *   kalırdı. Satır bandının ortasını kesen, yoklamanın düşey kenarına değmeyen ve sağlam harf boyu
 *   ölçüsünün (`tallInkReference`) `TALL_INK_MAX_RATIO` katını aşmayan bileşen metin sayılır; daha uzunu
 *   kapak ya da ayraçtır.
 * - Açıklanan bileşen: Tesseract'ın bir harf kutusuyla ya da Paddle'ın bir harf adımıyla örtüşen.
 * - Açıklanan bileşenlerden başlayarak aralığı ≤ 1,0 × kararlı harf boyu (büyük harf boyu; alt
 *   uzantıdan bağımsız, `stableTextHeight`) olan komşu bileşenler aynı metin zinciridir (kelime
 *   aralığı harf boyunun ~0,3–0,5'i; sütun/kapak aralığı daha geniş). Harf boyu ölçülemezse
 *   0,8 × satır kutusu yüksekliği kullanılır.
 * - Zincirde açıklanmayan bileşen varsa ya da zincir yoklama bölgesinin kenarına dayanıyorsa metin
 *   eksiktir: alan yüksek güvenli olamaz (kırpma genişletilip yeniden okunur). Açık kenarda (bilinen
 *   sınır değil) "dayanmak" bir zincir aralığından yakın bitmek demektir: kenar harf ya da kelime
 *   arasına denk gelmişse metin kenarın ötesinde sürüyor olabilir. Kanıtlı (`hard`) sınırda (satırın
 *   kendi sıra rakamı, yan sütunun aynı satırdaki ilk glifi) metin biter; orada yalnız kenara değmek
 *   sayılır.
 * - Tahmini (`soft`) sınır (satırlar arası sütun kenarı) yoklamayı bitirmez: yoklama onun ötesine açık
 *   kenar olarak uzanır. Değer zinciri tahmini sınırı geçiyorsa (sınırın ötesinde, zincirden bir
 *   zincir aralığı içinde mürekkep varsa) metin eksiktir; okuma ve genişletme sınırı geçemediğinden
 *   alan düşük güvenli kalır.
 *
 * Değişmez: bir sütun sınırı okunanı sınırlayabilir, denetleneni asla. Tamlık yoklamasını yalnız satır
 * başına glif kanıtı bitirebilir.
 */

/** Zincir aralığı: kararlı harf boyuna (büyük harf boyu) oranla */
export const SPAN_CHAIN_GAP_RATIO = 1.0;
/** Harf boyu ölçülemezse zincir aralığı: satır kutusu yüksekliğine oranla */
export const SPAN_CHAIN_GAP_LINE_RATIO = 0.8;
/**
 * Sondaki tek başına rakam ("… 5") ancak sağında bu kadar (× kararlı harf boyu) boyunca satır bandında
 * mürekkep ve sınır yoksa yüksek güvenli olabilir (`trailingDigitClear`)
 */
export const TRAILING_DIGIT_CLEAR_RATIO = 3;
/**
 * Uzun mürekkep sınırı: sağlam harf boyu ölçüsünün (`tallInkReference`, ≈ büyük harf boyu) bu katı. Parantez
 * ve köşeli parantez büyük harf boyunun ~1,4–1,9 katıdır; liste kapağı ve ayraç çizgileri daha uzundur.
 */
export const TALL_INK_MAX_RATIO = 3;
/**
 * Yalnız x-yüksekliğindeki harflerden oluşan okumada (çıkıntısız küçük harfler) büyük harf boyu ölçülemez:
 * x-yüksekliğinin bu katı alınır (düşük x-yükseklikli Futura/Gill Sans'ta büyük harf ~1,5 × x-yüksekliği).
 */
export const X_ONLY_CAP_RATIO = 1.45;
/**
 * Anlamlı işaret (J2): metin süzgecinden geçmeyen küçük mürekkep (tırnak, derece, yıldız, yüzde, hançer…)
 * satırın düşey kapsamı içindeyse ve gürültü eşiğini aşıyorsa zincire girer. Kapsam yerel taban
 * çizgisinden yukarı `MARK_TOP_CAP_RATIO`, aşağı `MARK_BOTTOM_CAP_RATIO` × büyük harf boyu (ölçülemezse
 * x-yüksekliği × `X_ONLY_CAP_RATIO`). Eşik sayfa kutusundan değil harf boyundan çıkar: kutu yalnız kalan
 * kelimeleri kapsar ve x-yüksekliğindeki kutuda tırnak işareti "satır bandı" dışında kalır (F2).
 */
const MARK_TOP_CAP_RATIO = 1.35;
const MARK_BOTTOM_CAP_RATIO = 0.35;
/** Gürültü eşiği: işaretin büyük kenarı ≥ bu oran × x-yüksekliği ve alanı bu kenarlı karenin alanı kadar */
const MARK_MIN_SIZE_X_RATIO = 0.2;
/** Gövdesiz işaret: alt kenarı taban çizgisinin bu kadar (× x-yüksekliği) üstünde ya da boyu bundan kısa */
const LOOSE_MARK_RAISE_RATIO = 0.2;
const LOOSE_MARK_HEIGHT_RATIO = 0.5;

/** Çıkıntısı ve büyük harfi olmayan okuma: harfleri yalnız x-yüksekliğinde (alt uzantı serbest) */
const X_ONLY_TEXT = /^[acemnorsuvwxzgpqyıçşğöü\P{L}]*$/u;

export interface SpanCheck {
  /** Kırpma metnin tamamını kapsıyor ve tüm mürekkep açıklanıyor */
  complete: boolean;
  /**
   * Metin zincirinin aralığı (kırpma çerçevesinde). `y0/y1`: zincirdeki mürekkebin düşey aralığı; sayfa
   * kutusu yalnız x-yüksekliğindeki kelimeleri kapsıyorsa genişletilen okuma büyük harfleri ve uzun
   * mürekkebi kesmesin diye kutu düşeyde de buraya genişletilir.
   */
  extent: { x0: number; x1: number; y0?: number; y1?: number };
  /** Açıklanmayan bileşen sayısı (zincir içinde) */
  unexplained: number;
  /** Zincir yoklama bölgesinin kenarına dayanıyor (metin bölgenin dışına sürebilir) */
  touchesProbeEdge: boolean;
  /** Zincir tahmini (`soft`) bir sütun sınırını geçiyor: okuma sınırda kesilir, metin eksik kalır */
  crossesSoftBound: boolean;
  /**
   * Zincire bir zincir aralığından yakın, satır ortasını kesen ama boyu bilinmeyen mürekkep (uzun mürekkep
   * sınırını aşan ya da yoklamanın üst/alt kenarına değen; J6): içinde kaynaşmış bir harf olabilir
   */
  foreignInk: boolean;
  /**
   * Zincir, iki motorun okuduğu kırpmanın (kırpma çerçevesinde `0…evidence.width`) dışına taşıyor:
   * yoklamanın gördüğü bir glif kırpmada kesilmiş ya da hiç okunmamış olabilir. Kesik glif motorların bir
   * harfiyle örtüşüp "açıklanmış" görünebilir; bu yüzden zincirin TAMAMI kırpmada olmalıdır.
   */
  outsideCrop: boolean;
}

function lineHeightOf(evidence: LineEvidence): number {
  return Math.max(1, evidence.lineBox.y1 - evidence.lineBox.y0);
}

/**
 * Sağlam harf boyu ölçüsü (uzun mürekkep sınırının tabanı): satır kutusu yüksekliği ile gövdelerden
 * ölçülen büyük harf boyunun büyüğü. Tek boy sınıflı satırda okuma yalnız x-yüksekliğindeki harflerden
 * oluşuyorsa ("mor", "nova") sınıf x-yüksekliğidir; büyük harf boyu `X_ONLY_CAP_RATIO` ile tahmin edilir.
 * Kutu yalnız kalan kelimelerden çıktığından tek başına ölçü değildir.
 */
export function tallInkReference(reading: LineReading): number {
  const evidence = reading.evidence;
  const lineH = lineHeightOf(evidence);
  const classes = lineHeightClasses(evidence);
  const texts = [reading.tesseract?.text, reading.paddle?.text].filter((t): t is string => t !== undefined);
  const xOnly = texts.length > 0 && texts.every((t) => X_ONLY_TEXT.test(t.normalize("NFC")));
  const measured = classes === null ? 0 : (classes.capHeight ?? classes.xHeight);
  return xOnly && classes?.capHeight == null ? Math.max(lineH, measured) * X_ONLY_CAP_RATIO : Math.max(lineH, measured);
}

/**
 * Satırdan uzun metin mürekkebi (parantez, köşeli parantez, eğik çizgi, `$`, `{}`): satır kutusunun düşey
 * ortasını keser, gürültü eşiğinden büyüktür, `TALL_INK_MAX_RATIO` × sağlam harf boyunu aşmaz ve yoklama
 * bölgesinin üst/alt kenarına değmez (değen bileşenin boyu bilinmez: kapak, ayraç ya da görsel kenarı).
 */
function isTallBandInk(c: InkComponent, evidence: LineEvidence, tallMax: number): boolean {
  const lineBox = evidence.lineBox;
  const lineH = lineHeightOf(evidence);
  if (c.area < Math.max(2, (lineH * lineH) / 150)) return false;
  if (c.y1 - c.y0 > tallMax) return false;
  const midY = (lineBox.y0 + lineBox.y1) / 2;
  if (!(c.y0 < midY && c.y1 > midY)) return false;
  const top = evidence.context?.y0 ?? 0;
  const bottom = evidence.context?.y1 ?? evidence.height;
  return c.y0 > top && c.y1 < bottom;
}

/** Satırın düşey kapsamı ve işaret gürültü eşiği (bkz. `MARK_TOP_CAP_RATIO`); ölçülemezse `null` */
interface MarkBand {
  baselineAt: (x: number) => number;
  above: number;
  below: number;
  minSize: number;
  /**
   * İşaretle zincir arasındaki en büyük aralık: büyük harf boyu (yalnız x-yüksekliğindeki satırda tahmini).
   * Kararlı harf boyu böyle satırda x-yüksekliğidir; kelime aralığı ve simgenin yan boşluğu onu aşabilir
   * (Futura "sumo °": aralık 32, x-yüksekliği 31).
   */
  reach: number;
  xHeight: number;
}

function markBand(evidence: LineEvidence): MarkBand | null {
  const classes = lineHeightClasses(evidence);
  const baselineAt = lineBaseline(evidence);
  if (classes === null || baselineAt === null) return null;
  const cap = classes.capHeight ?? classes.xHeight * X_ONLY_CAP_RATIO;
  return {
    baselineAt,
    above: cap * MARK_TOP_CAP_RATIO,
    below: cap * MARK_BOTTOM_CAP_RATIO,
    minSize: Math.max(2, classes.xHeight * MARK_MIN_SIZE_X_RATIO),
    reach: cap * SPAN_CHAIN_GAP_RATIO,
    xHeight: classes.xHeight,
  };
}

/** Anlamlı işaret: tamamı satırın düşey kapsamında, gürültü eşiğinin üstünde */
function isSignificantMark(c: InkComponent, band: MarkBand): boolean {
  const base = band.baselineAt((c.x0 + c.x1) / 2);
  if (c.y0 < base - band.above || c.y1 > base + band.below) return false;
  return Math.max(c.x1 - c.x0, c.y1 - c.y0) >= band.minSize && c.area >= band.minSize * band.minSize * 0.5;
}

/**
 * Harf gövdesi olmayan işaret (aralığı `MarkBand.reach`): anlamlı işaret ve ya taban çizgisinden belirgin
 * yukarıda (tırnak, derece, yıldız) ya da x-yüksekliğinin yarısından kısa (nokta, virgül)
 */
function isLooseMark(c: InkComponent, band: MarkBand): boolean {
  if (!isSignificantMark(c, band)) return false;
  const base = band.baselineAt((c.x0 + c.x1) / 2);
  return c.y1 < base - band.xHeight * LOOSE_MARK_RAISE_RATIO || c.y1 - c.y0 < band.xHeight * LOOSE_MARK_HEIGHT_RATIO;
}

/**
 * Bileşenin kırpmanın düşey aralığına kırpılmış kopyası (alan orantılı). Yoklama bileşenleri bütün ölçülür;
 * x-yüksekliğindeki satır kutusunun üstüne taşan tırnak işareti bütünüyle bandın yarısından azını örter, kırpma
 * içindeki kopyası metin benzeridir (v5 davranışı, F2).
 */
function cropClippedCopy(c: InkComponent, evidence: LineEvidence): InkComponent | null {
  const y0 = Math.max(c.y0, 0);
  const y1 = Math.min(c.y1, evidence.height);
  if (y1 <= y0) return null;
  return { ...c, y0, y1, area: Math.round((c.area * (y1 - y0)) / Math.max(1, c.y1 - c.y0)) };
}

/**
 * Açıklık zincirine giren mürekkep: metin benzeri, satırdan uzun metin mürekkebi, kırpılmış kopyası metin
 * benzeri olan bileşen (`text`) ya da satırın düşey kapsamındaki anlamlı işaret (`mark`, J2); hiçbiri değilse
 * `null`
 */
function chainKind(c: InkComponent, evidence: LineEvidence, tallMax: number, band: MarkBand | null): "text" | "mark" | null {
  if (isTextLikeComponent(c, evidence.lineBox) || isTallBandInk(c, evidence, tallMax)) return "text";
  const clipped = cropClippedCopy(c, evidence);
  if (clipped !== null && isTextLikeComponent(clipped, evidence.lineBox)) return "text";
  return band !== null && isSignificantMark(c, band) ? "mark" : null;
}

/**
 * Boyu bilinmeyen satır mürekkebi (J6): satır kutusunun düşey ortasını keser, gürültü eşiğinden büyüktür,
 * `[left, right]` ile örtüşür ve ya uzun mürekkep sınırını aşar ya da yoklamanın üst/alt kenarına değer.
 * Zincire giren mürekkep (metin benzeri, uzun metin mürekkebi) bu sınıfa girmez.
 */
function isForeignInk(c: InkComponent, evidence: LineEvidence, tallMax: number, left: number, right: number): boolean {
  if (c.x1 < left || c.x0 > right) return false;
  const lineBox = evidence.lineBox;
  const lineH = lineHeightOf(evidence);
  if (c.area < Math.max(2, (lineH * lineH) / 150)) return false;
  const midY = (lineBox.y0 + lineBox.y1) / 2;
  if (!(c.y0 < midY && c.y1 > midY)) return false;
  if (isTextLikeComponent(c, lineBox) || isTallBandInk(c, evidence, tallMax)) return false;
  const top = evidence.context?.y0 ?? 0;
  const bottom = evidence.context?.y1 ?? evidence.height;
  return c.y1 - c.y0 > tallMax || c.y0 <= top || c.y1 >= bottom;
}

function isTextLike(c: InkComponent, evidence: LineEvidence, tallMax: number, band: MarkBand | null): boolean {
  return chainKind(c, evidence, tallMax, band) !== null;
}

function chainGapLimit(evidence: LineEvidence): { gapLimit: number; glyphH: number } {
  const stable = stableTextHeight(evidence);
  const glyphH = stable ?? lineHeightOf(evidence) * SPAN_CHAIN_GAP_LINE_RATIO;
  return { gapLimit: stable !== null ? stable * SPAN_CHAIN_GAP_RATIO : glyphH, glyphH };
}

function overlapsAny(c: InkComponent, glyphs: readonly GlyphBox[]): boolean {
  return glyphs.some((g) => Math.min(c.x1, g.x1) - Math.max(c.x0, g.x0) > 0);
}

/**
 * Okumanın metin açıklığı. Yoklama bölgesi yoksa (eski kayıt, test) ya da hiçbir bileşen
 * açıklanmıyorsa metin eksik sayılır.
 */
export function checkTextSpan(reading: LineReading): SpanCheck {
  const evidence = reading.evidence;
  const context = evidence.context;
  const glyphs = [...(reading.tesseract?.glyphs ?? []), ...(reading.paddle?.glyphs ?? [])];
  const incomplete: SpanCheck = {
    complete: false,
    extent: { x0: 0, x1: 0 },
    unexplained: 0,
    touchesProbeEdge: false,
    crossesSoftBound: false,
    outsideCrop: false,
    foreignInk: false,
  };
  if (!context || glyphs.length === 0) return incomplete;
  const { gapLimit } = chainGapLimit(evidence);
  const tallMax = tallInkReference(reading) * TALL_INK_MAX_RATIO;
  const band = markBand(evidence);

  const comps = context.components
    .map((c) => ({ c, kind: chainKind(c, evidence, tallMax, band) }))
    .filter((item) => item.kind !== null)
    .map((item) => ({
      c: item.c,
      mark: band !== null && isLooseMark(item.c, band),
      explained: overlapsAny(item.c, glyphs),
    }))
    .sort((a, b) => a.c.x0 - b.c.x0);
  if (!comps.some((item) => item.explained)) return incomplete;

  // Aralığı sınırı aşmayan bileşen öbekleri. Gövdesiz işaretin iki yanında aralık büyük harf boyuna kadar
  // olabilir
  const markReach = Math.max(gapLimit, band?.reach ?? 0);
  const clusters: { x0: number; x1: number; markEnd: boolean; items: typeof comps }[] = [];
  for (const item of comps) {
    const last = clusters[clusters.length - 1];
    const limit = last && (item.mark || last.markEnd) ? markReach : gapLimit;
    if (last && item.c.x0 - last.x1 <= limit) {
      if (item.c.x1 >= last.x1) last.markEnd = item.mark;
      last.x1 = Math.max(last.x1, item.c.x1);
      last.items.push(item);
    } else {
      clusters.push({ x0: item.c.x0, x1: item.c.x1, markEnd: item.mark, items: [item] });
    }
  }
  const withText = clusters
    .map((cluster, index) => ({ cluster, index }))
    .filter(({ cluster }) => cluster.items.some((item) => item.explained));
  const first = withText[0].index;
  const last = withText[withText.length - 1].index;
  const chain = clusters.slice(first, last + 1);
  const x0 = chain[0].x0;
  const x1 = chain[chain.length - 1].x1;
  const chainItems = chain.flatMap((cl) => cl.items);
  const y0 = Math.min(...chainItems.map((item) => item.c.y0));
  const y1 = Math.max(...chainItems.map((item) => item.c.y1));
  const unexplained = chain.reduce((acc, cl) => acc + cl.items.filter((item) => !item.explained).length, 0);
  // Açık yoklama kenarına bir zincir aralığından yakın mürekkep: metin bölgenin dışına sürüyor olabilir.
  // Kanıtlı sınırda (satırın sıra rakamı, yan sütunun aynı satırdaki ilk glifi) yalnız kenara değen
  // mürekkep sayılır.
  const leftReach = context.bounded?.left === true ? 1 : gapLimit;
  const rightReach = context.bounded?.right === true ? 1 : gapLimit;
  const touchesProbeEdge = x0 - context.x0 <= leftReach || context.x1 - x1 <= rightReach;
  // Tahmini sınır yoklamayı bitirmez: zincir (aralığı ≤ bir zincir aralığı olan mürekkep) sınırın
  // ötesine geçiyorsa metin sınırın ötesinde sürüyor demektir
  const soft = context.soft;
  const crossesSoftBound =
    (soft?.left !== null && soft?.left !== undefined && x0 < soft.left) ||
    (soft?.right !== null && soft?.right !== undefined && x1 > soft.right);
  // Zincirin tamamı iki motorun okuduğu kırpmada olmalı: kırpmanın kestiği glif yoklamada bütündür ve
  // motorların bir harfiyle örtüşebilir ("um"un kesik "m"si "n" okunur); bu, açıklanmış sayılamaz
  const outsideCrop = x0 < 0 || x1 > evidence.width;
  // Zincir dışı bırakılan uzun ya da kenara değen mürekkep zincire yakınsa harf onunla kaynaşmış olabilir
  // (kapak ya da üst satırın glifiyle birleşen harf zincirden düşer, okuma kısalır): açıklık kanıtlanamaz
  const foreignInk = context.components.some((c) => isForeignInk(c, evidence, tallMax, x0 - gapLimit, x1 + gapLimit));
  return {
    complete: unexplained === 0 && !touchesProbeEdge && !crossesSoftBound && !outsideCrop && !foreignInk,
    extent: { x0, x1, y0, y1 },
    unexplained,
    touchesProbeEdge,
    crossesSoftBound,
    outsideCrop,
    foreignInk,
  };
}

/**
 * Sondaki tek başına rakamın ("… 5") sağı temiz mi? Rakam (tam açıklıkta zincirin sağ ucu) ile
 * 3 × kararlı harf boyu ötesi arasında satır bandında metin benzeri mürekkep, tahmini ya da kanıtlı
 * sınır olmamalı ve yoklama bu mesafeyi kapsamalıdır. Aksi halde rakam yan sütunun ya da düşmüş bir
 * sonraki kelimenin önündeki sıra rakamı olabilir.
 */
export function trailingDigitClear(reading: LineReading, span: SpanCheck): boolean {
  const evidence = reading.evidence;
  const context = evidence.context;
  if (!context || !span.complete) return false;
  const { glyphH } = chainGapLimit(evidence);
  const x1 = span.extent.x1;
  const reach = x1 + glyphH * TRAILING_DIGIT_CLEAR_RATIO;
  // Yoklama mesafeyi kapsamıyor ya da kanıtlı sınırla kesildi
  if (context.x1 < reach || (context.bounded?.right === true && context.x1 <= reach)) return false;
  const softRight = context.soft?.right;
  if (softRight !== null && softRight !== undefined && softRight <= reach) return false;
  const tallMax = tallInkReference(reading) * TALL_INK_MAX_RATIO;
  const band = markBand(evidence);
  return !context.components.some((c) => isTextLike(c, evidence, tallMax, band) && c.x0 >= x1 && c.x0 <= reach);
}

/**
 * Kırpma çerçevesindeki aralığı kaynak görsel kutusuna çevirir. Kutu hiç daraltılmaz; düşey aralık
 * verilmişse (zincirin mürekkebi) kutu düşeyde de ona genişler, yoksa satırın düşey aralığı korunur.
 */
export function extentToBox(
  box: OcrBbox,
  evidence: LineEvidence,
  extent: { x0: number; x1: number; y0?: number; y1?: number },
): OcrBbox {
  const offset = box.x0 - evidence.lineBox.x0;
  const offsetY = box.y0 - evidence.lineBox.y0;
  return {
    x0: Math.min(box.x0, Math.floor(extent.x0 + offset)),
    y0: extent.y0 === undefined ? box.y0 : Math.min(box.y0, Math.floor(extent.y0 + offsetY)),
    x1: Math.max(box.x1, Math.ceil(extent.x1 + offset)),
    y1: extent.y1 === undefined ? box.y1 : Math.max(box.y1, Math.ceil(extent.y1 + offsetY)),
  };
}

/** Yoklama bölgesinin tamamı (kaynak görsel kutusu): "tam açıklık" yeniden okuması için */
export function probeBox(box: OcrBbox, evidence: LineEvidence): OcrBbox | null {
  const context = evidence.context;
  if (!context || context.x1 - context.x0 < 1) return null;
  return extentToBox(box, evidence, { x0: context.x0, x1: context.x1 });
}
