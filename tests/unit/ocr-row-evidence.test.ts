import { describe, expect, it } from "vitest";
import { parseWrappedPage, type OcrBbox, type OcrLine, type OcrPage } from "@/lib/ocr";
import { prepareLineCrop, type RgbaImage } from "@/lib/ocr/line-image";
import type { OcrWord } from "@/lib/ocr/types";

/**
 * İki sütunlu özet kartında satır başına kanıt (uydurma adlar, elle yazılmış sayfa geçişi):
 * - sol sütun alanının sağ sınırı, yan sütunun AYNI satırdaki ilk glifi o sütunun başlaması gereken
 *   belirteçse (sıra rakamı, dakika sayısı, tür kelimesi) kanıtlıdır (`hard`); değilse tahmini kalır;
 * - birleşmiş satır kelime kutularıyla bölünür; kutular yoksa iki parça da `layoutLow`.
 */

const H = 40;

function word(text: string, x0: number, x1: number, y: number): OcrWord {
  return { text, confidence: 92, bbox: { x0, y0: y, x1, y1: y + H } };
}

/** Kelimelerden satır; `gap`: iki sütun arasındaki metin boşluğu (birleşmiş satır için) */
function wordLine(y: number, parts: readonly [string, number, number][], splitAt?: number, gap = "      "): OcrLine {
  const words = parts.map(([text, x0, x1]) => word(text, x0, x1, y));
  const text =
    splitAt === undefined
      ? words.map((w) => w.text).join(" ")
      : `${words.slice(0, splitAt).map((w) => w.text).join(" ")}${gap}${words.slice(splitAt).map((w) => w.text).join(" ")}`;
  return { text, confidence: 92, bbox: { x0: parts[0][1], y0: y, x1: parts[parts.length - 1][2], y1: y + H }, words };
}

/** Kelimelere eşit genişlikte sembol kutuları ekler (sayfa geçişinin sembol çıktısı gibi) */
function withSymbols(line: OcrLine): OcrLine {
  const words = (line.words ?? []).map((w) => {
    const chars = [...w.text];
    const step = (w.bbox.x1 - w.bbox.x0) / chars.length;
    return {
      ...w,
      symbols: chars.map((ch, i) => ({ text: ch, x0: Math.round(w.bbox.x0 + i * step), x1: Math.round(w.bbox.x0 + (i + 1) * step) })),
    };
  });
  return { ...line, words };
}

function heading(text: string, x0: number, x1: number, y: number): OcrLine {
  return { text, confidence: 92, bbox: { x0, y0: y, x1, y1: y + 30 } };
}

const RIGHT_X = 480;
const rowY = (row: number) => 260 + row * 60;

/** Sol sütun x=80 (değer x=110), sağ sütun x=480 (değer x=510); `rows` satırları elle değiştirir */
function summary(rows: (OcrLine[] | null)[] = []): OcrPage {
  const left = ["Lale Ada", "Mavi Koy", "Sarp Kaya", "Duru Göl", "Kervan Yol"];
  const right = ["Ab", "Cd", "Ef", "Gh", "Ok"];
  const lines: OcrLine[] = [heading("Top Artists", 80, 250, 200), heading("Top Songs", RIGHT_X, 640, 200)];
  for (let row = 0; row < 5; row += 1) {
    const replaced = rows[row];
    if (replaced) {
      lines.push(...replaced);
      continue;
    }
    const y = rowY(row);
    const [first, second] = left[row].split(" ");
    lines.push(
      wordLine(y, [
        [String(row + 1), 80, 96],
        [first, 110, 110 + first.length * 18],
        [second, 130 + first.length * 18, 130 + (first.length + second.length) * 18],
      ]),
      wordLine(y, [
        [String(row + 1), RIGHT_X, RIGHT_X + 16],
        [right[row], RIGHT_X + 30, RIGHT_X + 70],
      ]),
    );
  }
  return { width: 1080, height: 1920, lines };
}

