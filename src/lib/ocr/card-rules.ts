import type { OcrBbox, OcrLine } from "./types";

/**
 * Kart sınıflandırması ve "asla değer olamaz" kuralları. Tüm desenler katlanmış (ASCII, küçük harf)
 * metin üzerinde çalışır (`foldForMatch`). Desenler gerçek 2026 ekran görüntülerinde doğrulanmış
 * dizgelerdir; doğrulanmamış Türkçe etiketler için yalnız doğrulanmış biçimin muhafazakâr
 * varyantları eklenmiştir.
 */

/**
 * Hiçbir değer üretmemesi gereken kartlar: albüm ve podcast listeleri, Spotify for Artists
 * istatistikleri, dinleme yaşı / sound durumu / dinleme yeri kartları.
 */
export const NEGATIVE_CARD_PATTERNS: readonly RegExp[] = [
  /\b(?:my|your)?\s*top\s*albums?\b/,
  /\ben\s*cok\s*dinle\w*\s*album\w*/,
  /\bpodcast\w*/,
  /\bfor\s*artists\b/,
  /\bne\s*guzel\s*yas\s*almissin\b/,
  /\bdinleme\s*yasi\b/,
  /\bsound\s*durumu\b/,
  /\bdinleme\s*yeri\b/,
  /\blistening\s*age\b/,
];

/** Spotify for Artists istatistik etiketleri (iki ya da daha fazlası birlikte görünürse) */
const ARTIST_STAT_LABEL = /^(?:dinleyici|saat|dinleme|ulke|listeners?|hours?|streams?|countries)$/;
/** "13,3 Mn", "304 Mn", "1.2M" gibi kısaltılmış büyük sayılar */
const ABBREVIATED_COUNT = /^\d{1,3}(?:[.,]\d)?\s*(?:mn|mr|b|m|k)$/;

/**
 * Kaplama arayüzü (Instagram, X, uygulama içi özet) ve kart altbilgisi: asla değer değildir.
 */
export const CHROME_PATTERNS: readonly RegExp[] = [
  /^\s*follow\s*$/,
  /^\s*takip\s*et\s*$/,
  /^\s*\d{1,2}\s*(?:s|m|h|d|w|dk|sa|g)\s*$/,
  /\bsee\s*translation\b/,
  /\bcevirisini\s*gor\b/,
  /\bplay\s*on\s*spotify\b/,
  /\bspotify\s*ile\s*cal\b/,
  /\bozetine\s*tekrar\s*goz\s*at\b/,
  /\bkisa\s*ozetin\b/,
  /\bdiger\s*hikay/,
  /^\s*tekrar\s*cal\s*$/,
  /\byour\s*year\s*in\s*music\b/,
  /^\s*share\s*$/,
  /^\s*next\s*$/,
  /\bswipe\s*for\s*more\b/,
  /^\s*(?:5g|4g|3g|lte)\s*$/,
  /^\s*\d{1,2}[:.]\d{2}\s*(?:am|pm)?\s*$/,
  /\b\d{1,2}:\d{2}\s*(?:am|pm)\b/,
  /spotify\.com/,
  /^\s*spotify\s*$/,
];

/** Tek sanatçı kartının istatistik etiketleri (ad bu etiketlerin üstündedir) */
export const SINGLE_ARTIST_STAT_PATTERNS: readonly RegExp[] = [
  /\ben\s*sadik\b/,
  /\bhayran\b/,
  /\bsiralamasi\b/,
  /\btop\s*fan\b/,
  /\bglobal\s*fan\b/,
  /\bberabere\b/,
  /\bfavori\s*sanatci\b/,
  /\bozeti\b/,
  /\bwrapped\b/,
];

/** Tek şarkı kartının sayaç etiketi */
export const SINGLE_SONG_STOP_PATTERNS: readonly RegExp[] = [
  /\btoplam\s*calma\b/,
  /\bcalma\s*sayisi\b/,
  /\btotal\s*(?:plays|streams)\b/,
];

/** Sanatçıya özel dakika (toplam dinleme dakikası değildir) */
export const ARTIST_SPECIFIC_MINUTES: readonly RegExp[] = [
  /\bwith\s*them\b/,
  /\bspent\b/,
  /\bbirlikte\b/,
  /\bgecirerek\b/,
  /\bgecirdin\b/,
];

