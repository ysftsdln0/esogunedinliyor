import { describe, expect, it } from "vitest";
import {
  HIGH_CONFIDENCE_THRESHOLD,
  parseMinutesToken,
  parseWrappedOcr,
  type OcrLine,
  type OcrPage,
} from "@/lib/ocr";

function line(
  text: string,
  y: number,
  options: { x0?: number; x1?: number; height?: number; confidence?: number } = {},
): OcrLine {
  const x0 = options.x0 ?? 60;
  const x1 = options.x1 ?? x0 + Math.max(120, text.length * 16);
  const height = options.height ?? 32;
  return {
    text,
    confidence: options.confidence ?? 92,
    bbox: { x0, y0: y, x1, y1: y + height },
  };
}

describe("parseMinutesToken", () => {
  it("parses comma, dot, space, NBSP, and plain digit formats", () => {
    expect(parseMinutesToken("12,345")).toEqual({ value: 12345, noisyDigits: false });
    expect(parseMinutesToken("12.345")).toEqual({ value: 12345, noisyDigits: false });
    expect(parseMinutesToken("12 345")).toEqual({ value: 12345, noisyDigits: false });
    expect(parseMinutesToken("12\u00A0345")).toEqual({ value: 12345, noisyDigits: false });
    expect(parseMinutesToken("123,456")).toEqual({ value: 123456, noisyDigits: false });
    expect(parseMinutesToken("45678")).toEqual({ value: 45678, noisyDigits: false });
    expect(parseMinutesToken("850")).toEqual({ value: 850, noisyDigits: false });
  });

  it("recovers OCR l/I/O digit confusion and marks noisyDigits=true", () => {
    expect(parseMinutesToken("42,l8O")).toEqual({ value: 42180, noisyDigits: true });
    expect(parseMinutesToken("12.O45")).toEqual({ value: 12045, noisyDigits: true });
    expect(parseMinutesToken("l2 345")).toEqual({ value: 12345, noisyDigits: true });
    expect(parseMinutesToken("I8,900")).toEqual({ value: 18900, noisyDigits: true });
  });

  it("rejects decimals, out-of-range values, dates, and pure letters", () => {
    expect(parseMinutesToken("4.5")).toBeNull();
    expect(parseMinutesToken("0.5")).toBeNull();
    expect(parseMinutesToken("525,601")).toBeNull();
    expect(parseMinutesToken("999999")).toBeNull();
    expect(parseMinutesToken("02.12.2026")).toBeNull();
    expect(parseMinutesToken("lO")).toBeNull();
  });
});

