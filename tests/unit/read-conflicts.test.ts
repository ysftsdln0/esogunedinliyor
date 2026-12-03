import { describe, expect, it } from "vitest";
import { locativeSuffix } from "@/lib/format";
import {
  ARTISTS_CONFLICT_ERROR,
  ARTISTS_UNREAD_ERROR,
  MINUTES_UNREAD_ERROR,
  minutesConflictMessage,
  readSections,
  requiredUnreadMessages,
} from "@/lib/upload-form";
import { detectReadConflicts, mergeReadPages } from "@/lib/wrapped-read/merge";
import { EMPTY_READ_PAGE, NO_READ_CONFLICTS, type ReadPage } from "@/lib/wrapped-read/types";

function page(overrides: Partial<ReadPage>): ReadPage {
  return { ...EMPTY_READ_PAGE, isWrapped: true, cardKinds: ["summary"], ...overrides };
}

describe("detectReadConflicts", () => {
  it("lists every image that read minutes, with its #N number, when the values differ", () => {
    const pages = [
      page({ cardKinds: ["top_artists"], topArtists: ["Kuzey Rüzgarı"] }),
      page({ minutes: 12_345 }),
      page({ minutes: 12_345 }),
      page({ cardKinds: ["minutes"], minutes: 12_346 }),
    ];
    // Merge önce dakika kartını öne alır; çelişki listesi görsel sırasıyla kalır.
    expect(mergeReadPages(pages).minutes).toBeNull();
    expect(detectReadConflicts(pages, [1, 2, 4, 5]).minutes).toEqual([
      { image: 2, value: 12_345 },
      { image: 4, value: 12_345 },
      { image: 5, value: 12_346 },
    ]);
  });

  it("numbers images by position when no numbers are given", () => {
    expect(detectReadConflicts([page({ minutes: 1 }), page({ minutes: 2 })]).minutes).toEqual([
      { image: 1, value: 1 },
      { image: 2, value: 2 },
    ]);
  });

  it("reports no minutes conflict when the reads agree, when one image read minutes, or a non-Wrapped page differs", () => {
    expect(detectReadConflicts([page({ minutes: 7 }), page({ minutes: 7 })]).minutes).toEqual([]);
    expect(detectReadConflicts([page({ minutes: 7 }), page({})]).minutes).toEqual([]);
    expect(detectReadConflicts([page({ minutes: 7 }), { ...page({ minutes: 8 }), isWrapped: false }]).minutes).toEqual([]);
  });

  it("flags artists as read when any Wrapped page read a name, even if the merge blanked them", () => {
    // Farklı yıllardan kartlar: her sıra çelişir, bölüm okunmamış sayılır.
    const pages = [
      page({ cardKinds: ["top_artists"], topArtists: ["Kuzey Rüzgarı", "Mavi İstasyon"] }),
      page({ cardKinds: ["top_artists"], topArtists: ["Gölge Atölyesi", "Lacivert Kumsal"] }),
    ];
    expect(readSections(mergeReadPages(pages)).artists).toBe(false);
    expect(detectReadConflicts(pages).artistsRead).toBe(true);
  });

  it("does not flag artists from blank slots or non-Wrapped pages", () => {
    expect(detectReadConflicts([page({ topArtists: ["", "  "] })]).artistsRead).toBe(false);
    expect(detectReadConflicts([{ ...page({ topArtists: ["Kuzey Rüzgarı"] }), isWrapped: false }]).artistsRead).toBe(false);
  });

  it("leaves the merge result unchanged", () => {
    const pages = [page({ minutes: 1, topArtists: ["A"] }), page({ minutes: 2, topArtists: ["B"] })];
    const before = mergeReadPages(pages);
    detectReadConflicts(pages);
    expect(mergeReadPages(pages)).toEqual(before);
  });
});

describe("conflict messages", () => {
  it("formats the minutes disagreement like the review step formats minutes", () => {
    expect(minutesConflictMessage([{ image: 2, value: 12_345 }, { image: 4, value: 12_346 }])).toBe(
      "Görsellerde farklı dakika okundu: #2’de 12.345, #4’te 12.346. Yanlış olan görseli “Görselleri değiştir” ile çıkarıp yeniden okut.",
    );
  });

  it("swaps the required-section messages only when the images disagree", () => {
    const unread = { artists: false, tracks: false, minutes: false, genre: false };
    expect(requiredUnreadMessages(unread)).toEqual([ARTISTS_UNREAD_ERROR, MINUTES_UNREAD_ERROR]);
    expect(requiredUnreadMessages(unread, NO_READ_CONFLICTS)).toEqual([ARTISTS_UNREAD_ERROR, MINUTES_UNREAD_ERROR]);
    expect(
      requiredUnreadMessages(unread, { minutes: [{ image: 1, value: 10 }, { image: 3, value: 11 }], artistsRead: true }),
    ).toEqual([
      ARTISTS_CONFLICT_ERROR,
      "Görsellerde farklı dakika okundu: #1’de 10, #3’te 11. Yanlış olan görseli “Görselleri değiştir” ile çıkarıp yeniden okut.",
    ]);
    // Okunan bölüm engellemez; çelişki bilgisi olsa da mesaj yok.
    expect(
      requiredUnreadMessages(
        { artists: true, tracks: false, minutes: true, genre: false },
        { minutes: [{ image: 1, value: 10 }, { image: 3, value: 11 }], artistsRead: true },
      ),
    ).toEqual([]);
  });
});

describe("locativeSuffix", () => {
  it.each([
    [0, "’da"], [1, "’de"], [2, "’de"], [3, "’te"], [4, "’te"], [5, "’te"], [6, "’da"], [7, "’de"], [8, "’de"], [9, "’da"],
    [10, "’da"], [20, "’de"], [30, "’da"], [40, "’ta"], [50, "’de"], [60, "’ta"], [70, "’te"], [80, "’de"], [90, "’da"],
    [12, "’de"], [45, "’te"], [100, "’de"], [1000, "’de"], [1_000_000, "’da"],
  ])("%i → %s", (value, suffix) => {
    expect(locativeSuffix(value)).toBe(suffix);
  });
});
