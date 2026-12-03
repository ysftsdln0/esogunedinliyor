import { describe, expect, it } from "vitest";
import type { OcrBbox, ParsedPage } from "@/lib/ocr";
import type { LineEvidence } from "@/lib/ocr/line-image";
import type { EngineReading, LineReading } from "@/lib/ocr/line-merge";
import {
  boxKey,
  hasForeignEdgeToken,
  minutesValuesInText,
  refineParsedPage,
  sameEntity,
  type LineReader,
} from "@/lib/ocr/refine";

/** Alan kırpması okumasını taklit eden okuyucu: kutu anahtarına göre sabit okumalar */

/**
 * Metinden kanıt üretir: küçük harf 20–40, büyük harf 10–40, noktalı/işaretli harfte üstte ayrı
 * bileşen, ç/ş'de altta çengel. Harf arası 2 px, kelime arası 14 px.
 */
function layout(text: string): { evidence: LineEvidence; glyphs: { ch: string; x0: number; x1: number }[] } {
  const components: LineEvidence["components"] = [];
  const glyphs: { ch: string; x0: number; x1: number }[] = [];
  let x = 4;
  for (const ch of text) {
    if (ch === " ") {
      x += 12;
      continue;
    }
    const narrow = /[iıIİl1.,!]/u.test(ch);
    const w = narrow ? 3 : 12;
    const tall = /[\p{Lu}\p{N}bdfhklt]/u.test(ch);
    const y0 = tall ? 10 : 20;
    components.push({ x0: x, y0, x1: x + w, y1: 40, area: w * (40 - y0), neckY: null });
    if (/[iğüöİÜÖĞ]/u.test(ch)) {
      const top = tall ? 3 : 13;
      components.push({ x0: x, y0: top, x1: x + w, y1: top + 4, area: w * 4, neckY: null });
    }
    if (/[çşÇŞ]/u.test(ch)) {
      components.push({ x0: x + 4, y0: 42, x1: x + 9, y1: 47, area: 25, neckY: null });
    }
    glyphs.push({ ch, x0: x, x1: x + w });
    x += w + 2;
  }
  return {
    evidence: { width: x + 8, height: 52, lineBox: { x0: 4, y0: 10, x1: x, y1: 40 }, components },
    glyphs,
  };
}

function engine(text: string, glyphs: readonly { ch: string; x0: number; x1: number }[]): EngineReading {
  const chars = [...text].filter((ch) => ch !== " ");
  return { text, confidence: 95, glyphs: chars.map((ch, i) => ({ ...(glyphs[i] ?? glyphs[glyphs.length - 1]), ch })) };
}

/** İki motorun okuması; kanıt, gerçek metin (`truth`, verilmezse Tesseract okuması) üzerinden kurulur */
function both(t: string | null, p: string | null, truth?: string): LineReading {
  const { evidence, glyphs } = layout(truth ?? t ?? p ?? "");
  return {
    tesseract: t === null ? null : engine(t, glyphs),
    paddle: p === null ? null : engine(p, glyphs),
    evidence,
  };
}

function reader(lines: Record<string, LineReading | null>, digits: Record<string, number | null> = {}): LineReader {
  return {
    readLine: async (box) => lines[boxKey(box)] ?? null,
    readRankDigit: async (box) => digits[boxKey(box)] ?? null,
  };
}

const box = (y: number): OcrBbox => ({ x0: 100, y0: y, x1: 300, y1: y + 30 });

function page(partial: Partial<ParsedPage>): ParsedPage {
  return {
    cardKind: "top_artists",
    topArtists: [],
    topTracks: [],
    minutes: null,
    topGenre: null,
    year: null,
    rankChecks: [],
    ...partial,
  };
}

