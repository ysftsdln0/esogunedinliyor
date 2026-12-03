import { normalizeGenre, normalizeName } from "../lib/normalize";
import {
  MAX_GENRE_LENGTH, MAX_LIST_ITEMS, MAX_MINUTES, MAX_NAME_LENGTH,
} from "../lib/upload-contract";
import { EMPTY_READ_PAGE, type ReadPage, type RecognizedCardKind } from "../lib/wrapped-read/types";
import type { GeminiWrappedRead } from "./gemini";

/**
 * Modelin şema biçimli çıktısını kontrol ekranına gidecek `ReadPage`'e çevirir.
 * Saf fonksiyondur; modelden gelen hiçbir metin doğrulanmadan geçmez.
 *
 * Kilit kuralı gereği belirsiz okuma kilitli bir tahmin değil, boş (okunamadı)
 * yuva olur. Gönderim doğrulamasının reddedeceği değer de (çok uzun, anahtarı boş,
 * listede tekrar eden) okunamadı sayılır; böylece kilitli bir alan doğrulamada
 * takılmaz ve `withLockedFieldErrorsAsFormError` emniyet ağı pratikte hiç devreye girmez.
 */

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

/** Kontrol karakterleri boşluk olur, biçim karakterleri (sıfır genişlikli, yön işaretleri) atılır. */
export function cleanText(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\p{Cc}/gu, " ")
    .replace(/[\p{Cf}͏ᅟᅠㅤﾠ]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** "…" ya da "..." ile biten değer ekranda kesilmiştir. */
export function looksTruncated(value: string): boolean {
  return /(?:…|\.\.\.)$/u.test(value);
}

/**
 * Yalnızca o yuvanın sıra numarasıyla eşleşen `<sıra>.`, `<sıra>)` ya da `#<sıra>`
 * önekini (ardından boşluk) atar. Çıplak "5 " öneki asla atılmaz ("5 Seconds of
 * Summer" korunur).
 */
export function stripRankPrefix(value: string, rank: number): string {
  const match = /^(?:#(\d{1,2})|(\d{1,2})[.)])\s+/u.exec(value);
  if (!match) return value;
  const prefixRank = Number(match[1] ?? match[2]);
  return prefixRank === rank ? value.slice(match[0].length).trim() : value;
}

/** Okunan ad/başlık; belirsiz ya da gönderimde geçersiz olacaksa `""`. */
export function sanitizeName(raw: string | null, legible: boolean, rank: number): string {
  if (!legible || raw === null) return "";
  const value = stripRankPrefix(cleanText(raw), rank);
  if (value === "" || looksTruncated(value)) return "";
  // Uzunluk, gönderim şemasıyla (zod `.max`) aynı ölçüyle: UTF-16 birimi (`.length`).
  if (value.length > MAX_NAME_LENGTH) return "";
  if (normalizeName(value) === "") return "";
  return value;
}

/** Okunan tür; belirsiz ya da gönderimde geçersiz olacaksa `null`. */
export function sanitizeGenre(field: GeminiWrappedRead["topGenre"]): string | null {
  if (field === null || !field.legible) return null;
  const value = cleanText(field.value);
  if (value === "" || looksTruncated(value)) return null;
  if (value.length > MAX_GENRE_LENGTH || normalizeGenre(value).length > MAX_GENRE_LENGTH) return null;
  if (normalizeName(value) === "") return null;
  return value;
}

export function sanitizeMinutes(field: GeminiWrappedRead["minutes"]): number | null {
  if (field === null || !field.legible) return null;
  const { value } = field;
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_MINUTES ? value : null;
}

export function sanitizeYear(value: number | null): number | null {
  return value !== null && Number.isInteger(value) && value >= MIN_YEAR && value <= MAX_YEAR ? value : null;
}

/** Aynı sıra birden çok kez gelirse yuva okunamadı; 1–5 dışındaki sıralar atılır. */
function bySlot<T extends { rank: number }>(items: readonly T[]): Map<number, T | null> {
  const slots = new Map<number, T | null>();
  for (const item of items) {
    if (!Number.isInteger(item.rank) || item.rank < 1 || item.rank > MAX_LIST_ITEMS) continue;
    slots.set(item.rank, slots.has(item.rank) ? null : item);
  }
  return slots;
}

function listLength(slots: Map<number, unknown>): number {
  return slots.size === 0 ? 0 : Math.max(...slots.keys());
}

/** Aynı anahtarlı yuvaların hepsini okunamadı yapar. */
function clearDuplicates<T>(values: T[], key: (value: T) => string | null, clear: (value: T) => T): T[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    const k = key(value);
    if (k !== null) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return values.map((value) => {
    const k = key(value);
    return k !== null && (counts.get(k) ?? 0) > 1 ? clear(value) : value;
  });
}

const CARD_KIND_MAP: Partial<Record<GeminiWrappedRead["cardKinds"][number], RecognizedCardKind>> = {
  summary: "summary",
  top_artists: "top_artists",
  top_tracks: "top_tracks",
  minutes: "minutes",
  top_genre: "top_genre",
};

export function sanitizeWrappedRead(raw: GeminiWrappedRead): ReadPage {
  const cardKinds: RecognizedCardKind[] = [];
  for (const kind of raw.cardKinds) {
    const mapped = CARD_KIND_MAP[kind];
    if (mapped && !cardKinds.includes(mapped)) cardKinds.push(mapped);
  }
  // Wrapped değil ya da yalnızca değer üretmeyen kart ("other"): boş sayfa.
  if (!raw.isWrapped || cardKinds.length === 0) return { ...EMPTY_READ_PAGE, cardKinds: [], topArtists: [], topTracks: [] };

  const artistSlots = bySlot(raw.topArtists);
  const topArtists = clearDuplicates(
    Array.from({ length: listLength(artistSlots) }, (_, index) => {
      const item = artistSlots.get(index + 1);
      return item ? sanitizeName(item.name, item.legible, index + 1) : "";
    }),
    (value) => (value === "" ? null : normalizeName(value)),
    () => "",
  );

  const trackSlots = bySlot(raw.topTracks);
  const topTracks = clearDuplicates(
    Array.from({ length: listLength(trackSlots) }, (_, index) => {
      const item = trackSlots.get(index + 1);
      if (!item) return { title: "", artist: null };
      const title = sanitizeName(item.title, item.titleLegible, index + 1);
      const artist = sanitizeName(item.artist, item.artistLegible, index + 1);
      return { title, artist: artist === "" ? null : artist };
    }),
    (track) => (track.title === "" ? null : `${normalizeName(track.title)}\u0000${normalizeName(track.artist ?? "")}`),
    () => ({ title: "", artist: null }),
  );

  return {
    isWrapped: true,
    cardKinds,
    year: sanitizeYear(raw.year),
    topArtists,
    topTracks,
    minutes: sanitizeMinutes(raw.minutes),
    topGenre: sanitizeGenre(raw.topGenre),
  };
}
