import { OCR_LIMITS } from "./assets";
import {
  ARTIST_SPECIFIC_MINUTES,
  NEGATIVE_CARD_PATTERNS,
  SINGLE_ARTIST_STAT_PATTERNS,
  SINGLE_SONG_STOP_PATTERNS,
  canonicalTruncation,
  genrePlausibility,
  isChromeText,
  isNegativeCardPage,
  namePlausibility,
  touchesSideEdge,
} from "./card-rules";
import type { HorizontalBounds } from "./line-image";
import type {
  FieldConfidence,
  OcrArtistItem,
  OcrBbox,
  OcrDraft,
  OcrGenreField,
  OcrLine,
  OcrMinutesField,
  OcrPage,
  OcrTrackItem,
  OcrWord,
  RecognizedCardKind,
} from "./types";

export const HIGH_CONFIDENCE_THRESHOLD = 75;

type SectionKind = "top_artists" | "top_tracks" | "minutes" | "top_genre";

interface HeadingAnchor {
  kind: SectionKind;
  lineIndex: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  inlineRemainder: string;
  confidence: number;
  /** Başlığın bulunduğu satırın tam metni */
  lineText: string;
  /**
   * Başlık metninin ilk kelimesinin sol kenarı (sayfa geçişi kelime kutusundan); başlık bir kelimenin
   * başında başlamıyorsa ya da kelime kutuları metinle eşleşmiyorsa `null`. Dakika/tür komşu kanıtının
   * hizası bununla ölçülür (`rowNeighbourEdge`).
   */
  textX0: number | null;
}

/** Katlanmış satır metnindeki `index` konumunda başlayan kelimenin sol kenarı (bkz. `HeadingAnchor.textX0`) */
function headingTextX0(line: OcrLine, index: number): number | null {
  const words = (line.words ?? []).filter((word) => word.text.trim().length > 0);
  if (words.length === 0) return index === 0 ? line.bbox.x0 : null;
  const folded = words.map((word) => foldForMatch(word.text));
  if (folded.join(" ") !== foldForMatch(line.text)) return null;
  let start = 0;
  for (let k = 0; k < words.length; k += 1) {
    if (start === index) return words[k].bbox.x0;
    if (start > index) return null;
    start += folded[k].length + 1;
  }
  return null;
}

/**
 * Alanın sayfadaki kaynağı: yeniden okuma (iki motorlu satır okuması) bu kutuyu kırpar.
 * Düşük güven gerekçeleri ayrı tutulur; çünkü yalnız biri sonradan kaldırılabilir:
 * - `rankInferred`: sıra rakamı okunamadı ya da gürültülü, sıra satır aralığından çıkarıldı. Sıra
 *   kırpmasının bağımsız okumayla doğrulanması (`isRankDigitConfirmed`) YALNIZ bu gerekçeyi kaldırır.
 * - `layoutLow`: diğer tüm yerleşim belirsizlikleri (kapak sütunu örtüşmesi, rakip liste/aday, çok
 *   satırlı alt satır, tek kartta eş boy aday). Hiçbir okuma bunu kaldıramaz; alan düşük güvenlidir.
 * `bounds`: alanın yatay sınırları ve türleri (`BoundKind`):
 * - kanıtlı (`hard`): satırın kendi sıra rakamının sağ kenarı (`rankLeftBound`), iki sütunlu kartta yan
 *   sütunun AYNI satırdaki ilk glifinin (sıra rakamı, dakika sayısı, tür kelimesi) sol kenarı
 *   (`rowNeighbourEdge`). Yoklama bu sınırda biter.
 * - tahmini (`soft`): satırlar arası sütun kenarı (iki sütunlu kartta yan sütunun en soldaki x'i eksi
 *   pay). Kırpma ve genişletme bunu geçmez; yoklama geçer.
 * Değişmez: bir sütun sınırı okunanı sınırlayabilir, denetleneni asla. Tamlık yoklamasını yalnız satır
 * başına glif kanıtı bitirebilir.
 * `pageConfidence`: sayfa geçişinin bu satıra verdiği güven (0–100); düşükse (kelime düşmüş
 * olabilir) yüksek güven yalnız tam açıklık yeniden okumasıyla verilir.
 */
export interface FieldSource {
  box: OcrBbox;
  rankInferred: boolean;
  layoutLow: boolean;
  bounds: HorizontalBounds;
  pageConfidence: number;
}

/** Düşük güven gerekçeleri (bkz. `FieldSource`) */
export interface LowReasons {
  rankInferred: boolean;
  layoutLow: boolean;
}

const NO_REASONS: LowReasons = { rankInferred: false, layoutLow: false };

/** Kaynağın yerleşim gerekçelerinden herhangi biri var mı (alan yüksek güvenli olamaz) */
export function isStructurallyLow(source: FieldSource): boolean {
  return source.rankInferred || source.layoutLow;
}

/**
 * İki sütunlu kartta sütunun yatay sınırları (kaynak görsel koordinatı); bilinmiyorsa `null`. Satırlar
 * arası tahmindir: alan kaynağına tahmini (`soft`) sınır olarak geçer.
 */
export interface ColumnBounds {
  left: number | null;
  right: number | null;
}

const NO_COLUMN: ColumnBounds = { left: null, right: null };
/** Sütun kenarı payı: yan sütunun sol kenarından bu kadar (satır yüksekliğine oranla, en az px) önce */
const COLUMN_EDGE_MARGIN_RATIO = 0.12;
const COLUMN_EDGE_MIN_MARGIN = 3;

/** Sütun kenarları tahmini (`soft`) sınır olarak */
function columnSoftBounds(column: ColumnBounds): HorizontalBounds {
  return { left: column.left, right: column.right, leftKind: "soft", rightKind: "soft" };
}

function fieldSource(
  box: OcrBbox,
  reasons: LowReasons,
  pageConfidence: number,
  rankLeft: LeftRankBound | null = null,
  column: ColumnBounds = NO_COLUMN,
): FieldSource {
  // Satırın kendi sıra rakamı, sütun denetimini geçtiyse kanıttır (`hard`; kanıt glifiyle, piksel
  // denetimi kırpmada). Denetimi geçmeyen rakam tahmini sınırdır; rakam yoksa ya da tahmini sütun
  // kenarının solunda kalıyorsa (tutarsız) tahmini kenar kullanılır
  const rankUsable = rankLeft !== null && (column.left === null || rankLeft.x >= column.left);
  const rankIsHard = rankUsable && rankLeft.hard && rankLeft.glyph !== null;
  const bounds: HorizontalBounds = {
    left: rankUsable ? rankLeft.x : column.left,
    right: column.right,
    leftKind: rankIsHard ? "hard" : "soft",
    rightKind: "soft",
    ...(rankIsHard ? { leftGlyph: rankLeft.glyph } : {}),
  };
  return {
    box,
    rankInferred: reasons.rankInferred,
    layoutLow: reasons.layoutLow,
    bounds,
    pageConfidence,
  };
}

/** Sıralı girişin düşük güven gerekçeleri: sıra çıkarımı ile rakip aday ayrı tutulur */
function entryReasons(entry: RankedEntry): LowReasons {
  return { rankInferred: entry.noisyRank || entry.inferred, layoutLow: entry.ambiguous };
}

export interface DetailedArtist extends OcrArtistItem {
  source: FieldSource | null;
}

export interface DetailedTrack extends OcrTrackItem {
  titleSource: FieldSource | null;
  artistSource: FieldSource | null;
}

export interface DetailedMinutes extends OcrMinutesField {
  source: FieldSource | null;
}

export interface DetailedGenre extends OcrGenreField {
  source: FieldSource | null;
}

/** Sıra rakamı okunamayan satır: sıra kırpması tek karakter modunda yeniden okunarak doğrulanır */
export interface RankCheck {
  list: "artists" | "tracks";
  /** Listedeki konum (0 tabanlı) */
  index: number;
  rank: number;
  box: OcrBbox;
}

export interface ParsedPage {
  cardKind: RecognizedCardKind | null;
  topArtists: DetailedArtist[];
  topTracks: DetailedTrack[];
  minutes: DetailedMinutes | null;
  topGenre: DetailedGenre | null;
  year: { value: number; explicit: boolean } | null;
  rankChecks: RankCheck[];
}

interface MergedOcrLine extends OcrLine {
  contentX0?: number;
  /** Değer metninin kutusu (sıra rakamı hariç) */
  valueBox?: OcrBbox;
  /** Ayrı okunan sıra parçasının kutusu */
  rankBox?: OcrBbox;
  /** Temiz sıra rakamının kutusu (sıra sütunu konumunu belirlemek için) */
  gutterBbox?: OcrBbox;
  /** Ayrı okunan sıra parçasındaki rakamın sayfa geçişi sembol kutusu (kanıt glifi) */
  rankGlyph?: OcrBbox;
  /** Sıra rakamı okunamadı; sıra, sütundaki önceki girişten çıkarılacak */
  inferredRank?: boolean;
}

interface RankedEntry {
  rank: number;
  text: string;
  confidence: number;
  noisyRank: boolean;
  /** Aynı sıra için başka makul aday vardı ya da liste bütünüyle belirsiz: yüksek güven verilmez */
  ambiguous: boolean;
  bbox: OcrBbox;
  titleX0: number;
  lineIndex: number;
  /** Değer metninin kutusu (sıra öneki hariç) */
  valueBox: OcrBbox;
  /** Sıra parçasının kutusu (ayrı okunduysa) */
  rankBox: OcrBbox | null;
  /** Sıra rakamı okunamadı, satır aralığından çıkarıldı */
  inferred: boolean;
  /** Sıra sütununun sağ kenarı (değer metni bunun solunda olamaz); bilinmiyorsa `null` */
  leftBound: LeftRankBound | null;
}

/**
 * Satırın kendi sıra rakamından çıkan sol sınır. `glyph`: rakamın TEK sayfa geçişi sembol kutusu (kanıt
 * glifi; yoksa `null`). `hard`: rakam sütun denetimini geçti (`validateRankColumn`): sütunun diğer en az
 * iki rakamıyla aynı kenara hizalı ve onlardan belirgin geniş değil. Sınır yalnız `hard` ve glifliyse
 * kanıtlıdır; glif ayrıca kırpmada pikselle doğrulanır (`checkBoundGlyph`).
 */
interface LeftRankBound {
  x: number;
  glyph: OcrBbox | null;
  hard: boolean;
}

/** Sıra rakamı sembolü (1–5) */
const RANK_DIGIT_SYMBOL = /^[1-5]$/u;

/**
 * Kelimelerdeki sıra rakamı sembolünün kutusu: `limit`ten önce biten en sağdaki 1–5 sembolü. Sembol
 * kutusu yoksa tek karakterli rakam kelimesinin kutusu kullanılır.
 */
function rankDigitGlyph(words: readonly OcrWord[], limit: number): OcrBbox | null {
  let best: OcrBbox | null = null;
  for (const word of words) {
    const symbols = word.symbols ?? [];
    const parts =
      symbols.length > 0
        ? symbols.map((symbol) => ({ text: symbol.text, x0: symbol.x0, x1: symbol.x1 }))
        : [{ text: word.text.trim(), x0: word.bbox.x0, x1: word.bbox.x1 }];
    for (const part of parts) {
      if (!RANK_DIGIT_SYMBOL.test(part.text) || part.x1 > limit + 1) continue;
      if (best === null || part.x1 > best.x1) best = { x0: part.x0, y0: word.bbox.y0, x1: part.x1, y1: word.bbox.y1 };
    }
  }
  return best;
}

/**
 * Sıra parçasının sağ kenarı: ayrı okunmuş sıra kutusu, değerin solunda kalan satır kutusu ya da aynı
 * satırdaki önek sembollerinin sağ kenarı. Kenar yumuşatması değere sayılmasın diye küçük pay
 * eklenir; pay değer kutusunu geçmez. Kanıt glifi rakamın sembol kutusudur; sütun denetimi sonra
 * yapılır (`validateRankColumn`).
 */
function rankLeftBound(
  line: OcrLine,
  valueBox: OcrBbox,
  rankBox: OcrBbox | null,
  rankGlyph: OcrBbox | null = null,
): LeftRankBound | null {
  const margin = Math.max(1, Math.round(bboxHeight(valueBox) * 0.1));
  const cap = (x: number) => Math.min(x + margin, valueBox.x0);
  if (rankBox !== null && rankBox.x1 <= valueBox.x0) return { x: cap(rankBox.x1), glyph: rankGlyph, hard: false };
  const words = line.words ?? [];
  if (line.bbox.x1 <= valueBox.x0) {
    return { x: cap(line.bbox.x1), glyph: rankDigitGlyph(words, valueBox.x0), hard: false };
  }
  let edge: number | null = null;
  for (const word of words) {
    const parts = word.symbols && word.symbols.length > 0 ? word.symbols : [word.bbox];
    for (const part of parts) {
      if (part.x1 <= valueBox.x0 + 1 && (edge === null || part.x1 > edge)) edge = part.x1;
    }
  }
  return edge === null ? null : { x: cap(edge), glyph: rankDigitGlyph(words, valueBox.x0), hard: false };
}

/** Sıra rakamı sütun denetimi: hizalama payı max(2 px, 0,08 × satır yüksekliği) */
const RANK_ALIGN_MIN_PX = 2;
const RANK_ALIGN_RATIO = 0.08;
/** Rakam kutusu sütunun diğer rakamlarının medyan genişliğinin bu katından geniş olamaz */
const RANK_WIDTH_RATIO = 1.3;
/** Hizayı ve genişliği kuran en az diğer rakam sayısı */
const RANK_MIN_OTHERS = 2;

/**
 * Sıra rakamı glifinin sütun denetimi. Spotify sıra rakamlarını SOLA hizalar (gerçek derlemde ölçüldü:
 * sol kenarlar ≤ 3 px saçılır, sağ kenarlar orantılı rakamlarda 12 px'e kadar). Tolerans
 * max(2 px, 0,08 × satır yüksekliği); en az iki diğer rakam gerekir. Hiza iki yoldan biriyle kurulur:
 * - glifin sol kenarı sütunun DİĞER rakamlarının sol kenarlarının medyanından en çok tolerans kadar sapar;
 * - ya da glifin MERKEZİ diğerlerinin merkez medyanından en çok tolerans kadar sapar VE genişliği
 *   diğerlerinin medyan genişliğini geçmez (dar "1" sola hizalı sütunda merkezce oturur; sola kaymış ya da
 *   genişlemiş kutu merkezi kaydırır ya da genişliği aşar).
 * Her durumda genişlik diğerlerinin medyan genişliğinin 1,3 katını geçemez. Kırıntıyla ya da alanın ilk
 * harfiyle kaynaşmış kutu ("2A") bu denetimi geçemez.
 */
function rankGlyphFitsColumn(glyph: OcrBbox, others: readonly OcrBbox[], lineH: number): boolean {
  if (others.length < RANK_MIN_OTHERS) return false;
  const tol = Math.max(RANK_ALIGN_MIN_PX, lineH * RANK_ALIGN_RATIO);
  const width = glyph.x1 - glyph.x0;
  const medianWidth = medianOf(others.map((g) => g.x1 - g.x0));
  if (width > medianWidth * RANK_WIDTH_RATIO) return false;
  const leftAligned = Math.abs(glyph.x0 - medianOf(others.map((g) => g.x0))) <= tol;
  const centre = (g: OcrBbox) => (g.x0 + g.x1) / 2;
  const centreAligned = Math.abs(centre(glyph) - medianOf(others.map(centre))) <= tol && width <= medianWidth;
  return leftAligned || centreAligned;
}

/** Listedeki her girişin sol sıra sınırına sütun denetimini uygular (bkz. `rankGlyphFitsColumn`) */
function validateRankColumn(entries: readonly RankedEntry[]): RankedEntry[] {
  return entries.map((entry, index) => {
    const bound = entry.leftBound;
    if (bound === null || bound.glyph === null) return entry;
    const others = entries
      .filter((_, k) => k !== index)
      .map((other) => other.leftBound?.glyph ?? null)
      .filter((glyph): glyph is OcrBbox => glyph !== null);
    const hard = rankGlyphFitsColumn(bound.glyph, others, bboxHeight(entry.bbox));
    return { ...entry, leftBound: { ...bound, hard } };
  });
}

const SECTION_PATTERNS: readonly { kind: SectionKind; regex: RegExp }[] = [
  {
    kind: "top_artists",
    regex:
      /\b(?:(?:my|your)\s+)?top\s*(?:5\s*)?artists?\b|\b(?:my|your)\s+[il1|]op\s*artists?\b|\bmost\s+(?:listened|played|streamed)\s+artists?\b|\ben\s*(?:cok|fazla)\s*dinle\w*\s*sanatci\w*\b|\ben\s*(?:sevdigin|iyi)\s*sanatci\w*\b|\b(?:top|favori)\s*sanatci\w*\b/i,
  },
  {
    kind: "top_tracks",
    regex:
      /\b(?:(?:my|your)\s+)?top\s*(?:5\s*)?(?:songs?|tracks?)\b|\b(?:my|your)\s+[il1|]op\s*(?:songs?|tracks?)\b|\bmost\s+(?:listened|played|streamed)\s+(?:songs?|tracks?)\b|\ben\s*(?:cok|fazla)\s*dinle\w*\s*sarki\w*\b|\ben\s*(?:sevdigin|iyi)\s*sarki\w*\b|\b(?:top|favori)\s*sarki\w*\b/i,
  },
  {
    kind: "minutes",
    regex:
      /\bminutes?\s*listened\b|\btotal\s*minutes?\b|\byou\s*listened\s*for\b|\bdinleme\s*dakika\w*\b|\bdinlenen\s*dakika\w*\b|\btoplam\s*(?:dinleme|dakika\w*)\b|\bdakika\s*(?:dinledin|boyunca)\b/i,
  },
  {
    kind: "top_genre",
    regex:
      /\b(?:(?:my|your)\s+)?top\s*genres?\b|\bfavou?rite\s*genres?\b|\ben\s*(?:sevdigin|cok\s*dinle\w*|iyi)\s*tur\w*\b|\b(?:top|favori)\s*tur\w*\b|\b(?:1|bir)\s*(?:numarali|numara)\s*tur\w*\b/i,
  },
];

