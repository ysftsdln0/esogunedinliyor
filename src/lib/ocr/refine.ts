import { mergeLineReadings, type LineReading } from "./line-merge";
import type { FieldConfidence, OcrBbox } from "./types";
import {
  foldForMatch,
  gateArtists,
  gateGenre,
  gateTracks,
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
 * güvenli ve yerleşim belirsizliği yoksa verilir. Okuma yoksa sayfa değeri düşük güvenle kalır.
 */
export interface LineReader {
  /** Alan kutusunun iki motorlu okuması; kırpma yapılamazsa `null` */
  readLine(box: OcrBbox): Promise<LineReading | null>;
  /** Sıra sütunundaki tek rakamın (1–5) yeniden okuması; okunamazsa `null` */
  readRankDigit(box: OcrBbox): Promise<number | null>;
}

/** Kutu anahtarı (kayıt/oynatma için kararlı) */
export function boxKey(box: OcrBbox): string {
  return [box.x0, box.y0, box.x1, box.y1].map((v) => Math.round(v)).join(",");
}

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
 * belirteci (ör. sıra rakamı "4 Gül…") varsa kırpma güvenilmez.
 */
export function hasForeignEdgeToken(pageValue: string, cropValue: string): boolean {
  const tokens = cropValue.trim().split(/\s+/u);
  if (tokens.length < 2) return false;
  const page = pageValue.trim();
  const isForeign = (token: string): boolean => /^[\p{N}\p{P}\p{S}]+$/u.test(token) && !page.includes(token);
  return isForeign(tokens[0]) || isForeign(tokens[tokens.length - 1]);
}

interface RefinedText {
  value: string;
  confidence: FieldConfidence;
}

async function refineText(
  pageValue: string,
  source: FieldSource | null,
  reader: LineReader,
): Promise<RefinedText> {
  if (source === null) return { value: pageValue, confidence: "low" };
  const reading = await reader.readLine(source.box);
  if (reading === null) return { value: pageValue, confidence: "low" };
  const merged = mergeLineReadings(reading);
  if (merged.text.length === 0) return { value: pageValue, confidence: "low" };
  // Sayfa geçişinin hiç okuyamadığı değer (yalnız konumu biliniyor): kırpma okuması alınır ama
  // karşılaştırılacak ikinci kaynak olmadığından düşük güvenlidir
  if (pageValue.length === 0) return { value: merged.text, confidence: "low" };
  if (!sameEntity(pageValue, merged.text)) return { value: pageValue, confidence: "low" };
  if (hasForeignEdgeToken(pageValue, merged.text)) return { value: pageValue, confidence: "low" };
  const high = merged.confidence === "high" && !source.structuralLow;
  return { value: merged.text, confidence: high ? "high" : "low" };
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
  if (field.source === null) return low;
  const reading = await reader.readLine(field.source.box);
  if (reading === null || reading.tesseract === null || reading.paddle === null) return low;
  const t = minutesValuesInText(reading.tesseract.text);
  const p = minutesValuesInText(reading.paddle.text);
  // İki motor da tek ve aynı değeri okumalı
  if (t.length !== 1 || p.length !== 1 || t[0] !== p[0]) return low;
  if (t[0] !== field.value) return low;
  return { ...field, confidence: field.source.structuralLow ? "low" : "high" };
}

function liftStructural(source: FieldSource | null): FieldSource | null {
  return source ? { ...source, structuralLow: false } : null;
}

/** Sayfa ayrıştırmasını kırpma okumalarıyla iyileştirir; dönüşte kapılar yeniden uygulanır */
export async function refineParsedPage(page: ParsedPage, reader: LineReader): Promise<ParsedPage> {
  if (page.cardKind === null) return page;

  // Sıra rakamı çıkarımı yapılmış satırlar: rakam tek karakter modunda okunup doğrulanırsa
  // yerleşim belirsizliği kalkar; aksi halde düşük güven sürer
  const confirmedArtists = new Set<number>();
  const confirmedTracks = new Set<number>();
  for (const check of page.rankChecks) {
    const digit = await reader.readRankDigit(check.box);
    if (digit !== check.rank) continue;
    (check.list === "artists" ? confirmedArtists : confirmedTracks).add(check.index);
  }

  const artists: DetailedArtist[] = [];
  for (let i = 0; i < page.topArtists.length; i += 1) {
    const item = page.topArtists[i];
    if (item.value.length === 0 && item.source === null) {
      artists.push(item);
      continue;
    }
    const source = confirmedArtists.has(i) ? liftStructural(item.source) : item.source;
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
    const titleSource = confirmed ? liftStructural(item.titleSource) : item.titleSource;
    const artistSource = confirmed ? liftStructural(item.artistSource) : item.artistSource;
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

/** Görsel yoksa (eski tarayıcı, hata): tüm değerler sayfa okumasıyla, düşük güvenle kalır */
export function downgradeParsedPage(page: ParsedPage): ParsedPage {
  return {
    ...page,
    topArtists: page.topArtists.map((item) => ({ ...item, confidence: "low" })),
    topTracks: page.topTracks.map((item) => ({ ...item, confidence: "low" })),
    minutes: page.minutes ? { ...page.minutes, confidence: "low" } : null,
    topGenre: page.topGenre ? { ...page.topGenre, confidence: "low" } : null,
  };
}
