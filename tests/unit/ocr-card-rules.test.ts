import { describe, expect, it } from "vitest";
import { foldForMatch } from "@/lib/ocr";
import {
  canonicalTruncation,
  genrePlausibility,
  isChromeText,
  isNegativeCardPage,
  namePlausibility,
  touchesSideEdge,
} from "@/lib/ocr/card-rules";

const fold = (lines: readonly string[]) => lines.map(foldForMatch);

describe("negative cards", () => {
  it.each([
    ["English albums", ["My Top Albums", "1 Morning Glory", "2 Dopamine"]],
    ["Turkish albums", ["En Çok Dinlediğim Albümler", "1 Kırık Pusula"]],
    ["podcasts", ["Top Podcasts", "1 Gece Sohbetleri"]],
    ["Spotify for Artists footer", ["Dinleyicilerimle bir yıl", "Spotify for Artists"]],
    ["Spotify for Artists stats", ["13,3 Mn", "Dinleyici", "304 Mn", "Saat", "180", "Ülke"]],
    ["listening age", ["Ne güzel yaş almışsın", "Dinleme yaşın 27"]],
    ["sound status", ["Sound durumu", "Melankolik"]],
    ["listening place", ["Dinleme yeri", "Kadıköy"]],
    ["English listening age", ["Your listening age", "27"]],
  ])("%s yield nothing", (_name, lines) => {
    expect(isNegativeCardPage(fold(lines))).toBe(true);
  });

  it("does not flag data cards", () => {
    expect(isNegativeCardPage(fold(["My Top Artists", "1 Oasis", "2 Blur"]))).toBe(false);
    expect(isNegativeCardPage(fold(["Dinlenen Dakika", "27.418"]))).toBe(false);
    // Tek istatistik etiketi yetmez (ör. "Dinleme" kelimesi başka kartta da geçebilir)
    expect(isNegativeCardPage(fold(["Dinleme", "48.275"]))).toBe(false);
  });
});

describe("overlay chrome", () => {
  it.each([
    "Özetine tekrar göz at",
    "Kısa özetin",
    "Diğer hikaye",
    "Tekrar çal",
    "Your Year in Music",
    "Share",
    "Next",
    "Swipe for more...",
    "02:03",
    "5G",
    "Follow",
    "See translation",
    "SPOTIFY.COM/WRAPPED",
  ])("%s is never a value", (text) => {
    expect(isChromeText(foldForMatch(text))).toBe(true);
  });

  it("does not treat names as chrome", () => {
    for (const text of ["Next Level Sound", "Share The Love", "Kervansaray", "Selvi Boylum"]) {
      expect(isChromeText(foldForMatch(text))).toBe(false);
    }
  });

  it("drops lines touching the left or right image edge (neighbour card)", () => {
    expect(touchesSideEdge({ x0: 0, y0: 10, x1: 30, y1: 40 }, 925)).toBe(true);
    expect(touchesSideEdge({ x0: 887, y0: 10, x1: 925, y1: 40 }, 925)).toBe(true);
    expect(touchesSideEdge({ x0: 120, y0: 10, x1: 400, y1: 40 }, 925)).toBe(false);
    expect(touchesSideEdge({ x0: 0, y0: 10, x1: 30, y1: 40 }, undefined)).toBe(false);
  });
});

describe("plausibility gate (lowers or empties, never rewrites)", () => {
  const genre = (text: string) => genrePlausibility(text, foldForMatch(text));
  const name = (text: string) => namePlausibility(text, foldForMatch(text));

  it("genre: at least three letters, no single-letter runs, no rank prefix, no UI string", () => {
    expect(genre("Pop Rap")).toBe("ok");
    expect(genre("Alt-Rock")).toBe("ok");
    expect(genre("Anadolu Rock")).toBe("ok");
    expect(genre("Di n I")).toBe("reject");
    expect(genre("Ke")).toBe("reject");
    expect(genre("1 Britpop")).toBe("reject");
    expect(genre("Share")).toBe("reject");
  });

  it("names: mostly single-letter tokens, punctuation, or UI strings are rejected", () => {
    expect(name("Lil Zey")).toBe("ok");
    expect(name("M")).toBe("ok");
    expect(name("VOLT!")).toBe("ok");
    expect(name("No.1, Big Left")).toBe("ok");
    expect(name("a b c")).toBe("reject");
    expect(name("“ ,")).toBe("reject");
    expect(name("...!")).toBe("reject");
    expect(name("Swipe for more...")).toBe("reject");
  });

  it("names: a rank-like or lone symbol token after the first word is low; a trailing bare digit is not", () => {
    for (const value of ["KUZEY 2HAYALE", "KUZEY 3EF", "KUZEY (3) EF", "KUZEY 3: EF", "KUZEY • EF", "KUZEY ♪ EF", "KUZEY (3)", "KUZEY 2HAYALE DALDIM"]) {
      expect(name(value), value).toBe("low");
    }
    // Bilinen bedel: ilk konumda olmayan "2Pac", "4x4", "1st", "3D" düşük güvenli
    for (const value of ["Ekip 2Pac", "Yol 4x4", "Gece 1st", "Film 3D"]) expect(name(value), value).toBe("low");
    expect(name("Maroon 5")).toBe("ok");
    expect(name("2Pac")).toBe("ok");
    expect(name("Lale 21 Kuzey")).toBe("ok");
    expect(name("Lale 7 Kuzey")).toBe("ok");
  });

  it("names: a rank digit followed by , ; ' ’ \" / is rank-like too, between words and at the end", () => {
    for (const sep of [",", ";", "'", "’", '"', "/"]) {
      expect(name(`KUZEY 3${sep} VADI`), `interior ${sep}`).toBe("low");
      expect(name(`KUZEY 3${sep}`), `trailing ${sep}`).toBe("low");
      expect(name(`KUZEY 3${sep}Ef`), `glued ${sep}`).toBe("low");
    }
    expect(name("Lale No.3")).toBe("ok");
  });
});

describe("truncation canon", () => {
  it("normalises a trailing ellipsis to three dots and marks the value truncated", () => {
    expect(canonicalTruncation("Gölgenle Barış…")).toEqual({ text: "Gölgenle Barış...", truncated: true });
    expect(canonicalTruncation("The Winner Takes It...")).toEqual({
      text: "The Winner Takes It...",
      truncated: true,
    });
    expect(canonicalTruncation("GECE GÜNDÜZ")).toEqual({ text: "GECE GÜNDÜZ", truncated: false });
  });

  it("rewrites nothing but a final U+2026: whitespace and other dots stay as read", () => {
    expect(canonicalTruncation("Gölgenle Barış …")).toEqual({ text: "Gölgenle Barış ...", truncated: true });
    expect(canonicalTruncation("Uzak Yol ...")).toEqual({ text: "Uzak Yol ...", truncated: true });
    expect(canonicalTruncation("Uzak Yol..…")).toEqual({ text: "Uzak Yol.....", truncated: true });
    expect(canonicalTruncation("Uzak Yol….")).toEqual({ text: "Uzak Yol….", truncated: true });
    expect(canonicalTruncation("No.1")).toEqual({ text: "No.1", truncated: false });
    expect(canonicalTruncation("Bekle..")).toEqual({ text: "Bekle..", truncated: false });
  });
});
