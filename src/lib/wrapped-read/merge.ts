import { normalizeName } from "@/lib/normalize";
import { MAX_LIST_ITEMS } from "@/lib/upload-contract";
import type { OcrDraft, ReadConflicts, ReadPage, RecognizedCardKind } from "./types";

/**
 * Görsel başına okumaları (`ReadPage`) tek taslağa birleştirir. Saf fonksiyondur.
 *
 * - `pages` okunabilen görsellerle aynı sırada olmalıdır; çözülemeyen ya da
 *   `invalid_image` dönen görsel boş (`isWrapped: false`) sayfa olarak yer tutar.
 * - Liste yuvası: o sıradaki boş olmayan adayların hepsi aynı `normalizeName`
 *   anahtarındaysa en öncelikli sayfanın değeri alınır; iki farklı anahtar varsa
 *   çelişki okunamadı sayılır (`""`). Öncelik: alanın kendi kartı (`top_artists` /
 *   `top_tracks`), sonra `summary`, sonra diğerleri; eşitlikte önceki görsel.
 * - Dakika: adayların hepsi eşitse o değer, değilse `null`.
 * - Tür: boşluklar katlandıktan sonra hepsi eşitse en öncelikli sayfanın değeri
 *   (`top_genre`, sonra `summary`), değilse `null`.
 * - Yıl: yılı olan en öncelikli sayfadan.
 * - Birleşik listede aynı anahtara çıkan yuvaların hepsi okunamadı olur.
 * - Boş olmayan her değer `confidence: "high"` taşır (kilitlenir).
 */
export function mergeReadPages(pages: readonly ReadPage[]): OcrDraft {
  const unreadableImages: number[] = [];
  const recognizedCards: RecognizedCardKind[] = [];
  pages.forEach((page, index) => {
    if (!page.isWrapped || !hasAnyValue(page)) unreadableImages.push(index);
    if (!page.isWrapped) return;
    for (const kind of page.cardKinds) {
      if (!recognizedCards.includes(kind)) recognizedCards.push(kind);
    }
  });

  const wrapped = pages
    .map((page, index) => ({ page, index }))
    .filter(({ page }) => page.isWrapped);

  const byPriority = (dedicated: RecognizedCardKind) =>
    [...wrapped].sort((a, b) => rank(a.page, dedicated) - rank(b.page, dedicated) || a.index - b.index)
      .map(({ page }) => page);

  const artistPages = byPriority("top_artists");
  const trackPages = byPriority("top_tracks");
  const genrePages = byPriority("top_genre");
  const minutesPages = byPriority("minutes");

  const artistLength = Math.min(MAX_LIST_ITEMS, Math.max(0, ...artistPages.map((page) => page.topArtists.length)));
  const trackLength = Math.min(MAX_LIST_ITEMS, Math.max(0, ...trackPages.map((page) => page.topTracks.length)));

  const artistValues = Array.from({ length: artistLength }, (_, slot) =>
    agreeingName(artistPages.map((page) => page.topArtists[slot] ?? "")));
  // Farklı görsellerden gelen iki yuva aynı ada çıkarsa ikisi de okunamadı sayılır
  // (gönderim tekrar eden adı reddeder; kilitli alan doğrulamada takılmasın).
  const repeatedArtists = repeatedKeys(artistValues.map((value) => (value === "" ? null : normalizeName(value))));
  const topArtists = artistValues.map((value) => ({
    value: value !== "" && repeatedArtists.has(normalizeName(value)) ? "" : value,
    confidence: "high" as const,
  }));

  const trackValues = Array.from({ length: trackLength }, (_, slot) => ({
    title: agreeingName(trackPages.map((page) => page.topTracks[slot]?.title ?? "")),
    artist: agreeingName(trackPages.map((page) => page.topTracks[slot]?.artist ?? "")),
  }));
  const trackKey = ({ title, artist }: { title: string; artist: string }) =>
    (title === "" ? null : `${normalizeName(title)}\u0000${normalizeName(artist)}`);
  const repeatedTracks = repeatedKeys(trackValues.map(trackKey));
  const topTracks = trackValues.map((track) => {
    const key = trackKey(track);
    const repeated = key !== null && repeatedTracks.has(key);
    return {
      title: repeated ? "" : track.title,
      artist: repeated || track.artist === "" ? null : track.artist,
      confidence: "high" as const,
    };
  });

  const minuteValues = minutesPages.flatMap((page) => (page.minutes === null ? [] : [page.minutes]));
  const minutes = minuteValues.length > 0 && minuteValues.every((value) => value === minuteValues[0])
    ? { value: minuteValues[0], confidence: "high" as const }
    : null;

  const genreValues = genrePages.flatMap((page) => {
    const value = collapse(page.topGenre ?? "");
    return value === "" ? [] : [value];
  });
  const topGenre = genreValues.length > 0 && genreValues.every((value) => value === genreValues[0])
    ? { value: genreValues[0], confidence: "high" as const }
    : null;

  const year = byPriority("summary").find((page) => page.year !== null)?.year ?? null;

  return { topArtists, topTracks, minutes, topGenre, year, recognizedCards, unreadableImages };
}

