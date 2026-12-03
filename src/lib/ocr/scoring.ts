import { OCR_LIMITS } from "./assets";
import type { OcrDraft } from "./types";

/** Sayfa geçişi seçimi: taslak puanı ve ikinci geçiş gereksinimi (saf) */

function filledCount(values: readonly string[]): number {
  return values.filter((value) => value.length > 0).length;
}

export function draftQualityScore(draft: OcrDraft): number {
  if (draft.recognizedCards.length === 0) return 0;
  let score = draft.recognizedCards.length * 10;
  for (const artist of draft.topArtists) {
    if (artist.value.length === 0) continue;
    score += artist.confidence === "high" ? 10 : 5;
  }
  for (const track of draft.topTracks) {
    if (track.title.length === 0) continue;
    score += track.confidence === "high" ? 10 : 5;
    if (track.artist !== null) score += 6;
  }
  if (draft.minutes !== null) {
    score += draft.minutes.confidence === "high" ? 15 : 8;
  }
  if (draft.topGenre !== null) {
    score += draft.topGenre.confidence === "high" ? 12 : 6;
  }
  return score;
}

export function shouldRunColorSecondPass(draft: OcrDraft): boolean {
  if (draft.recognizedCards.length === 0) {
    return true;
  }
  // Tek liste kartında beşten az sıra okunduysa ya da arada boş sıra kaldıysa (ör. sıra rakamı kapak
  // yanında kayboldu) ikinci geçişi de dene; puanı yüksek olan seçilir. Yalnız düşük güvenli öğe ikinci
  // geçişi tetiklemez: tüm sıralar dolu olduğunda ikinci geçiş sırayı düzeltemez, düşük donanımlı
  // telefonda yalnız süre ekler.
  const weakDedicatedList =
    (draft.recognizedCards.includes("top_artists") &&
      filledCount(draft.topArtists.map((item) => item.value)) < OCR_LIMITS.maxListItems) ||
    (draft.recognizedCards.includes("top_tracks") &&
      filledCount(draft.topTracks.map((item) => item.title)) < OCR_LIMITS.maxListItems);
  if (weakDedicatedList) return true;
  if (draft.recognizedCards.includes("summary")) {
    const incompleteSummary =
      filledCount(draft.topArtists.map((item) => item.value)) < 3 ||
      filledCount(draft.topTracks.map((item) => item.title)) < 3 ||
      draft.minutes === null ||
      draft.topGenre === null;
    if (incompleteSummary) return true;
  }

  const confidences = [
    ...draft.topArtists.filter((a) => a.value.length > 0).map((a) => a.confidence),
    ...draft.topTracks.filter((t) => t.title.length > 0).map((t) => t.confidence),
    ...(draft.minutes ? [draft.minutes.confidence] : []),
    ...(draft.topGenre ? [draft.topGenre.confidence] : []),
  ];
  return confidences.length > 0 && confidences.every((c) => c === "low");
}
