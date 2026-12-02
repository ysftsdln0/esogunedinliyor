import { OCR_LIMITS } from "./assets";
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
}

interface ParsedPageResult {
  cardKind: RecognizedCardKind | null;
  topArtists: OcrArtistItem[];
  topTracks: OcrTrackItem[];
  minutes: OcrMinutesField | null;
  topGenre: OcrGenreField | null;
  year: { value: number; explicit: boolean } | null;
}

interface MergedOcrLine extends OcrLine {
  contentX0?: number;
  /** Temiz sıra rakamının kutusu (sıra sütunu konumunu belirlemek için) */
  gutterBbox?: OcrBbox;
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
      /\bminutes?\s*listened\b|\btotal\s*minutes?\b|\byou\s*listened\s*for\b|\bdinleme\s*dakika\w*\b|\btoplam\s*(?:dinleme|dakika\w*)\b|\bdakika\s*(?:dinledin|boyunca)\b/i,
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
    candidates.push({
      rank: parsed.rank,
      text: cleaned,
      confidence: line.confidence,
      noisyRank: parsed.noisyRank,
      ambiguous: false,
      bbox: line.bbox,
      titleX0: estimateTitleStartX(line, parsed.rest),
      lineIndex: i,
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
      entries.push({
        rank,
        text: cleaned,
        confidence: line.confidence,
        noisyRank: true,
        ambiguous: true,
        bbox: line.bbox,
        titleX0: line.contentX0 ?? line.bbox.x0,
        lineIndex: lineIdx,
      });
    }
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
  return { entries: sorted, mergedLines };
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

function parseArtistsSection(rawLines: readonly OcrLine[], anchorX0: number | null): OcrArtistItem[] {
  const { entries } = parseRankedEntries(rawLines, anchorX0);
  const byRank = new Map<number, OcrArtistItem>();
  for (const entry of entries) {
    byRank.set(entry.rank, {
      value: entry.text,
      confidence: toFieldConfidence(entry.confidence, entry.noisyRank || entry.ambiguous),
    });
  }
  return fillRankSlots(byRank, () => ({ value: "", confidence: "low" }));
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

function parseTracksSection(rawLines: readonly OcrLine[], anchorX0: number | null): OcrTrackItem[] {
  const { entries, mergedLines } = parseRankedEntries(rawLines, anchorX0);
  if (entries.length === 0) return [];

  // Satır sırasına göre her girişin bir sonraki girişe kadar olan alt satırlarını topla
  const entriesByLineIdx = [...entries].sort((a, b) => a.lineIndex - b.lineIndex);
  const trackByRank = new Map<number, OcrTrackItem>();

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

    const rankUncertain = current.noisyRank || current.ambiguous;
    if (trailingLines.length === 1) {
      const artistLine = trailingLines[0];
      const minConf = Math.min(current.confidence, artistLine.confidence);
      trackByRank.set(current.rank, {
        title: current.text,
        artist: artistLine.text,
        confidence: toFieldConfidence(minConf, rankUncertain),
      });
    } else if (trailingLines.length > 1) {
      // Birden fazla alt satır belirsizlik işareti; ilk alt satırı düşük güvenle al
      const artistLine = trailingLines[0];
      const minConf = Math.min(current.confidence, artistLine.confidence);
      trackByRank.set(current.rank, {
        title: current.text,
        artist: artistLine.text,
        confidence: toFieldConfidence(minConf, true),
      });
    } else {
      const inlineSplit = splitInlineTrackTitleArtist(current.text);
      if (inlineSplit) {
        trackByRank.set(current.rank, {
          title: inlineSplit.title,
          artist: inlineSplit.artist,
          confidence: toFieldConfidence(current.confidence, rankUncertain),
        });
      } else {
        trackByRank.set(current.rank, {
          title: current.text,
          artist: null,
          confidence: toFieldConfidence(current.confidence, rankUncertain),
        });
      }
    }
  }

  return fillRankSlots(trackByRank, () => ({ title: "", artist: null, confidence: "low" }));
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
}

function selectUnambiguousMinutes(candidates: readonly MinutesCandidate[]): OcrMinutesField | null {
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
  return { value: sorted[0].value, confidence: sorted[0].confidence };
}

function parseMinutesSection(
  rawLines: readonly OcrLine[],
  anchor: HeadingAnchor,
): OcrMinutesField | null {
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
        })),
      );
    }
  }

  // 2) Bölüm satırlarında önce birimli ifade, yoksa başlığa uzamsal olarak bağlı çıplak sayı
  const unitCandidates: MinutesCandidate[] = [];
  const bareCandidates: MinutesCandidate[] = [];

  for (const line of rawLines) {
    if (isBoilerplateLine(line.text)) continue;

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
): OcrGenreField | null {
  if (headingRemainder.trim().length > 0 && isPlausibleGenre(headingRemainder)) {
    const cleaned = cleanDisplayText(headingRemainder, OCR_LIMITS.maxGenreLength);
    return {
      value: cleaned,
      confidence: toFieldConfidence(headingConfidence, false),
    };
  }

  for (const line of rawLines) {
    if (isBoilerplateLine(line.text)) continue;
    const cleaned = cleanDisplayText(line.text, OCR_LIMITS.maxGenreLength);
    if (!isPlausibleGenre(cleaned)) continue;
    return {
      value: cleaned,
      confidence: toFieldConfidence(line.confidence, false),
    };
  }

  return null;
}

