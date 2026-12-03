import { BARE_RANK_DIGIT, hasInteriorRankToken, RANK_LIKE_TOKEN } from "./card-rules";
import { isRankDigitConfirmed, type RankDigitReading } from "./line-engines";
import type { HorizontalBounds } from "./line-image";
import { mergeLineReadings, type LineReading, type MergedLine } from "./line-merge";
import { checkTextSpan, extentToBox, probeBox, trailingDigitClear, type SpanCheck } from "./span-check";
import type { FieldConfidence, OcrBbox } from "./types";
import {
  foldForMatch,
  gateArtists,
  gateGenre,
  gateTracks,
  isStructurallyLow,
  parseMinutesToken,
  type DetailedArtist,
  type DetailedGenre,
  type DetailedMinutes,
  type DetailedTrack,
  type FieldSource,
  type ParsedPage,
} from "./wrapped-parser";

/**
 * Sayfa geçişinin ayrıştırdığı her alanı, ORİJİNAL görselden kırpılan alan kutusunda iki motorla
 * yeniden okur ve karakter hizalamalı birleştirmeyi uygular. Yüksek güven yalnız birleştirme yüksek
 * güvenli, kırpma satırdaki metnin tamamını kapsıyor (`checkTextSpan`) ve yerleşim belirsizliği
 * yoksa verilir. Okuma yoksa sayfa değeri düşük güvenle kalır.
 */
export interface LineReader {
  /**
   * Alan kutusunun iki motorlu okuması; kırpma yapılamazsa `null`. `bounds`: alanın yatay sınırları.
   * Kırpma ikisini de geçmez; yoklama yalnız kanıtlı (`hard`) sınırda durur, tahmini (`soft`) sınırın
   * ötesine uzanır (bkz. `BoundKind`).
   */
  readLine(box: OcrBbox, bounds: HorizontalBounds | null): Promise<LineReading | null>;
  /** Sıra sütunundaki tek rakamın (1–5) üç yeniden okuması; kırpılamazsa `null` */
  readRankDigit(box: OcrBbox): Promise<RankDigitReading | null>;
}

/** Kutu anahtarı (kayıt/oynatma için kararlı) */
export function boxKey(box: OcrBbox): string {
  return [box.x0, box.y0, box.x1, box.y1].map((v) => Math.round(v)).join(",");
}

/**
 * Satır okuması anahtarı: kutu ve (varsa) yatay sınırlar. Tahmini (`soft`) sınır "~" önekiyle yazılır:
 * yoklama geometrisi kanıtlı sınırınkinden farklıdır. Kanıtlı sınırın kanıt glifi "@" ile eklenir:
 * yoklamanın bittiği mürekkep kenarı glifin piksel denetiminden çıkar.
 */
export function lineKey(box: OcrBbox, bounds: HorizontalBounds | null): string {
  if (!bounds || (bounds.left === null && bounds.right === null)) return boxKey(box);
  const edge = (v: number | null, kind: HorizontalBounds["leftKind"], glyph: OcrBbox | null | undefined) =>
    v === null
      ? ""
      : `${kind === "soft" ? "~" : ""}${Math.round(v)}${kind === "hard" && glyph ? `@${boxKey(glyph)}` : ""}`;
  return `${boxKey(box)}|${edge(bounds.left, bounds.leftKind, bounds.leftGlyph)},${edge(bounds.right, bounds.rightKind, bounds.rightGlyph)}`;
}

/**
 * Kutuyu alanın okuma sınırlarıyla kırpar (tür ne olursa olsun: tahmini sınır da okunanı sınırlar).
 * Özgün alan kutusu (`base`) hiçbir zaman daraltılmaz.
 */
function clipToBounds(next: OcrBbox, base: OcrBbox, bounds: HorizontalBounds | null): OcrBbox {
  if (bounds === null) return next;
  const x0 = bounds.left === null ? next.x0 : Math.min(base.x0, Math.max(next.x0, Math.floor(bounds.left)));
  const x1 = bounds.right === null ? next.x1 : Math.max(base.x1, Math.min(next.x1, Math.ceil(bounds.right)));
  return { ...next, x0, x1 };
}

/**
 * Bu güvenin altındaki sayfa satırı (kelime düşmüş olabilir) ancak yoklama bölgesinin tamamını
 * kapsayan ikinci bir okuma aynı metni yüksek güvenle verirse yüksek güvenli olabilir.
 */
export const LOW_PAGE_CONFIDENCE = 50;
/** Eksik metin için kırpma en çok bu kadar genişletilip yeniden okunur */
const MAX_SPAN_WIDENING = 3;