export function isChromeText(folded: string): boolean {
  return CHROME_PATTERNS.some((pattern) => pattern.test(folded));
}

/**
 * Sayfa, değer üretmemesi gereken bir kart türü mü? `fold` katlanmış satır metinleridir.
 * Spotify for Artists kartı: "for Artists" altbilgisi ya da en az iki istatistik etiketi ve bir
 * kısaltılmış sayı.
 */
export function isNegativeCardPage(foldedLines: readonly string[]): boolean {
  if (foldedLines.some((line) => NEGATIVE_CARD_PATTERNS.some((pattern) => pattern.test(line)))) {
    return true;
  }
  const statLabels = new Set(foldedLines.filter((line) => ARTIST_STAT_LABEL.test(line.trim())));
  const abbreviated = foldedLines.some((line) =>
    line
      .split(/\s{2,}/)
      .some((part) => ABBREVIATED_COUNT.test(part.trim())),
  );
  return statLabels.size >= 2 && (abbreviated || statLabels.size >= 3);
}

/** Satır görselin sol/sağ kenarına değiyor mu? (yandaki kartın kesik kenarı) */
export function touchesSideEdge(bbox: OcrBbox, pageWidth: number | undefined): boolean {
  if (pageWidth === undefined || pageWidth <= 0) return false;
  const margin = Math.max(2, pageWidth * 0.004);
  return bbox.x0 <= margin || bbox.x1 >= pageWidth - margin;
}

// ---------------------------------------------------------------------------
// Akla yatkınlık kapısı: değeri asla değiştirmez; yalnız güveni düşürür ya da alanı boşaltır
// ---------------------------------------------------------------------------

export type PlausibilityVerdict = "ok" | "low" | "reject";

function letterCount(text: string): number {
  return (text.match(/\p{L}/gu) ?? []).length;
}

function tokens(text: string): string[] {
  return text.split(/\s+/u).filter((token) => token.length > 0);
}

/** Tek harfli/tek karakterli belirteçlerden oluşan ardışık dizi uzunluğu (ör. "Di n I" → 2) */
function longestSingleCharRun(text: string): number {
  let best = 0;
  let run = 0;
  for (const token of tokens(text)) {
    if ([...token].length === 1) {
      run += 1;
      best = Math.max(best, run);
    } else {
      run = 0;
    }
  }
  return best;
}

/**
 * Sıra rakamı biçimli belirteç: isteğe bağlı açılış ("(", "[", "|") ve "#" öneki, 1–5 rakamı,
 * isteğe bağlı kapanış/ayraç (".", ")", ":", "]", "-", ",", ";", "'", "’", "‘", '"', "“", "”", "„", "‚",
 * "«", "»", "‹", "›", "´", "`", "·", "*", "_", "–", "—", "!", "|", "\\", "/") ve ardından belirtecin sonu
 * ya da HARF. Eşleşenler: "3", "#3", "3.", "3)", "(3)", "3:", "3,", "3;", "3'", "3’", "3‘", "3“", "3”",
 * "3„", "3‚", "3«", "3»", "3‹", "3›", "3´", "3`", "3·", "3*", "3_", "3–", "3—", "3!", "3|", "3\\", "3/",
 * "3-Ef", "3,Ef", "2HAYALE", "2hayale", "3EF", "3.ef", "|3Ef", "(3)Ef", "#3ef". Yan sütunun sıra rakamı,
 * birleşmiş satırda komşu adla bitişik okunabilir; rakamın ardındaki kırıntı ya da ayraç motorca herhangi
 * bir noktalama okunabilir. "No.3" biçimi kapsam dışıdır.
 * Bilinen bedel: "2Pac", "4x4", "1st", "3D" gibi belirteçler ilk konumda değilse alan düşük güvenlidir.
 */