/** Beyaz zemin, siyah kelime kutuları */
function inkImage(width: number, height: number, boxes: readonly OcrBbox[]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const b of boxes) {
    for (let y = b.y0; y < b.y1; y += 1) {
      for (let x = b.x0; x < b.x1; x += 1) {
        const i = (y * width + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
      }
    }
  }
  return { width, height, data };
}

describe("per-row neighbour evidence for left-column bounds", () => {
  it("the same row's right rank digit gives a hard bound just before its first glyph", () => {
    const page = parseWrappedPage(summary());
    for (const item of page.topArtists) {
      expect(item.source?.bounds, item.value).toMatchObject({ right: RIGHT_X - 2, rightKind: "hard" });
    }
    // Sağ sütun alanlarının solu satırın kendi sıra rakamıdır (kanıtlı)
    for (const item of page.topTracks) expect(item.titleSource?.bounds.leftKind, item.title).toBe("hard");
  });

  it("a right line that starts with junk instead of a rank token gives no evidence: the bound stays soft", () => {
    const y = rowY(1);
    const junk = wordLine(y, [
      ["'", RIGHT_X - 4, RIGHT_X - 1],
      ["2", RIGHT_X, RIGHT_X + 16],
      ["Cd", RIGHT_X + 30, RIGHT_X + 70],
    ]);
    const page = parseWrappedPage(summary([null, [summary().lines[4], junk]]));
    expect(page.topArtists[1].source?.bounds.rightKind).toBe("soft");
    expect(page.topArtists[0].source?.bounds.rightKind).toBe("hard");
  });

  it("a rank box that a speck stretched left of the rank column is not evidence", () => {
    // Kutu sıra sütununun 12 px soluna uzamış (hizalama payı 0,25 × 40 = 10 px); satır yine sağ sütuna
    // atanır (sütun aşma payı max(10, 0,35 × 40) = 14 px)
    const y = rowY(1);
    const stretched = wordLine(y, [
      ["2", RIGHT_X - 12, RIGHT_X + 16],
      ["Cd", RIGHT_X + 30, RIGHT_X + 70],
    ]);
    const page = parseWrappedPage(summary([null, [summary().lines[4], stretched]]));
    expect(page.topTracks[1].title).toBe("Cd");
    expect(page.topArtists[1].source?.bounds.rightKind).toBe("soft");
  });

  it("a rank box wider than 1,2 × the line height is not evidence", () => {
    const y = rowY(1);
    const wide = wordLine(y, [
      ["2", RIGHT_X, RIGHT_X + 52],
      ["Cd", RIGHT_X + 60, RIGHT_X + 100],
    ]);
    const page = parseWrappedPage(summary([null, [summary().lines[4], wide]]));
    expect(page.topTracks[1].title).toBe("Cd");
    expect(page.topArtists[1].source?.bounds.rightKind).toBe("soft");
  });

  it("a neighbour glyph that starts before the field's box ends marks the layout inconsistent (layoutLow)", () => {
    const y = rowY(2);
    const leftLine = wordLine(y, [
      ["3", 80, 96],
      ["Sarp", 110, 190],
      ["Kayalar", 202, RIGHT_X + 6],
    ]);
    const rightLine = wordLine(y, [
      ["3", RIGHT_X + 2, RIGHT_X + 18],
      ["Ef", RIGHT_X + 30, RIGHT_X + 70],
    ]);
    const page = parseWrappedPage(summary([null, null, [leftLine, rightLine]]));
    expect(page.topArtists[2].value).toBe("Sarp Kayalar");
    expect(page.topArtists[2].source?.layoutLow).toBe(true);
    expect(page.topArtists[2].confidence).toBe("low");
  });

  it("minutes left of a genre: the genre word on the same row gives the minutes field a hard bound", () => {
    const page = parseWrappedPage({
      width: 1080,
      height: 1920,
      lines: [
        heading("Minutes Listened", 80, 330, 600),
        heading("Top Genre", RIGHT_X, 640, 600),
        wordLine(660, [["23,079", 80, 300]]),
        withSymbols(
          wordLine(660, [
            ["Synth", RIGHT_X, 600],
            ["Folk", 616, 700],
          ]),
        ),
      ],
    });
    expect(page.minutes?.source?.bounds).toMatchObject({ right: RIGHT_X - 2, rightKind: "hard" });
    expect(page.topGenre?.source?.bounds).toMatchObject({ leftKind: "soft" });
  });

  /** Dakika + tür satırı; tür kelimesinin kutusu `genreX0`dan başlar ("Top Genre" başlığı RIGHT_X'te) */
  const minutesGenre = (genreX0: number, firstWord = "Synth", firstWidth = 120) =>
    parseWrappedPage({
      width: 1080,
      height: 1920,
      lines: [
        heading("Minutes Listened", 80, 330, 600),
        heading("Top Genre", RIGHT_X, 640, 600),
        wordLine(660, [["23,079", 80, 300]]),
        withSymbols(
          wordLine(660, [
            [firstWord, genreX0, genreX0 + firstWidth],
            ["Folk", genreX0 + firstWidth + 16, genreX0 + firstWidth + 100],
          ]),
        ),
      ],
    });

  it("a genre glyph more than max(2 px, 0,08 × H) from the 'Top Genre' heading's left edge is not evidence", () => {
    // 0,08 × 40 = 3,2 px: 3 px kabul, 4 px ve dakikanın üstüne kaymış kutu ret
    expect(minutesGenre(RIGHT_X + 3).minutes?.source?.bounds.rightKind).toBe("hard");
    expect(minutesGenre(RIGHT_X + 4).minutes?.source?.bounds.rightKind).toBe("soft");
    expect(minutesGenre(RIGHT_X - 4).minutes?.source?.bounds.rightKind).toBe("soft");
  });

  it("a genre glyph wider than 0,9 × H is not evidence", () => {
    // İlk sembol 36 px (0,9 × 40) kabul, 40 px ret
    expect(minutesGenre(RIGHT_X, "Wo", 72).minutes?.source?.bounds.rightKind).toBe("hard");
    expect(minutesGenre(RIGHT_X, "Wo", 80).minutes?.source?.bounds.rightKind).toBe("soft");
  });
});

