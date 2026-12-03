import { describe, expect, it } from "vitest";
import { hasAnyReadValue } from "@/lib/upload-form";
import { mergeReadPages } from "@/lib/wrapped-read/merge";
import { EMPTY_READ_PAGE, type ReadPage } from "@/lib/wrapped-read/types";

function page(overrides: Partial<ReadPage>): ReadPage {
  return { ...EMPTY_READ_PAGE, isWrapped: true, cardKinds: ["summary"], ...overrides };
}

/** Kart tanındı ama hiçbir değer okunamadı (ör. bulanık ekran görüntüsü). */
const BLURRED = page({ cardKinds: ["summary"], year: 2026, topArtists: ["", ""], topTracks: [{ title: "", artist: null }] });

describe("nothing_read gate (hasAnyReadValue)", () => {
  it("is false when a Wrapped card is recognised but no value was read", () => {
    const draft = mergeReadPages([BLURRED]);
    expect(draft.recognizedCards).toEqual(["summary"]);
    expect(hasAnyReadValue(draft)).toBe(false);
  });

  it("is false when nothing is a Wrapped card and for a missing draft", () => {
    expect(hasAnyReadValue(mergeReadPages([EMPTY_READ_PAGE]))).toBe(false);
    expect(hasAnyReadValue(null)).toBe(false);
  });

  it("is false when every read value was discarded as conflicting", () => {
    const draft = mergeReadPages([page({ minutes: 12_345 }), page({ minutes: 12_346 })]);
    expect(hasAnyReadValue(draft)).toBe(false);
  });

  it.each([
    ["an artist", page({ topArtists: ["", "Mavi İstasyon"] })],
    ["a track title", page({ topTracks: [{ title: "Gece Feneri", artist: null }] })],
    ["a track artist", page({ topTracks: [{ title: "", artist: "Gölge" }] })],
    ["minutes", page({ minutes: 0 })],
    ["a genre", page({ topGenre: "Kumsal Pop" })],
  ])("is true when %s was read", (_label, read) => {
    expect(hasAnyReadValue(mergeReadPages([BLURRED, read]))).toBe(true);
  });
});