export const RANK_LIKE_TOKEN = /^[(\[|]?#?[1-5][.):\]\-,;'’‘"“”„‚«»‹›´`·*_–—!|\\/]?(?:\p{L}|$)/u;
/** Tek başına simge belirteci ("•", "♪", "★"): rozet ya da yan sütunun işareti */
export const LONE_SYMBOL_TOKEN = /^[\p{S}•·∙]+$/u;
/**
 * Son konumda izinli tek başına rakam ("Maroon 5"). Yüksek güven için ayrıca sağında 3 × harf boyu
 * boyunca mürekkep ve sınır olmamalıdır (`trailingDigitClear`, refine.ts).
 */
export const BARE_RANK_DIGIT = /^[1-5]$/u;

/**
 * Değerin içinde, İLK belirteçten sonra ve önünde harf varken duran sıra biçimli belirteç ya da
 * tek başına simge (`… Orange 2 Gece …`, `KUZEY 3EF`, `KUZEY • EF`): iki sütunlu kartta yan sütunun
 * satırıyla birleşmiş bir satırın izidir. Değer yeniden yazılmaz; yalnız yüksek güven verilmez.
 * Son konumda tek başına 1–5 rakamı ("Maroon 5") bu kurala girmez; "2HAYALE", "(3)" gibi diğer biçimler
 * son konumda da girer. İlk belirteç (sıra öneki) ayrıştırıcının işidir.
 */
export function hasInteriorRankToken(text: string): boolean {
  const parts = tokens(text.trim());
  for (let i = 1; i < parts.length; i += 1) {
    const token = parts[i];
    const rankLike = RANK_LIKE_TOKEN.test(token);
    if (!rankLike && !LONE_SYMBOL_TOKEN.test(token)) continue;
    if (rankLike && i === parts.length - 1 && BARE_RANK_DIGIT.test(token)) continue;
    if (parts.slice(0, i).some((before) => /\p{L}/u.test(before))) return true;
  }
  return false;
}

/**
 * Ad/başlık: çoğunlukla tek harfli belirteç ya da noktalamadan oluşan dizge, bilinen arayüz
 * dizgesi reddedilir. İçinde sıra biçimli belirteç olan değer (birleşmiş satır) düşük güvenlidir.
 */
export function namePlausibility(text: string, folded: string): PlausibilityVerdict {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "reject";
  if (!/[\p{L}\p{N}]/u.test(trimmed)) return "reject";
  if (isChromeText(folded)) return "reject";
  const parts = tokens(trimmed);
  const single = parts.filter((token) => [...token].length === 1).length;
  if (parts.length >= 2 && single * 2 > parts.length) return "reject";
  const alnum = (trimmed.match(/[\p{L}\p{N}]/gu) ?? []).length;
  if (alnum * 2 < [...trimmed.replace(/\s+/gu, "")].length) return "reject";
  if (hasInteriorRankToken(trimmed)) return "low";
  return "ok";
}

/**
 * Tür: en az üç harf, tek harfli belirteç dizisi yok, başta sıra numarası yok, arayüz dizgesi
 * değil.
 */
export function genrePlausibility(text: string, folded: string): PlausibilityVerdict {
  const trimmed = text.trim();
  if (letterCount(trimmed) < 3) return "reject";
  if (longestSingleCharRun(trimmed) >= 2) return "reject";
  if (/^\s*#?\d{1,2}[.)]?\s+\S/u.test(trimmed)) return "reject";
  if (isChromeText(folded)) return "reject";
  return namePlausibility(trimmed, folded);
}

/**
 * Ekranda kesilmiş değer. Tek yeniden yazım: en sondaki tek U+2026 ("…") karakteri ASCII "..."
 * olur; önündeki boşluk ve diğer karakterler okunduğu gibi kalır. Üç nokta ya da "…" ile biten (ve
 * ardından yalnız nokta/üç nokta gelen) değer kesilmiş sayılır.
 */
export function canonicalTruncation(text: string): { text: string; truncated: boolean } {
  const trimmed = text.trim();
  const canonical = trimmed.endsWith("…") ? `${trimmed.slice(0, -1)}...` : trimmed;
  return { text: canonical, truncated: /(?:\.{3}|…)[.…]*$/u.test(canonical) };
}

export function lineHasNameContent(line: OcrLine): boolean {
  return ((line.text.match(/[\p{L}\p{N}]/gu) ?? []).length >= 2);
}
