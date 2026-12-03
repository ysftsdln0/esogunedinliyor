import { describe, expect, it } from "vitest";
import { MAX_GENRE_LENGTH, MAX_MINUTES, MAX_NAME_LENGTH } from "@/lib/upload-contract";
import type { GeminiWrappedRead } from "@/server/gemini";
import {
  cleanText, looksTruncated, sanitizeName, sanitizeWrappedRead, stripRankPrefix,
} from "@/server/wrapped-read-sanitize";

function raw(overrides: Partial<GeminiWrappedRead> = {}): GeminiWrappedRead {
  return {
    isWrapped: true,
    cardKinds: ["summary"],
    year: 2026,
    topArtists: [
      { rank: 1, name: "Kestane Ritim", legible: true },
      { rank: 2, name: "Lacivert Kumsal", legible: true },
    ],
    topTracks: [
      { rank: 1, title: "Pusula Yolu", titleLegible: true, artist: null, artistLegible: false },
    ],
    minutes: { value: 41_234, legible: true },
    topGenre: { value: "Kumsal Pop", legible: true },
    ...overrides,
  };
}

describe("cleanText", () => {
  it("normalizes to NFC, removes control and zero-width characters and collapses spaces", () => {
    const decomposed = "Gül​  Kuyu\u0000su‮";
    expect(cleanText(decomposed)).toBe("Gül Kuyu su");
    expect(cleanText("  Ayva\t\nÇiçeği ﻿")).toBe("Ayva Çiçeği");
  });
});

describe("stripRankPrefix", () => {
  it.each([
    ["1. Kestane Ritim", 1, "Kestane Ritim"],
    ["2) Kestane Ritim", 2, "Kestane Ritim"],
    ["#3 Kestane Ritim", 3, "Kestane Ritim"],
  ])("strips a prefix matching the slot rank (%s)", (value, rank, expected) => {
    expect(stripRankPrefix(value, rank)).toBe(expected);
  });

  it("keeps a prefix that does not match the slot rank", () => {
    expect(stripRankPrefix("2. Kestane Ritim", 1)).toBe("2. Kestane Ritim");
  });

  it("never strips a bare leading number (names that start with a digit survive)", () => {
    expect(stripRankPrefix("5 Kestane Ritim", 5)).toBe("5 Kestane Ritim");
    expect(stripRankPrefix("4x4 Lacivert", 4)).toBe("4x4 Lacivert");
    expect(stripRankPrefix("3.Kestane", 3)).toBe("3.Kestane");
  });
});