describe("rank glyph column checks (alignment, width, at least two others)", () => {
  /** Sağ sütunun `row`. satırı, sıra kutusu x0–x1 ile */
  const rightRow = (row: number, x0: number, x1: number, first = String(row + 1)): OcrLine =>
    wordLine(rowY(row), [
      [first, x0, x1],
      [["Ab", "Cd", "Ef", "Gh", "Ok"][row], RIGHT_X + 30, RIGHT_X + 70],
    ]);
  const leftOf = (row: number): OcrLine => summary().lines[2 + row * 2];

  it("every hard bound carries its evidence glyph: the rank digit (left) and the neighbour's first glyph (right)", () => {
    const page = parseWrappedPage(summary());
    page.topArtists.forEach((item, row) => {
      expect(item.source?.bounds.leftGlyph, item.value).toEqual({ x0: 80, y0: rowY(row), x1: 96, y1: rowY(row) + H });
      expect(item.source?.bounds.rightGlyph, item.value).toEqual({ x0: RIGHT_X, y0: rowY(row), x1: RIGHT_X + 16, y1: rowY(row) + H });
    });
  });

  it("a right rank glyph shifted right of the column by more than max(2 px, 0,08 × H) is not evidence", () => {
    // 0,08 × 40 = 3,2 px: 5 px sağa kayma yeter (eski kural yalnız sola kaymayı denetliyordu)
    const page = parseWrappedPage(summary([null, [leftOf(1), rightRow(1, RIGHT_X + 5, RIGHT_X + 21)]]));
    expect(page.topTracks[1].title).toBe("Cd");
    expect(page.topArtists[1].source?.bounds.rightKind).toBe("soft");
    // 3 px kayma payın içinde
    const near = parseWrappedPage(summary([null, [leftOf(1), rightRow(1, RIGHT_X + 3, RIGHT_X + 19)]]));
    expect(near.topArtists[1].source?.bounds.rightKind).toBe("hard");
  });

  it("a narrow rank glyph off the left edges passes when its CENTRE matches the column and it is no wider than the others", () => {
    // Diğerleri x RIGHT_X…+16 (merkez +8). Dar "1" x +4…+12: sol kenar 4 px kayık (> 3,2) ama merkez aynı
    const narrow = parseWrappedPage(summary([null, [leftOf(1), rightRow(1, RIGHT_X + 4, RIGHT_X + 12)]]));
    expect(narrow.topArtists[1].source?.bounds.rightKind).toBe("hard");
    // Merkez payın içinde (+6) ama diğerlerinden geniş (20 > 16) ve sol kenar 4 px kayık: kanıt değil
    const wider = parseWrappedPage(summary([null, [leftOf(1), rightRow(1, RIGHT_X - 4, RIGHT_X + 16)]]));
    expect(wider.topArtists[1].source?.bounds.rightKind).toBe("soft");
    // Merkez de kaymış (+13): kanıt değil
    const shifted = parseWrappedPage(summary([null, [leftOf(1), rightRow(1, RIGHT_X + 5, RIGHT_X + 21)]]));
    expect(shifted.topArtists[1].source?.bounds.rightKind).toBe("soft");
  });

  it("a right rank glyph wider than 1,3 × the median width of the column's other rank glyphs is not evidence", () => {
    // Diğerleri 16 px: 24 px (1,5 ×) reddedilir, 20 px (1,25 ×) kabul edilir; ikisi de 1,2 × H'den dar
    const wide = parseWrappedPage(summary([null, [leftOf(1), rightRow(1, RIGHT_X, RIGHT_X + 24)]]));
    expect(wide.topArtists[1].source?.bounds.rightKind).toBe("soft");
    const ok = parseWrappedPage(summary([null, [leftOf(1), rightRow(1, RIGHT_X, RIGHT_X + 20)]]));
    expect(ok.topArtists[1].source?.bounds.rightKind).toBe("hard");
  });

  it("a multi-character first word without symbol boxes has no evidence glyph: the bound stays soft", () => {
    const page = parseWrappedPage(summary([null, [leftOf(1), rightRow(1, RIGHT_X, RIGHT_X + 30, "#2")]]));
    expect(page.topArtists[1].source?.bounds.rightKind).toBe("soft");
  });

  it("with fewer than two other rank glyphs in the column the bound is soft", () => {
    // Sağ sütunda yalnız iki satır sıra rakamıyla başlıyor
    const rows = [2, 3, 4].map((row) => [leftOf(row), wordLine(rowY(row), [["Ok", RIGHT_X + 30, RIGHT_X + 70]])]);
    const page = parseWrappedPage(summary([null, null, ...rows]));
    expect(page.topArtists[0].source?.bounds.rightKind).toBe("soft");
    expect(page.topArtists[1].source?.bounds.rightKind).toBe("soft");
  });

  it("the row's own rank box covering the first letter ('2' over '2A') is not a hard left bound", () => {
    // Sıra kutusu x 80–128: değerin ilk harfini (x 110–128) de kapsıyor; diğer rakamlar 16 px
    const spoofed = wordLine(rowY(1), [
      ["2", 80, 128],
      ["Koy", 140, 194],
    ]);
    const page = parseWrappedPage(summary([null, [spoofed, summary().lines[5]]]));
    expect(page.topArtists[1].value).toBe("Koy");
    expect(page.topArtists[1].source?.bounds.leftKind).toBe("soft");
    expect(page.topArtists[1].source?.bounds.leftGlyph).toBeUndefined();
    expect(page.topArtists[0].source?.bounds.leftKind).toBe("hard");
  });

  it("the row's own rank glyph misaligned with the column's other rank glyphs is not a hard left bound", () => {
    const shifted = wordLine(rowY(1), [
      ["2", 85, 101],
      ["Mavi", 110, 182],
      ["Koy", 202, 256],
    ]);
    const page = parseWrappedPage(summary([null, [shifted, summary().lines[5]]]));
    expect(page.topArtists[1].source?.bounds.leftKind).toBe("soft");
    expect(page.topArtists[2].source?.bounds.leftKind).toBe("hard");
  });
});