const BOILERPLATE_PATTERNS: readonly RegExp[] = [
  /spotify\.com/i,
  /\bspotify\s*wrapped\b/i,
  /#spotifywrapped/i,
  /^\s*spotify\s*$/i,
  /^\s*(?:20\d{2}\s+)?wrapped(?:\s+20\d{2})?\s*$/i,
  /^\s*(?:20\d{2}\s+)?ozet(?:i|in)?(?:\s+20\d{2})?\s*$/i,
  /\bshare\s+this\s+story\b/i,
  /\bbu\s+hikayeyi\s+paylas\b/i,
  /^\s*(?:paylas|share)\s*$/i,
  /^\s*\d{1,2}:\d{2}\s*$/,
  /^\s*(?:5g|4g|3g|lte|wi-?fi)\s*$/i,
  /^\s*(?:%\s*\d{1,3}|\d{1,3}\s*%)\s*$/,
  /\btop\s*\d+(?:[.,]\d+)?\s*%\b/i,
  /\ben\s+cok\s+dinleyen\s*%?\s*\d+(?:[.,]\d+)?\s*%?/i,
  /\bdinleyicileri?\s+arasindasin\b/i,
  /\blisteners?\s+worldwide\b/i,
  /\bthat'?s\s+\d+\s+(?:days?|hours?)\b/i,
  /\b\d+\s+(?:gun|saat)\s+(?:boyunca|demek|araliksiz)\b/i,
];

const NON_MINUTES_UNIT_PATTERN =
  /\b(?:days?|hours?|weeks?|months?|years?|artists?|songs?|tracks?|genres?|percent|gun|saat|hafta|ay|yil|sanatci\w*|sarki\w*|tur\w*)\b/i;

const YEAR_CONTEXT_PATTERN = /\b(?:wrapped|spotify|ozet\w*|yil\w*|year)\b/i;

const INLINE_MINUTES_UNIT_PATTERN =
  /(?:^|[^\d])([0-9OolI|]{1,3}(?:[.,\s\u00A0][0-9OolI|]{3})+|[0-9OolI|]{2,6})\s*(minutes?\b|mins?\b|dakika\w*\b|dk\.?\b)(\s+listened\b)?/gi;

const MINUTES_HEADING_PATTERN =
  SECTION_PATTERNS.find((pattern) => pattern.kind === "minutes")?.regex ?? /\bminutes?\s*listened\b/i;

const MIN_WRAPPED_YEAR = 2016;
const MAX_WRAPPED_YEAR = 2035;

/**
 * Türkçe karakterleri ve birleşik işaretleri eşleştirme amacıyla ASCII karşılıklarına katlar.
 * Kullanıcıya gösterilecek metni değiştirmez; yalnız başlık ve desen tanımada kullanılır.
 */
export function foldForMatch(input: string): string {
  return input
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .replace(/ı/g, "i")
    .replace(/Ç/g, "c")
    .replace(/ç/g, "c")
    .replace(/Ğ/g, "g")
    .replace(/ğ/g, "g")
    .replace(/Ö/g, "o")
    .replace(/ö/g, "o")
    .replace(/Ş/g, "s")
    .replace(/ş/g, "s")
    .replace(/Ü/g, "u")
    .replace(/ü/g, "u")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanDisplayText(input: string, maxLength: number): string {
  const cleaned = input
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[•·|—–_~»«*]+/, "")
    .replace(/[•·|—–_~»«*]+$/, "")
    .trim();

  if (cleaned.length === 0) {
    return "";
  }
  if (cleaned.length > maxLength) {
    return cleaned.slice(0, maxLength).trim();
  }
  return cleaned;
}

function toFieldConfidence(confidence: number, ambiguous: boolean): FieldConfidence {
  if (ambiguous || !Number.isFinite(confidence) || confidence < HIGH_CONFIDENCE_THRESHOLD) {
    return "low";
  }
  return "high";
}

function isBoilerplateLine(text: string): boolean {
  const folded = foldForMatch(text);
  if (folded.length === 0) return true;
  if (/^[\p{P}\p{S}\s]+$/u.test(text)) return true;
  return BOILERPLATE_PATTERNS.some((pattern) => pattern.test(folded));
}

function bboxHeight(bbox: OcrBbox): number {
  return Math.max(1, bbox.y1 - bbox.y0);
}

