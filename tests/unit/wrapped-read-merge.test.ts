import { describe, expect, it } from "vitest";
import { mergeReadPages } from "@/lib/wrapped-read/merge";
import { EMPTY_READ_PAGE, type ReadPage } from "@/lib/wrapped-read/types";

function page(overrides: Partial<ReadPage>): ReadPage {
  return { ...EMPTY_READ_PAGE, isWrapped: true, cardKinds: ["summary"], ...overrides };
}

describe("mergeReadPages", () => {
  it("locks every non-empty value with high confidence and keeps unread slots empty", () => {
    const draft = mergeReadPages([page({
      year: 2026,
      topArtists: ["Kestane Ritim", "", "Lacivert Kumsal"],
      topTracks: [{ title: "Pusula Yolu", artist: null }, { title: "", artist: null }],
      minutes: 41_234,
      topGenre: "Kumsal Pop",
    })]);
    expect(draft).toEqual({
      topArtists: [
        { value: "Kestane Ritim", confidence: "high" },
        { value: "", confidence: "high" },
        { value: "Lacivert Kumsal", confidence: "high" },
      ],
      topTracks: [
        { title: "Pusula Yolu", artist: null, confidence: "high" },
        { title: "", artist: null, confidence: "high" },
      ],
      minutes: { value: 41_234, confidence: "high" },
      topGenre: { value: "Kumsal Pop", confidence: "high" },
      year: 2026,
      recognizedCards: ["summary"],
      unreadableImages: [],
    });
  });

  it("prefers the dedicated card over the summary when keys agree, and fills artists from it", () => {
    const summary = page({
      topTracks: [{ title: "pusula yolu", artist: null }, { title: "Taş Merdiven", artist: null }],
    });
    const songs = page({
      cardKinds: ["top_tracks"],
      topTracks: [{ title: "Pusula Yolu", artist: "Kestane Ritim" }, { title: "Taş Merdiven", artist: "Lacivert Kumsal" }],
    });
    const draft = mergeReadPages([summary, songs]);
    expect(draft.topTracks).toEqual([
      { title: "Pusula Yolu", artist: "Kestane Ritim", confidence: "high" },
      { title: "Taş Merdiven", artist: "Lacivert Kumsal", confidence: "high" },
    ]);
    expect(draft.recognizedCards).toEqual(["summary", "top_tracks"]);
  });

  it("makes a conflicting slot unread instead of guessing", () => {
    const draft = mergeReadPages([
      page({ topArtists: ["Kestane Ritim", "Lacivert Kumsal"] }),
      page({ cardKinds: ["top_artists"], topArtists: ["Kestane Ritim", "Mor Fener"] }),
    ]);
    expect(draft.topArtists.map((item) => item.value)).toEqual(["Kestane Ritim", ""]);
  });

  it("fills a slot unread on one image from another image", () => {
    const draft = mergeReadPages([
      page({ topArtists: ["Kestane Ritim", ""] }),
      page({ topArtists: ["", "Lacivert Kumsal", "Mor Fener"] }),
    ]);
    expect(draft.topArtists.map((item) => item.value)).toEqual(["Kestane Ritim", "Lacivert Kumsal", "Mor Fener"]);
  });

  it("uses the earlier image on equal priority and the longest list length", () => {
    const draft = mergeReadPages([
      page({ topArtists: ["KESTANE RİTİM"] }),
      page({ topArtists: ["Kestane Ritim", "Lacivert Kumsal"] }),
    ]);
    expect(draft.topArtists.map((item) => item.value)).toEqual(["KESTANE RİTİM", "Lacivert Kumsal"]);
  });

  it("keeps minutes only when all reads agree", () => {
    expect(mergeReadPages([page({ minutes: 100 }), page({ cardKinds: ["minutes"], minutes: 100 })]).minutes)
      .toEqual({ value: 100, confidence: "high" });
    expect(mergeReadPages([page({ minutes: 100 }), page({ cardKinds: ["minutes"], minutes: 101 })]).minutes).toBeNull();
  });

  it("keeps the genre from the top_genre card when values agree after collapsing spaces", () => {
    const draft = mergeReadPages([
      page({ topGenre: "Kumsal  Pop" }),
      page({ cardKinds: ["top_genre"], topGenre: "Kumsal Pop" }),
    ]);
    expect(draft.topGenre).toEqual({ value: "Kumsal Pop", confidence: "high" });
    expect(mergeReadPages([page({ topGenre: "Kumsal Pop" }), page({ topGenre: "Kumsal Rock" })]).topGenre).toBeNull();
  });

  it("takes the year from the highest-priority page that has one", () => {
    expect(mergeReadPages([page({ cardKinds: ["top_artists"], year: 2025 }), page({ year: 2026 })]).year).toBe(2026);
    expect(mergeReadPages([page({ cardKinds: ["top_artists"], year: 2025 })]).year).toBe(2025);
  });

  it("lists non-Wrapped and empty pages as unreadable while keeping indices aligned", () => {
    const draft = mergeReadPages([
      EMPTY_READ_PAGE,
      page({ topArtists: ["Kestane Ritim"] }),
      page({ cardKinds: ["top_genre"] }),
    ]);
    expect(draft.unreadableImages).toEqual([0, 2]);
    expect(draft.recognizedCards).toEqual(["summary", "top_genre"]);
  });

  it("recognizes nothing when no image is Wrapped", () => {
    const draft = mergeReadPages([EMPTY_READ_PAGE, EMPTY_READ_PAGE]);
    expect(draft.recognizedCards).toEqual([]);
    expect(draft.unreadableImages).toEqual([0, 1]);
    expect(draft.topArtists).toEqual([]);
  });

  it("makes slots unread when two merged slots end up with the same key", () => {
    const draft = mergeReadPages([
      page({ topArtists: ["Kestane Ritim", ""] }),
      page({ topArtists: ["", "kestane ritim"] }),
    ]);
    expect(draft.topArtists.map((item) => item.value)).toEqual(["", ""]);
  });

  it("keeps the same title by two different artists as two tracks", () => {
    const draft = mergeReadPages([
      page({ topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı" }, { title: "Gece Feneri", artist: "Mor Fener" }] }),
    ]);
    expect(draft.topTracks.map(({ title, artist }) => ({ title, artist }))).toEqual([
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı" },
      { title: "Gece Feneri", artist: "Mor Fener" },
    ]);
  });
});