function levenshtein(a: string, b: string): number {
  const prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/**
 * Kırpma okuması sayfa okumasıyla aynı metni mi gösteriyor? Kutu yanlış yere düştüyse (komşu satır,
 * kapak kırıntısı) iki motor tutarlı ama yanlış okuyabilir; bu durumda yüksek güven verilmez.
 * Karşılaştırma boşluksuz ve katlanmış metinde yapılır; değer asla buradan türetilmez.
 */
export function sameEntity(pageValue: string, cropValue: string): boolean {
  const a = foldForMatch(pageValue).replace(/[^a-z0-9]/g, "");
  const b = foldForMatch(cropValue).replace(/[^a-z0-9]/g, "");
  if (a.length === 0 || b.length === 0) return false;
  const limit = Math.max(2, Math.floor(Math.max(a.length, b.length) * 0.34));
  return levenshtein(a, b) <= limit;
}

/**
 * Kırpma komşu sütuna taşmış mı? Okumanın başında ya da sonunda sayfa değerinde olmayan rakam/simge
 * belirteci (ör. sıra rakamı "4 Gül…") varsa kırpma güvenilmez. Okumanın ilk belirteci sıra biçimliyse
 * (`RANK_LIKE_TOKEN`; ör. "2HAYALE": kırpma satırın sıra rakamını da gördü) ve sayfa değerinin ilk
 * belirteci değilse de güvenilmez: sıra önekini ayrıştırıcı ayırır, kırpma okuması geri ekleyemez.
 */
export function hasForeignEdgeToken(pageValue: string, cropValue: string): boolean {
  const tokens = cropValue.trim().split(/\s+/u);
  const pageFirst = pageValue.trim().split(/\s+/u)[0] ?? "";
  if (RANK_LIKE_TOKEN.test(tokens[0] ?? "") && !RANK_LIKE_TOKEN.test(pageFirst)) return true;
  if (tokens.length < 2) return false;
  const page = pageValue.trim();
  const isForeign = (token: string): boolean => /^[\p{N}\p{P}\p{S}]+$/u.test(token) && !page.includes(token);
  return isForeign(tokens[0]) || isForeign(tokens[tokens.length - 1]);
}

/**
 * Genişletilmiş okumanın dar okumaya EKLEDİĞİ belirteçlerde (konumu ne olursa olsun) salt rakam,
 * noktalama ya da simge (`[\p{N}\p{P}\p{S}]+`) ya da sıra biçimli belirteç (`RANK_LIKE_TOKEN`, harf
 * büyüklüğü fark etmez: "3", "#3", "3Ef", "2hayale", "3.ef", "3-Ef", "|3Ef", "(3)Ef") var mı?
 * Genişletme yan sütunun sıra rakamını ya da bir rozeti yutmuş olabilir; sözcük içindeki rakam
 * kenarda olmadığından `hasForeignEdgeToken` bunu görmez. Rakamsız düz kelime eklemek serbesttir:
 * genişletmenin amacı düşmüş bir kelimeyi ("Nu Genea"nın "Nu"su) geri almaktır.
 */
export function addsRankOrSymbolToken(narrow: string, wide: string): boolean {
  const remaining = narrow.trim().split(/\s+/u).filter((token) => token.length > 0);
  for (const token of wide.trim().split(/\s+/u)) {
    if (token.length === 0) continue;
    const at = remaining.indexOf(token);
    if (at >= 0) {
      remaining.splice(at, 1);
      continue;
    }
    if (/^[\p{N}\p{P}\p{S}]+$/u.test(token) || RANK_LIKE_TOKEN.test(token)) return true;
  }
  return false;
}

interface RefinedText {
  value: string;
  confidence: FieldConfidence;
}

interface SpanRead {
  box: OcrBbox;
  reading: LineReading;
  merged: MergedLine;
  span: SpanCheck;
}

async function readSpan(
  reader: LineReader,
  box: OcrBbox,
  bounds: HorizontalBounds | null,
): Promise<SpanRead | null> {
  const reading = await reader.readLine(box, bounds);
  if (reading === null) return null;
  return { box, reading, merged: mergeLineReadings(reading), span: checkTextSpan(reading) };
}

function sameBox(a: OcrBbox, b: OcrBbox): boolean {
  return boxKey(a) === boxKey(b);
}

/**
 * Kırpma metnin tamamını kapsamıyorsa (yanında açıklanmayan mürekkep var) kutu metin zincirinin
 * açıklığına genişletilip yeniden okunur. Genişletme alanın sınırlarını (tahmini olanlar dahil)
 * geçmez. Genişletme yapılamıyorsa (açıklanmayan mürekkep kutunun içinde ya da sınırın ötesinde) ya da
 * tam açıklığa ulaşılamıyorsa `null`.
 */
async function completeSpan(
  first: SpanRead,
  bounds: HorizontalBounds | null,
  reader: LineReader,
): Promise<SpanRead | null> {
  let current = first;
  for (let attempt = 0; attempt < MAX_SPAN_WIDENING && !current.span.complete; attempt += 1) {
    const next = clipToBounds(
      extentToBox(current.box, current.reading.evidence, current.span.extent),
      current.box,
      bounds,
    );
    if (sameBox(next, current.box)) return null;
    const read = await readSpan(reader, next, bounds);
    if (read === null) return null;
    current = read;
  }
  return current.span.complete ? current : null;
}

/**
 * Yoklama bölgesinin tamamını (alanın sınırlarıyla kırpılmış) kapsayan doğrulama okuması (düşük
 * güvenli sayfa satırı için)
 */
async function readFullSpan(first: SpanRead, bounds: HorizontalBounds | null, reader: LineReader): Promise<SpanRead | null> {
  const probe = probeBox(first.box, first.reading.evidence);
  if (probe === null) return null;
  const full = clipToBounds(probe, first.box, bounds);
  const read = await readSpan(reader, full, bounds);
  return read !== null && read.span.complete ? read : null;
}

function compact(text: string): string {
  return foldForMatch(text).replace(/[^a-z0-9]/g, "");
}

async function refineText(
  pageValue: string,
  source: FieldSource | null,
  reader: LineReader,
): Promise<RefinedText> {
  if (source === null) return { value: pageValue, confidence: "low" };
  const first = await readSpan(reader, source.box, source.bounds);
  if (first === null) return { value: pageValue, confidence: "low" };
  const merged = first.merged;
  if (merged.text.length === 0) return { value: pageValue, confidence: "low" };
  // Sayfa geçişinin hiç okuyamadığı değer (yalnız konumu biliniyor): kırpma okuması alınır ama
  // karşılaştırılacak ikinci kaynak olmadığından düşük güvenlidir
  if (pageValue.length === 0) return { value: merged.text, confidence: "low" };
  if (!sameEntity(pageValue, merged.text)) return { value: pageValue, confidence: "low" };
  if (hasForeignEdgeToken(pageValue, merged.text)) return { value: pageValue, confidence: "low" };
  // Değerin içinde yan sütunun sıra rakamı (birleşmiş satır): sayfa ya da kırpma değerinde olsun,
  // yüksek güven yok
  if (hasInteriorRankToken(pageValue) || hasInteriorRankToken(merged.text)) {
    return { value: merged.text, confidence: "low" };
  }

  let final = first;
  if (!first.span.complete) {
    // Kırpmanın yanında açıklanmayan mürekkep (sayfa geçişinin düşürdüğü kelime olabilir): tam
    // açıklık yeniden okuması dar okumayı içermeli; eklediği metinde rakam, sıra biçimli belirteç ya
    // da tek simge (yan sütun, rozet) ve içinde sıra biçimli belirteç olmamalı
    const wide = await completeSpan(first, source.bounds, reader);
    if (
      wide === null ||
      wide.merged.confidence !== "high" ||
      !compact(wide.merged.text).includes(compact(merged.text)) ||
      addsRankOrSymbolToken(merged.text, wide.merged.text) ||
      hasInteriorRankToken(wide.merged.text)
    ) {
      return { value: merged.text, confidence: "low" };
    }
    final = wide;
  } else if (source.pageConfidence < LOW_PAGE_CONFIDENCE) {
    const full = await readFullSpan(first, source.bounds, reader);
    if (full === null || full.merged.confidence !== "high" || full.merged.text !== merged.text) {
      return { value: merged.text, confidence: "low" };
    }
  }
  // Sondaki tek başına 1–5 rakamı ("… 5") yalnız sağında 3 × harf boyu boyunca mürekkep ve sınır yoksa
  // yüksek güvenli olabilir: aksi halde yan sütunun ya da düşmüş bir kelimenin sıra rakamı olabilir
  if (endsWithBareRankDigit(final.merged.text) && !trailingDigitClear(final.reading, final.span)) {
    return { value: final.merged.text, confidence: "low" };
  }
  const high = final.merged.confidence === "high" && !isStructurallyLow(source);
  return { value: final.merged.text, confidence: high ? "high" : "low" };
}

/** Değer, harfli bir belirteçten sonra tek başına 1–5 rakamıyla mı bitiyor? ("Kestane 5") */
export function endsWithBareRankDigit(text: string): boolean {
  const tokens = text.trim().split(/\s+/u);
  return (
    tokens.length >= 2 &&
    BARE_RANK_DIGIT.test(tokens[tokens.length - 1]) &&
    tokens.slice(0, -1).some((token) => /\p{L}/u.test(token))
  );
}

/** Metindeki sayı öbeklerinden dakika değerleri (gürültülü rakam içeren öbek dışarıda kalır) */
export function minutesValuesInText(text: string): number[] {
  const values: number[] = [];
  for (const match of text.matchAll(/\d[\d.,  ]*\d|\d/gu)) {
    const parsed = parseMinutesToken(match[0].trim());
    if (parsed && !parsed.noisyDigits) values.push(parsed.value);
  }
  return values;
}

async function refineMinutes(
  field: DetailedMinutes,
  reader: LineReader,
): Promise<DetailedMinutes> {
  const low: DetailedMinutes = { ...field, confidence: "low" };
  const source = field.source;
  if (source === null) return low;
  // İki motor da tek ve aynı değeri okumalı
  const agrees = (read: SpanRead | null): boolean => {
    if (read === null || read.reading.tesseract === null || read.reading.paddle === null) return false;
    const t = minutesValuesInText(read.reading.tesseract.text);
    const p = minutesValuesInText(read.reading.paddle.text);
    return t.length === 1 && p.length === 1 && t[0] === p[0] && t[0] === field.value;
  };
  const first = await readSpan(reader, source.box, source.bounds);
  if (first === null || !agrees(first)) return low;
  // Kırpmanın yanında açıklanmayan mürekkep (düşmüş rakam öbeği olabilir): yüksek güven yok
  if (!first.span.complete) return low;
  if (source.pageConfidence < LOW_PAGE_CONFIDENCE && !agrees(await readFullSpan(first, source.bounds, reader))) {
    return low;
  }
  return { ...field, confidence: isStructurallyLow(source) ? "low" : "high" };
}

/**
 * Sıra rakamı bağımsız okumayla doğrulandı: YALNIZ sıra çıkarımı gerekçesi kalkar. Kapak sütunu
 * örtüşmesi, rakip liste ya da çok satırlı alt satır gibi yerleşim gerekçeleri (`layoutLow`) kalır.
 */
function confirmRank(source: FieldSource | null): FieldSource | null {
  return source ? { ...source, rankInferred: false } : null;
}

/** Sayfa ayrıştırmasını kırpma okumalarıyla iyileştirir; dönüşte kapılar yeniden uygulanır */
export async function refineParsedPage(page: ParsedPage, reader: LineReader): Promise<ParsedPage> {
  if (page.cardKind === null) return page;

  // Sıra rakamı çıkarımı yapılmış satırlar: beyaz listeli tek karakter okuması ve bağımsız motor
  // (Paddle) aynı rakamı verirse YALNIZ sıra çıkarımı gerekçesi kalkar; yerleşim gerekçeleri
  // (`layoutLow`) kalır. Paddle yoksa sıra çıkarım olarak kalır ve alan düşük güvenlidir
  const confirmedArtists = new Set<number>();
  const confirmedTracks = new Set<number>();
  for (const check of page.rankChecks) {
    if (!isRankDigitConfirmed(await reader.readRankDigit(check.box), check.rank)) continue;
    (check.list === "artists" ? confirmedArtists : confirmedTracks).add(check.index);
  }

  const artists: DetailedArtist[] = [];
  for (let i = 0; i < page.topArtists.length; i += 1) {
    const item = page.topArtists[i];
    if (item.value.length === 0 && item.source === null) {
      artists.push(item);
      continue;
    }
    const source = confirmedArtists.has(i) ? confirmRank(item.source) : item.source;
    const refined = await refineText(item.value, source, reader);
    artists.push({ value: refined.value, confidence: refined.confidence, source });
  }

  const tracks: DetailedTrack[] = [];
  for (let i = 0; i < page.topTracks.length; i += 1) {
    const item = page.topTracks[i];
    if (item.title.length === 0 && item.titleSource === null) {
      tracks.push(item);
      continue;
    }
    const confirmed = confirmedTracks.has(i);
    const titleSource = confirmed ? confirmRank(item.titleSource) : item.titleSource;
    const artistSource = confirmed ? confirmRank(item.artistSource) : item.artistSource;
    const title = await refineText(item.title, titleSource, reader);
    const artist = item.artist !== null ? await refineText(item.artist, artistSource, reader) : null;
    const high = title.confidence === "high" && (artist === null || artist.confidence === "high");
    tracks.push({
      title: title.value,
      artist: artist?.value ?? null,
      confidence: high ? "high" : "low",
      titleSource,
      artistSource,
    });
  }

  const minutes = page.minutes ? await refineMinutes(page.minutes, reader) : null;

  let topGenre: DetailedGenre | null = null;
  if (page.topGenre) {
    const refined = await refineText(page.topGenre.value, page.topGenre.source, reader);
    topGenre = { ...page.topGenre, value: refined.value, confidence: refined.confidence };
  }

  return {
    ...page,
    topArtists: gateArtists(artists),
    topTracks: gateTracks(tracks),
    minutes,
    topGenre: gateGenre(topGenre),
  };
}
