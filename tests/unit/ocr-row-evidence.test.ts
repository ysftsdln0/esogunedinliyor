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
        wordLine(660, [
          ["Synth", RIGHT_X, 600],
          ["Folk", 616, 700],
        ]),
      ],
    });
    expect(page.minutes?.source?.bounds).toMatchObject({ right: RIGHT_X - 2, rightKind: "hard" });
    expect(page.topGenre?.source?.bounds).toMatchObject({ leftKind: "soft" });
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