describe("parseWrappedOcr", () => {
  it("returns empty draft for empty input", () => {
    expect(parseWrappedOcr([])).toEqual({
      topArtists: [],
      topTracks: [],
      minutes: null,
      topGenre: null,
      year: null,
      recognizedCards: [],
      unreadableImages: [],
    });
  });

  it("parses Turkish dedicated cards with diacritics preserved", () => {
    const artistsPage: OcrPage = {
      lines: [
        line("2026 WRAPPED", 80),
        line("En çok dinlediğin sanatçılar", 150),
        line("1. Kuzey Rüzgarı", 260),
        line("2. Mavi İstasyon", 340),
        line("3. Gölge Atölyesi", 420),
        line("4. Sarı Tramvay", 500),
        line("5. Akşam Vapuru", 580),
        line("SPOTIFY.COM/WRAPPED", 900),
      ],
    };

    const songsPage: OcrPage = {
      lines: [
        line("En çok dinlediğin şarkılar", 150),
        line("1. Gece Feneri", 260),
        line("Kuzey Rüzgarı", 300),
        line("2. Yağmur Şarkısı", 390),
        line("Mavi İstasyon", 430),
        line("3. Çayır Yolu", 520),
        line("Gölge Atölyesi", 560),
        line("4. Kış Güneşi", 650),
        line("Sarı Tramvay", 690),
        line("5. Deniz Kıyısı", 780),
        line("Akşam Vapuru", 820),
      ],
    };

    const minutesPage: OcrPage = {
      lines: [
        line("Dinleme Dakikası", 200),
        line("48.275", 320, { height: 90 }),
        line("Bu yıl 48.275 dakika dinledin", 440),
        line("Bu 33 gün demek", 500),
      ],
    };

    const genrePage: OcrPage = {
      lines: [
        line("En Sevdiğin Tür", 200),
        line("Anadolu Rock", 300),
        line("En çok dinleyen %1 dinleyicileri arasındasın", 420),
      ],
    };

    const draft = parseWrappedOcr([artistsPage, songsPage, minutesPage, genrePage]);

    expect(draft.year).toBe(2026);
    expect(draft.unreadableImages).toEqual([]);
    expect(draft.recognizedCards).toEqual(["top_artists", "top_tracks", "minutes", "top_genre"]);
    expect(draft.topArtists).toEqual([
      { value: "Kuzey Rüzgarı", confidence: "high" },
      { value: "Mavi İstasyon", confidence: "high" },
      { value: "Gölge Atölyesi", confidence: "high" },
      { value: "Sarı Tramvay", confidence: "high" },
      { value: "Akşam Vapuru", confidence: "high" },
    ]);
    expect(draft.topTracks).toEqual([
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
      { title: "Yağmur Şarkısı", artist: "Mavi İstasyon", confidence: "high" },
      { title: "Çayır Yolu", artist: "Gölge Atölyesi", confidence: "high" },
      { title: "Kış Güneşi", artist: "Sarı Tramvay", confidence: "high" },
      { title: "Deniz Kıyısı", artist: "Akşam Vapuru", confidence: "high" },
    ]);
    expect(draft.minutes).toEqual({ value: 48275, confidence: "high" });
    expect(draft.topGenre).toEqual({ value: "Anadolu Rock", confidence: "high" });
  });

  it("handles noisy OCR prefixes, low confidence, and OCR digit confusion", () => {
    const noisyArtists: OcrPage = {
      lines: [
        line("Top Artists", 120),
        line("l. North Harbor", 220, { confidence: 90 }),
        line("2) Paper Lanterns", 300, { confidence: HIGH_CONFIDENCE_THRESHOLD - 5 }),
        line("3 - Silver Compass", 380, { confidence: 88 }),
        line("4: Velvet Signal", 460, { confidence: 85 }),
        line("S. Quiet Meridian", 540, { confidence: 91 }),
      ],
    };

    const noisyMinutes: OcrPage = {
      lines: [
        line("Minutes Listened", 150),
        line("42,l8O", 260, { height: 80, confidence: 89 }),
      ],
    };

    const draft = parseWrappedOcr([noisyArtists, noisyMinutes]);

    expect(draft.topArtists).toEqual([
      { value: "North Harbor", confidence: "low" },
      { value: "Paper Lanterns", confidence: "low" },
      { value: "Silver Compass", confidence: "high" },
      { value: "Velvet Signal", confidence: "high" },
      { value: "Quiet Meridian", confidence: "low" },
    ]);
    expect(draft.minutes).toEqual({ value: 42180, confidence: "low" });
  });

  it("merges rank-only left gutter lines with right-hand names on the same row", () => {
    const gutterPage: OcrPage = {
      lines: [
        line("Your Top Artists", 100),
        line("1", 220, { x0: 40, x1: 70, confidence: 65 }),
        line("Kuzey Rüzgarı", 220, { x0: 130, x1: 420, confidence: 93 }),
        line("2", 300, { x0: 40, x1: 70, confidence: 70 }),
        line("Mavi İstasyon", 300, { x0: 130, x1: 420, confidence: 91 }),
      ],
    };

    const draft = parseWrappedOcr([gutterPage]);
    expect(draft.topArtists).toEqual([
      { value: "Kuzey Rüzgarı", confidence: "high" },
      { value: "Mavi İstasyon", confidence: "high" },
    ]);
  });

  it("parses two-column summary card with separate column bboxes", () => {
    const summaryPage: OcrPage = {
      width: 1080,
      height: 1920,
      lines: [
        line("2025 WRAPPED", 80, { x0: 70, x1: 360 }),
        line("Top Artists", 220, { x0: 70, x1: 310 }),
        line("Top Songs", 220, { x0: 560, x1: 790 }),
        line("1. North Harbor", 310, { x0: 70, x1: 430 }),
        line("1. Midnight Platform", 310, { x0: 560, x1: 980 }),
        line("2. Paper Lanterns", 390, { x0: 70, x1: 440 }),
        line("2. Amber Coastline", 390, { x0: 560, x1: 960 }),
        line("3. Silver Compass", 470, { x0: 70, x1: 440 }),
        line("3. Glass Horizon", 470, { x0: 560, x1: 940 }),
        line("Minutes Listened", 720, { x0: 70, x1: 390 }),
        line("Top Genre", 720, { x0: 560, x1: 780 }),
        line("34 820", 810, { x0: 70, x1: 320, height: 60 }),
        line("Indie Pop", 810, { x0: 560, x1: 860, height: 60 }),
        line("SPOTIFY.COM/WRAPPED", 1700, { x0: 70, x1: 500 }),
      ],
    };

    const draft = parseWrappedOcr([summaryPage]);
    expect(draft.recognizedCards).toEqual(["summary"]);
    expect(draft.year).toBe(2025);
    expect(draft.topArtists.map((a) => a.value)).toEqual([
      "North Harbor",
      "Paper Lanterns",
      "Silver Compass",
    ]);
    expect(draft.topTracks).toEqual([
      { title: "Midnight Platform", artist: null, confidence: "high" },
      { title: "Amber Coastline", artist: null, confidence: "high" },
      { title: "Glass Horizon", artist: null, confidence: "high" },
    ]);
    expect(draft.minutes).toEqual({ value: 34820, confidence: "high" });
    expect(draft.topGenre).toEqual({ value: "Indie Pop", confidence: "high" });
    expect(draft.unreadableImages).toEqual([]);
  });

  it("parses two-column summary card even when Tesseract merges columns onto single lines (no word boxes: never HIGH)", () => {
    const mergedSummary: OcrPage = {
      width: 1080,
      height: 1920,
      lines: [
        line("Top Artists          Top Songs", 200, { x0: 70, x1: 940 }),
        line("1 North Harbor       1 Midnight Platform", 300, { x0: 70, x1: 960 }),
        line("2 Paper Lanterns     2 Amber Coastline", 380, { x0: 70, x1: 950 }),
        line("Minutes Listened     Top Genre", 660, { x0: 70, x1: 920 }),
        line("34,820               Indie Pop", 750, { x0: 70, x1: 910, height: 54 }),
      ],
    };

    const draft = parseWrappedOcr([mergedSummary]);
    expect(draft.recognizedCards).toEqual(["summary"]);
    expect(draft.topArtists.map((a) => a.value)).toEqual(["North Harbor", "Paper Lanterns"]);
    expect(draft.topTracks.map((t) => t.title)).toEqual(["Midnight Platform", "Amber Coastline"]);
    // Satırların kelime kutusu yok: parça kutuları ortadan bölünür, yerleşim belirsizdir (`layoutLow`)
    expect(draft.topArtists.map((a) => a.confidence)).toEqual(["low", "low"]);
    expect(draft.topTracks.map((t) => t.confidence)).toEqual(["low", "low"]);
    expect(draft.minutes).toEqual({ value: 34820, confidence: "low" });
    expect(draft.topGenre).toEqual({ value: "Indie Pop", confidence: "low" });
  });

  it("splits a merged two-column row by its word boxes and keeps it eligible for HIGH", () => {
    // Kelime kutuları (x0, x1) verilen satır; metin kelimeler arasında sütun boşluğuyla birleşir
    const wordLine = (y: number, parts: readonly [string, number, number][], gap = "      ", height = 32): OcrLine => {
      const words = parts.map(([text, x0, x1]) => ({ text, confidence: 92, bbox: { x0, y0: y, x1, y1: y + height } }));
      const half = parts.findIndex(([, x0]) => x0 >= 500);
      const text = `${parts.slice(0, half).map(([t]) => t).join(" ")}${gap}${parts.slice(half).map(([t]) => t).join(" ")}`;
      return { text, confidence: 92, bbox: { x0: parts[0][1], y0: y, x1: parts[parts.length - 1][2], y1: y + height }, words };
    };
    const page: OcrPage = {
      width: 1080,
      height: 1920,
      lines: [
        line("Minutes Listened", 660, { x0: 70, x1: 330 }),
        line("Top Genre", 660, { x0: 560, x1: 720 }),
        wordLine(750, [
          ["34,820", 70, 230],
          ["Indie", 560, 660],
          ["Pop", 672, 740],
        ], "               ", 54),
      ],
    };
    const draft = parseWrappedOcr([page]);
    expect(draft.minutes).toEqual({ value: 34820, confidence: "high" });
    expect(draft.topGenre).toEqual({ value: "Indie Pop", confidence: "high" });
  });

  it("refuses confident minutes when competing bare numbers include larger 2026 and 100", () => {
    const page: OcrPage = {
      lines: [
        line("Minutes Listened", 100),
        line("2026", 160, { height: 54 }),
        line("100", 230, { height: 30 }),
        line("34,820", 280, { height: 28 }),
      ],
    };

    const draft = parseWrappedOcr([page]);
    expect(draft.minutes).toBeNull();
  });

  it("excludes year-like tokens, ranks, and out-of-section numbers from minutes extraction", () => {
    const validWithDistractors: OcrPage = {
      lines: [
        line("Minutes Listened", 100),
        line("2026", 150, { height: 60 }),
        line("Top 100", 220, { height: 28 }),
        line("1. 505", 255, { height: 28 }),
        line("34,820", 290, { height: 44 }),
        line("999", 900, { height: 40 }),
      ],
    };

    expect(parseWrappedOcr([validWithDistractors]).minutes).toEqual({
      value: 34820,
      confidence: "high",
    });

    const onlyYearAndOutOfSection: OcrPage = {
      lines: [
        line("Minutes Listened", 100),
        line("2026", 160, { height: 54 }),
        line("42,180", 950, { height: 48 }),
      ],
    };

    expect(parseWrappedOcr([onlyYearAndOutOfSection]).minutes).toBeNull();
  });

  it("drops unsplit spanning lines in two-column summaries across artists, tracks, minutes, and genre", () => {
    const page: OcrPage = {
      width: 1080,
      height: 1920,
      lines: [
        line("Top Artists", 100, { x0: 70, x1: 280 }),
        line("Top Songs", 100, { x0: 550, x1: 760 }),
        line("1 North Harbor and 1 Midnight Platform", 200, { x0: 70, x1: 950 }),
        line("2. Paper Lanterns — Amber Coastline", 260, { x0: 70, x1: 950 }),
        line("Minutes Listened", 420, { x0: 70, x1: 340 }),
        line("Top Genre", 420, { x0: 550, x1: 760 }),
        line("34,820 minutes across Indie Pop", 500, { x0: 70, x1: 950 }),
        line("Shared listening banner across columns", 560, { x0: 70, x1: 950 }),
      ],
    };

    const draft = parseWrappedOcr([page]);
    expect(draft.topArtists).toEqual([]);
    expect(draft.topTracks).toEqual([]);
    expect(draft.minutes).toBeNull();
    expect(draft.topGenre).toBeNull();

    const genreLeftPage: OcrPage = {
      width: 1080,
      height: 1920,
      lines: [
        line("Top Genre", 100, { x0: 70, x1: 280 }),
        line("Minutes Listened", 100, { x0: 550, x1: 820 }),
        line("Shared listening banner across columns", 200, { x0: 70, x1: 950 }),
      ],
    };

    const genreLeftDraft = parseWrappedOcr([genreLeftPage]);
    expect(genreLeftDraft.topGenre).toBeNull();
    expect(genreLeftDraft.minutes).toBeNull();
  });

  it("does not treat a distant or misaligned caption after the last track as its artist", () => {
    const misalignedCaptionPage: OcrPage = {
      lines: [
        line("Top Songs", 100),
        line("1 Midnight Platform", 200, { x0: 60, height: 32 }),
        line("A playlist for late night listening", 250, { x0: 260, height: 22 }),
      ],
    };

    expect(parseWrappedOcr([misalignedCaptionPage]).topTracks).toEqual([
      { title: "Midnight Platform", artist: null, confidence: "high" },
    ]);

    const distantCaptionPage: OcrPage = {
      lines: [
        line("Top Songs", 100, { x0: 94 }),
        line("1. Gece Feneri", 200, { x0: 94, x1: 430, height: 39 }),
        line("Kuzey Rüzgarı", 272, { x0: 156, x1: 387, height: 34 }),
        line("2. Midnight Platform", 360, { x0: 94, x1: 470, height: 39 }),
        line("Made for your late nights", 470, { x0: 94, x1: 460, height: 34 }),
      ],
    };

    // Listede sanatçısı okunan giriş var: sanatçısız giriş düşmüş bir sanatçı satırı olabilir (X1)
    expect(parseWrappedOcr([distantCaptionPage]).topTracks).toEqual([
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
      { title: "Midnight Platform", artist: null, confidence: "low" },
    ]);
  });

  it("merges mixed-order pages, prefers dedicated track artists over summary, and flags unreadable images", () => {
    const shoppingList: OcrPage = {
      lines: [
        line("Alışveriş Listesi", 120),
        line("1. Süt", 220),
        line("2. Ekmek", 300),
        line("3. Yumurta", 380),
      ],
    };

    const summaryPage: OcrPage = {
      lines: [
        line("Top Artists", 200, { x0: 60, x1: 280 }),
        line("Top Songs", 200, { x0: 540, x1: 760 }),
        line("1. Kuzey Rüzgarı", 290, { x0: 60, x1: 420 }),
        line("1. Gece Feneri", 290, { x0: 540, x1: 920 }),
        line("Minutes Listened", 540, { x0: 60, x1: 360 }),
        line("27,400", 620, { x0: 60, x1: 260, height: 55 }),
      ],
    };

    const dedicatedTracks: OcrPage = {
      lines: [
        line("Top Songs", 140),
        line("1. Gece Feneri", 240),
        line("Kuzey Rüzgarı", 285),
        line("2. Yağmur Şarkısı", 370),
        line("Mavi İstasyon", 415),
      ],
    };

    const emptyPage: OcrPage = { lines: [] };

    const draft = parseWrappedOcr([shoppingList, summaryPage, dedicatedTracks, emptyPage]);

    expect(draft.unreadableImages).toEqual([0, 3]);
    expect(draft.recognizedCards).toEqual(["summary", "top_tracks"]);
    expect(draft.topArtists).toEqual([{ value: "Kuzey Rüzgarı", confidence: "high" }]);
    expect(draft.topTracks).toEqual([
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
      { title: "Yağmur Şarkısı", artist: "Mavi İstasyon", confidence: "high" },
    ]);
    expect(draft.minutes).toEqual({ value: 27400, confidence: "high" });
    expect(draft.topGenre).toBeNull();
  });

  it("never invents missing values and rejects percentages, times, and days as minutes", () => {
    const partialMinutes: OcrPage = {
      lines: [
        line("9:41", 20),
        line("Minutes Listened", 200),
        line("You're a top 0.5% listener", 320),
        line("That's 24 days nonstop", 380),
        line("2026 Wrapped", 440),
      ],
    };

    const draft = parseWrappedOcr([partialMinutes]);
    expect(draft.minutes).toBeNull();
    expect(draft.topArtists).toEqual([]);
    expect(draft.topTracks).toEqual([]);
    expect(draft.topGenre).toBeNull();
    expect(draft.year).toBe(2026);
    expect(draft.unreadableImages).toEqual([0]);
  });

  it("handles missing song artist without fabricating one and supports inline dash separator", () => {
    const tracksPage: OcrPage = {
      lines: [
        line("Top Songs", 120),
        line("1. Gece Feneri - Kuzey Rüzgarı", 220),
        line("2. Yağmur Şarkısı", 310),
        line("3. Çayır Yolu", 400),
        line("Gölge Atölyesi", 445),
      ],
    };

    const draft = parseWrappedOcr([tracksPage]);
    expect(draft.topTracks).toEqual([
      { title: "Gece Feneri", artist: "Kuzey Rüzgarı", confidence: "high" },
      // Sanatçı uydurulmaz; listede sanatçılı giriş olduğundan sanatçısız giriş düşük güvenlidir (X1)
      { title: "Yağmur Şarkısı", artist: null, confidence: "low" },
      { title: "Çayır Yolu", artist: "Gölge Atölyesi", confidence: "high" },
    ]);
  });

  it("prefers the consistent ranked list over decorative rank-like noise above it", () => {
    const page: OcrPage = {
      lines: [
        line("My Top Artists", 140, { x0: 306, x1: 776 }),
        line("3 j", 564, { x0: 508, x1: 869, confidence: 49 }),
        line("3 Noise Card", 600, { x0: 508, x1: 760, confidence: 60 }),
        line("1 Kanye West", 1338, { x0: 371, x1: 726 }),
        line("2 Jefe", 1415, { x0: 460, x1: 632 }),
        line("3 Yung Ouzo", 1493, { x0: 383, x1: 709 }),
        line("4 Drake", 1572, { x0: 439, x1: 653 }),
        line("5 Motive", 1649, { x0: 429, x1: 664 }),
      ],
    };
    const draft = parseWrappedOcr([page]);
    expect(draft.topArtists.map((a) => a.value)).toEqual([
      "Kanye West",
      "Jefe",
      "Yung Ouzo",
      "Drake",
      "Motive",
    ]);
  });

  it("pairs a rank digit centred on a title/artist block with the upper (title) line", () => {
    const page: OcrPage = {
      lines: [
        line("My Top Songs", 394, { x0: 315, x1: 766, height: 46 }),
        line("1", 611, { x0: 81, x1: 93, height: 35 }),
        line("TOPSHOTTA", 591, { x0: 419, x1: 741, height: 28 }),
        line("Yung Ouzo", 638, { x0: 419, x1: 594, height: 33 }),
        line("2", 844, { x0: 82, x1: 105, height: 36 }),
        line("HAYALE DALDIM", 826, { x0: 396, x1: 808, height: 26 }),
        line("XN", 874, { x0: 345, x1: 360, height: 8, confidence: 62 }),
        line("Jefe", 872, { x0: 395, x1: 462, height: 26 }),
      ],
    };
    expect(parseWrappedOcr([page]).topTracks).toEqual([
      { title: "TOPSHOTTA", artist: "Yung Ouzo", confidence: "high" },
      { title: "HAYALE DALDIM", artist: "Jefe", confidence: "high" },
    ]);
  });

  it("infers an unreadable rank digit only inside a confirmed rank column and marks it low", () => {
    const rows = (fourthToken: string): OcrLine[] => [
      line("My Top Songs", 394, { x0: 315, x1: 766, height: 46 }),
      line("1", 611, { x0: 81, x1: 93, height: 35 }),
      line("Alpha", 591, { x0: 419, x1: 741, height: 28 }),
      line("Artist A", 638, { x0: 419, x1: 594, height: 33 }),
      line("2", 844, { x0: 82, x1: 105, height: 36 }),
      line("Beta", 826, { x0: 396, x1: 808, height: 26 }),
      line("Artist B", 872, { x0: 395, x1: 462, height: 26 }),
      line(fourthToken, 1055, { x0: 82, x1: 104, height: 36, confidence: 12 }),
      line("Gamma", 1036, { x0: 372, x1: 520, height: 33 }),
      line("Artist C", 1082, { x0: 373, x1: 850, height: 33 }),
    ];

    const inferred = parseWrappedOcr([{ lines: rows("=") }]);
    expect(inferred.topTracks).toEqual([
      { title: "Alpha", artist: "Artist A", confidence: "high" },
      { title: "Beta", artist: "Artist B", confidence: "high" },
      { title: "Gamma", artist: "Artist C", confidence: "low" },
    ]);

    // Sıra sütunu tek temiz rakamla doğrulanamıyorsa çıkarım yapılmaz
    const single = rows("=").filter((l) => l.text !== "2" && l.text !== "Beta" && l.text !== "Artist B");
    expect(parseWrappedOcr([{ lines: single }]).topTracks.map((t) => t.title)).toEqual(["Alpha"]);

    // Sütundan kaymış parça sıra sayılmaz
    const shifted = rows("=").map((l) => (l.text === "=" ? { ...l, bbox: { ...l.bbox, x0: 230, x1: 250 } } : l));
    expect(parseWrappedOcr([{ lines: shifted }]).topTracks.map((t) => t.title)).toEqual(["Alpha", "Beta"]);
  });

  it("never infers a rank beyond five", () => {
    const lines: OcrLine[] = [line("Top Artists", 100, { x0: 100, x1: 400 })];
    for (let r = 1; r <= 5; r += 1) {
      lines.push(line(String(r), 100 + r * 80, { x0: 60, x1: 80 }));
      lines.push(line(`Artist ${r}x`, 100 + r * 80, { x0: 140, x1: 400 }));
    }
    lines.push(line("9", 580, { x0: 60, x1: 80 }));
    lines.push(line("Extra Name", 580, { x0: 140, x1: 400 }));
    const draft = parseWrappedOcr([{ lines }]);
    expect(draft.topArtists.map((a) => a.value)).toEqual([
      "Artist 1x",
      "Artist 2x",
      "Artist 3x",
      "Artist 4x",
      "Artist 5x",
    ]);
  });

  it("recognises 'My Top Songs' headings with a misread T", () => {
    const page: OcrPage = {
      lines: [line("My Iop songs", 100, { x0: 300, x1: 700 }), line("1. Alpha", 200), line("2. Beta", 280)],
    };
    const draft = parseWrappedOcr([page]);
    expect(draft.recognizedCards).toEqual(["top_tracks"]);
    expect(draft.topTracks.map((t) => t.title)).toEqual(["Alpha", "Beta"]);
  });
});


