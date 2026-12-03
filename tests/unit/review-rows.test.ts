import { describe, expect, it } from "vitest";
import { editableRowsFromDraft } from "@/components/upload/review-rows";
import type { OcrDraft } from "@/lib/wrapped-read/types";

function draft(overrides: Partial<OcrDraft> = {}): OcrDraft {
  return {
    topArtists: [
      { value: "Kuzey Rüzgarı", confidence: "high" },
      { value: "", confidence: "high" },
    ],
    topTracks: [
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
      { title: "Sahil Yolu", artist: null, confidence: "high" },
      { title: "", artist: null, confidence: "high" },
    ],
    minutes: { value: 48275, confidence: "high" },
    topGenre: { value: "Anadolu Rock", confidence: "high" },
    year: 2025,
    recognizedCards: ["summary"],
    unreadableImages: [],
    ...overrides,
  };
}

function idFactory() {
  let counter = 0;
  return (prefix: "artist" | "track") => {
    counter += 1;
    return `${prefix}-${counter}`;
  };
}

describe("editableRowsFromDraft", () => {
  it("opens rows for read sections, flagging unread slots and missing track artists", () => {
    const { artists, tracks } = editableRowsFromDraft(draft(), idFactory());
    expect(artists.map(({ value, ocrSlot, unread }) => ({ value, ocrSlot, unread }))).toEqual([
      { value: "Kuzey Rüzgarı", ocrSlot: 0, unread: false },
      { value: "", ocrSlot: 1, unread: true },
    ]);
    expect(tracks.map(({ title, artist, missingArtist, unread }) => ({ title, artist, missingArtist, unread }))).toEqual([
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı", missingArtist: false, unread: false },
      { title: "Sahil Yolu", artist: "", missingArtist: true, unread: false },
      { title: "", artist: "", missingArtist: false, unread: true },
    ]);
    expect(new Set([...artists, ...tracks].map((row) => row.id)).size).toBe(artists.length + tracks.length);
  });

  it("re-reading so a read section becomes unread closes it and drops its rows", () => {
    const nextId = idFactory();
    const first = editableRowsFromDraft(draft(), nextId);
    expect(first.tracks).toHaveLength(3);
    expect(first.artists).toHaveLength(2);

    // Yeni okumada şarkılar çelişti, sanatçılar tekrar etti: yalnız boş yuvalar kaldı.
    const reread = draft({
      topArtists: [{ value: "", confidence: "high" }, { value: "", confidence: "high" }],
      topTracks: [{ title: "", artist: null, confidence: "high" }, { title: "", artist: null, confidence: "high" }],
    });
    const second = editableRowsFromDraft(reread, nextId);
    expect(second.artists).toEqual([]);
    expect(second.tracks).toEqual([]);

    // Bölüm tamamen kaybolsa da aynı kural.
    expect(editableRowsFromDraft(draft({ topArtists: [], topTracks: [] }), nextId)).toEqual({ artists: [], tracks: [] });
  });

  it("re-reading so an unread section becomes read opens it with fresh rows", () => {
    const nextId = idFactory();
    const first = editableRowsFromDraft(draft({ topTracks: [] }), nextId);
    expect(first.tracks).toEqual([]);
    const second = editableRowsFromDraft(draft(), nextId);
    expect(second.tracks).toHaveLength(3);
    expect(second.artists.map((row) => row.id)).not.toEqual(first.artists.map((row) => row.id));
  });
});