function bboxCenterY(bbox: OcrBbox): number {
  return (bbox.y0 + bbox.y1) / 2;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function unionBbox(a: OcrBbox, b: OcrBbox): OcrBbox {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

function sortLinesReadingOrder<T extends OcrLine>(lines: readonly T[]): T[] {
  return [...lines]
    .filter((line) => line.text.trim().length > 0)
    .sort((a, b) => {
      const hMin = Math.min(bboxHeight(a.bbox), bboxHeight(b.bbox));
      if (Math.abs(a.bbox.y0 - b.bbox.y0) <= hMin * 0.45) {
        return a.bbox.x0 - b.bbox.x0;
      }
      return a.bbox.y0 - b.bbox.y0;
    });
}

function findHeadingMatchesInLine(line: OcrLine, lineIndex: number): HeadingAnchor[] {
  const folded = foldForMatch(line.text);
  if (folded.length === 0) return [];

  const matches: { kind: SectionKind; index: number; end: number; matchText: string }[] = [];
  for (const { kind, regex } of SECTION_PATTERNS) {
    const m = regex.exec(folded);
    if (m && m.index !== undefined) {
      matches.push({
        kind,
        index: m.index,
        end: m.index + m[0].length,
        matchText: m[0],
      });
    }
  }

  if (matches.length === 0) {
    return [];
  }

  matches.sort((a, b) => a.index - b.index);

  if (matches.length === 1) {
    const m = matches[0];
    const inlineRemainder = extractInlineRemainder(line.text, m.kind);
    return [
      {
        kind: m.kind,
        lineIndex,
        x0: line.bbox.x0,
        y0: line.bbox.y0,
        x1: line.bbox.x1,
        y1: line.bbox.y1,
        inlineRemainder,
        confidence: line.confidence,
        lineText: line.text,
        textX0: headingTextX0(line, m.index),
      },
    ];
  }

  // Aynı satırda iki başlık birleştiyse (ör. "Top Artists   Top Songs") x aralığını orantılı böl
  const totalLen = Math.max(1, folded.length);
  const spanWidth = Math.max(1, line.bbox.x1 - line.bbox.x0);
  return matches.map((m) => {
    const x0 = line.bbox.x0 + Math.round((m.index / totalLen) * spanWidth);
    const x1 = line.bbox.x0 + Math.round((m.end / totalLen) * spanWidth);
    return {
      kind: m.kind,
      lineIndex,
      x0,
      y0: line.bbox.y0,
      x1: Math.max(x0 + 1, x1),
      y1: line.bbox.y1,
      inlineRemainder: "",
      confidence: line.confidence,
      lineText: line.text,
      textX0: headingTextX0(line, m.index),
    };
  });
}

function extractInlineRemainder(rawLine: string, kind: SectionKind): string {
  // "Top Genre: Anatolian Rock" veya "Minutes Listened: 42,180" gibi aynı satır değerleri
  const colonIdx = rawLine.indexOf(":");
  if (colonIdx !== -1 && colonIdx < rawLine.length - 1) {
    return rawLine.slice(colonIdx + 1).trim();
  }
  const dashMatch = /\s[—–-]\s(.+)$/.exec(rawLine);
  if (dashMatch && kind === "top_genre") {
    return dashMatch[1].trim();
  }
  if (kind === "minutes") {
    return rawLine;
  }
  return "";
}

function extractYearFromLines(lines: readonly OcrLine[]): { value: number; explicit: boolean } | null {
  let fallbackYear: number | null = null;

  for (const line of lines) {
    const folded = foldForMatch(line.text);
    const yearMatches = [...folded.matchAll(/\b(20[1-3]\d)\b/g)];
    if (yearMatches.length === 0) continue;

    if (YEAR_CONTEXT_PATTERN.test(folded)) {
      for (const m of yearMatches) {
        const y = Number.parseInt(m[1], 10);
        if (y >= MIN_WRAPPED_YEAR && y <= MAX_WRAPPED_YEAR) {
          return { value: y, explicit: true };
        }
      }
    }

    if (
      fallbackYear === null &&
      /^\s*(20[1-3]\d)\s*$/.test(folded) &&
      !NON_MINUTES_UNIT_PATTERN.test(folded)
    ) {
      const y = Number.parseInt(folded.trim(), 10);
      if (y >= MIN_WRAPPED_YEAR && y <= MAX_WRAPPED_YEAR) {
        fallbackYear = y;
      }
    }
  }

  return fallbackYear !== null ? { value: fallbackYear, explicit: false } : null;
}

const STANDALONE_RANK_RE = /^\s*#?(?:0?[1-5]|[lI|!S§Z])\s*[.):\-–—•·]?\s*$/;
const CLEAN_STANDALONE_RANK_RE = /^\s*#?0?[1-5]\s*[.):\-–—•·]?\s*$/;

/** En az iki harf/rakam içeren, ad olabilecek metin mi? (OCR kırıntılarını ayıklar) */
function hasNameContent(text: string): boolean {
  const alnum = text.match(/[\p{L}\p{N}]/gu);
  return alnum !== null && alnum.length >= 2;
}

/**
 * Temiz sıra rakamı + ayraçla ("2. M", "1. 嵐", "1. 7") ya da sıra sütunundaki temiz rakamla
 * eşleşmiş tek karakterli adlar gerçektir; iki karakter alt sınırı yalnız gürültülü/çıkarımlı
 * eşleşmeler için uygulanır. Aksi halde kısa ad düşer ve sonraki sıralar kayar.
 */
function hasSingleCharNameContent(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Tek başına sıra numarası parçası mı? ("1", "2.", "#3", kapak kenarı yapışmış "2 |") */
function isStandaloneRankToken(text: string): boolean {
  return STANDALONE_RANK_RE.test(text) || STANDALONE_RANK_RE.test(stripEdgeJunk(text));
}

/** Sıra rakamına yapışmış kapak kenarı çizgisi gibi uç kırıntıları ("2 |") temizler */
function stripEdgeJunk(text: string): string {
  return text.trim().replace(/^[|¦!'"`.,]+\s*/, "").replace(/\s*[|¦'"`,]+$/, "").trim();
}

/**
 * Sıra sütununda tek başına okunmuş ama rakamı tanınamamış kısa parça ("=", "9", "»").
 * Yalnız sıra sütunu en az iki temiz rakamla doğrulanmışsa kullanılır.
 */
function isGutterLikeToken(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= 2 && !hasNameContent(trimmed);
}

function verticalOverlap(a: OcrBbox, b: OcrBbox): number {
  return Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
}

function findRightNeighbourIndex(
  lines: readonly OcrLine[],
  tokenIdx: number,
  used: ReadonlySet<number>,
  options: { allowSingleChar: boolean },
): number {
  const token = lines[tokenIdx];
  const curCenterY = bboxCenterY(token.bbox);
  const curH = bboxHeight(token.bbox);
  const tieTolerance = Math.max(12, curH);
  let bestIdx = -1;
  let bestDx = Number.POSITIVE_INFINITY;
  const overlapping: number[] = [];

  for (let j = 0; j < lines.length; j += 1) {
    if (j === tokenIdx || used.has(j)) continue;
    const candidate = lines[j];
    if (candidate.bbox.x0 <= token.bbox.x1) continue;
    if (isStandaloneRankToken(candidate.text) || isBoilerplateLine(candidate.text)) continue;
    const candidateH = bboxHeight(candidate.bbox);
    if (!hasNameContent(candidate.text)) {
      // Tek karakterli ad ("M", "嵐", "7") yalnız temiz sıra rakamının yanında, yüksek güvenle
      // ve rakamla benzer yükseklikte okunmuşsa kabul edilir; kapak kırıntısı ("e", "a") elenir
      const singleCharOk =
        options.allowSingleChar &&
        hasSingleCharNameContent(candidate.text) &&
        candidate.confidence >= HIGH_CONFIDENCE_THRESHOLD &&
        candidateH >= curH * 0.6;
      if (!singleCharOk) continue;
    }

    // Kapak/fotoğraf kalıntısından okunan dev "rakam" bir satır adına ait olamaz;
    // aynı şekilde sıra rakamının iki katından uzun, çok düşük güvenli parça da ad değildir
    if (curH > candidateH * 2.5) continue;
    if (candidate.confidence < 70 && candidateH > curH * 2) continue;

    const maxH = Math.max(curH, candidateH);
    const overlapsVertically = verticalOverlap(candidate.bbox, token.bbox) > 0;
    const centred = Math.abs(bboxCenterY(candidate.bbox) - curCenterY) <= maxH * 0.75;
    if (!overlapsVertically && !centred) continue;
    if (overlapsVertically) overlapping.push(j);

    const dx = candidate.bbox.x0 - token.bbox.x0;
    if (bestIdx === -1 || dx < bestDx - tieTolerance) {
      bestIdx = j;
      bestDx = dx;
    } else if (Math.abs(dx - bestDx) <= tieTolerance && candidate.bbox.y0 < lines[bestIdx].bbox.y0) {
      // Sıra rakamı iki satırlık (başlık + sanatçı) bloğun ortasındaysa üstteki başlık satırını seç
      bestIdx = j;
      bestDx = Math.min(bestDx, dx);
    }
  }

  if (bestIdx === -1 || !overlapping.includes(bestIdx)) {
    return bestIdx;
  }

  // İkisi de sıra rakamıyla dikey örtüşen, aynı sütunda üst üste duran iki satır (başlık + sanatçı)
  // varsa, kapak kırıntısı sanatçı satırının kutusunu sola uzatmış olsa bile üstteki satır seçilir
  let chosen = bestIdx;
  for (const j of overlapping) {
    const upper = lines[j].bbox;
    const current = lines[chosen].bbox;
    if (upper.y0 >= current.y0) continue;
    const minH = Math.min(bboxHeight(upper), bboxHeight(current));
    const stacked = verticalOverlap(upper, current) <= minH * 0.3;
    const sameColumn = Math.min(upper.x1, current.x1) - Math.max(upper.x0, current.x0) > 0;
    if (stacked && sameColumn) {
      chosen = j;
    }
  }
  return chosen;
}

/**
 * Tek başına kalan numara satırlarını ("1", "2.", "#3") aynı yatay sıradaki
 * sağ komşu metin satırıyla birleştirir. Sıra sütunu en az iki temiz rakamla doğrulanmışsa,
 * aynı sütunda rakamı okunamamış kısa parçalar da sıra çıkarımı için (`inferredRank`) birleştirilir.
 */
function mergeRankGutterLines(lines: readonly OcrLine[]): MergedOcrLine[] {
  const used = new Set<number>();
  const result: MergedOcrLine[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (used.has(i)) continue;
    const current = lines[i];
    if (isBoilerplateLine(current.text) || !isStandaloneRankToken(current.text)) continue;

    const rankToken = STANDALONE_RANK_RE.test(current.text)
      ? current.text.trim()
      : stripEdgeJunk(current.text);
    const isCleanDigit = CLEAN_STANDALONE_RANK_RE.test(rankToken);
    const bestIdx = findRightNeighbourIndex(lines, i, used, { allowSingleChar: isCleanDigit });
    if (bestIdx === -1) continue;

    const right = lines[bestIdx];
    used.add(i);
    used.add(bestIdx);
    result.push({
      text: `${rankToken} ${right.text.trim()}`,
      confidence: isCleanDigit ? right.confidence : Math.min(current.confidence, right.confidence),
      bbox: unionBbox(current.bbox, right.bbox),
      contentX0: right.bbox.x0,
      gutterBbox: isCleanDigit ? current.bbox : undefined,
      valueBox: right.bbox,
      rankBox: current.bbox,
      ...(() => {
        const glyph = isCleanDigit ? rankDigitGlyph(current.words ?? [], current.bbox.x1) : null;
        return glyph !== null ? { rankGlyph: glyph } : {};
      })(),
      ...(right.words ? { words: right.words } : {}),
    });
  }

  const gutterBoxes = result
    .map((line) => line.gutterBbox)
    .filter((bbox): bbox is OcrBbox => bbox !== undefined);

  if (gutterBoxes.length >= 2) {
    const gutterX0 = medianOf(gutterBoxes.map((bbox) => bbox.x0));
    const gutterH = medianOf(gutterBoxes.map((bbox) => bboxHeight(bbox)));
    const xTolerance = Math.max(12, gutterH * 0.6);

    for (let i = 0; i < lines.length; i += 1) {
      if (used.has(i)) continue;
      const current = lines[i];
      if (!isGutterLikeToken(current.text) || isStandaloneRankToken(current.text)) continue;
      const h = bboxHeight(current.bbox);
      if (Math.abs(current.bbox.x0 - gutterX0) > xTolerance) continue;
      if (h < gutterH * 0.6 || h > gutterH * 1.6) continue;

      const bestIdx = findRightNeighbourIndex(lines, i, used, { allowSingleChar: false });
      if (bestIdx === -1) continue;

      const right = lines[bestIdx];
      used.add(i);
      used.add(bestIdx);
      result.push({
        text: right.text.trim(),
        confidence: Math.min(current.confidence, right.confidence),
        bbox: unionBbox(current.bbox, right.bbox),
        contentX0: right.bbox.x0,
        inferredRank: true,
        valueBox: right.bbox,
        rankBox: current.bbox,
        ...(right.words ? { words: right.words } : {}),
      });
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    if (!used.has(i) && !isBoilerplateLine(lines[i].text)) {
      result.push(lines[i]);
    }
  }

  return sortLinesReadingOrder(result);
}

interface ParsedRankPrefix {
  rank: number;
  rest: string;
  noisyRank: boolean;
  /** Rakamdan sonra açık ayraç var ("1.", "2)", "3:") */
  hasSeparator: boolean;
}

function parseRankPrefix(
  rawText: string,
  options: { allowBareNoisyRank1: boolean },
): ParsedRankPrefix | null {
  const text = rawText.trim();
  if (text.length === 0) return null;

  // Yüzde veya ondalık sayı satırlarını (ör. "1.5%", "2.4") sıra numarası sanma
  if (/^\s*\d+[.,]\d+\s*%/.test(text)) {
    return null;
  }

  // Temiz rakam + ayraç: "1. Ad", "2) Ad", "3: Ad", "4 - Ad", "#1 Ad", "01. Ad"
  const cleanSep = /^#?0?([1-5])\s*[.):\-–—•·]\s*(.+)$/.exec(text);
  if (cleanSep) {
    const rest = cleanSep[2].trim();
    // "1.500" gibi boşluksuz binlik sayıysa sıra numarası değildir ("1. 505" sıra numarasıdır)
    if (/^[1-5]\.\d{3}(?:\b|[.,\s])/.test(text)) {
      return null;
    }
    return { rank: Number.parseInt(cleanSep[1], 10), rest, noisyRank: false, hasSeparator: true };
  }

  // Temiz rakam + boşluk: "1 Ad", "#2 Ad", "03 Ad"
  const cleanSpace = /^#?0?([1-5])\s+(.+)$/.exec(text);
  if (cleanSpace) {
    const rest = cleanSpace[2].trim();
    if (/^\d{3}\b/.test(rest)) {
      return null;
    }
    return { rank: Number.parseInt(cleanSpace[1], 10), rest, noisyRank: false, hasSeparator: false };
  }

  // OCR gürültüsü: 1 → l / I / | / ! (ayraçlı)
  const noisyOneSep = /^([lI|!])\s*[.):\-–—•·]\s*(.+)$/.exec(text);
  if (noisyOneSep) {
    return { rank: 1, rest: noisyOneSep[2].trim(), noisyRank: true, hasSeparator: true };
  }

  // OCR gürültüsü: 2 → Z (ayraçlı)
  const noisyTwoSep = /^Z\s*[.):\-–—•·]\s*(.+)$/.exec(text);
  if (noisyTwoSep) {
    return { rank: 2, rest: noisyTwoSep[1].trim(), noisyRank: true, hasSeparator: true };
  }

  // OCR gürültüsü: 5 → S / § (ayraçlı)
  const noisyFiveSep = /^[S§]\s*[.):\-–—•·]\s*(.+)$/.exec(text);
  if (noisyFiveSep) {
    return { rank: 5, rest: noisyFiveSep[1].trim(), noisyRank: true, hasSeparator: true };
  }

  // Ayraçsız gürültülü 1 ("l Sanatçı" veya "| Sanatçı" veya bağlamda "I Sanatçı")
  if (options.allowBareNoisyRank1) {
    const bareNoisyOne = /^([lI|])\s+(.+)$/.exec(text);
    if (bareNoisyOne) {
      const rest = bareNoisyOne[2].trim();
      if (rest.length >= 2) {
        return { rank: 1, rest, noisyRank: true, hasSeparator: false };
      }
    }
  }

  return null;
}

function hasExplicitRank2(lines: readonly OcrLine[]): boolean {
  return lines.some((line) => /^\s*#?0?2(?:\s*[.):\-–—•·]\s*|\s+).+/.test(line.text));
}

function estimateTitleStartX(line: MergedOcrLine, rest: string): number {
  if (line.contentX0 !== undefined) {
    return line.contentX0;
  }
  const rawTrimmed = line.text.trim();
  if (rawTrimmed.length === 0) {
    return line.bbox.x0;
  }
  const restIdx = rawTrimmed.lastIndexOf(rest);
  const prefixLen = restIdx >= 0 ? restIdx : Math.max(0, rawTrimmed.length - rest.length);
  if (prefixLen === 0) {
    return line.bbox.x0;
  }
  const spanWidth = Math.max(0, line.bbox.x1 - line.bbox.x0);
  return line.bbox.x0 + Math.round((prefixLen / rawTrimmed.length) * spanWidth);
}

/**
 * Sıra önekinden sonraki değer metninin kutusu. Kelime/sembol kutuları varsa önek sembol düzeyinde
 * kesilir ("2KANAT7" → "KANAT7" kutusu); yoksa tahmini başlangıç x'i kullanılır.
 */
function valueBoxAfterPrefix(line: OcrLine, rest: string, fallbackX0: number): OcrBbox {
  const words = line.words;
  const restChars = [...rest.replace(/\s+/gu, "")].length;
  if (words && words.length > 0 && restChars > 0) {
    const symbols: { x0: number; x1: number; word: number }[] = [];
    words.forEach((word, w) => {
      const chars = [...word.text.replace(/\s+/gu, "")];
      if (word.symbols && word.symbols.length === chars.length) {
        for (const sym of word.symbols) symbols.push({ x0: sym.x0, x1: sym.x1, word: w });
      } else {
        const step = (word.bbox.x1 - word.bbox.x0) / Math.max(1, chars.length);
        chars.forEach((_, k) =>
          symbols.push({ x0: word.bbox.x0 + step * k, x1: word.bbox.x0 + step * (k + 1), word: w }),
        );
      }
    });
    const startIdx = symbols.length - restChars;
    if (startIdx >= 0 && startIdx < symbols.length) {
      const first = symbols[startIdx];
      const used = words.slice(first.word);
      return {
        x0: Math.round(first.x0),
        y0: Math.min(...used.map((w) => w.bbox.y0)),
        x1: Math.max(...used.map((w) => w.bbox.x1)),
        y1: Math.max(...used.map((w) => w.bbox.y1)),
      };
    }
  }
  return { ...line.bbox, x0: Math.max(line.bbox.x0, fallbackX0) };
}

/** Satır aralığı (sıra başına dikey adım) bu oranda sapabilir; daha fazlası farklı listedir */
const ROW_PITCH_TOLERANCE = 0.35;
/** Çıkarımla bulunan sıranın satır aralığına göre konumu tam sayıdan en çok bu kadar sapabilir */
const ROW_SNAP_TOLERANCE = 0.3;
/** Bu güvenin altındaki sıra adayları (kapak kırıntısı "2 RE") rakip liste sayılmaz */
const COMPETITOR_MIN_CONFIDENCE = 50;
/** Zincir taramasını sınırlar (gürültülü sayfada birleşim patlamasın) */
const MAX_CHAIN_CANDIDATES = 30;

function rankStep(a: RankedEntry, b: RankedEntry): number {
  return (bboxCenterY(b.bbox) - bboxCenterY(a.bbox)) / Math.max(1, b.rank - a.rank);
}

/** Zincirin sıra başına medyan dikey adımı; iki girişten azsa `null` */
function chainRowPitch(chain: readonly RankedEntry[]): number | null {
  if (chain.length < 2) return null;
  const steps: number[] = [];
  for (let k = 1; k < chain.length; k += 1) {
    steps.push(rankStep(chain[k - 1], chain[k]));
  }
  const pitch = medianOf(steps);
  return pitch > 0 ? pitch : null;
}

/** Satırlar aşağı doğru ilerliyor ve sıra başına adım tutarlı mı? (eksik sıra adımı bölünerek) */
function isRegularChain(chain: readonly RankedEntry[]): boolean {
  if (chain.length < 2) return true;
  const steps: number[] = [];
  for (let k = 1; k < chain.length; k += 1) {
    const step = rankStep(chain[k - 1], chain[k]);
    if (step <= 0) return false;
    steps.push(step);
  }
  if (steps.length < 2) return true;
  const pitch = medianOf(steps);
  return steps.every((step) => Math.abs(step - pitch) <= pitch * ROW_PITCH_TOLERANCE);
}

/** Sıra sütununun yatay saçılımı (satır yüksekliği biriminde, yuvarlanmış) */
function chainColumnSpread(chain: readonly RankedEntry[]): number {
  if (chain.length < 2) return 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const entry of chain) {
    min = Math.min(min, entry.bbox.x0);
    max = Math.max(max, entry.bbox.x0);
  }
  const h = Math.max(1, medianOf(chain.map((entry) => bboxHeight(entry.bbox))));
  return Math.round((max - min) / h);
}

/** Okuma sırasında sırası kesin artan tüm zincirler (sıra en fazla 5 olduğundan zincir ≤ 5) */
function enumerateRankChains(candidates: readonly RankedEntry[]): RankedEntry[][] {
  const chains: RankedEntry[][] = [];
  const walk = (start: number, chain: RankedEntry[]): void => {
    for (let i = start; i < candidates.length; i += 1) {
      const last = chain[chain.length - 1];
      if (last !== undefined && candidates[i].rank <= last.rank) continue;
      const next = [...chain, candidates[i]];
      chains.push(next);
      walk(i + 1, next);
    }
  };
  walk(0, []);
  return chains;
}

interface ChainKey {
  regular: boolean;
  length: number;
  spread: number;
  anchorDistance: number;
  firstLine: number;
}

function chainKey(chain: readonly RankedEntry[], anchorX0: number | null): ChainKey {
  const medianX0 = medianOf(chain.map((entry) => entry.bbox.x0));
  return {
    regular: isRegularChain(chain),
    length: chain.length,
    spread: chainColumnSpread(chain),
    anchorDistance: anchorX0 === null ? 0 : Math.round(Math.abs(medianX0 - anchorX0) / 8),
    firstLine: chain[0]?.lineIndex ?? 0,
  };
}

/** `a`, `b`'den iyiyse pozitif. Güven puanı hiçbir zaman eşitlik bozucu değildir (sütun karıştırır) */
function compareChainKeys(a: ChainKey, b: ChainKey): number {
  if (a.regular !== b.regular) return a.regular ? 1 : -1;
  if (a.length !== b.length) return a.length - b.length;
  if (a.spread !== b.spread) return b.spread - a.spread;
  if (a.anchorDistance !== b.anchorDistance) return b.anchorDistance - a.anchorDistance;
  return b.firstLine - a.firstLine;
}

/**
 * Sıra adaylarından tek bir liste seçer. Aynı sıra numarası birden çok satırda göründüğünde
 * (sanatçı kartı süsleri + alttaki liste, iki sütunlu özetin tek başlıkla okunması) okuma sırasında
 * sırası kesin artan zincirler arasından: satır aralığı tutarlı olan → en uzun → sıra sütunu en dar →
 * başlığa en yakın → okumada ilk gelen seçilir. Güven puanı eşitlik bozucu olarak kullanılmaz.
 *
 * Belirsizlik işaretleri (değer yüksek güvenle gösterilmez):
 * - seçilen sıranın makul güvenli (≥ 50) bir rakibi varsa o sıra;
 * - seçilmeyen makul adaylar kendi başına artan sıralı ikinci bir liste oluşturuyorsa tüm liste.
 */
function selectRankList(
  candidates: readonly RankedEntry[],
  anchorX0: number | null,
): RankedEntry[] {
  if (candidates.length === 0) return [];

  const pool =
    candidates.length > MAX_CHAIN_CANDIDATES
      ? [...candidates]
          .sort((a, b) => b.confidence - a.confidence)
          .slice(0, MAX_CHAIN_CANDIDATES)
          .sort((a, b) => a.lineIndex - b.lineIndex)
      : [...candidates].sort((a, b) => a.lineIndex - b.lineIndex);

  let best: RankedEntry[] = [];
  let bestKey: ChainKey | null = null;
  for (const chain of enumerateRankChains(pool)) {
    const key = chainKey(chain, anchorX0);
    if (bestKey === null || compareChainKeys(key, bestKey) > 0) {
      best = chain;
      bestKey = key;
    }
  }

  const chosen = new Set(best);
  const competitors = candidates.filter(
    (c) => !chosen.has(c) && c.confidence >= COMPETITOR_MIN_CONFIDENCE,
  );
  const competingList = competitors.some((a) =>
    competitors.some((b) => a.lineIndex < b.lineIndex && a.rank < b.rank),
  );

  const result: RankedEntry[] = best.map((entry) => ({
    ...entry,
    ambiguous:
      entry.ambiguous || competingList || competitors.some((c) => c.rank === entry.rank),
  }));

  // Zincire girmeyen, sırası listede olmayan aday: yalnız satır aralığına oturuyorsa düşük güvenle
  const pitch = chainRowPitch(best);
  if (pitch !== null) {
    for (const c of [...candidates].sort((a, b) => a.lineIndex - b.lineIndex)) {
      if (chosen.has(c) || result.some((entry) => entry.rank === c.rank)) continue;
      if (snappedRankFromPitch(best, c.bbox, pitch) !== c.rank) continue;
      result.push({ ...c, ambiguous: true });
    }
  }

  return result;
}

/**
 * Satırın, listenin satır aralığına göre hangi sıraya denk geldiğini hesaplar. En yakın onaylı
 * girişten adım sayısı tam sayıya yeterince yakın değilse `null` (satır listeye oturmuyor).
 */
function snappedRankFromPitch(
  chain: readonly RankedEntry[],
  bbox: OcrBbox,
  pitch: number,
): number | null {
  if (chain.length === 0 || pitch <= 0) return null;
  const centerY = bboxCenterY(bbox);
  let nearest = chain[0];
  for (const entry of chain) {
    if (Math.abs(bboxCenterY(entry.bbox) - centerY) < Math.abs(bboxCenterY(nearest.bbox) - centerY)) {
      nearest = entry;
    }
  }
  const steps = (centerY - bboxCenterY(nearest.bbox)) / pitch;
  const rounded = Math.round(steps);
  if (rounded === 0 || Math.abs(steps - rounded) > ROW_SNAP_TOLERANCE) return null;
  const rank = nearest.rank + rounded;
  return rank >= 1 && rank <= OCR_LIMITS.maxListItems ? rank : null;
}

/**
 * Sıra rakamı ayrı okunmamış satırlar (en az iki temiz sıralı satırla doğrulanmış sütunda):
 * - Yapışık rakam ("2KANAT7", "1ZEN"): satır sıra sütununa hizalı, baştaki rakam satırın konumundan
 *   beklenen sırayla aynıysa ayrılır.
 * - Rakamı hiç okunmamış değer ("VOLT!"): satır değer sütununa hizalı ve eksik sıranın beklenen
 *   konumundaysa sıra çıkarılır; düşük güvenlidir, rakam bölgesi tek karakter modunda yeniden okunur.
 */
function inferRowsWithoutRank(
  mergedLines: readonly MergedOcrLine[],
  entries: readonly RankedEntry[],
  confirmed: readonly RankedEntry[],
  pitchSource: readonly RankedEntry[],
  pitch: number,
): RankedEntry[] {
  const rankX0 = medianOf(confirmed.map((e) => e.bbox.x0));
  const valueX0 = medianOf(confirmed.map((e) => e.valueBox.x0));
  if (!(valueX0 > rankX0)) return [];
  const used = new Set(entries.map((e) => e.lineIndex));
  const taken = new Set(entries.map((e) => e.rank));
  const added: RankedEntry[] = [];
  for (let i = 0; i < mergedLines.length; i += 1) {
    if (used.has(i)) continue;
    const line = mergedLines[i];
    if (line.inferredRank === true) continue;
    const h = bboxHeight(line.bbox);
    const tol = Math.max(6, h * 0.5);
    const rank = snappedRankFromPitch(pitchSource, line.bbox, pitch);
    if (rank === null || taken.has(rank)) continue;
    const before = [...entries, ...added]
      .filter((e) => e.lineIndex < i)
      .sort((a, b) => b.lineIndex - a.lineIndex)[0];
    const after = [...entries, ...added]
      .filter((e) => e.lineIndex > i)
      .sort((a, b) => a.lineIndex - b.lineIndex)[0];
    if (before && before.rank >= rank) continue;
    if (after && after.rank <= rank) continue;

    const text = line.text.trim();
    // Yalnız sıra rakamı okunmuş satır (değer sayfa geçişinde kayboldu): rakam sütununa hizalı,
    // konumdan beklenen sırayla aynı ve rakamla değer arasında kapak sütunu yoksa değer bölgesi
    // kırpmadan okunmak üzere boş değerle eklenir (düşük güven)
    const bare = /^([1-5])[.)]?$/u.exec(text);
    if (bare) {
      if (
        Math.abs(line.bbox.x0 - rankX0) <= tol &&
        Number.parseInt(bare[1], 10) === rank &&
        valueX0 - rankX0 <= h * 2.5
      ) {
        const right = Math.max(...confirmed.map((e) => e.valueBox.x1));
        const valueBox = { x0: Math.round(valueX0) - 1, y0: line.bbox.y0, x1: Math.round(right), y1: line.bbox.y1 };
        added.push({
          rank,
          text: "",
          confidence: line.confidence,
          noisyRank: false,
          ambiguous: true,
          bbox: line.bbox,
          titleX0: valueX0,
          lineIndex: i,
          valueBox,
          rankBox: null,
          inferred: false,
          leftBound: rankLeftBound(line, valueBox, null),
        });
        taken.add(rank);
      }
      continue;
    }
    const glued = /^([1-5])(\p{L}.*)$/u.exec(text);
    if (glued && Math.abs(line.bbox.x0 - rankX0) <= tol && Number.parseInt(glued[1], 10) === rank) {
      const rest = glued[2];
      const cleaned = cleanDisplayText(rest, OCR_LIMITS.maxNameLength);
      if (!hasNameContent(cleaned)) continue;
      // Yapışık rakamda kelime içi harf kutuları güvenilmez; değer sütununun başı sınırdır
      const cut = valueBoxAfterPrefix(line, rest, valueX0);
      const valueBox = { ...cut, x0: Math.max(cut.x0, Math.round(valueX0) - 1) };
      added.push({
        rank,
        text: cleaned,
        confidence: line.confidence,
        noisyRank: false,
        ambiguous: false,
        bbox: line.bbox,
        titleX0: valueBox.x0,
        lineIndex: i,
        valueBox,
        rankBox: null,
        inferred: false,
        leftBound: rankLeftBound(line, valueBox, null),
      });
      taken.add(rank);
      continue;
    }

    if (Math.abs(line.bbox.x0 - valueX0) > tol) continue;
    if (parseRankPrefix(text, { allowBareNoisyRank1: false }) !== null) continue;
    const cleaned = cleanDisplayText(text, OCR_LIMITS.maxNameLength);
    if (!hasNameContent(cleaned)) continue;
    const rankBox = {
      x0: Math.round(rankX0),
      y0: line.bbox.y0,
      x1: Math.max(Math.round(rankX0) + 2, Math.round(valueX0) - 2),
      y1: line.bbox.y1,
    };
    // Sıra çıkarımı rakip aday değildir: belirsizlik `inferred` ile taşınır (rakam doğrulanabilir)
    added.push({
      rank,
      text: cleaned,
      confidence: line.confidence,
      noisyRank: true,
      ambiguous: false,
      bbox: line.bbox,
      titleX0: line.bbox.x0,
      lineIndex: i,
      valueBox: line.bbox,
      rankBox,
      inferred: true,
      leftBound: rankLeftBound(line, line.bbox, rankBox),
    });
    taken.add(rank);
  }
  return added;
}

function parseRankedEntries(
  rawLines: readonly OcrLine[],
  anchorX0: number | null,
): {
  entries: RankedEntry[];
  mergedLines: MergedOcrLine[];
} {
  // Boş/simge satırları birleştirme içinde ayıklanır; sıra sütunundaki "=" gibi okunamamış rakamlar
  // ancak orada sıra çıkarımına katılabilir
  const mergedLines = mergeRankGutterLines(rawLines);
  const rank2Exists = hasExplicitRank2(mergedLines);

  const candidates: RankedEntry[] = [];
  const inferredLineIndices: number[] = [];
  let seenRank1 = false;

  for (let i = 0; i < mergedLines.length; i += 1) {
    const line = mergedLines[i];
    if (line.inferredRank === true) {
      inferredLineIndices.push(i);
      continue;
    }
    const parsed = parseRankPrefix(line.text, {
      allowBareNoisyRank1: !seenRank1 && rank2Exists && candidates.length === 0,
    });
    if (!parsed) continue;

    const cleaned = cleanDisplayText(parsed.rest, OCR_LIMITS.maxNameLength);
    const cleanRankPair = !parsed.noisyRank && (parsed.hasSeparator || line.gutterBbox !== undefined);
    const hasContent = cleanRankPair ? hasSingleCharNameContent(cleaned) : hasNameContent(cleaned);
    if (!hasContent) continue;

    if (parsed.rank === 1) seenRank1 = true;
    const titleX0 = estimateTitleStartX(line, parsed.rest);
    const valueBox = line.valueBox ?? valueBoxAfterPrefix(line, parsed.rest, titleX0);
    candidates.push({
      rank: parsed.rank,
      text: cleaned,
      confidence: line.confidence,
      noisyRank: parsed.noisyRank,
      ambiguous: false,
      bbox: line.bbox,
      titleX0,
      lineIndex: i,
      valueBox,
      rankBox: line.rankBox ?? null,
      inferred: false,
      leftBound: rankLeftBound(line, valueBox, line.rankBox ?? null, line.rankGlyph ?? null),
    });
  }

  const entries = selectRankList(candidates, anchorX0);

  // Sıra rakamı okunamayan sıra sütunu girişleri: sıra, onaylı girişlerin satır aralığından hesaplanır.
  // Aradaki bir satır tümden kaybolduysa sonraki satırlar bir üst sıraya kaymaz.
  const confirmed = entries.filter((e) => !e.ambiguous && !e.noisyRank);
  const pitchSource = confirmed.length >= 2 ? confirmed : entries;
  const pitch = isRegularChain(pitchSource) ? chainRowPitch(pitchSource) : null;
  if (inferredLineIndices.length > 0 && pitch !== null) {
    for (const lineIdx of inferredLineIndices) {
      const line = mergedLines[lineIdx];
      const rank = snappedRankFromPitch(pitchSource, line.bbox, pitch);
      if (rank === null) continue;
      if (entries.some((e) => e.rank === rank)) continue;
      const before = entries
        .filter((e) => e.lineIndex < lineIdx)
        .sort((a, b) => b.lineIndex - a.lineIndex)[0];
      const after = entries
        .filter((e) => e.lineIndex > lineIdx)
        .sort((a, b) => a.lineIndex - b.lineIndex)[0];
      if (before && before.rank >= rank) continue;
      if (after && after.rank <= rank) continue;

      const cleaned = cleanDisplayText(line.text, OCR_LIMITS.maxNameLength);
      if (!hasNameContent(cleaned)) continue;
      const valueBox = line.valueBox ?? line.bbox;
      entries.push({
        rank,
        text: cleaned,
        confidence: line.confidence,
        noisyRank: true,
        ambiguous: false,
        bbox: line.bbox,
        titleX0: line.contentX0 ?? line.bbox.x0,
        lineIndex: lineIdx,
        valueBox,
        rankBox: line.rankBox ?? null,
        inferred: true,
        leftBound: rankLeftBound(line, valueBox, line.rankBox ?? null, line.rankGlyph ?? null),
      });
    }
  }

  if (pitch !== null && confirmed.length >= 2) {
    entries.push(...inferRowsWithoutRank(mergedLines, entries, confirmed, pitchSource, pitch));
  }

  const uniqueByRank = new Map<number, RankedEntry>();
  for (const entry of [...entries].sort((a, b) => a.lineIndex - b.lineIndex)) {
    if (!uniqueByRank.has(entry.rank)) {
      uniqueByRank.set(entry.rank, entry);
    }
  }

  const sorted = [...uniqueByRank.values()]
    .filter((entry) => entry.rank <= OCR_LIMITS.maxListItems)
    .sort((a, b) => a.rank - b.rank);
  return { entries: validateRankColumn(sorted), mergedLines };
}

/**
 * Arayüz dizideki konumu sıra numarası olarak kullanır. Okunamayan sıra (ör. 3 yok, 4 ve 5 var)
 * boş, düşük güvenli yuvayla doldurulur; böylece sonraki öğeler bir üst sıraya kaymaz.
 */
function fillRankSlots<T>(byRank: ReadonlyMap<number, T>, emptySlot: () => T): T[] {
  let maxRank = 0;
  for (const rank of byRank.keys()) {
    if (rank > maxRank) maxRank = rank;
  }
  const slots: T[] = [];
  for (let rank = 1; rank <= Math.min(maxRank, OCR_LIMITS.maxListItems); rank += 1) {
    slots.push(byRank.get(rank) ?? emptySlot());
  }
  return slots;
}

function rankChecksFor(list: RankCheck["list"], entries: readonly RankedEntry[]): RankCheck[] {
  return entries
    // Doğrulama yalnız sıra çıkarımı gerekçesini kaldırabilir; rakip aday (`ambiguous`) için okunmaz
    .filter((entry) => (entry.inferred || entry.noisyRank) && entry.rankBox !== null)
    .map((entry) => ({ list, index: entry.rank - 1, rank: entry.rank, box: entry.rankBox as OcrBbox }));
}

function parseArtistsSection(
  rawLines: readonly OcrLine[],
  anchorX0: number | null,
  column: ColumnBounds,
): { items: DetailedArtist[]; rankChecks: RankCheck[] } {
  const { entries } = parseRankedEntries(rawLines, anchorX0);
  const byRank = new Map<number, DetailedArtist>();
  for (const entry of entries) {
    const reasons = entryReasons(entry);
    byRank.set(entry.rank, {
      value: entry.text,
      confidence: toFieldConfidence(entry.confidence, reasons.rankInferred || reasons.layoutLow),
      source: fieldSource(entry.valueBox, reasons, entry.confidence, entry.leftBound, column),
    });
  }
  return {
    items: fillRankSlots(byRank, () => ({ value: "", confidence: "low", source: null })),
    rankChecks: rankChecksFor("artists", entries),
  };
}

function splitInlineTrackTitleArtist(raw: string): { title: string; artist: string } | null {
  const patterns: readonly RegExp[] = [
    /^(.+?)\s+[—–-]\s+(.+)$/,
    /^(.+?)\s+[•·]\s+(.+)$/,
    /^(.+?)\s+by\s+(.+)$/i,
  ];
  for (const regex of patterns) {
    const m = regex.exec(raw);
    if (m) {
      const title = cleanDisplayText(m[1], OCR_LIMITS.maxNameLength);
      const artist = cleanDisplayText(m[2], OCR_LIMITS.maxNameLength);
      if (title.length > 0 && artist.length > 0) {
        return { title, artist };
      }
    }
  }
  return null;
}

function parseTracksSection(
  rawLines: readonly OcrLine[],
  anchorX0: number | null,
  dedicated: boolean,
  column: ColumnBounds,
): { items: DetailedTrack[]; rankChecks: RankCheck[] } {
  const { entries, mergedLines } = parseRankedEntries(rawLines, anchorX0);
  if (entries.length === 0) return { items: [], rankChecks: [] };

  // Satır sırasına göre her girişin bir sonraki girişe kadar olan alt satırlarını topla
  const entriesByLineIdx = [...entries].sort((a, b) => a.lineIndex - b.lineIndex);
  const trackByRank = new Map<number, DetailedTrack>();

  for (let k = 0; k < entriesByLineIdx.length; k += 1) {
    const current = entriesByLineIdx[k];
    const nextLineIdx =
      k + 1 < entriesByLineIdx.length ? entriesByLineIdx[k + 1].lineIndex : mergedLines.length;

    const trailingLines: OcrLine[] = [];
    for (let idx = current.lineIndex + 1; idx < nextLineIdx; idx += 1) {
      const candidate = mergedLines[idx];
      if (isBoilerplateLine(candidate.text)) break;
      if (findHeadingMatchesInLine(candidate, idx).length > 0) break;

      // Yalnızca başlığın hemen altındaki (dikey boşluk ≤ 1.5 satır yüksekliği) ve sol kenarı
      // sıra numarası ya da şarkı adı başlangıcıyla hizalı satırı sanatçı olarak kabul et
      const prevBbox =
        trailingLines.length > 0 ? trailingLines[trailingLines.length - 1].bbox : current.bbox;
      const gap = candidate.bbox.y0 - prevBbox.y1;
      const titleHeight = bboxHeight(current.bbox);
      const candidateHeight = bboxHeight(candidate.bbox);
      const refHeight = Math.max(titleHeight, candidateHeight);
      const alignTolerance = Math.max(20, Math.round(titleHeight * 0.6));
      const alignedToRank = Math.abs(candidate.bbox.x0 - current.bbox.x0) <= alignTolerance;
      const alignedToTitle = Math.abs(candidate.bbox.x0 - current.titleX0) <= alignTolerance;
      const plausibleHeight =
        candidateHeight <= titleHeight * 1.2 && candidateHeight >= titleHeight * 0.4;

      // Kapak kenarından kalan küçük kırıntı ("XN", "|") başlık ile sanatçı arasına girerse atla
      const tinyNoise =
        candidateHeight < titleHeight * 0.4 && candidate.bbox.y1 <= current.bbox.y1 + refHeight;
      // Hizasız ve düşük güvenli kırıntı (kapak kalıntısı) sanatçı aramasını kesmesin; atlanır
      const misalignedJunk = !alignedToRank && !alignedToTitle && candidate.confidence < 60;
      if (tinyNoise || misalignedJunk || !hasNameContent(candidate.text)) {
        continue;
      }

      if (
        gap < -refHeight * 0.5 ||
        gap > refHeight * 1.5 ||
        (!alignedToRank && !alignedToTitle) ||
        !plausibleHeight
      ) {
        break;
      }

      const cleaned = cleanDisplayText(candidate.text, OCR_LIMITS.maxNameLength);
      if (cleaned.length > 0) {
        trailingLines.push({ ...candidate, text: cleaned });
      }
    }

    const reasons = entryReasons(current);
    const rankUncertain = reasons.rankInferred || reasons.layoutLow;
    const titleSource = fieldSource(current.valueBox, reasons, current.confidence, current.leftBound, column);
    if (trailingLines.length >= 1) {
      // Birden fazla alt satır belirsizlik işaretidir (yerleşim); ilk alt satır düşük güvenle alınır
      const artistLine = trailingLines[0];
      const minConf = Math.min(current.confidence, artistLine.confidence);
      const pairReasons: LowReasons = {
        rankInferred: reasons.rankInferred,
        layoutLow: reasons.layoutLow || trailingLines.length > 1,
      };
      trackByRank.set(current.rank, {
        title: current.text,
        artist: artistLine.text,
        confidence: toFieldConfidence(minConf, pairReasons.rankInferred || pairReasons.layoutLow),
        titleSource: fieldSource(current.valueBox, pairReasons, current.confidence, current.leftBound, column),
        artistSource: fieldSource(artistLine.bbox, pairReasons, artistLine.confidence, current.leftBound, column),
      });
    } else {
      const inlineSplit = splitInlineTrackTitleArtist(current.text);
      if (inlineSplit) {
        // Aynı satırdaki "Başlık — Sanatçı": kırpma ikisini birlikte okur, ayrı kaynak yok
        trackByRank.set(current.rank, {
          title: inlineSplit.title,
          artist: inlineSplit.artist,
          confidence: toFieldConfidence(current.confidence, rankUncertain),
          titleSource: null,
          artistSource: null,
        });
      } else {
        trackByRank.set(current.rank, {
          title: current.text,
          artist: null,
          confidence: toFieldConfidence(current.confidence, rankUncertain),
          titleSource,
          artistSource: null,
        });
      }
    }
  }

  const inferredChecks = dedicated ? pairTitleArtistRows(rawLines, entries, trackByRank) : [];

  // Listede sanatçısı okunan giriş varsa sanatçısız giriş, sayfa geçişinin düşürdüğü sanatçı satırı
  // olabilir: başlık doğru olsa da giriş eksiktir, yüksek güven verilmez (X1)
  if ([...trackByRank.values()].some((track) => track.artist !== null)) {
    for (const [rank, track] of trackByRank) {
      if (track.artist !== null || track.title.length === 0) continue;
      const titleSource = track.titleSource === null ? null : { ...track.titleSource, layoutLow: true };
      trackByRank.set(rank, { ...track, confidence: "low", titleSource });
    }
  }

  return {
    items: fillRankSlots(trackByRank, () => ({
      title: "",
      artist: null,
      confidence: "low",
      titleSource: null,
      artistSource: null,
    })),
    rankChecks: [...rankChecksFor("tracks", entries), ...inferredChecks],
  };
}

interface WordRun {
  text: string;
  box: OcrBbox;
  confidence: number;
  /** Soldan atılan kelime sayısı */
  trimmed: number;
}

/** Satırın, `startWord`'den başlayan kelime dizisi (kelime kutusu yoksa satırın tamamı) */
function wordRuns(line: OcrLine): WordRun[] {
  const words = line.words;
  if (!words || words.length === 0) {
    return [{ text: line.text.trim(), box: line.bbox, confidence: line.confidence, trimmed: 0 }];
  }
  const runs: WordRun[] = [];
  for (let k = 0; k < words.length; k += 1) {
    const used = words.slice(k);
    const text = used.map((w) => w.text).join(" ").trim();
    if (!hasNameContent(text)) continue;
    runs.push({
      text,
      box: {
        x0: used[0].bbox.x0,
        y0: Math.min(...used.map((w) => w.bbox.y0)),
        x1: Math.max(...used.map((w) => w.bbox.x1)),
        y1: Math.max(...used.map((w) => w.bbox.y1)),
      },
      confidence: used.reduce((acc, w) => acc + w.confidence, 0) / used.length,
      trimmed: k,
    });
  }
  return runs;
}

function leftmostAlignedPair(
  titleLine: OcrLine,
  artistLine: OcrLine,
  gutterX1: number,
): { title: WordRun; artist: WordRun } | null {
  const artistRuns = wordRuns(artistLine);
  for (const titleRun of wordRuns(titleLine)) {
    if (titleRun.box.x0 <= gutterX1) continue;
    // Yükseklik ve boşluk kelime kutularından ölçülür (kapak kırıntısı satır kutusunu büyütebilir)
    const hT = bboxHeight(titleRun.box);
    const tol = Math.max(8, hT * 0.5);
    const artistRun = artistRuns.find((run) => Math.abs(run.box.x0 - titleRun.box.x0) <= tol);
    if (!artistRun) continue;
    const hA = bboxHeight(artistRun.box);
    const gap = artistRun.box.y0 - titleRun.box.y1;
    if (gap < -hT * 0.3 || gap > hT * 1.0) continue;
    // Alt uzantılı harfler ("p", "g") sanatçı kutusunu başlıktan yüksek gösterebilir
    if (hA > hT * 1.6 || hA < hT * 0.5) continue;
    return { title: titleRun, artist: artistRun };
  }
  return null;
}

/**
 * Şarkı listesi kartı şablonu: sıra sütunu | kapak sütunu | metin sütunu. Her satırda başlık (kalın)
 * ve hemen altındaki sanatçı satırı sol kenardan hizalıdır; kapak görüntüsünden okunan kırıntılar
 * metin sütununun solunda kalır. Her sıra bandında hizalı başlık/sanatçı çifti aranır; bulunursa
 * kapak kırıntısı yerine bu çift kullanılır. Kelime kutuları varsa satırların solundaki kırıntı
 * kelimeleri atılır (kapak sütunu).
 *
 * Sıra kanıtı tutarsızsa (J5) tüm çiftler `layoutLow` olur: bir sıra satırının bandında seçilen çift o
 * satırın kendisi değil. Satır aralığı sıra rakamlarından çıkar; yanlış okunmuş bir rakam ("1" → "4")
 * aralığı büyütür ve bant komşu sıranın çiftini kapsar (F5: 5. sıraya 3. şarkı yüksek güvenle
 * yazılıyordu). Adım başına aralığın ayrışması tek başına kanıt değildir: gerçek kartlarda satırlar
 * kademelidir (adımlar 173–234 px).
 */
function pairTitleArtistRows(
  rawLines: readonly OcrLine[],
  entries: readonly RankedEntry[],
  trackByRank: Map<number, DetailedTrack>,
): RankCheck[] {
  if (entries.length < 2) return [];
  const anchors = entries.map((entry) => ({
    rank: entry.rank,
    entry,
    centerY: bboxCenterY(entry.rankBox ?? entry.bbox),
  }));
  const steps: number[] = [];
  const byRank = [...anchors].sort((a, b) => a.rank - b.rank);
  for (let k = 1; k < byRank.length; k += 1) {
    const dr = byRank[k].rank - byRank[k - 1].rank;
    if (dr > 0) steps.push((byRank[k].centerY - byRank[k - 1].centerY) / dr);
  }
  const pitch = medianOf(steps);
  if (!(pitch > 0)) return [];
  const gutterX1 = medianOf(
    entries.map((entry) => (entry.rankBox ?? { ...entry.bbox, x1: entry.bbox.x0 }).x1),
  );

  const usable = rawLines.filter(
    (line) =>
      !isBoilerplateLine(line.text) &&
      hasNameContent(line.text) &&
      line.bbox.x1 > gutterX1 &&
      findHeadingMatchesInLine(line, 0).length === 0,
  );

  const findPair = (centerY: number): { title: WordRun; artist: WordRun; score: number } | null => {
    const band = usable.filter((line) => Math.abs(bboxCenterY(line.bbox) - centerY) <= pitch * 0.55);
    let best: { title: WordRun; artist: WordRun; score: number } | null = null;
    for (const titleLine of band) {
      for (const artistLine of band) {
        if (artistLine === titleLine) continue;
        // Satır çifti başına en soldaki hizalı kelime başlangıcı alınır: atılan kelime diğer satırın
        // bir kelimesiyle hizalıysa kapak kırıntısı değil metnin başıdır
        const pair = leftmostAlignedPair(titleLine, artistLine, gutterX1);
        if (!pair) continue;
        const score =
          Math.min(pair.title.confidence, pair.artist.confidence) + pair.title.box.x0 / 1000;
        if (!best || score > best.score) best = { ...pair, score };
      }
    }
    return best;
  };

  const columnBound = (box: OcrBbox, rankBound: LeftRankBound | null): LeftRankBound => ({
    x: Math.min(gutterX1, box.x0),
    glyph: rankBound?.glyph ?? null,
    hard: rankBound?.hard === true,
  });

  // Kapak sütunu örtüşmesi: satırdan kelime atıldıysa ya da metin, sıra sütununa veya solundaki bir
  // kırıntıya (kapak kenarı) bir satır yüksekliğinden yakın başlıyorsa yerleşim belirsizdir
  const nearCoverColumn = (run: WordRun): boolean => {
    if (run.trimmed > 0) return true;
    const h = bboxHeight(run.box);
    if (run.box.x0 - gutterX1 <= h) return true;
    return rawLines.some(
      (other) =>
        other.bbox.x1 <= run.box.x0 &&
        run.box.x0 - other.bbox.x1 <= h &&
        other.bbox.x0 > gutterX1 &&
        verticalOverlap(other.bbox, run.box) > 0,
    );
  };

  const store = (
    rank: number,
    pair: { title: WordRun; artist: WordRun },
    rankReasons: LowReasons,
    rankBound: LeftRankBound | null,
  ): void => {
    const title = cleanDisplayText(pair.title.text, OCR_LIMITS.maxNameLength);
    const artist = cleanDisplayText(pair.artist.text, OCR_LIMITS.maxNameLength);
    const minConf = Math.min(pair.title.confidence, pair.artist.confidence);
    // Kapak sütunu örtüşmesi yerleşim gerekçesidir: sıra doğrulansa da kalkmaz
    const reasons: LowReasons = {
      rankInferred: rankReasons.rankInferred,
      layoutLow: rankReasons.layoutLow || nearCoverColumn(pair.title) || nearCoverColumn(pair.artist),
    };
    trackByRank.set(rank, {
      title,
      artist: artist.length > 0 ? artist : null,
      confidence: toFieldConfidence(minConf, reasons.rankInferred || reasons.layoutLow),
      // Sınır sıra sütununun medyan kenarıdır; kanıtlı olması için girişin kendi rakamı sütun
      // denetimini geçmiş olmalı (glif kırpmada satır bandında pikselle doğrulanır)
      titleSource: fieldSource(pair.title.box, reasons, pair.title.confidence, columnBound(pair.title.box, rankBound)),
      artistSource: fieldSource(pair.artist.box, reasons, pair.artist.confidence, columnBound(pair.artist.box, rankBound)),
    });
  };

  const anchorPairs = anchors.map(({ entry, centerY }) => ({ entry, best: findPair(centerY) }));
  // Sıra satırının çifti kendi satırında olmalı (başlık kutusu sıra satırıyla düşeyde örtüşür)
  const inconsistent = anchorPairs.some(
    ({ entry, best }) => best !== null && verticalOverlap(best.title.box, entry.bbox) <= 0,
  );
  for (const { entry, best } of anchorPairs) {
    // Çift yoksa sıra satırından çıkarılan ayrıştırma (hizalı alt satır kuralı) geçerli kalır
    if (!best) continue;
    const reasons = entryReasons(entry);
    store(entry.rank, best, { ...reasons, layoutLow: reasons.layoutLow || inconsistent }, entry.leftBound);
  }

  // Sıra rakamı hiç okunamayan satır: satır aralığından beklenen konumda hizalı bir başlık/sanatçı
  // çifti varsa sıra çıkarılır (düşük güven). Sıra sütunundaki işaret tek karakter modunda yeniden
  // okunup sırayı doğrularsa yerleşim belirsizliği kalkar.
  const rankChecks: RankCheck[] = [];
  const ref = byRank[0];
  for (let rank = 1; rank <= OCR_LIMITS.maxListItems; rank += 1) {
    if (trackByRank.has(rank) && (trackByRank.get(rank)?.title.length ?? 0) > 0) continue;
    if (anchors.some((a) => a.rank === rank)) continue;
    const expectedY = ref.centerY + (rank - ref.rank) * pitch;
    const pair = findPair(expectedY);
    if (!pair) continue;
    const pairY = (pair.title.box.y0 + pair.artist.box.y1) / 2;
    if (Math.abs(pairY - expectedY) > pitch * 0.35) continue;
    // Çift başka bir sıranın çiftiyle aynı satırı kullanmamalı
    const clash = [...trackByRank.values()].some(
      (track) =>
        track.titleSource !== null &&
        Math.abs(bboxCenterY(track.titleSource.box) - bboxCenterY(pair.title.box)) < pitch * 0.3,
    );
    if (clash) continue;
    // Sıra sütununda o satırda bir işaret (okunamamış rakam) olmalı; yoksa satır sıra sayılmaz
    const gutter = rawLines
      .filter(
        (line) =>
          line.bbox.x0 < gutterX1 &&
          line.bbox.x1 <= gutterX1 + bboxHeight(pair.title.box) * 0.5 &&
          Math.abs(bboxCenterY(line.bbox) - expectedY) <= pitch * 0.35,
      )
      .sort(
        (a, b) =>
          Math.abs(bboxCenterY(a.bbox) - expectedY) - Math.abs(bboxCenterY(b.bbox) - expectedY),
      )[0];
    if (!gutter) continue;
    // Rakamı okunamamış satırın kanıt glifi yoktur: sol sınır tahminidir
    store(rank, pair, { rankInferred: true, layoutLow: inconsistent }, null);
    rankChecks.push({ list: "tracks", index: rank - 1, rank, box: gutter.bbox });
  }
  return rankChecks;
}

interface ParsedNumberCandidate {
  value: number;
  noisyDigits: boolean;
}

/**
 * `12,345`, `12.345`, `12 345`, `45678`, `42,l8O` gibi dakika sayılarını ayrıştırır.
 * Yüzdeler, saatler, tarihler, ondalıklar (ör. `4.5`) ve yıllık sınırı aşanlar reddedilir.
 */
export function parseMinutesToken(rawToken: string): ParsedNumberCandidate | null {
  const token = rawToken.trim().replace(/\u00A0/g, " ");
  if (token.length === 0) return null;

  // En az bir gerçek rakam içermeli (saf harf kelimelerini sayı sanma)
  if (!/\d/.test(token)) {
    return null;
  }

  // İzin verilen karakterler dışında karakter varsa reddet
  if (!/^[0-9OolI|., ]+$/.test(token)) {
    return null;
  }

  const noisyDigits = /[OolI|]/.test(token);
  const normalized = token.replace(/[Oo]/g, "0").replace(/[lI|]/g, "1");

  // Binlik ayraçlı biçimler: 1,234 | 12.345 | 123 456
  const groupedMatch = /^(\d{1,3})([., ])(\d{3})$/.exec(normalized);
  let digitsOnly: string;
  if (groupedMatch) {
    digitsOnly = groupedMatch[1] + groupedMatch[3];
  } else if (/^\d{1,6}$/.test(normalized)) {
    digitsOnly = normalized;
  } else {
    // Birden fazla ayraçlı veya ondalıklı (ör. "4.5", "02.12.2026") biçimleri reddet
    return null;
  }

  const value = Number.parseInt(digitsOnly, 10);
  if (!Number.isSafeInteger(value) || value < 0 || value > OCR_LIMITS.maxMinutes) {
    return null;
  }
  return { value, noisyDigits };
}

function isBareYearLikeToken(rawToken: string, value: number): boolean {
  if (/[., \u00A0]/.test(rawToken.trim())) {
    return false;
  }
  return value >= MIN_WRAPPED_YEAR && value <= MAX_WRAPPED_YEAR;
}

function isRankLikeLine(text: string): boolean {
  const trimmed = text.trim();
  const folded = foldForMatch(trimmed);
  if (parseRankPrefix(trimmed, { allowBareNoisyRank1: false }) !== null) {
    return true;
  }
  if (/(?:^|\s)#\s*\d+\b/.test(trimmed)) {
    return true;
  }
  if (/\btop\s*\d+\b/i.test(folded)) {
    return true;
  }
  if (/\b\d+(?:st|nd|rd|th)\b/i.test(folded)) {
    return true;
  }
  if (/\b\d+\.\s*sira\w*\b/i.test(folded)) {
    return true;
  }
  if (/^\s*\d{1,3}\s*[.)]\s*$/.test(trimmed)) {
    return true;
  }
  return false;
}

function extractMinutesCandidatesFromText(
  text: string,
  options: { requireUnit: boolean; allowZero: boolean },
): ParsedNumberCandidate[] {
  const folded = foldForMatch(text);
  if (/%/.test(text) && !/\b(?:minutes?|mins?|dakika\w*|dk)\b/i.test(folded)) {
    return [];
  }

  // Birimli doğrudan eşleşmeler: "48.275 dakika dinledin", "42,180 minutes"
  const unitMatches: ParsedNumberCandidate[] = [];
  for (const m of text.matchAll(INLINE_MINUTES_UNIT_PATTERN)) {
    const rawToken = m[1];
    const parsed = parseMinutesToken(rawToken);
    if (!parsed) continue;
    if (!options.allowZero && parsed.value === 0) continue;
    // "2026 Minutes Listened" gibi başlık önündeki çıplak yılı dakika sayma
    if (m[3] && isBareYearLikeToken(rawToken, parsed.value)) {
      continue;
    }
    unitMatches.push(parsed);
  }
  if (unitMatches.length > 0) {
    return unitMatches;
  }

  if (options.requireUnit) {
    return [];
  }

  // Tarih/saat/gün/yıl/sıra satırlarını ele
  if (/\d{1,2}:\d{2}/.test(text)) return [];
  if (/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(text)) return [];
  if (YEAR_CONTEXT_PATTERN.test(folded)) return [];
  if (isRankLikeLine(text)) return [];
  if (NON_MINUTES_UNIT_PATTERN.test(folded) && !/\b(?:minutes?|mins?|dakika\w*|dk)\b/i.test(folded)) {
    return [];
  }

  const tokenRegex = /(?:^|[^\w.,])([0-9OolI|]{1,3}[., \u00A0][0-9OolI|]{3}|[0-9OolI|]{2,6})(?=$|[^\w.,])/g;
  const bareMatches: ParsedNumberCandidate[] = [];
  for (const m of text.matchAll(tokenRegex)) {
    const rawToken = m[1];
    const parsed = parseMinutesToken(rawToken);
    if (!parsed) continue;
    if (!options.allowZero && parsed.value < 10) continue;
    if (isBareYearLikeToken(rawToken, parsed.value)) continue;
    bareMatches.push(parsed);
  }
  return bareMatches;
}

function isSpatiallyTiedToMinutesAnchor(line: OcrLine, anchor: HeadingAnchor): boolean {
  const anchorH = Math.max(1, anchor.y1 - anchor.y0);
  const lineH = bboxHeight(line.bbox);
  const refH = Math.max(anchorH, lineH);

  // Aynı yatay satırdaki değerler (ör. "Minutes Listened   34,820")
  const verticallyOverlapping = line.bbox.y0 <= anchor.y1 && line.bbox.y1 >= anchor.y0;
  if (verticallyOverlapping) {
    return line.bbox.x1 >= anchor.x0 - Math.max(40, anchorH * 1.5);
  }

  // Başlıkla yatay örtüşme / makul kenar payı içinde olmalı
  const horizontalMargin = Math.max(120, anchorH * 4);
  const horizontallyNear =
    line.bbox.x0 <= anchor.x1 + horizontalMargin &&
    line.bbox.x1 >= anchor.x0 - horizontalMargin;
  if (!horizontallyNear) {
    return false;
  }

  if (line.bbox.y0 > anchor.y1) {
    const vGap = line.bbox.y0 - anchor.y1;
    return vGap <= Math.max(anchorH * 6, refH * 3.5);
  }

  // Başlığın hemen üstündeki büyük sayı düzeni ("48.275" üstte, "Dinleme Dakikası" altta)
  const vGap = anchor.y0 - line.bbox.y1;
  return vGap <= Math.max(anchorH * 3, refH * 2);
}

interface MinutesCandidate {
  value: number;
  confidence: FieldConfidence;
  rawConfidence: number;
  noisy: boolean;
  box: OcrBbox | null;
}

function isArtistSpecificMinutesLine(text: string): boolean {
  const folded = foldForMatch(text);
  return ARTIST_SPECIFIC_MINUTES.some((pattern) => pattern.test(folded));
}

function selectUnambiguousMinutes(candidates: readonly MinutesCandidate[]): DetailedMinutes | null {
  if (candidates.length === 0) {
    return null;
  }

  const distinctValues = new Set(candidates.map((c) => c.value));
  if (distinctValues.size > 1) {
    return null;
  }

  const sorted = [...candidates].sort((a, b) => {
    if (a.noisy !== b.noisy) return a.noisy ? 1 : -1;
    return b.rawConfidence - a.rawConfidence;
  });
  const best = sorted[0];
  return {
    value: best.value,
    confidence: best.confidence,
    source: best.box
      ? fieldSource(best.box, { rankInferred: false, layoutLow: best.noisy }, best.rawConfidence)
      : null,
  };
}

function parseMinutesSection(
  rawLines: readonly OcrLine[],
  anchor: HeadingAnchor,
): DetailedMinutes | null {
  // Başlık satırının kendisi sanatçıya özel dakikaysa ("… birlikte … dakika dinledin") bölüm toplam
  // dinleme dakikası değildir
  if (isArtistSpecificMinutesLine(anchor.lineText)) return null;

  // 1) Başlıkla aynı satırda birimli veya iki nokta sonrası sayı varsa öncelikli
  if (anchor.inlineRemainder.trim().length > 0) {
    const remainderContainsHeading = MINUTES_HEADING_PATTERN.test(
      foldForMatch(anchor.inlineRemainder),
    );
    const inlineMatches = extractMinutesCandidatesFromText(anchor.inlineRemainder, {
      requireUnit: remainderContainsHeading,
      allowZero: true,
    });
    if (inlineMatches.length > 0) {
      return selectUnambiguousMinutes(
        inlineMatches.map((m) => ({
          value: m.value,
          confidence: toFieldConfidence(anchor.confidence, m.noisyDigits),
          rawConfidence: anchor.confidence,
          noisy: m.noisyDigits,
          box: null,
        })),
      );
    }
  }

  // 2) Bölüm satırlarında önce birimli ifade, yoksa başlığa uzamsal olarak bağlı çıplak sayı
  const unitCandidates: MinutesCandidate[] = [];
  const bareCandidates: MinutesCandidate[] = [];

  for (const line of rawLines) {
    if (isBoilerplateLine(line.text)) continue;
    if (isArtistSpecificMinutesLine(line.text)) continue;

    const withUnit = extractMinutesCandidatesFromText(line.text, {
      requireUnit: true,
      allowZero: true,
    });
    if (withUnit.length > 0) {
      for (const m of withUnit) {
        unitCandidates.push({
          value: m.value,
          confidence: toFieldConfidence(line.confidence, m.noisyDigits),
          rawConfidence: line.confidence,
          noisy: m.noisyDigits,
          box: line.bbox,
        });
      }
      continue;
    }

    if (!isSpatiallyTiedToMinutesAnchor(line, anchor)) {
      continue;
    }

    const bare = extractMinutesCandidatesFromText(line.text, {
      requireUnit: false,
      allowZero: false,
    });
    for (const m of bare) {
      bareCandidates.push({
        value: m.value,
        confidence: toFieldConfidence(line.confidence, m.noisyDigits),
        rawConfidence: line.confidence,
        noisy: m.noisyDigits,
        box: line.bbox,
      });
    }
  }

  if (unitCandidates.length > 0) {
    return selectUnambiguousMinutes(unitCandidates);
  }
  return selectUnambiguousMinutes(bareCandidates);
}

function isPlausibleGenre(text: string): boolean {
  const cleaned = cleanDisplayText(text, OCR_LIMITS.maxGenreLength);
  if (cleaned.length < 2) return false;
  if (isBoilerplateLine(cleaned)) return false;
  // Saf sayı, yüzde veya tarih tür değildir
  if (/^[\d.,\s%:/-]+$/.test(cleaned)) return false;
  // En az 2 harf içermeli
  const letters = cleaned.match(/\p{L}/gu);
  if (!letters || letters.length < 2) return false;
  // Başka bir Wrapped başlığıysa tür olarak alma
  if (
    SECTION_PATTERNS.some(({ regex }) => regex.test(foldForMatch(cleaned)))
  ) {
    return false;
  }
  return true;
}

function parseGenreSection(
  rawLines: readonly OcrLine[],
  headingRemainder: string,
  headingConfidence: number,
  column: ColumnBounds,
): DetailedGenre | null {
  if (headingRemainder.trim().length > 0 && isPlausibleGenre(headingRemainder)) {
    const cleaned = cleanDisplayText(headingRemainder, OCR_LIMITS.maxGenreLength);
    return {
      value: cleaned,
      confidence: toFieldConfidence(headingConfidence, false),
      source: null,
    };
  }

  // Sıralı tür listesi ("1 Britpop", "2 Dream Pop" …): değer, sıra öneki atılmış 1. öğedir
  const { entries } = parseRankedEntries(rawLines, null);
  const first = entries.find((entry) => entry.rank === 1);
  if (first && entries.length >= 2) {
    const cleaned = cleanDisplayText(first.text, OCR_LIMITS.maxGenreLength);
    if (isPlausibleGenre(cleaned)) {
      const reasons = entryReasons(first);
      return {
        value: cleaned,
        confidence: toFieldConfidence(first.confidence, reasons.rankInferred || reasons.layoutLow),
        source: fieldSource(first.valueBox, reasons, first.confidence, first.leftBound, column),
      };
    }
  }

  for (const line of rawLines) {
    if (isBoilerplateLine(line.text)) continue;
    if (parseRankPrefix(line.text, { allowBareNoisyRank1: false }) !== null) continue;
    const cleaned = cleanDisplayText(line.text, OCR_LIMITS.maxGenreLength);
    if (!isPlausibleGenre(cleaned)) continue;
    return {
      value: cleaned,
      confidence: toFieldConfidence(line.confidence, false),
      source: fieldSource(line.bbox, NO_REASONS, line.confidence, null, column),
    };
  }

  return null;
}

/**
 * İki sütunlu özet kartında tek satırda birleşmiş iki numaralı öğeyi ayırır:
 * ör. "1 Kuzey Rüzgarı   1 Gece Feneri" veya "1. North Harbor 1. Midnight Platform"
 * Yalnızca iki taraf aynı sıra numarasına sahipse ve bölme noktası tekil/güvenilirse böler.
 */
function splitMergedTwoColumnRankedLine(line: OcrLine): [SplitPart, SplitPart] | null {
  const text = line.text.trim();
  const initialLeft = parseRankPrefix(text, { allowBareNoisyRank1: true });
  if (!initialLeft) return null;

  // Güvenilir iki sütun ayırıcısı:
  // 1) Çoklu boşluk (\s{2,}) + sıra öneki
  // 2) Tek boşluk + açık noktalama/işaretli sıra öneki ("1.", "4.Copper", "#1 ")
  const rightMarkerRe =
    /(?:(\s{2,})(#?0?[1-5](?:\s*[.):\-–—•·]\s*|\s+))|(\s)(#0?[1-5]\s+|#?0?[1-5]\s*[.):\-–—•·]\s*))/g;

  const splitPoints: { index: number; rightStart: number }[] = [];
  for (const m of text.matchAll(rightMarkerRe)) {
    if (m.index === undefined || m.index === 0) continue;
    const wsLen = (m[1] ?? m[3] ?? "").length;
    const rightStart = m.index + wsLen;
    const leftCandidate = text.slice(0, m.index).trim();
    const rightCandidate = text.slice(rightStart).trim();
    if (leftCandidate.length < 3 || rightCandidate.length < 3) continue;

    const leftCheck = parseRankPrefix(leftCandidate, { allowBareNoisyRank1: true });
    const rightCheck = parseRankPrefix(rightCandidate, { allowBareNoisyRank1: false });
    if (!leftCheck || !rightCheck) continue;
    if (leftCheck.rank !== rightCheck.rank) continue;

    // Tek boşlukta sol metin bağlaçla bitiyorsa cümle ortasından bölme
    if (wsLen === 1 && /\b(?:and|or|with|feat\.?|ft\.?|vs\.?|ve|ile)$/i.test(leftCheck.rest)) {
      continue;
    }

    splitPoints.push({ index: m.index, rightStart });
  }

  if (splitPoints.length !== 1) {
    return null;
  }

  const { index, rightStart } = splitPoints[0];
  return splitLineParts(line, text, index, rightStart);
}

/** Bölünmüş satırın parçası: kelime kutularından kurulamadıysa (`certain: false`) yerleşim belirsizdir */
interface SplitPart extends OcrLine {
  certain: boolean;
}

/**
 * Birleşmiş satırı metin konumunda ikiye böler. Her parçanın kutusu, o parçanın metnine düşen sayfa
 * geçişi kelime kutularının (ve sembollerinin) birleşimidir; sağ parça kendi kelimelerini taşır (ilk
 * sembolü sol parçanın satır başına kanıtıdır). Kelime kutuları yoksa, metinle eşleşmiyorsa ya da bir
 * kelime bölme noktasını aşıyorsa satır kutusu ortadan bölünür ve iki parça da belirsizdir
 * (`certain: false` → `layoutLow`).
 */
function splitLineParts(line: OcrLine, text: string, leftEnd: number, rightStart: number): [SplitPart, SplitPart] {
  const leftText = text.slice(0, leftEnd).trim();
  const rightText = text.slice(rightStart).trim();
  const words = line.words ?? [];
  const leftWords: OcrWord[] = [];
  const rightWords: OcrWord[] = [];
  let certain = words.length > 0;
  let cursor = 0;
  for (const word of words) {
    const wordText = word.text.trim();
    if (wordText.length === 0) continue;
    const start = text.indexOf(wordText, cursor);
    if (start < 0) {
      certain = false;
      break;
    }
    const end = start + wordText.length;
    cursor = end;
    if (end <= leftEnd) leftWords.push(word);
    else if (start >= rightStart) rightWords.push(word);
    else {
      certain = false;
      break;
    }
  }
  if (certain && leftWords.length > 0 && rightWords.length > 0) {
    const union = (part: readonly OcrWord[]): OcrBbox =>
      part.slice(1).reduce((acc, word) => unionBbox(acc, word.bbox), { ...part[0].bbox });
    return [
      { text: leftText, confidence: line.confidence, bbox: union(leftWords), words: leftWords, certain: true },
      { text: rightText, confidence: line.confidence, bbox: union(rightWords), words: rightWords, certain: true },
    ];
  }
  const midX = Math.round((line.bbox.x0 + line.bbox.x1) / 2);
  return [
    { text: leftText, confidence: line.confidence, bbox: { ...line.bbox, x1: midX }, certain: false },
    { text: rightText, confidence: line.confidence, bbox: { ...line.bbox, x0: midX }, certain: false },
  ];
}

function isPlausibleSplitGenre(text: string): boolean {
  if (!isPlausibleGenre(text)) return false;
  const folded = foldForMatch(text);
  if (/\b(?:minutes?|mins?|dakika\w*|dk)\b/i.test(folded)) return false;
  if (NON_MINUTES_UNIT_PATTERN.test(folded)) return false;
  if (YEAR_CONTEXT_PATTERN.test(folded)) return false;
  if (/^(?:and|or|of|in|for|with|to|across|ve|ile)\b/i.test(folded)) return false;
  const words = folded.split(/\s+/).filter(Boolean);
  return words.length <= 4;
}

/**
 * İki sütunlu özet kartının alt satırında birleşmiş dakika + tür çiftini ayırır:
 * ör. "34,820   Indie Pop" → { left, right }
 */
function splitMergedMinutesGenreLine(
  line: OcrLine,
  leftKind: SectionKind,
  rightKind: SectionKind,
): [SplitPart, SplitPart] | null {
  const text = line.text.trim();

  if (leftKind === "minutes" && rightKind === "top_genre") {
    const m = /^([0-9OolI|]{1,3}[., \u00A0][0-9OolI|]{3}|[0-9OolI|]{2,6})\s+(.+)$/.exec(text);
    if (m) {
      const parsed = parseMinutesToken(m[1]);
      if (parsed && !isBareYearLikeToken(m[1], parsed.value) && isPlausibleSplitGenre(m[2])) {
        return splitLineParts(line, text, m[1].length, text.length - m[2].length);
      }
    }
  } else if (leftKind === "top_genre" && rightKind === "minutes") {
    const m = /^(.+?)\s+([0-9OolI|]{1,3}[., \u00A0][0-9OolI|]{3}|[0-9OolI|]{2,6})$/.exec(text);
    if (m) {
      const parsed = parseMinutesToken(m[2]);
      if (parsed && !isBareYearLikeToken(m[2], parsed.value) && isPlausibleSplitGenre(m[1])) {
        return splitLineParts(line, text, m[1].length, text.length - m[2].length);
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Satır başına komşu sütun kanıtı (kanıtlı sağ sınır)
// ---------------------------------------------------------------------------

/** İki sütunlu bantta sol sütunun komşusu: sağ sütunun türü ve satırları (bölünmüş satır parçaları dahil) */
interface RowNeighbour {
  kind: SectionKind;
  lines: OcrLine[];
  /**
   * Komşu sütunun başlığının metin sol kenarı (`HeadingAnchor.textX0`): liste olmayan komşunun (dakika,
   * tür) kanıt glifi buna hizalı olmalıdır; bilinmiyorsa `null` (kanıt yok)
   */
  headingX0: number | null;
}

/** Liste sütununun satırı sıra rakamıyla başlar: "3", "#3", "3.", "3)" */
const NEIGHBOUR_RANK_TOKEN = /^#?[1-5][.)]?$/u;
/** Tür sütununun satırı bir kelimeyle başlar (en az iki harf; tire, kesme ve "&" olabilir) */
const NEIGHBOUR_GENRE_WORD = /^\p{L}[\p{L}&'’-]*\p{L}$/u;
/** Sıra belirteci kutusu satır yüksekliğinin bu katından geniş olamaz (kırıntıyla kaynaşmış kutu) */
const NEIGHBOUR_RANK_MAX_WIDTH_RATIO = 1.2;
/** Aynı satır: düşey örtüşme, küçük yüksekliğin en az bu oranı */
const SAME_ROW_OVERLAP_RATIO = 0.5;
/**
 * Liste olmayan komşunun (dakika, tür) kanıt glifi: sol kenarı başlığın metin sol kenarına en çok
 * max(2 px, 0,08 × satır yüksekliği) uzak, genişliği en çok 0,9 × satır yüksekliği
 */
const NEIGHBOUR_HEADING_ALIGN_MIN_PX = 2;
const NEIGHBOUR_HEADING_ALIGN_RATIO = 0.08;
const NEIGHBOUR_GLYPH_MAX_WIDTH_RATIO = 0.9;
/** Kanıtlı sınırın komşu glifinden payı (kenar yumuşatması): en az px, satır yüksekliğine oranla */
const ROW_EDGE_MIN_MARGIN = 2;
const ROW_EDGE_MARGIN_RATIO = 0.04;

/**
 * Kelimenin ilk sembolünün kutusu (kanıt glifi): ilk sembol (sol kenarı kelime kutusundan önce
 * başlamaz). Sembol kutusu yoksa yalnız tek karakterli kelimenin kutusu kullanılır; aksi halde `null`.
 */
function firstSymbolGlyph(word: OcrWord): OcrBbox | null {
  const first = word.symbols?.[0];
  if (first) return { x0: Math.max(word.bbox.x0, first.x0), y0: word.bbox.y0, x1: first.x1, y1: word.bbox.y1 };
  return [...word.text.trim()].length === 1 ? { ...word.bbox } : null;
}

function sortedWords(line: OcrLine): OcrWord[] {
  return [...(line.words ?? [])].filter((word) => word.text.trim().length > 0).sort((a, b) => a.bbox.x0 - b.bbox.x0);
}

/**
 * Komşu sütunun satırı, o sütunun başlaması gereken belirteçle mi başlıyor? Liste sütunu: sıra rakamı
 * (kutu dar, ardından harfli bir kelime). Dakika sütunu: gürültüsüz dakika sayısı. Tür sütunu: kelime.
 */
function startsNeighbourColumn(words: readonly OcrWord[], kind: SectionKind, lineH: number): boolean {
  const first = words[0];
  if (first === undefined) return false;
  const text = first.text.trim();
  if (kind === "top_artists" || kind === "top_tracks") {
    return (
      NEIGHBOUR_RANK_TOKEN.test(text) &&
      first.bbox.x1 - first.bbox.x0 <= lineH * NEIGHBOUR_RANK_MAX_WIDTH_RATIO &&
      words.length >= 2 &&
      /\p{L}/u.test(words[1].text)
    );
  }
  if (kind === "minutes") {
    if (!/^\d/u.test(text)) return false;
    const parsed = parseMinutesToken(text);
    return parsed !== null && !parsed.noisyDigits;
  }
  return NEIGHBOUR_GENRE_WORD.test(text);
}

/**
 * Alanın satırındaki komşu sütun kanıtı. Komşu sütunun bu satırla düşeyde örtüşen (küçük yüksekliğin
 * ≥ %50'si) satırları bulunur; HER biri komşu sütunun başlaması gereken belirteçle başlamalı ve ilk
 * sembolün kutusu (kanıt glifi) bulunmalıdır. Liste sütununda glif ayrıca sütun denetimini geçmelidir
 * (`rankGlyphFitsColumn`: diğer en az iki satırın ilk glifiyle hizalı, onlardan belirgin geniş değil).
 * Liste olmayan komşuda (dakika, tür) glifin sol kenarı komşu sütunun başlığının metin sol kenarına
 * max(2 px, 0,08 × satır yüksekliği) içinde olmalı ve genişliği 0,9 × satır yüksekliğini geçmemelidir.
 * Kanıt varsa sınır, glifin sol kenarı eksi küçük bir paydır (`hard`) ve glif kırpmada
 * pikselle doğrulanır. Komşu satır yoksa ya da biri kanıt değilse `null`: sınır tahmini kalır. Komşunun
 * ilk glifi alanın kutusu bitmeden başlıyorsa yerleşim tutarsızdır (`inconsistent`).
 */
function rowNeighbourEdge(
  box: OcrBbox,
  neighbour: RowNeighbour,
): { edge: number; glyph: OcrBbox; inconsistent: boolean } | null {
  const boxH = bboxHeight(box);
  const sameRow = neighbour.lines.filter((line) => {
    const overlap = Math.min(box.y1, line.bbox.y1) - Math.max(box.y0, line.bbox.y0);
    return overlap >= Math.min(boxH, bboxHeight(line.bbox)) * SAME_ROW_OVERLAP_RATIO;
  });
  if (sameRow.length === 0) return null;
  const isList = neighbour.kind === "top_artists" || neighbour.kind === "top_tracks";
  // Liste sütununun sıra rakamları sola hizalıdır: hizayı ve genişliği diğer en az iki satırın ilk
  // glifi kurar
  const columnGlyphs = isList
    ? neighbour.lines.flatMap((line) => {
        const words = sortedWords(line);
        if (!startsNeighbourColumn(words, neighbour.kind, bboxHeight(line.bbox))) return [];
        const glyph = firstSymbolGlyph(words[0]);
        return glyph ? [{ line, glyph }] : [];
      })
    : [];
  let best: { edge: number; glyph: OcrBbox } | null = null;
  let inconsistent = false;
  for (const line of sameRow) {
    const words = sortedWords(line);
    const lineH = bboxHeight(line.bbox);
    if (!startsNeighbourColumn(words, neighbour.kind, lineH)) return null;
    const glyph = firstSymbolGlyph(words[0]);
    if (glyph === null) return null;
    if (isList) {
      const others = columnGlyphs.filter((item) => item.line !== line).map((item) => item.glyph);
      if (!rankGlyphFitsColumn(glyph, others, lineH)) return null;
    } else {
      // Dakika/tür sütununun değeri başlığına sola hizalıdır: kaymış ya da genişlemiş sembol kutusu
      // (alanın son rakamını kapsayan "D") kanıt değildir
      const tol = Math.max(NEIGHBOUR_HEADING_ALIGN_MIN_PX, lineH * NEIGHBOUR_HEADING_ALIGN_RATIO);
      if (neighbour.headingX0 === null || Math.abs(glyph.x0 - neighbour.headingX0) > tol) return null;
      if (glyph.x1 - glyph.x0 > lineH * NEIGHBOUR_GLYPH_MAX_WIDTH_RATIO) return null;
    }
    const margin = Math.max(ROW_EDGE_MIN_MARGIN, Math.round(lineH * ROW_EDGE_MARGIN_RATIO));
    if (best === null || glyph.x0 - margin < best.edge) best = { edge: glyph.x0 - margin, glyph };
    if (glyph.x0 < box.x1) inconsistent = true;
  }
  return best === null ? null : { ...best, inconsistent };
}

/** Alanın kutusu, kelime kutularından bölünemeyen birleşmiş satırla aynı satırda mı? */
function onUncertainRow(box: OcrBbox, rows: readonly OcrBbox[]): boolean {
  return rows.some((row) => {
    const overlapY = Math.min(box.y1, row.y1) - Math.max(box.y0, row.y0);
    const overlapX = Math.min(box.x1, row.x1) - Math.max(box.x0, row.x0);
    return overlapX > 0 && overlapY >= Math.min(bboxHeight(box), bboxHeight(row)) * SAME_ROW_OVERLAP_RATIO;
  });
}

/**
 * Alan kaynağına satır başına kanıtı uygular:
 * - kelime kutularından bölünemeyen birleşmiş satırdaki alan `layoutLow` olur;
 * - sol sütun alanının sağ sınırı aynı satırın komşu kanıtıyla değişir: kanıt varsa sınır kanıtlı
 *   (`hard`) olur; tutarsız yerleşimde alan `layoutLow` olur ve sınır tahmini kalır; kanıt yoksa
 *   değişmez.
 */
function withRowEvidence(
  source: FieldSource | null,
  neighbour: RowNeighbour | undefined,
  uncertainRows: readonly OcrBbox[] = [],
): FieldSource | null {
  if (source === null) return source;
  if (onUncertainRow(source.box, uncertainRows)) return { ...source, layoutLow: true };
  if (neighbour === undefined) return source;
  const evidence = rowNeighbourEdge(source.box, neighbour);
  if (evidence === null) return source;
  if (evidence.inconsistent) return { ...source, layoutLow: true };
  return {
    ...source,
    bounds: { ...source.bounds, right: evidence.edge, rightKind: "hard", rightGlyph: evidence.glyph },
  };
}

/** Kaynaklardan biri yerleşim gerekçesi taşıyorsa güven düşüktür */
function lowIfStructural(confidence: FieldConfidence, ...sources: (FieldSource | null)[]): FieldConfidence {
  return sources.some((source) => source !== null && isStructurallyLow(source)) ? "low" : confidence;
}

interface HeadingBand {
  topY: number;
  bottomY: number;
  anchors: HeadingAnchor[];
}

function groupHeadingsIntoBands(anchors: readonly HeadingAnchor[]): HeadingBand[] {
  const sorted = [...anchors].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const bands: HeadingBand[] = [];

  for (const anchor of sorted) {
    const anchorH = Math.max(1, anchor.y1 - anchor.y0);
    const anchorCenterY = (anchor.y0 + anchor.y1) / 2;
    const existing = bands.find((band) => {
      const bandCenterY = (band.topY + band.bottomY) / 2;
      const bandH = Math.max(1, band.bottomY - band.topY);
      return Math.abs(anchorCenterY - bandCenterY) <= Math.max(anchorH, bandH) * 1.4;
    });

    if (existing) {
      existing.anchors.push(anchor);
      existing.topY = Math.min(existing.topY, anchor.y0);
      existing.bottomY = Math.max(existing.bottomY, anchor.y1);
      existing.anchors.sort((a, b) => a.x0 - b.x0);
    } else {
      bands.push({
        topY: anchor.y0,
        bottomY: anchor.y1,
        anchors: [anchor],
      });
    }
  }

  return bands.sort((a, b) => a.topY - b.topY);
}

function emptyPage(year: ParsedPage["year"]): ParsedPage {
  return {
    cardKind: null,
    topArtists: [],
    topTracks: [],
    minutes: null,
    topGenre: null,
    year,
    rankChecks: [],
  };
}

/** Tek sanatçı ve tek şarkı kartı başlıkları (tekil; liste başlıkları çoğuldur) */
const SINGLE_ARTIST_HEADING = /\ben\s*cok\s*dinledigim\s*sanatci\s*$/;
const SINGLE_SONG_HEADING = /\ben\s*cok\s*dinledigim\s*sarki\s*$/;

type HeadingKind = SectionKind | "single_artist" | "single_song" | "negative";

function headingKindOf(text: string): HeadingKind | null {
  const folded = foldForMatch(text);
  if (folded.length === 0) return null;
  if (NEGATIVE_CARD_PATTERNS.some((pattern) => pattern.test(folded))) return "negative";
  if (SINGLE_ARTIST_HEADING.test(folded)) return "single_artist";
  if (SINGLE_SONG_HEADING.test(folded)) return "single_song";
  for (const { kind, regex } of SECTION_PATTERNS) {
    if (regex.test(folded)) return kind;
  }
  return null;
}

/**
 * İki satıra kaymış başlıkları birleştirir ("En çok dinlediğin" / "sanatçılar", özet ızgarasında
 * "En Çok Dinlenen" / "Sanatçılar"). Alt satır hemen altta (boşluk ≤ 0,8 satır yüksekliği), sola
 * hizalı ya da ortalı olmalı ve birleşik metin bir başlık deseniyle eşleşirken iki parça tek başına
 * eşleşmemelidir.
 */
function mergeWrappedHeadings(lines: readonly OcrLine[]): OcrLine[] {
  const result = [...lines];
  for (let i = 0; i < result.length; i += 1) {
    const upper = result[i];
    if (headingKindOf(upper.text) !== null) continue;
    const hU = bboxHeight(upper.bbox);
    for (let j = 0; j < result.length; j += 1) {
      if (j === i) continue;
      const lower = result[j];
      const hL = bboxHeight(lower.bbox);
      const h = Math.max(hU, hL);
      const gap = lower.bbox.y0 - upper.bbox.y1;
      if (gap < -h * 0.3 || gap > h * 0.8) continue;
      const leftAligned = Math.abs(lower.bbox.x0 - upper.bbox.x0) <= Math.max(10, h * 0.6);
      const centred =
        Math.abs((lower.bbox.x0 + lower.bbox.x1) / 2 - (upper.bbox.x0 + upper.bbox.x1) / 2) <=
        Math.max(10, h * 0.8);
      if (!leftAligned && !centred) continue;
      if (headingKindOf(lower.text) !== null) continue;
      const merged = `${upper.text.trim()} ${lower.text.trim()}`;
      const kind = headingKindOf(merged);
      if (kind === null) continue;
      result[i] = {
        text: merged,
        confidence: Math.min(upper.confidence, lower.confidence),
        bbox: unionBbox(upper.bbox, lower.bbox),
      };
      result.splice(j, 1);
      if (j < i) i -= 1;
      break;
    }
  }
  return result;
}

/**
 * Sütun başlığına sola hizalı mı? Özet ızgarasında sıralı satırlar etiketle aynı x'ten başlar; sıra
 * rakamı okunmamış satır değer sütunundan (rakamın sağından) başlayabilir.
 */
function isColumnAligned(line: OcrLine, anchors: readonly HeadingAnchor[]): boolean {
  const h = bboxHeight(line.bbox);
  const tol = Math.max(14, h * 0.8);
  return anchors.some(
    (anchor) => line.bbox.x0 >= anchor.x0 - tol && line.bbox.x0 <= anchor.x0 + Math.max(tol, h * 1.5),
  );
}

function parseSingleArtistCard(lines: readonly OcrLine[], heading: OcrLine): DetailedArtist[] {
  const statY = Math.min(
    Number.POSITIVE_INFINITY,
    ...lines
      .filter(
        (line) =>
          line.bbox.y0 > heading.bbox.y1 &&
          SINGLE_ARTIST_STAT_PATTERNS.some((pattern) => pattern.test(foldForMatch(line.text))),
      )
      .map((line) => line.bbox.y0),
  );
  const candidates = lines.filter((line) => {
    if (line === heading || line.bbox.y0 <= heading.bbox.y1 || line.bbox.y1 > statY) return false;
    if (isBoilerplateLine(line.text)) return false;
    if (SINGLE_ARTIST_STAT_PATTERNS.some((pattern) => pattern.test(foldForMatch(line.text)))) return false;
    const letters = (line.text.match(/\p{L}/gu) ?? []).length;
    const w = line.bbox.x1 - line.bbox.x0;
    return letters >= 2 && w >= bboxHeight(line.bbox) && line.confidence >= SINGLE_CARD_MIN_CONFIDENCE;
  });
  if (candidates.length === 0) return [];
  const sorted = [...candidates].sort((a, b) => bboxHeight(b.bbox) - bboxHeight(a.bbox));
  const best = sorted[0];
  const runnerUp = sorted[1];
  const layoutLow = runnerUp !== undefined && bboxHeight(runnerUp.bbox) >= bboxHeight(best.bbox) * 0.8;
  const value = cleanDisplayText(best.text, OCR_LIMITS.maxNameLength);
  return [
    {
      value,
      confidence: toFieldConfidence(best.confidence, layoutLow),
      source: fieldSource(best.bbox, { rankInferred: false, layoutLow }, best.confidence),
    },
  ];
}

function parseSingleSongCard(lines: readonly OcrLine[], heading: OcrLine): DetailedTrack[] {
  const stopY = Math.min(
    Number.POSITIVE_INFINITY,
    ...lines
      .filter(
        (line) =>
          line.bbox.y0 > heading.bbox.y1 &&
          SINGLE_SONG_STOP_PATTERNS.some((pattern) => pattern.test(foldForMatch(line.text))),
      )
      .map((line) => line.bbox.y0),
  );
  const candidates = lines
    .filter(
      (line) =>
        line !== heading &&
        line.bbox.y0 >= heading.bbox.y1 - 2 &&
        line.bbox.y1 <= stopY &&
        !isBoilerplateLine(line.text) &&
        hasNameContent(line.text) &&
        line.confidence >= SINGLE_CARD_MIN_CONFIDENCE,
    )
    .sort((a, b) => a.bbox.y0 - b.bbox.y0);
  if (candidates.length === 0) return [];
  const title = [...candidates].sort((a, b) => bboxHeight(b.bbox) - bboxHeight(a.bbox))[0];
  const titleCx = (title.bbox.x0 + title.bbox.x1) / 2;
  const titleW = title.bbox.x1 - title.bbox.x0;
  const artist = candidates.find(
    (line) =>
      line.bbox.y0 >= title.bbox.y1 - 2 &&
      line.bbox.y0 - title.bbox.y1 <= bboxHeight(title.bbox) * 1.5 &&
      bboxHeight(line.bbox) < bboxHeight(title.bbox) &&
      Math.abs((line.bbox.x0 + line.bbox.x1) / 2 - titleCx) <= Math.max(titleW * 0.35, 20),
  );
  const minConf = Math.min(title.confidence, artist?.confidence ?? title.confidence);
  return [
    {
      title: cleanDisplayText(title.text, OCR_LIMITS.maxNameLength),
      artist: artist ? cleanDisplayText(artist.text, OCR_LIMITS.maxNameLength) : null,
      confidence: toFieldConfidence(minConf, false),
      titleSource: fieldSource(title.bbox, NO_REASONS, title.confidence),
      artistSource: artist ? fieldSource(artist.bbox, NO_REASONS, artist.confidence) : null,
    },
  ];
}

/** Tek kartlarda ad adayının en düşük sayfa geçişi güveni (fotoğraf kırıntısını ayıklar) */
const SINGLE_CARD_MIN_CONFIDENCE = 50;

/** Belirgin dakika ifadesi: "You listened for … minutes", "… dakika dinledin", "Minutes Listened" */
const EXPLICIT_MINUTES_CONTEXT = /\b(?:listened|dinledin|dinlemissin|dinleme\s*dakika\w*|dinlenen\s*dakika)\b/;

/**
 * Tek sayfanın ayrıntılı ayrıştırması: değerler, kaynak kutuları (yeniden okuma için), sıra
 * denetimleri. Saf ve deterministiktir.
 */
export function parseWrappedPage(page: OcrPage): ParsedPage {
  const visible = page.lines.filter(
    (line) => !touchesSideEdge(line.bbox, page.width) && !isChromeText(foldForMatch(line.text)),
  );
  const sortedAll = sortLinesReadingOrder(visible);
  if (sortedAll.length === 0) return emptyPage(null);

  const year = extractYearFromLines(sortedAll);
  const foldedAll = sortedAll.map((line) => foldForMatch(line.text));
  if (isNegativeCardPage(foldedAll)) return emptyPage(year);

  const sortedLines = sortLinesReadingOrder(mergeWrappedHeadings(sortedAll));
  if (sortedLines.some((line) => headingKindOf(line.text) === "negative")) return emptyPage(year);

  // Tek sanatçı / tek şarkı kartı
  const singleArtist = sortedLines.find((line) => headingKindOf(line.text) === "single_artist");
  if (singleArtist) {
    const topArtists = parseSingleArtistCard(sortedLines, singleArtist);
    if (topArtists.length === 0) return emptyPage(year);
    return { ...emptyPage(year), cardKind: "top_artists", topArtists: gateArtists(topArtists) };
  }
  const singleSong = sortedLines.find((line) => headingKindOf(line.text) === "single_song");
  if (singleSong) {
    const topTracks = parseSingleSongCard(sortedLines, singleSong);
    if (topTracks.length === 0) return emptyPage(year);
    return { ...emptyPage(year), cardKind: "top_tracks", topTracks: gateTracks(topTracks) };
  }

  // Sayfadaki tüm bölüm başlıklarını topla
  const anchors: HeadingAnchor[] = [];
  const headingLineIndices = new Set<number>();

  for (let i = 0; i < sortedLines.length; i += 1) {
    const found = findHeadingMatchesInLine(sortedLines[i], i);
    if (found.length > 0) {
      headingLineIndices.add(i);
      anchors.push(...found);
    }
  }

  // Başlık yoksa yalnız açık dakika ifadesi ("48.275 dakika dinledin", "You listened for … minutes")
  if (anchors.length === 0) {
    const unitCandidates: MinutesCandidate[] = [];
    for (const line of sortedLines) {
      const folded = foldForMatch(line.text);
      if (!EXPLICIT_MINUTES_CONTEXT.test(folded) || isArtistSpecificMinutesLine(line.text)) continue;
      const inlineMatches = extractMinutesCandidatesFromText(line.text, {
        requireUnit: true,
        allowZero: true,
      });
      for (const m of inlineMatches) {
        unitCandidates.push({
          value: m.value,
          confidence: toFieldConfidence(line.confidence, m.noisyDigits),
          rawConfidence: line.confidence,
          noisy: m.noisyDigits,
          box: line.bbox,
        });
      }
    }
    const resolved = selectUnambiguousMinutes(unitCandidates);
    if (resolved) {
      return { ...emptyPage(year), cardKind: "minutes", minutes: resolved };
    }
    return emptyPage(year);
  }

  const distinctKinds = new Set<SectionKind>(anchors.map((a) => a.kind));
  const isSummary = distinctKinds.size >= 2;

  const sectionLines = new Map<SectionKind, OcrLine[]>();
  const sectionAnchor = new Map<SectionKind, HeadingAnchor>();
  // İki sütunlu bantta her bölümün sütun sınırı (tahmini): yeniden okuma ve genişletme bunu geçmez,
  // yoklama geçer
  const sectionColumn = new Map<SectionKind, ColumnBounds>();
  // Sol sütun bölümünün komşusu: satır başına kanıtlı sağ sınır buradan çıkar
  const rowNeighbours = new Map<SectionKind, RowNeighbour>();
  // Kelime kutularından bölünemeyen birleşmiş satırlar: bu satırdaki alanlar `layoutLow`
  const uncertainRows: OcrBbox[] = [];
  for (const a of anchors) {
    if (!sectionAnchor.has(a.kind)) {
      sectionAnchor.set(a.kind, a);
    }
    if (!sectionLines.has(a.kind)) {
      sectionLines.set(a.kind, []);
    }
  }

  if (!isSummary) {
    // Tek kart sayfası: başlık dışındaki tüm satırları (öncelikle başlık altındakileri) ilgili bölüme ver
    const onlyAnchor = anchors[0];
    const bodyLines = sortedLines.filter((_, idx) => !headingLineIndices.has(idx));
    const belowLines = bodyLines.filter((line) => line.bbox.y1 >= onlyAnchor.y0);
    const chosen =
      onlyAnchor.kind === "minutes"
        ? bodyLines // Dakika sayısı başlığın üstünde de olabilir ("48.275" üstte, "dinleme dakikası" altta)
        : belowLines.length > 0
          ? belowLines
          : bodyLines;
    sectionLines.set(onlyAnchor.kind, chosen);
  } else {
    // Çok bölümlü özet kartı: yatay bantlara ayır, aynı banttaki iki sütunu x koordinatıyla dağıt.
    // Değer satırları sütun etiketine sola hizalıdır; hizasız satır (yandaki kartın kenarı, kaplama
    // metni) hiçbir sütuna verilmez.
    const bands = groupHeadingsIntoBands(anchors);

    for (let b = 0; b < bands.length; b += 1) {
      const band = bands[b];
      const nextBandTopY = b + 1 < bands.length ? bands[b + 1].topY : Number.POSITIVE_INFINITY;
      const bandTopY = Math.min(...band.anchors.map((anchor) => anchor.y1));
      const bandLines = sortedLines.filter((line, idx) => {
        if (headingLineIndices.has(idx)) return false;
        const centerY = bboxCenterY(line.bbox);
        if (!(centerY >= bandTopY - 8 && centerY < nextBandTopY - 4)) return false;
        return isColumnAligned(line, band.anchors);
      });

      if (band.anchors.length === 1) {
        const target = sectionLines.get(band.anchors[0].kind);
        if (target) target.push(...bandLines.filter((line) => bboxCenterY(line.bbox) > band.anchors[0].y1 - 4));
      } else {
        const leftAnchor = band.anchors[0];
        const rightAnchor = band.anchors[1];
        const leftTarget = sectionLines.get(leftAnchor.kind);
        const rightTarget = sectionLines.get(rightAnchor.kind);
        const columnBoundaryX = rightAnchor.x0;
        const rightColumnLines: OcrLine[] = [];
        // Sağ sütunun tüm satırları (bölünmüş satırın sağ parçası dahil): satır başına kanıt
        const neighbourLines: OcrLine[] = [];
        // Bölünmüş satır parçaları: kutuları sütun kenarıyla kırpılır
        const splitParts: { part: SplitPart; side: "left" | "right" }[] = [];
        const takeSplit = (line: OcrLine, split: [SplitPart, SplitPart]): void => {
          leftTarget?.push(split[0]);
          rightTarget?.push(split[1]);
          neighbourLines.push(split[1]);
          splitParts.push({ part: split[0], side: "left" }, { part: split[1], side: "right" });
          if (!split[0].certain || !split[1].certain) uncertainRows.push(line.bbox);
        };

        for (const line of bandLines) {
          const crossMargin = Math.max(10, Math.round(bboxHeight(line.bbox) * 0.35));
          // Sütun sınırını anlamlı biçimde aşan satır: güvenilir biçimde böl veya düşür
          const spansAcross =
            line.bbox.x0 < columnBoundaryX - crossMargin &&
            line.bbox.x1 > columnBoundaryX + crossMargin;

          if (spansAcross) {
            const isListPair =
              (leftAnchor.kind === "top_artists" || leftAnchor.kind === "top_tracks") &&
              (rightAnchor.kind === "top_artists" || rightAnchor.kind === "top_tracks");
            if (isListPair) {
              const split = splitMergedTwoColumnRankedLine(line);
              if (split) {
                takeSplit(line, split);
                continue;
              }
            }

            const isMinutesGenrePair =
              (leftAnchor.kind === "minutes" && rightAnchor.kind === "top_genre") ||
              (leftAnchor.kind === "top_genre" && rightAnchor.kind === "minutes");
            if (isMinutesGenrePair) {
              const split = splitMergedMinutesGenreLine(line, leftAnchor.kind, rightAnchor.kind);
              if (split) {
                takeSplit(line, split);
                continue;
              }
            }

            // Sütun sınırını aşan ve güvenilir bölünemeyen satırı tek sütuna atamadan düşür
            continue;
          }

          // Sütun sınırını aşmayan satırı ait olduğu sütuna ata (sütun başlığının altında kalmalı)
          const toRight =
            line.bbox.x0 >= columnBoundaryX - crossMargin && line.bbox.x1 > columnBoundaryX
              ? true
              : line.bbox.x1 <= columnBoundaryX + crossMargin && line.bbox.x0 < columnBoundaryX
                ? false
                : Math.abs(line.bbox.x0 - rightAnchor.x0) < Math.abs(line.bbox.x0 - leftAnchor.x0);
          const columnAnchor = toRight ? rightAnchor : leftAnchor;
          if (bboxCenterY(line.bbox) <= columnAnchor.y1 - 4) continue;
          (toRight ? rightTarget : leftTarget)?.push(line);
          if (toRight) {
            rightColumnLines.push(line);
            neighbourLines.push(line);
          }
        }

        // Sağ sütunun sol kenarı (başlık ya da satırlarının, ör. sıra rakamının, en soldaki x'i) eksi
        // küçük bir pay. Satırlar arası TAHMİNDİR (`soft`): sol sütun alanlarının okuması bu kenarın
        // sağına, sağ sütun alanlarınınki soluna geçemez; tamlık yoklaması geçer. Kenar bir satırın
        // kırıntısıyla sola kaymış olabilir; yoklamayı yalnız satır başına glif kanıtı bitirir
        const rightEdge = Math.min(rightAnchor.x0, ...rightColumnLines.map((line) => line.bbox.x0));
        const rowHeight = medianOf(
          (rightColumnLines.length > 0 ? rightColumnLines : bandLines).map((line) => bboxHeight(line.bbox)),
        );
        const margin = Math.max(COLUMN_EDGE_MIN_MARGIN, Math.round(rowHeight * COLUMN_EDGE_MARGIN_RATIO));
        const edge = rightEdge - margin;
        if (edge > leftAnchor.x0) {
          sectionColumn.set(leftAnchor.kind, { left: null, right: edge });
          sectionColumn.set(rightAnchor.kind, { left: edge, right: null });
          rowNeighbours.set(leftAnchor.kind, {
            kind: rightAnchor.kind,
            lines: neighbourLines,
            headingX0: rightAnchor.textX0,
          });
          // Bölünmüş parçanın kutusu kendi sütununun kenarını geçmez (ortadan bölmede kutu yan sütuna
          // taşabilir); kırpılan metin yoklamada görünür ve alanı eksik yapar
          for (const { part, side } of splitParts) {
            if (side === "left" && part.bbox.x1 > edge && part.bbox.x0 < edge) part.bbox = { ...part.bbox, x1: Math.floor(edge) };
            if (side === "right" && part.bbox.x0 < edge && part.bbox.x1 > edge) part.bbox = { ...part.bbox, x0: Math.ceil(edge) };
          }
        }
      }
    }
  }

  const artistsParsed = sectionLines.has("top_artists")
    ? parseArtistsSection(
        sectionLines.get("top_artists") ?? [],
        sectionAnchor.get("top_artists")?.x0 ?? null,
        sectionColumn.get("top_artists") ?? NO_COLUMN,
      )
    : { items: [], rankChecks: [] };
  const tracksParsed = sectionLines.has("top_tracks")
    ? parseTracksSection(
        sectionLines.get("top_tracks") ?? [],
        sectionAnchor.get("top_tracks")?.x0 ?? null,
        !isSummary,
        sectionColumn.get("top_tracks") ?? NO_COLUMN,
      )
    : { items: [], rankChecks: [] };

  const minutesAnchor = sectionAnchor.get("minutes");
  const parsedMinutes = minutesAnchor
    ? parseMinutesSection(sectionLines.get("minutes") ?? [], minutesAnchor)
    : null;
  const minutesColumn = sectionColumn.get("minutes") ?? NO_COLUMN;
  const minutesSource =
    parsedMinutes && parsedMinutes.source
      ? withRowEvidence(
          { ...parsedMinutes.source, bounds: columnSoftBounds(minutesColumn) },
          rowNeighbours.get("minutes"),
          uncertainRows,
        )
      : null;
  const minutes: DetailedMinutes | null =
    parsedMinutes && minutesSource
      ? {
          ...parsedMinutes,
          source: minutesSource,
          confidence: lowIfStructural(parsedMinutes.confidence, minutesSource),
        }
      : parsedMinutes;

  const genreAnchor = sectionAnchor.get("top_genre");
  const parsedGenre = genreAnchor
    ? parseGenreSection(
        sectionLines.get("top_genre") ?? [],
        genreAnchor.inlineRemainder,
        genreAnchor.confidence,
        sectionColumn.get("top_genre") ?? NO_COLUMN,
      )
    : null;
  const genreSource = parsedGenre ? withRowEvidence(parsedGenre.source, rowNeighbours.get("top_genre"), uncertainRows) : null;
  const topGenre = parsedGenre
    ? gateGenre({
        ...parsedGenre,
        source: genreSource,
        confidence: lowIfStructural(parsedGenre.confidence, genreSource),
      })
    : null;

  // Sol sütun alanlarının sağ sınırı: aynı satırın komşu kanıtı varsa kanıtlı (`hard`)
  const artistNeighbour = rowNeighbours.get("top_artists");
  const topArtists = gateArtists(
    artistsParsed.items.map((item) => {
      const source = withRowEvidence(item.source, artistNeighbour, uncertainRows);
      return { ...item, source, confidence: lowIfStructural(item.confidence, source) };
    }),
  );
  const trackNeighbour = rowNeighbours.get("top_tracks");
  const topTracks = gateTracks(
    tracksParsed.items.map((item) => {
      const titleSource = withRowEvidence(item.titleSource, trackNeighbour, uncertainRows);
      const artistSource = withRowEvidence(item.artistSource, trackNeighbour, uncertainRows);
      return {
        ...item,
        titleSource,
        artistSource,
        confidence: lowIfStructural(item.confidence, titleSource, artistSource),
      };
    }),
  );
  const hasAnyData =
    topArtists.some((item) => item.value.length > 0) ||
    topTracks.some((item) => item.title.length > 0) ||
    minutes !== null ||
    topGenre !== null;

  if (!hasAnyData) return emptyPage(year);

  const cardKind: RecognizedCardKind = isSummary ? "summary" : anchors[0].kind;
  return {
    cardKind,
    topArtists,
    topTracks,
    minutes,
    topGenre,
    year,
    rankChecks: [...artistsParsed.rankChecks, ...tracksParsed.rankChecks],
  };
}

// ---------------------------------------------------------------------------
// Akla yatkınlık kapısı ve kesilmiş değer biçimi (değer asla yeniden yazılmaz)
// ---------------------------------------------------------------------------

function gateName(value: string): { value: string; low: boolean } {
  const truncation = canonicalTruncation(value);
  const verdict = namePlausibility(truncation.text, foldForMatch(truncation.text));
  if (verdict === "reject") return { value: "", low: true };
  return { value: truncation.text, low: truncation.truncated || verdict === "low" };
}

export function gateArtists(items: readonly DetailedArtist[]): DetailedArtist[] {
  return items.map((item) => {
    if (item.value.length === 0) return item;
    const gated = gateName(item.value);
    if (gated.value.length === 0) return { value: "", confidence: "low", source: null };
    return { ...item, value: gated.value, confidence: gated.low ? "low" : item.confidence };
  });
}

export function gateTracks(items: readonly DetailedTrack[]): DetailedTrack[] {
  return items.map((item) => {
    if (item.title.length === 0) return item;
    const title = gateName(item.title);
    if (title.value.length === 0) {
      return { title: "", artist: null, confidence: "low", titleSource: null, artistSource: null };
    }
    const artist = item.artist !== null ? gateName(item.artist) : null;
    const artistValue = artist && artist.value.length > 0 ? artist.value : null;
    const low = title.low || (artist !== null && (artist.low || artistValue === null));
    return {
      ...item,
      title: title.value,
      artist: artistValue,
      artistSource: artistValue === null ? null : item.artistSource,
      confidence: low ? "low" : item.confidence,
    };
  });
}

export function gateGenre(field: DetailedGenre | null): DetailedGenre | null {
  if (!field) return null;
  const truncation = canonicalTruncation(field.value);
  const verdict = genrePlausibility(truncation.text, foldForMatch(truncation.text));
  if (verdict === "reject") return null;
  return {
    ...field,
    value: truncation.text,
    confidence: truncation.truncated || verdict === "low" ? "low" : field.confidence,
  };
}

function artistListScore(items: readonly OcrArtistItem[], isDedicated: boolean): number {
  const filled = items.filter((item) => item.value.length > 0);
  if (filled.length === 0) return 0;
  const highCount = filled.filter((item) => item.confidence === "high").length;
  return filled.length * 10 + highCount * 2 + (isDedicated ? 5 : 0);
}

function trackListScore(items: readonly OcrTrackItem[], isDedicated: boolean): number {
  const filled = items.filter((item) => item.title.length > 0);
  if (filled.length === 0) return 0;
  const withArtist = filled.filter((item) => item.artist !== null).length;
  const highCount = filled.filter((item) => item.confidence === "high").length;
  return filled.length * 10 + withArtist * 8 + highCount * 2 + (isDedicated ? 5 : 0);
}

function scalarScore(confidence: FieldConfidence, isDedicated: boolean): number {
  return (isDedicated ? 10 : 0) + (confidence === "high" ? 5 : 1);
}

/** Ayrıntılı sayfa sonuçlarını taslağa birleştirir (kaynak kutuları atılır) */
export function combineParsedPages(parsedPages: readonly ParsedPage[]): OcrDraft {
  let bestArtists: OcrArtistItem[] = [];
  let bestArtistsScore = 0;

  let bestTracks: OcrTrackItem[] = [];
  let bestTracksScore = 0;

  let bestMinutes: OcrMinutesField | null = null;
  let bestMinutesScore = 0;

  let bestGenre: OcrGenreField | null = null;
  let bestGenreScore = 0;

  let chosenYear: { value: number; explicit: boolean } | null = null;

  const recognizedCards: RecognizedCardKind[] = [];
  const recognizedSet = new Set<RecognizedCardKind>();
  const unreadableImages: number[] = [];

  for (let i = 0; i < parsedPages.length; i += 1) {
    const parsed = parsedPages[i];

    if (parsed.year !== null) {
      if (chosenYear === null || (!chosenYear.explicit && parsed.year.explicit)) {
        chosenYear = parsed.year;
      }
    }

    if (parsed.cardKind === null) {
      unreadableImages.push(i);
      continue;
    }

    if (!recognizedSet.has(parsed.cardKind)) {
      recognizedSet.add(parsed.cardKind);
      recognizedCards.push(parsed.cardKind);
    }

    const artists: OcrArtistItem[] = parsed.topArtists.map((item) => ({
      value: item.value,
      confidence: item.confidence,
    }));
    const aScore = artistListScore(artists, parsed.cardKind === "top_artists");
    if (aScore > bestArtistsScore) {
      bestArtists = artists;
      bestArtistsScore = aScore;
    }

    const tracks: OcrTrackItem[] = parsed.topTracks.map((item) => ({
      title: item.title,
      artist: item.artist,
      confidence: item.confidence,
    }));
    const tScore = trackListScore(tracks, parsed.cardKind === "top_tracks");
    if (tScore > bestTracksScore) {
      bestTracks = tracks;
      bestTracksScore = tScore;
    }

    if (parsed.minutes !== null) {
      const mScore = scalarScore(parsed.minutes.confidence, parsed.cardKind === "minutes");
      if (mScore > bestMinutesScore) {
        bestMinutes = { value: parsed.minutes.value, confidence: parsed.minutes.confidence };
        bestMinutesScore = mScore;
      }
    }

    if (parsed.topGenre !== null) {
      const gScore = scalarScore(parsed.topGenre.confidence, parsed.cardKind === "top_genre");
      if (gScore > bestGenreScore) {
        bestGenre = { value: parsed.topGenre.value, confidence: parsed.topGenre.confidence };
        bestGenreScore = gScore;
      }
    }
  }

  return {
    topArtists: bestArtists.slice(0, OCR_LIMITS.maxListItems),
    topTracks: bestTracks.slice(0, OCR_LIMITS.maxListItems),
    minutes: bestMinutes,
    topGenre: bestGenre,
    year: chosenYear?.value ?? null,
    recognizedCards,
    unreadableImages,
  };
}

/**
 * Saf ayrıştırıcı: Tesseract sayfa çıktılarından Wrapped taslağı (`OcrDraft`) üretir.
 * Hiçbir alanı uydurmaz; emin olunmayan alanlar boş (`null` / `[]`) veya `low` güvenle bırakılır.
 */
export function parseWrappedOcr(pages: readonly OcrPage[]): OcrDraft {
  return combineParsedPages(pages.map(parseWrappedPage));
}