describe("ranked list ambiguity (review regressions)", () => {
  const values = (draft: ReturnType<typeof parseWrappedOcr>) =>
    draft.topArtists.map((a) => `${a.value}[${a.confidence}]`);

  it("never fills a single-heading list from a higher-confidence second column", () => {
    const artists = ["Kanye West", "Jefe", "Yung Ouzo", "Drake", "Motive"];
    const songs = ["TOPSHOTTA", "HAYALE DALDIM", "Carnival", "Sicko Mode", "Gece"];
    const lines: OcrLine[] = [line("Top Artists", 1000, { x0: 60, x1: 400, height: 40 })];
    for (let i = 0; i < 5; i += 1) {
      const y = 1080 + i * 60;
      lines.push(line(`${i + 1} ${artists[i]}`, y, { x0: 60, x1: 480, height: 36, confidence: i === 1 ? 70 : 85 }));
      lines.push(line(`${i + 1} ${songs[i]}`, y, { x0: 560, x1: 1000, height: 36, confidence: 95 }));
    }
    const draft = parseWrappedOcr([{ lines }]);
    // Sütun hizası ve başlığa yakınlık sol sütunu seçer; iki liste olduğundan hiçbiri yüksek güvenli değil
    expect(draft.topArtists.map((a) => a.value)).toEqual(artists);
    expect(draft.topArtists.every((a) => a.confidence === "low")).toBe(true);

    // Sol sütunda bir sıra eksikse sağ sütun daha uzun olsa da hiçbir değer yüksek güvenle gösterilmez
    const missingLeft3 = lines.filter((l) => l.text !== "3 Yung Ouzo");
    const draft2 = parseWrappedOcr([{ lines: missingLeft3 }]);
    expect(draft2.topArtists.length).toBeGreaterThan(0);
    expect(draft2.topArtists.every((a) => a.confidence === "low")).toBe(true);
  });

  it("prefers the evenly spaced list over higher-confidence decorative rank lines above it", () => {
    const lines: OcrLine[] = [line("My Top Artists", 140, { x0: 306, x1: 776, height: 46 })];
    lines.push(line("1 Spotify Premium", 400, { x0: 300, x1: 700, height: 36, confidence: 96 }));
    lines.push(line("2 Your Year", 460, { x0: 300, x1: 700, height: 36, confidence: 96 }));
    const artists = ["Kanye West", "Jefe", "Yung Ouzo", "Drake", "Motive"];
    artists.forEach((a, i) =>
      lines.push(line(`${i + 1} ${a}`, 1338 + i * 78, { x0: 380, x1: 720, height: 36, confidence: 80 })),
    );
    const draft = parseWrappedOcr([{ lines }]);
    expect(draft.topArtists.map((a) => a.value)).toEqual(artists);
    expect(draft.topArtists.every((a) => a.confidence === "low")).toBe(true);

    // Gerçek listenin 1. sırası kaybolsa da süs satırı 1. sıraya yüksek güvenle yerleşmez
    const withoutRank1 = lines.filter((l) => l.text !== "1 Kanye West");
    const draft2 = parseWrappedOcr([{ lines: withoutRank1 }]);
    expect(draft2.topArtists.some((a) => a.confidence === "high")).toBe(false);
    expect(draft2.topArtists.slice(1).map((a) => a.value)).toEqual(artists.slice(1));
  });

  it("keeps real one-character names after a clean rank digit and separator", () => {
    const lines: OcrLine[] = [line("Top Artists", 100, { x0: 100, x1: 400 })];
    ["嵐", "M", "Ado", "X Japan", "IU"].forEach((a, i) => lines.push(line(`${i + 1}. ${a}`, 200 + i * 80)));
    expect(values(parseWrappedOcr([{ lines }]))).toEqual([
      "嵐[high]",
      "M[high]",
      "Ado[high]",
      "X Japan[high]",
      "IU[high]",
    ]);

    const songs: OcrLine[] = [
      line("Top Songs", 100, { x0: 100, x1: 400 }),
      line("1. 7", 200),
      line("Prince", 240),
      line("2. X", 320),
      line("21 Savage", 360),
      line("3. 22", 440),
      line("Taylor Swift", 480),
    ];
    expect(parseWrappedOcr([{ lines: songs }]).topTracks).toEqual([
      { title: "7", artist: "Prince", confidence: "high" },
      { title: "X", artist: "21 Savage", confidence: "high" },
      { title: "22", artist: "Taylor Swift", confidence: "high" },
    ]);
  });

  it("pairs a clean standalone rank digit with a confident one-character name but not with cover crumbs", () => {
    const lines: OcrLine[] = [line("Top Artists", 100, { x0: 100, x1: 400 })];
    ["Alpha", "M", "Gamma"].forEach((a, i) => {
      lines.push(line(String(i + 1), 200 + i * 80, { x0: 60, x1: 80 }));
      lines.push(line(a, 200 + i * 80, { x0: 140, x1: a.length === 1 ? 160 : 400 }));
    });
    expect(values(parseWrappedOcr([{ lines }]))).toEqual(["Alpha[high]", "M[high]", "Gamma[high]"]);

    const crumb = lines.map((l) => (l.text === "M" ? { ...l, confidence: 30 } : l));
    const draft = parseWrappedOcr([{ lines: crumb }]);
    expect(draft.topArtists.map((a) => a.value)).toEqual(["Alpha", "", "Gamma"]);
    expect(draft.topArtists[1].confidence).toBe("low");
  });

  it("keeps positional ranks when a whole row is lost and infers unreadable digits from the row pitch", () => {
    const build = (rowCount: number, unreadable: string, unreadableConfidence: number) => {
      const lines: OcrLine[] = [line("My Top Songs", 394, { x0: 315, x1: 766, height: 46 })];
      const ys = [611, 844, 1077, 1310, 1543].slice(0, rowCount);
      const titles = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
      ys.forEach((y, i) => {
        if (i === 2) return; // 3. satır tümden kayıp
        const isUnreadable = i === 3;
        lines.push(
          line(isUnreadable ? unreadable : String(i + 1), y, {
            x0: 82,
            x1: 104,
            height: 36,
            confidence: isUnreadable ? unreadableConfidence : 92,
          }),
        );
        lines.push(line(titles[i], y - 20, { x0: 419, x1: 700, height: 28 }));
        lines.push(line(`Artist ${titles[i]}`, y + 27, { x0: 419, x1: 700, height: 33 }));
      });
      return parseWrappedOcr([{ lines }]).topTracks;
    };

    expect(build(5, "=", 12)).toEqual([
      { title: "Alpha", artist: "Artist Alpha", confidence: "high" },
      { title: "Beta", artist: "Artist Beta", confidence: "high" },
      { title: "", artist: null, confidence: "low" },
      { title: "Delta", artist: "Artist Delta", confidence: "low" },
      { title: "Epsilon", artist: "Artist Epsilon", confidence: "high" },
    ]);
    expect(build(4, "9", 30)).toEqual([
      { title: "Alpha", artist: "Artist Alpha", confidence: "high" },
      { title: "Beta", artist: "Artist Beta", confidence: "high" },
      { title: "", artist: null, confidence: "low" },
      { title: "Delta", artist: "Artist Delta", confidence: "low" },
    ]);
  });

  it("does not infer a rank for a gutter crumb that sits off the row pitch", () => {
    const lines: OcrLine[] = [line("Top Artists", 100, { x0: 100, x1: 400 })];
    ["Alpha", "Beta", "Gamma", "Delta"].forEach((a, i) => {
      lines.push(line(String(i + 1), 200 + i * 80, { x0: 60, x1: 80 }));
      lines.push(line(a, 200 + i * 80, { x0: 140, x1: 400 }));
    });
    // Satır aralığının yarısında kalan "»" 5. sıra sayılmaz
    lines.push(line("»", 480, { x0: 60, x1: 80, confidence: 40 }));
    lines.push(line("Halfway", 480, { x0: 140, x1: 400 }));
    expect(parseWrappedOcr([{ lines }]).topArtists.map((a) => a.value)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
      "Delta",
    ]);
  });

  it("pairs an inferred rank with the upper title line even when cover debris widens the artist line", () => {
    const lines: OcrLine[] = [line("My Top Songs", 394, { x0: 315, x1: 766, height: 46 })];
    const ys = [611, 844, 1077, 1310, 1543];
    const titles = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"];
    ys.forEach((y, i) => {
      lines.push(line(i === 2 ? "=" : String(i + 1), y, { x0: 82, x1: 104, height: 36, confidence: i === 2 ? 12 : 92 }));
      lines.push(line(titles[i], y - 20, { x0: 419, x1: 700, height: 28 }));
      // 3. satırın sanatçı kutusu kapak kırıntısıyla sola, sıra sütununa doğru uzamış
      lines.push(line(`Artist ${titles[i]}`, y + 27, { x0: i === 2 ? 130 : 419, x1: 700, height: 33 }));
    });
    const tracks = parseWrappedOcr([{ lines }]).topTracks;
    // Kırıntıyla uzamış sanatçı kutusu hizasız kalır: sanatçı boş bırakılır, başlık sanılmaz
    expect(tracks[2]).toEqual({ title: "Gamma", artist: null, confidence: "low" });
    expect(tracks.map((t) => t.title)).toEqual(titles);
  });
});