describe("merged two-column rows are split by word boxes", () => {
  /** 1. satır birleşik: kısa sol ("1 Ab"), uzun sağ ("1 Gece Yarısı Uzun Yol Sonu") */
  const mergedParts: [string, number, number][] = [
    ["1", 80, 96],
    ["Ab", 110, 150],
    ["1", RIGHT_X, RIGHT_X + 16],
    ["Gece", RIGHT_X + 30, RIGHT_X + 110],
    ["Yarısı", RIGHT_X + 124, RIGHT_X + 230],
    ["Uzun", RIGHT_X + 244, RIGHT_X + 330],
    ["Yol", RIGHT_X + 344, RIGHT_X + 400],
    ["Sonu", RIGHT_X + 414, RIGHT_X + 500],
  ];

  it("a short left part's crop holds no right-column ink", () => {
    const merged = wordLine(rowY(0), mergedParts, 2);
    const page = parseWrappedPage(summary([[merged]]));
    expect(page.topArtists[0].value).toBe("Ab");
    expect(page.topTracks[0].title).toBe("Gece Yarısı Uzun Yol Sonu");
    const source = page.topArtists[0].source;
    expect(source).not.toBeNull();
    if (!source) return;
    const image = inkImage(1080, 700, merged.words?.map((w) => w.bbox) ?? []);
    const crop = prepareLineCrop(image, source.box, source.bounds);
    expect(crop).not.toBeNull();
    // Kırpma sağ sütunun sıra rakamından (x 480) önce biter
    expect(crop?.region.x1 ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(RIGHT_X);
    expect(page.topArtists[0].source?.layoutLow).toBe(false);
  });

  it("without word boxes the halves are cut at mid-line, clipped at the column bound and never HIGH", () => {
    const merged = wordLine(rowY(0), mergedParts, 2);
    const bare: OcrLine = { text: merged.text, confidence: merged.confidence, bbox: merged.bbox };
    const page = parseWrappedPage(summary([[bare]]));
    expect(page.topArtists[0].value).toBe("Ab");
    expect(page.topTracks[0].title).toBe("Gece Yarısı Uzun Yol Sonu");
    for (const source of [page.topArtists[0].source, page.topTracks[0].titleSource]) {
      expect(source?.layoutLow).toBe(true);
    }
    expect(page.topArtists[0].confidence).toBe("low");
    expect(page.topTracks[0].confidence).toBe("low");
    // Ortadan bölünen sol parça (x 80–580) sütun kenarıyla kırpılır: kırpma yine sağ sütuna taşmaz
    const source = page.topArtists[0].source;
    if (!source) return;
    const crop = prepareLineCrop(inkImage(1080, 700, merged.words?.map((w) => w.bbox) ?? []), source.box, source.bounds);
    expect(crop?.region.x1 ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(RIGHT_X);
  });

  it("word boxes that do not match the split text (a word glued across the split) fall back to the mid-line cut and mark the row layoutLow", () => {
    const merged = wordLine(rowY(0), mergedParts, 2);
    // Sayfa geçişi sol adı ve sağ rakamı tek kelime okudu ("Ab1")
    const words = merged.words ?? [];
    const glued: OcrLine = {
      ...merged,
      words: [words[0], { ...words[1], text: "Ab1", bbox: { ...words[1].bbox, x1: words[2].bbox.x1 } }, ...words.slice(3)],
    };
    const page = parseWrappedPage(summary([[glued]]));
    expect(page.topArtists[0].value).toBe("Ab");
    expect(page.topArtists[0].source?.layoutLow).toBe(true);
    expect(page.topArtists[0].confidence).toBe("low");
  });
});
