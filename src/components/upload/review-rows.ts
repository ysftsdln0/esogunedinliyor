import type { EditableArtist, EditableTrack } from "@/components/upload/ReviewStep";
import { isUnreadArtistSlot, isUnreadTrackSlot, readSections } from "@/lib/upload-form";
import type { OcrDraft } from "@/lib/wrapped-read/types";

/**
 * Kontrol ekranının satırlarını birleşik taslaktan kurar. Her okumada baştan kurulur:
 * okunmayan bölümün satırı açılmaz (yazılamaz), daha önce okunan bölüm yeni okumada
 * okunmadıysa kapanır ve satırları düşer. `nextId` her satıra yeni kimlik verir.
 */
export function editableRowsFromDraft(
  draft: OcrDraft,
  nextId: (prefix: "artist" | "track") => string,
): { artists: EditableArtist[]; tracks: EditableTrack[] } {
  const sections = readSections(draft);
  const artists = sections.artists
    ? draft.topArtists.map((artist, slot) => ({
        id: nextId("artist"),
        value: artist.value,
        confidence: artist.confidence,
        ocrSlot: slot,
        unread: isUnreadArtistSlot(draft, slot),
      }))
    : [];
  const tracks = (sections.tracks ? draft.topTracks : []).map((track, slot) => {
    const unread = isUnreadTrackSlot(draft, slot);
    return {
      id: nextId("track"),
      title: track.title,
      artist: track.artist ?? "",
      confidence: track.confidence,
      // Okunamayan sıranın boş yuvası kendi rozetini taşır; "Sanatçı eksik" ayrıca gösterilmez.
      missingArtist: track.artist === null && !unread,
      ocrSlot: slot,
      unread,
    };
  });
  return { artists, tracks };
}