/**
 * İki sütunlu özet kartında tek satırda birleşmiş iki numaralı öğeyi ayırır:
 * ör. "1 Kuzey Rüzgarı   1 Gece Feneri" veya "1. North Harbor 1. Midnight Platform"
 * Yalnızca iki taraf aynı sıra numarasına sahipse ve bölme noktası tekil/güvenilirse böler.
 */
function splitMergedTwoColumnRankedLine(line: OcrLine): [OcrLine, OcrLine] | null {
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
  const leftText = text.slice(0, index).trim();
  const rightText = text.slice(rightStart).trim();

  const midX = Math.round((line.bbox.x0 + line.bbox.x1) / 2);
  return [
    {
      text: leftText,
      confidence: line.confidence,
      bbox: { ...line.bbox, x1: midX },
    },
    {
      text: rightText,
      confidence: line.confidence,
      bbox: { ...line.bbox, x0: midX },
    },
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
): [OcrLine, OcrLine] | null {
  const text = line.text.trim();
  const midX = Math.round((line.bbox.x0 + line.bbox.x1) / 2);

  if (leftKind === "minutes" && rightKind === "top_genre") {
    const m = /^([0-9OolI|]{1,3}[., \u00A0][0-9OolI|]{3}|[0-9OolI|]{2,6})\s+(.+)$/.exec(text);
    if (m) {
      const parsed = parseMinutesToken(m[1]);
      if (parsed && !isBareYearLikeToken(m[1], parsed.value) && isPlausibleSplitGenre(m[2])) {
        return [
          { text: m[1].trim(), confidence: line.confidence, bbox: { ...line.bbox, x1: midX } },
          { text: m[2].trim(), confidence: line.confidence, bbox: { ...line.bbox, x0: midX } },
        ];
      }
    }
  } else if (leftKind === "top_genre" && rightKind === "minutes") {
    const m = /^(.+?)\s+([0-9OolI|]{1,3}[., \u00A0][0-9OolI|]{3}|[0-9OolI|]{2,6})$/.exec(text);
    if (m) {
      const parsed = parseMinutesToken(m[2]);
      if (parsed && !isBareYearLikeToken(m[2], parsed.value) && isPlausibleSplitGenre(m[1])) {
        return [
          { text: m[1].trim(), confidence: line.confidence, bbox: { ...line.bbox, x1: midX } },
          { text: m[2].trim(), confidence: line.confidence, bbox: { ...line.bbox, x0: midX } },
        ];
      }
    }
  }

  return null;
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

function parseSinglePage(page: OcrPage): ParsedPageResult {
  const sortedLines = sortLinesReadingOrder(page.lines);
  if (sortedLines.length === 0) {
    return {
      cardKind: null,
      topArtists: [],
      topTracks: [],
      minutes: null,
      topGenre: null,
      year: null,
    };
  }

  const year = extractYearFromLines(sortedLines);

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

  // Başlık yoksa bile açıkça "48.275 dakika dinledin" / "42,180 minutes" satırı varsa dakika kartı say
  if (anchors.length === 0) {
    const unitCandidates: MinutesCandidate[] = [];
    for (const line of sortedLines) {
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
        });
      }
    }
    const resolved = selectUnambiguousMinutes(unitCandidates);
    if (resolved) {
      return {
        cardKind: "minutes",
        topArtists: [],
        topTracks: [],
        minutes: resolved,
        topGenre: null,
        year,
      };
    }
    return {
      cardKind: null,
      topArtists: [],
      topTracks: [],
      minutes: null,
      topGenre: null,
      year,
    };
  }

  const distinctKinds = new Set<SectionKind>(anchors.map((a) => a.kind));
  const isSummary = distinctKinds.size >= 2;

  const sectionLines = new Map<SectionKind, OcrLine[]>();
  const sectionAnchor = new Map<SectionKind, HeadingAnchor>();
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
    // Çok bölümlü özet kartı: yatay bantlara ayır, aynı banttaki iki sütunu x koordinatıyla dağıt
    const bands = groupHeadingsIntoBands(anchors);

    for (let b = 0; b < bands.length; b += 1) {
      const band = bands[b];
      const nextBandTopY = b + 1 < bands.length ? bands[b + 1].topY : Number.POSITIVE_INFINITY;
      const bandLines = sortedLines.filter((line, idx) => {
        if (headingLineIndices.has(idx)) return false;
        const centerY = bboxCenterY(line.bbox);
        return centerY >= band.bottomY - 8 && centerY < nextBandTopY - 4;
      });

      if (band.anchors.length === 1) {
        const target = sectionLines.get(band.anchors[0].kind);
        if (target) target.push(...bandLines);
      } else {
        const leftAnchor = band.anchors[0];
        const rightAnchor = band.anchors[1];
        const leftTarget = sectionLines.get(leftAnchor.kind);
        const rightTarget = sectionLines.get(rightAnchor.kind);
        const columnBoundaryX = rightAnchor.x0;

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
                leftTarget?.push(split[0]);
                rightTarget?.push(split[1]);
                continue;
              }
            }

            const isMinutesGenrePair =
              (leftAnchor.kind === "minutes" && rightAnchor.kind === "top_genre") ||
              (leftAnchor.kind === "top_genre" && rightAnchor.kind === "minutes");
            if (isMinutesGenrePair) {
              const split = splitMergedMinutesGenreLine(line, leftAnchor.kind, rightAnchor.kind);
              if (split) {
                leftTarget?.push(split[0]);
                rightTarget?.push(split[1]);
                continue;
              }
            }

            // Sütun sınırını aşan ve güvenilir bölünemeyen satırı tek sütuna atamadan düşür
            continue;
          }

          // Sütun sınırını aşmayan satırı ait olduğu sütuna ata
          if (line.bbox.x0 >= columnBoundaryX - crossMargin && line.bbox.x1 > columnBoundaryX) {
            rightTarget?.push(line);
          } else if (line.bbox.x1 <= columnBoundaryX + crossMargin && line.bbox.x0 < columnBoundaryX) {
            leftTarget?.push(line);
          } else {
            const distLeft = Math.abs(line.bbox.x0 - leftAnchor.x0);
            const distRight = Math.abs(line.bbox.x0 - rightAnchor.x0);
            if (distLeft <= distRight) {
              leftTarget?.push(line);
            } else {
              rightTarget?.push(line);
            }
          }
        }
      }
    }
  }

  const topArtists = sectionLines.has("top_artists")
    ? parseArtistsSection(
        sectionLines.get("top_artists") ?? [],
        sectionAnchor.get("top_artists")?.x0 ?? null,
      )
    : [];
  const topTracks = sectionLines.has("top_tracks")
    ? parseTracksSection(
        sectionLines.get("top_tracks") ?? [],
        sectionAnchor.get("top_tracks")?.x0 ?? null,
      )
    : [];

  const minutesAnchor = sectionAnchor.get("minutes");
  const minutes = minutesAnchor
    ? parseMinutesSection(sectionLines.get("minutes") ?? [], minutesAnchor)
    : null;

  const genreAnchor = sectionAnchor.get("top_genre");
  const topGenre = genreAnchor
    ? parseGenreSection(
        sectionLines.get("top_genre") ?? [],
        genreAnchor.inlineRemainder,
        genreAnchor.confidence,
      )
    : null;

  const hasAnyData =
    topArtists.length > 0 || topTracks.length > 0 || minutes !== null || topGenre !== null;

  if (!hasAnyData) {
    return {
      cardKind: null,
      topArtists: [],
      topTracks: [],
      minutes: null,
      topGenre: null,
      year,
    };
  }

  const cardKind: RecognizedCardKind = isSummary ? "summary" : anchors[0].kind;
  return {
    cardKind,
    topArtists,
    topTracks,
    minutes,
    topGenre,
    year,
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

/**
 * Saf ayrıştırıcı: Tesseract sayfa çıktılarından Wrapped taslağı (`OcrDraft`) üretir.
 * Hiçbir alanı uydurmaz; emin olunmayan alanlar boş (`null` / `[]`) veya `low` güvenle bırakılır.
 */
export function parseWrappedOcr(pages: readonly OcrPage[]): OcrDraft {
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

  for (let i = 0; i < pages.length; i += 1) {
    const parsed = parseSinglePage(pages[i]);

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

    const aScore = artistListScore(parsed.topArtists, parsed.cardKind === "top_artists");
    if (aScore > bestArtistsScore) {
      bestArtists = parsed.topArtists;
      bestArtistsScore = aScore;
    }

    const tScore = trackListScore(parsed.topTracks, parsed.cardKind === "top_tracks");
    if (tScore > bestTracksScore) {
      bestTracks = parsed.topTracks;
      bestTracksScore = tScore;
    }

    if (parsed.minutes !== null) {
      const mScore = scalarScore(parsed.minutes.confidence, parsed.cardKind === "minutes");
      if (mScore > bestMinutesScore) {
        bestMinutes = parsed.minutes;
        bestMinutesScore = mScore;
      }
    }

    if (parsed.topGenre !== null) {
      const gScore = scalarScore(parsed.topGenre.confidence, parsed.cardKind === "top_genre");
      if (gScore > bestGenreScore) {
        bestGenre = parsed.topGenre;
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