describe("sanitizeName", () => {
  it("turns illegible, empty, truncated, overlong or keyless values into unread slots", () => {
    expect(sanitizeName("Kestane Ritim", false, 1)).toBe("");
    expect(sanitizeName("   ", true, 1)).toBe("");
    expect(sanitizeName(null, true, 1)).toBe("");
    expect(sanitizeName("Kestane Rit…", true, 1)).toBe("");
    expect(sanitizeName("Kestane Rit...", true, 1)).toBe("");
    expect(sanitizeName("a".repeat(MAX_NAME_LENGTH + 1), true, 1)).toBe("");
    expect(sanitizeName("!!! ???", true, 1)).toBe("");
    expect(sanitizeName("a".repeat(MAX_NAME_LENGTH), true, 1)).toBe("a".repeat(MAX_NAME_LENGTH));
  });

  it("measures length in UTF-16 units like the submit schema, so emoji-heavy names over the limit stay unread", () => {
    // 70 emoji = 70 kod noktası (sınırın altında) ama 140 UTF-16 birimi (sınırın üstünde).
    const emoji = "🎧".repeat(70);
    expect([...emoji].length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
    expect(emoji.length).toBeGreaterThan(MAX_NAME_LENGTH);
    expect(sanitizeName(`Kaval ${emoji}`, true, 1)).toBe("");
    const genre = `Pop ${"🎶".repeat(30)}`;
    expect([...genre].length).toBeLessThanOrEqual(MAX_GENRE_LENGTH);
    expect(sanitizeWrappedRead(raw({ topGenre: { value: genre, legible: true } })).topGenre).toBeNull();
  });

  it("keeps exact spelling, case and Turkish letters", () => {
    expect(sanitizeName("SARI LİMAN ışığı", true, 1)).toBe("SARI LİMAN ışığı");
  });

  it("does not treat an inner ellipsis as truncation", () => {
    expect(looksTruncated("Ayva… Çiçeği")).toBe(false);
    expect(sanitizeName("Ayva… Çiçeği", true, 2)).toBe("Ayva… Çiçeği");
  });
});

describe("sanitizeWrappedRead", () => {
  it("maps a legible summary read into a ReadPage", () => {
    expect(sanitizeWrappedRead(raw())).toEqual({
      isWrapped: true,
      cardKinds: ["summary"],
      year: 2026,
      topArtists: ["Kestane Ritim", "Lacivert Kumsal"],
      topTracks: [{ title: "Pusula Yolu", artist: null }],
      minutes: 41_234,
      topGenre: "Kumsal Pop",
    });
  });

  it("returns an empty page for non-Wrapped images and cards that yield nothing", () => {
    const empty = { isWrapped: false, cardKinds: [], year: null, topArtists: [], topTracks: [], minutes: null, topGenre: null };
    expect(sanitizeWrappedRead(raw({ isWrapped: false }))).toEqual(empty);
    expect(sanitizeWrappedRead(raw({ cardKinds: ["other"] }))).toEqual(empty);
  });

  it("drops the other card kind and deduplicates the rest", () => {
    expect(sanitizeWrappedRead(raw({ cardKinds: ["top_artists", "other", "top_artists"] })).cardKinds).toEqual(["top_artists"]);
  });

  it("keeps rank order, leaves gaps for missing ranks and drops ranks outside 1–5", () => {
    const page = sanitizeWrappedRead(raw({
      topArtists: [
        { rank: 3, name: "Üçüncü Grup", legible: true },
        { rank: 1, name: "Birinci Grup", legible: true },
        { rank: 6, name: "Altıncı Grup", legible: true },
        { rank: 0, name: "Sıfırıncı Grup", legible: true },
      ],
    }));
    expect(page.topArtists).toEqual(["Birinci Grup", "", "Üçüncü Grup"]);
  });

  it("makes a duplicated rank unread", () => {
    const page = sanitizeWrappedRead(raw({
      topArtists: [
        { rank: 1, name: "Birinci Grup", legible: true },
        { rank: 2, name: "İkinci Grup", legible: true },
        { rank: 2, name: "Başka Grup", legible: true },
      ],
    }));
    expect(page.topArtists).toEqual(["Birinci Grup", ""]);
  });

  it("makes both slots unread when two artists share a normalized key", () => {
    const page = sanitizeWrappedRead(raw({
      topArtists: [
        { rank: 1, name: "Kestane Ritim", legible: true },
        { rank: 2, name: "Lacivert Kumsal", legible: true },
        { rank: 3, name: "KESTANE RİTİM", legible: true },
      ],
    }));
    expect(page.topArtists).toEqual(["", "Lacivert Kumsal", ""]);
  });

  it("makes both tracks unread when title and artist keys repeat", () => {
    const track = (rank: number, title: string, artist: string | null) => ({
      rank, title, titleLegible: true, artist, artistLegible: artist !== null,
    });
    const page = sanitizeWrappedRead(raw({
      cardKinds: ["top_tracks"],
      topTracks: [
        track(1, "Pusula Yolu", "Kestane Ritim"),
        track(2, "Pusula Yolu", "Lacivert Kumsal"),
        track(3, "pusula yolu", "kestane ritim"),
      ],
    }));
    expect(page.topTracks).toEqual([
      { title: "", artist: null },
      { title: "Pusula Yolu", artist: "Lacivert Kumsal" },
      { title: "", artist: null },
    ]);
  });

  it("keeps a legible title when only the track artist is illegible", () => {
    const page = sanitizeWrappedRead(raw({
      cardKinds: ["top_tracks"],
      topTracks: [{ rank: 1, title: "Pusula Yolu", titleLegible: true, artist: "Kestane Ri…", artistLegible: true }],
    }));
    expect(page.topTracks).toEqual([{ title: "Pusula Yolu", artist: null }]);
  });

  it("strips a matching rank prefix from list values", () => {
    const page = sanitizeWrappedRead(raw({ topArtists: [{ rank: 1, name: "1. Kestane Ritim", legible: true }] }));
    expect(page.topArtists).toEqual(["Kestane Ritim"]);
  });

  it("nulls illegible or out-of-range minutes and years", () => {
    expect(sanitizeWrappedRead(raw({ minutes: { value: 41_234, legible: false } })).minutes).toBeNull();
    expect(sanitizeWrappedRead(raw({ minutes: { value: MAX_MINUTES + 1, legible: true } })).minutes).toBeNull();
    expect(sanitizeWrappedRead(raw({ minutes: { value: -1, legible: true } })).minutes).toBeNull();
    expect(sanitizeWrappedRead(raw({ minutes: { value: 0, legible: true } })).minutes).toBe(0);
    expect(sanitizeWrappedRead(raw({ year: 1999 })).year).toBeNull();
    expect(sanitizeWrappedRead(raw({ year: 2101 })).year).toBeNull();
  });

  it("nulls illegible, truncated or overlong genres", () => {
    expect(sanitizeWrappedRead(raw({ topGenre: { value: "Kumsal Pop", legible: false } })).topGenre).toBeNull();
    expect(sanitizeWrappedRead(raw({ topGenre: { value: "Kumsal P...", legible: true } })).topGenre).toBeNull();
    expect(sanitizeWrappedRead(raw({ topGenre: { value: "a".repeat(MAX_GENRE_LENGTH + 1), legible: true } })).topGenre).toBeNull();
    expect(sanitizeWrappedRead(raw({ topGenre: { value: "  Kumsal   Pop ", legible: true } })).topGenre).toBe("Kumsal Pop");
  });
});