/**
 * Görseller arasındaki çelişkiyi bulur; `mergeReadPages`'in kurallarıyla aynı adayları
 * kullanır (yalnızca Wrapped sayfaları). Saf fonksiyondur, birleştirmeyi değiştirmez.
 * `imageNumbers[i]`, `pages[i]`'nin 2. adımdaki `#N` numarasıdır (varsayılan `i + 1`).
 */
export function detectReadConflicts(
  pages: readonly ReadPage[],
  imageNumbers: readonly number[] = pages.map((_, index) => index + 1),
): ReadConflicts {
  const wrapped = pages
    .map((page, index) => ({ page, image: imageNumbers[index] ?? index + 1 }))
    .filter(({ page }) => page.isWrapped);
  const minuteReads = wrapped.flatMap(({ page, image }) => (page.minutes === null ? [] : [{ image, value: page.minutes }]));
  const minutesDisagree = minuteReads.some(({ value }) => value !== minuteReads[0].value);
  return {
    minutes: minutesDisagree ? minuteReads : [],
    artistsRead: wrapped.some(({ page }) => page.topArtists.some(readsName)),
    tracksRead: wrapped.some(({ page }) =>
      page.topTracks.some((track) => readsName(track.title) || readsName(track.artist ?? ""))),
    genreRead: wrapped.some(({ page }) => collapse(page.topGenre ?? "") !== ""),
  };
}

/** `agreeingName` ile aynı ölçüt: anahtarı boş olmayan ad okunmuş sayılır. */
function readsName(value: string): boolean {
  return normalizeName(collapse(value)) !== "";
}

/** Birden çok kez geçen anahtarlar (`null` sayılmaz). */
function repeatedKeys(keys: readonly (string | null)[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const key of keys) {
    if (key === null) continue;
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  return repeated;
}

/** Sayfa en az bir değer taşıyor mu? */
export function hasAnyValue(page: ReadPage): boolean {
  return page.topArtists.some((value) => value !== "")
    || page.topTracks.some((track) => track.title !== "" || (track.artist ?? "") !== "")
    || page.minutes !== null
    || (page.topGenre ?? "") !== "";
}

/** Küçük olan daha öncelikli: alanın kendi kartı 0, özet 1, diğerleri 2. */
function rank(page: ReadPage, dedicated: RecognizedCardKind): number {
  if (page.cardKinds.includes(dedicated)) return 0;
  if (page.cardKinds.includes("summary")) return 1;
  return 2;
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Öncelik sırasındaki adaylardan uzlaşan değer. Boş adaylar yok sayılır; farklı
 * `normalizeName` anahtarı varsa ya da anahtar boşsa okunamadı (`""`) döner.
 */
function agreeingName(candidates: readonly string[]): string {
  const values = candidates.map(collapse).filter((value) => value !== "");
  if (values.length === 0) return "";
  const key = normalizeName(values[0]);
  if (key === "" || values.some((value) => normalizeName(value) !== key)) return "";
  return values[0];
}