/**
 * İnceleme bulguları (J5, X1): şarkı listesinde sıra yuvası ve düşmüş sanatçı satırı. Satırlar yerel yoklama
 * ailelerinin (P6, P2) Verdana 48/36 kartının sayfa geçişinden alınmıştır (uydurma dizgeler).
 */
describe("songs list rank slots and dropped artist lines (review findings)", () => {
  const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
  const at = (text: string, confidence: number, bbox: OcrLine["bbox"]): OcrLine => ({ text, confidence, bbox });
  const SONGS = [
    { title: "Jüpiter gecesi", artist: "Fıstıroz" },
    { title: "Yorgun yaz", artist: "Işıldar" },
    { title: "Pas ve kağıt", artist: "Rıfkacan" },
    { title: "Güç gösterisi", artist: "Nıvarek" },
    { title: "Sığ köşe", artist: "Lıvaşan" },
  ];

  it("J5: a misread rank digit that stretches the row pitch never stores another row's pair as HIGH", () => {
    // Sıra rakamları "1 2 3 4 5" yerine "4 > z 4 5" okunmuş. f3f18b3'te 5. yuvaya 3. şarkı yüksek güvenle
    // yazılıyordu (aralık 4 → 5 adımından 529 px; 5. sıranın bandı 3. satırı da kapsıyor)
    const page: OcrPage = {
      lines: [
        at("En çok dinlediğin şarkılar", 96, box(97, 171, 943, 232)),
        at("4 Jüpiter gecesi", 88, box(98, 330, 550, 387)),
        at("Fıstıroz", 88, box(181, 382, 306, 409)),
        at("> Yorgun yaz", 90, box(97, 464, 479, 519)),
        at("Işıldar", 96, box(180, 513, 291, 547)),
        at("z", 85, box(95, 617, 123, 652)),
        at("Pas ve kağıt", 94, box(182, 594, 505, 642)),
        at("Rıfkacan", 92, box(181, 645, 328, 674)),
        at("4 Güçgösterisi", 84, box(94, 727, 526, 784)),
        at("Nıvarek", 88, box(181, 778, 314, 806)),
        at("5 Sığ köşe", 95, box(96, 859, 402, 916)),
        at("Lıvaşan", 83, box(181, 911, 310, 944)),
      ],
    };
    const tracks = parseWrappedOcr([page]).topTracks;
    tracks.forEach((track, i) => {
      if (track.confidence !== "high") return;
      expect({ title: track.title, artist: track.artist }, `#${i + 1}`).toEqual(SONGS[i]);
    });
  });

  it("X1: an entry whose artist line the page pass dropped is LOW when the list has artists", () => {
    // 2. girişin sanatçı satırı ("Işıldar") sayfa geçişinde yok. f3f18b3'te başlık tek başına yüksek güvenliydi
    const page: OcrPage = {
      lines: [
        at("En çok dinlediğin şarkılar", 96, box(97, 171, 943, 232)),
        at("1 Jüpiter gecesi", 92, box(98, 330, 550, 387)),
        at("Fıstıroz", 92, box(181, 382, 306, 409)),
        at("2 Yorgun yaz", 92, box(97, 464, 479, 519)),
        at("3 Pas ve kağıt", 94, box(96, 594, 505, 652)),
        at("Rıfkacan", 92, box(181, 645, 328, 674)),
      ],
    };
    const tracks = parseWrappedOcr([page]).topTracks;
    expect(tracks[1]).toMatchObject({ title: "Yorgun yaz", artist: null, confidence: "low" });
    // Kontrol: sanatçılı girişler etkilenmez
    expect(tracks[0]).toMatchObject({ title: "Jüpiter gecesi", artist: "Fıstıroz", confidence: "high" });
  });
});