describe("refineParsedPage", () => {
  it("is high only when both engines agree and the layout is certain", async () => {
    const parsed = page({
      topArtists: [
        { value: "Kuzey Rüzgarı", confidence: "high", source: { box: box(100), structuralLow: false } },
        { value: "Mavi İstasyon", confidence: "high", source: { box: box(200), structuralLow: true } },
        { value: "Akşam Vapuru", confidence: "high", source: { box: box(300), structuralLow: false } },
      ],
    });
    const refined = await refineParsedPage(
      parsed,
      reader({
        [boxKey(box(100))]: both("Kuzey Rüzgarı", "Kuzey Rüzgarı"),
        [boxKey(box(200))]: both("Mavi İstasyon", "Mavi İstasyon"),
        [boxKey(box(300))]: both("Akşam Vapuru", null),
      }),
    );
    expect(refined.topArtists.map((a) => [a.value, a.confidence])).toEqual([
      ["Kuzey Rüzgarı", "high"],
      ["Mavi İstasyon", "low"],
      ["Akşam Vapuru", "low"],
    ]);
  });

  it("keeps the page value at low confidence when the crop cannot be read or shows another entity", async () => {
    const parsed = page({
      topArtists: [
        { value: "Kuzey Rüzgarı", confidence: "high", source: { box: box(100), structuralLow: false } },
        { value: "Mavi İstasyon", confidence: "high", source: { box: box(200), structuralLow: false } },
      ],
    });
    const refined = await refineParsedPage(
      parsed,
      reader({ [boxKey(box(200))]: both("Spandau Ballet", "Spandau Ballet") }),
    );
    expect(refined.topArtists.map((a) => [a.value, a.confidence])).toEqual([
      ["Kuzey Rüzgarı", "low"],
      ["Mavi İstasyon", "low"],
    ]);
  });

  it("does not trust a crop that bled into the rank digit", async () => {
    const parsed = page({
      cardKind: "summary",
      topTracks: [
        {
          title: "GülGül Bahçe",
          artist: null,
          confidence: "high",
          titleSource: { box: box(100), structuralLow: false },
          artistSource: null,
        },
      ],
    });
    const refined = await refineParsedPage(
      parsed,
      reader({ [boxKey(box(100))]: both("4 Gül Gül Bahçe", "4 Gül Gül Bahçe") }),
    );
    expect(refined.topTracks[0]).toMatchObject({ title: "GülGül Bahçe", confidence: "low" });
  });

  it("reads a value the page pass lost from its crop, at low confidence", async () => {
    const parsed = page({
      topArtists: [{ value: "", confidence: "low", source: { box: box(100), structuralLow: true } }],
    });
    const refined = await refineParsedPage(parsed, reader({ [boxKey(box(100))]: both("OKYANUS", "OKYANUS") }));
    expect(refined.topArtists[0]).toMatchObject({ value: "OKYANUS", confidence: "low" });
  });

  it("lifts the row-position uncertainty only when the rank digit re-read confirms the rank", async () => {
    const parsed = page({
      topArtists: [
        { value: "Kuzey Rüzgarı", confidence: "high", source: { box: box(100), structuralLow: false } },
        { value: "Mavi İstasyon", confidence: "low", source: { box: box(200), structuralLow: true } },
        { value: "Gölge Atölyesi", confidence: "low", source: { box: box(300), structuralLow: true } },
      ],
      rankChecks: [
        { list: "artists", index: 1, rank: 2, box: { x0: 60, y0: 200, x1: 90, y1: 230 } },
        { list: "artists", index: 2, rank: 3, box: { x0: 60, y0: 300, x1: 90, y1: 330 } },
      ],
    });
    const lines = {
      [boxKey(box(100))]: both("Kuzey Rüzgarı", "Kuzey Rüzgarı"),
      [boxKey(box(200))]: both("Mavi İstasyon", "Mavi İstasyon"),
      [boxKey(box(300))]: both("Gölge Atölyesi", "Gölge Atölyesi"),
    };
    const refined = await refineParsedPage(
      parsed,
      reader(lines, { "60,200,90,230": 2, "60,300,90,330": 5 }),
    );
    expect(refined.topArtists.map((a) => a.confidence)).toEqual(["high", "high", "low"]);
  });

  it("minutes need both engines to read the same single number as the page", async () => {
    const minutes = (value: number) =>
      page({ cardKind: "minutes", minutes: { value, confidence: "high", source: { box: box(100), structuralLow: false } } });
    const key = boxKey(box(100));

    const agreed = await refineParsedPage(minutes(27418), reader({ [key]: both("27.418", "27.418") }));
    expect(agreed.minutes).toMatchObject({ value: 27418, confidence: "high" });

    const disagree = await refineParsedPage(minutes(27418), reader({ [key]: both("27.418", "27.413") }));
    expect(disagree.minutes).toMatchObject({ value: 27418, confidence: "low" });

    const single = await refineParsedPage(minutes(27418), reader({ [key]: both("27.418", null) }));
    expect(single.minutes).toMatchObject({ value: 27418, confidence: "low" });
  });

  it("re-applies the gates after refinement: a truncated crop reading is canonical and low", async () => {
    const parsed = page({
      cardKind: "top_genre",
      topGenre: { value: "Indie Pop", confidence: "high", source: { box: box(100), structuralLow: false } },
    });
    const refined = await refineParsedPage(
      parsed,
      reader({ [boxKey(box(100))]: both("Indie Po…", "Indie Po…", "Indie Po...") }),
    );
    expect(refined.topGenre).toMatchObject({ value: "Indie Po...", confidence: "low" });
  });
});

describe("refine helpers", () => {
  it("sameEntity compares folded text without spaces and rejects a different line", () => {
    expect(sameEntity("LilZey", "Lil Zey")).toBe(true);
    expect(sameEntity("Tamelmpala", "Tame Impala")).toBe(true);
    expect(sameEntity("Mavi İstasyon", "Spandau Ballet")).toBe(false);
    expect(sameEntity("", "Jefe")).toBe(false);
  });

  it("hasForeignEdgeToken flags a rank digit or symbol the page value does not have", () => {
    expect(hasForeignEdgeToken("GülGül Bahçe", "4 Gül Gül Bahçe")).toBe(true);
    expect(hasForeignEdgeToken("Yung Ouzo", "Yung Ouzo •")).toBe(true);
    expect(hasForeignEdgeToken("21 Savage", "21 Savage")).toBe(false);
    expect(hasForeignEdgeToken("No.1", "No.1")).toBe(false);
  });

  it("minutesValuesInText reads grouped numbers and skips noisy digits", () => {
    expect(minutesValuesInText("27.418")).toEqual([27418]);
    expect(minutesValuesInText("18,642 minutes")).toEqual([18642]);
    // Gürültülü rakamlı öbek bütün olarak okunmaz; iki motorun tek ve aynı değeri koşulu sağlanmaz
    expect(minutesValuesInText("42,l8O")).not.toContain(42180);
  });
});
