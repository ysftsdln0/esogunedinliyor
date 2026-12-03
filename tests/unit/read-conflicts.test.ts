import { describe, expect, it } from "vitest";
import { locativeSuffix } from "@/lib/format";
import {
  ARTISTS_CONFLICT_ERROR,
  ARTISTS_UNREAD_ERROR,
  GENRE_CONFLICT_NOTE,
  GENRE_UNREAD_NOTE,
  MINUTES_UNREAD_ERROR,
  TRACKS_CONFLICT_NOTE,
  TRACKS_UNREAD_NOTE,
  genreUnreadNote,
  minutesConflictMessage,
  readSections,
  requiredUnreadMessages,
  requiredUnreadReasons,
  tracksUnreadNote,
} from "@/lib/upload-form";
import { detectReadConflicts, mergeReadPages } from "@/lib/wrapped-read/merge";
import { EMPTY_READ_PAGE, NO_READ_CONFLICTS, type ReadPage } from "@/lib/wrapped-read/types";

function page(overrides: Partial<ReadPage>): ReadPage {
  return { ...EMPTY_READ_PAGE, isWrapped: true, cardKinds: ["summary"], ...overrides };
}

describe("detectReadConflicts", () => {
  it("covers one artist name read in two slots across images", () => {
    // Tek görseldeki tekrarı sunucu temizlemesi zaten boşaltır; tekrar yalnız birleşimde doğar.
    const pages = [
      page({ cardKinds: ["top_artists"], topArtists: ["Kuzey Rüzgarı"] }),
      page({ cardKinds: ["top_artists"], topArtists: ["", "kuzey rüzgarı"] }),
    ];
    const draft = mergeReadPages(pages);
    expect(readSections(draft).artists).toBe(false);
    const conflicts = detectReadConflicts(pages);
    expect(conflicts.artistsRead).toBe(true);
    // Hiçbir sırada çelişen ad yok: "listeler birbirini tutmuyor" yetmez, tekrar da söylenir.
    expect(requiredUnreadMessages(readSections(draft), conflicts)[0]).toBe(
      "Görsellerdeki sanatçı listeleri birbirini tutmuyor ya da aynı ad iki sırada okundu. Hepsinin aynı Wrapped’e ait olduğundan emin ol; yanlış görseli “Görselleri değiştir” ile çıkarıp yeniden okut.",
    );
  });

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

  it("flags tracks as read when any Wrapped page read a title or track artist, even if the merge blanked them", () => {
    // Farklı Wrapped'lerden şarkı listeleri: her sıra çelişir, bölüm okunmamış sayılır.
    const pages = [
      page({ cardKinds: ["top_tracks"], topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı" }] }),
      page({ cardKinds: ["top_tracks"], topTracks: [{ title: "Sahil Yolu", artist: "Mavi İstasyon" }] }),
    ];
    expect(readSections(mergeReadPages(pages)).tracks).toBe(false);
    expect(detectReadConflicts(pages).tracksRead).toBe(true);
    // Yalnız şarkı sanatçısı okunsa da okunmuş sayılır.
    expect(detectReadConflicts([page({ topTracks: [{ title: "", artist: "Kuzey Rüzgarı" }] })]).tracksRead).toBe(true);
  });

  it("does not flag tracks from blank slots or non-Wrapped pages", () => {
    expect(detectReadConflicts([page({ topTracks: [{ title: " ", artist: null }, { title: "", artist: "" }] })]).tracksRead).toBe(false);
    expect(
      detectReadConflicts([{ ...page({ topTracks: [{ title: "Gece Feneri", artist: "Kuzey Rüzgarı" }] }), isWrapped: false }]).tracksRead,
    ).toBe(false);
  });

  it("flags the genre as read when any Wrapped page read one, even if the merge blanked it", () => {
    const pages = [page({ cardKinds: ["top_genre"], topGenre: "Anadolu Rock" }), page({ topGenre: "Caz" })];
    expect(readSections(mergeReadPages(pages)).genre).toBe(false);
    expect(detectReadConflicts(pages).genreRead).toBe(true);
  });

  it("does not flag the genre from blank values or non-Wrapped pages", () => {
    expect(detectReadConflicts([page({ topGenre: "  " }), page({ topGenre: null })]).genreRead).toBe(false);
    expect(detectReadConflicts([{ ...page({ topGenre: "Caz" }), isWrapped: false }]).genreRead).toBe(false);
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
      requiredUnreadMessages(unread, { minutes: [{ image: 1, value: 10 }, { image: 3, value: 11 }], artistsRead: true, tracksRead: false, genreRead: false }),
    ).toEqual([
      ARTISTS_CONFLICT_ERROR,
      "Görsellerde farklı dakika okundu: #1’de 10, #3’te 11. Yanlış olan görseli “Görselleri değiştir” ile çıkarıp yeniden okut.",
    ]);
    // Okunan bölüm engellemez; çelişki bilgisi olsa da mesaj yok.
    expect(
      requiredUnreadMessages(
        { artists: true, tracks: false, minutes: true, genre: false },
        { minutes: [{ image: 1, value: 10 }, { image: 3, value: 11 }], artistsRead: true, tracksRead: false, genreRead: false },
      ),
    ).toEqual([]);
  });
});

describe("optional section notes", () => {
  const conflicts = { minutes: [], artistsRead: false, tracksRead: true, genreRead: true };

  it("say the images disagree when an image read tracks or genre but the merge discarded it", () => {
    expect(tracksUnreadNote(conflicts)).toBe(TRACKS_CONFLICT_NOTE);
    expect(TRACKS_CONFLICT_NOTE).toContain("birbirini tutmuyor ya da aynı şarkı iki sırada okundu");
    expect(genreUnreadNote(conflicts)).toBe(GENRE_CONFLICT_NOTE);
    for (const note of [TRACKS_CONFLICT_NOTE, GENRE_CONFLICT_NOTE]) {
      expect(note).toContain("yanlış");
      expect(note).toContain("çıkarıp yeniden okut");
      // İsteğe bağlı bölüm engellemez; not bunu da söyler.
      expect(note).toMatch(/şarkısız da gönderebilirsin|türsüz de gönderebilirsin/);
    }
  });

  it("keep the unread notes when no image read the section", () => {
    expect(tracksUnreadNote()).toBe(TRACKS_UNREAD_NOTE);
    expect(genreUnreadNote(NO_READ_CONFLICTS)).toBe(GENRE_UNREAD_NOTE);
    expect(tracksUnreadNote({ ...conflicts, tracksRead: false })).toBe(TRACKS_UNREAD_NOTE);
    expect(genreUnreadNote({ ...conflicts, genreRead: false })).toBe(GENRE_UNREAD_NOTE);
  });
});

describe("requiredUnreadReasons", () => {
  const unread = { artists: false, tracks: false, minutes: false, genre: false };

  it("gives one short reason per blocking section, in the same order as the long messages", () => {
    expect(requiredUnreadReasons(unread)).toEqual(["Sanatçılar okunamadı", "Dakika okunamadı"]);
    expect(
      requiredUnreadReasons(unread, {
        minutes: [{ image: 1, value: 10 }, { image: 3, value: 11 }],
        artistsRead: true,
        tracksRead: false,
        genreRead: false,
      }),
    ).toEqual(["Sanatçı listeleri birbirini tutmuyor ya da aynı ad iki sırada okundu", "Dakika görsellerde farklı okundu"]);
    expect(requiredUnreadReasons({ ...unread, artists: true })).toEqual(["Dakika okunamadı"]);
    expect(requiredUnreadReasons({ artists: true, tracks: false, minutes: true, genre: false })).toEqual([]);
  });

  it("blocks exactly when the long messages block", () => {
    for (const artists of [true, false]) {
      for (const minutes of [true, false]) {
        const sections = { artists, tracks: false, minutes, genre: false };
        expect(requiredUnreadReasons(sections)).toHaveLength(requiredUnreadMessages(sections).length);
      }
    }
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
