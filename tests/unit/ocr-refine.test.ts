import { describe, expect, it } from "vitest";
import type { OcrBbox, ParsedPage } from "@/lib/ocr";
import type { FieldSource } from "@/lib/ocr/wrapped-parser";
import type { LineEvidence } from "@/lib/ocr/line-image";
import type { RankDigitReading } from "@/lib/ocr/line-engines";
import type { EngineReading, LineReading } from "@/lib/ocr/line-merge";
import {
  addsRankOrSymbolToken,
  boxKey,
  hasForeignEdgeToken,
  minutesValuesInText,
  refineParsedPage,
  sameEntity,
  type LineReader,
} from "@/lib/ocr/refine";
import { checkTextSpan, extentToBox, probeBox } from "@/lib/ocr/span-check";
import { hasInteriorRankToken } from "@/lib/ocr/card-rules";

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
    evidence: {
      width: x + 8,
      height: 52,
      lineBox: { x0: 4, y0: 10, x1: x, y1: 40 },
      components,
      // Yoklama bölgesi gerçek akıştaki gibi: solda satır yüksekliğinin 1,5, sağda 3,5 katı (açık kenar)
      context: { x0: 4 - 45, x1: x + 105, components },
    },
    glyphs,
  };
}

function engine(text: string, glyphs: readonly { ch: string; x0: number; x1: number }[]): EngineReading {
  const chars = [...text].filter((ch) => ch !== " ");
  return { text, confidence: 95, glyphs: chars.map((ch, i) => ({ ...(glyphs[i] ?? glyphs[glyphs.length - 1]), ch })) };
}

/**
 * Sayfa geçişinin bir kelimeyi düşürdüğü satır: kırpma yalnız `seen` kısmını kapsar (satır kutusu ve
 * kırpma bileşenleri), yoklama bölgesi ise satırın tamamını (`full`) görür. Motorlar `seen` okur.
 */
function partial(full: string, seen: string): LineReading {
  const { evidence, glyphs } = layout(full);
  const start = [...full.replace(/ /g, "")].length - [...seen.replace(/ /g, "")].length;
  const own = glyphs.slice(start);
  const x0 = own[0].x0;
  const x1 = own[own.length - 1].x1;
  const inside = evidence.components.filter((c) => c.x0 >= x0 - 1);
  return {
    tesseract: engine(seen, own),
    paddle: engine(seen, own),
    evidence: { ...evidence, lineBox: { ...evidence.lineBox, x0, x1 }, components: inside },
  };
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

/**
 * Kırpma satırın başını (`seen`) kapsar; sağında yan sütunun parçası (`full`'un geri kalanı) yoklama
 * bölgesinde görünür. Motorlar `seen` okur.
 */
function partialRight(full: string, seen: string): LineReading {
  const { evidence, glyphs } = layout(full);
  const own = glyphs.slice(0, [...seen.replace(/ /g, "")].length);
  const x1 = own[own.length - 1].x1;
  const inside = evidence.components.filter((c) => c.x1 <= x1 + 1);
  return {
    tesseract: engine(seen, own),
    paddle: engine(seen, own),
    evidence: { ...evidence, lineBox: { ...evidence.lineBox, x1 }, components: inside },
  };
}

function reader(
  lines: Record<string, LineReading | null>,
  digits: Record<string, RankDigitReading | null> = {},
): LineReader {
  return {
    readLine: async (box) => lines[boxKey(box)] ?? null,
    readRankDigit: async (box) => digits[boxKey(box)] ?? null,
  };
}

const box = (y: number): OcrBbox => ({ x0: 100, y0: y, x1: 300, y1: y + 30 });

/**
 * Alan kaynağı: sınır yok, sayfa geçişi güveni yüksek. `low`: düşük güven gerekçesi ("rank": sıra
 * çıkarımı, rakam doğrulaması kaldırabilir; "layout": yerleşim, hiçbir okuma kaldıramaz).
 */
const src = (b: OcrBbox, low: "none" | "rank" | "layout", pageConfidence = 90): FieldSource => ({
  box: b,
  rankInferred: low === "rank",
  layoutLow: low === "layout",
  bounds: { left: null, right: null, leftKind: "soft", rightKind: "soft" },
  pageConfidence,
});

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
        { value: "Kuzey Rüzgarı", confidence: "high", source: src(box(100), "none") },
        { value: "Mavi İstasyon", confidence: "high", source: src(box(200), "layout") },
        { value: "Akşam Vapuru", confidence: "high", source: src(box(300), "none") },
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
        { value: "Kuzey Rüzgarı", confidence: "high", source: src(box(100), "none") },
        { value: "Mavi İstasyon", confidence: "high", source: src(box(200), "none") },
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
          titleSource: src(box(100), "none"),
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
      topArtists: [{ value: "", confidence: "low", source: src(box(100), "layout") }],
    });
    const refined = await refineParsedPage(parsed, reader({ [boxKey(box(100))]: both("OKYANUS", "OKYANUS") }));
    expect(refined.topArtists[0]).toMatchObject({ value: "OKYANUS", confidence: "low" });
  });

  it("lifts the row-position uncertainty only when the rank digit re-read confirms the rank", async () => {
    const parsed = page({
      topArtists: [
        { value: "Kuzey Rüzgarı", confidence: "high", source: src(box(100), "none") },
        { value: "Mavi İstasyon", confidence: "low", source: src(box(200), "rank") },
        { value: "Gölge Atölyesi", confidence: "low", source: src(box(300), "rank") },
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
    const digit = (constrained: number | null, free: string | null, paddle: string | null): RankDigitReading => ({
      constrained,
      free,
      paddle,
      paddleAvailable: true,
    });
    const confidences = async (two: RankDigitReading, three: RankDigitReading) =>
      (await refineParsedPage(parsed, reader(lines, { "60,200,90,230": two, "60,300,90,330": three }))).topArtists.map(
        (a) => a.confidence,
      );
    // Beyaz listeli okuma + Paddle aynı rakam; ikinci satırda beyaz listeli okuma başka rakam
    expect(await confidences(digit(2, "=", "2"), digit(5, "5", "5"))).toEqual(["high", "high", "low"]);
    // Paddle yüklüyken yalnız Paddle doğrular: beyaz listesiz Tesseract okuması (aynı motor, aynı
    // görüntü) bağımsız kanıt değildir
    expect(await confidences(digit(2, "2", null), digit(3, "3", "3"))).toEqual(["high", "low", "high"]);
  });

  it("does not confirm a rank from the whitelisted digit read alone", async () => {
    const parsed = page({
      topArtists: [
        { value: "Kuzey Rüzgarı", confidence: "high", source: src(box(100), "none") },
        { value: "Mavi İstasyon", confidence: "low", source: src(box(200), "rank") },
      ],
      rankChecks: [{ list: "artists", index: 1, rank: 2, box: { x0: 60, y0: 200, x1: 90, y1: 230 } }],
    });
    const lines = {
      [boxKey(box(100))]: both("Kuzey Rüzgarı", "Kuzey Rüzgarı"),
      [boxKey(box(200))]: both("Mavi İstasyon", "Mavi İstasyon"),
    };
    for (const unconfirmed of [
      { constrained: 2, free: null, paddle: "»", paddleAvailable: true },
      { constrained: 2, free: "2.", paddle: null, paddleAvailable: false },
      { constrained: 2, free: null, paddle: "23", paddleAvailable: true },
      { constrained: null, free: null, paddle: "2", paddleAvailable: true },
    ] satisfies RankDigitReading[]) {
      const refined = await refineParsedPage(parsed, reader(lines, { "60,200,90,230": unconfirmed }));
      expect(refined.topArtists[1].confidence, JSON.stringify(unconfirmed)).toBe("low");
    }
  });

  it("minutes need both engines to read the same single number as the page", async () => {
    const minutes = (value: number) =>
      page({ cardKind: "minutes", minutes: { value, confidence: "high", source: src(box(100), "none") } });
    const key = boxKey(box(100));

    const agreed = await refineParsedPage(minutes(27418), reader({ [key]: both("27.418", "27.418") }));
    expect(agreed.minutes).toMatchObject({ value: 27418, confidence: "high" });

    const disagree = await refineParsedPage(minutes(27418), reader({ [key]: both("27.418", "27.413") }));
    expect(disagree.minutes).toMatchObject({ value: 27418, confidence: "low" });

    const single = await refineParsedPage(minutes(27418), reader({ [key]: both("27.418", null) }));
    expect(single.minutes).toMatchObject({ value: 27418, confidence: "low" });
  });

  it("widens a crop with unexplained ink beside it and takes the complete-span reading", async () => {
    const parsed = page({
      topArtists: [{ value: "Genea", confidence: "low", source: src(box(100), "none", 24) }],
    });
    const narrow = partial("Nu Genea", "Genea");
    const span = checkTextSpan(narrow);
    expect(span.complete).toBe(false);
    const wideBox = extentToBox(box(100), narrow.evidence, span.extent);
    expect(wideBox.x0).toBeLessThan(box(100).x0);

    // Genişletilmiş okuma yoksa (ör. kırpılamadı) yüksek güven yok
    const unread = await refineParsedPage(parsed, reader({ [boxKey(box(100))]: narrow }));
    expect(unread.topArtists[0]).toMatchObject({ value: "Genea", confidence: "low" });

    const refined = await refineParsedPage(
      parsed,
      reader({ [boxKey(box(100))]: narrow, [boxKey(wideBox)]: both("Nu Genea", "Nu Genea") }),
    );
    expect(refined.topArtists[0]).toMatchObject({ value: "Nu Genea", confidence: "high" });

    // Geniş okuma dar okumayı içermiyorsa (başka satır) alan düşük güvenlidir
    const other = await refineParsedPage(
      parsed,
      reader({ [boxKey(box(100))]: narrow, [boxKey(wideBox)]: both("Nu Gerra", "Nu Gerra") }),
    );
    expect(other.topArtists[0]).toMatchObject({ value: "Genea", confidence: "low" });
  });

  it("rejects a widened read that absorbs the neighbouring column's rank digit (even inside the text)", async () => {
    const parsed = page({
      cardKind: "summary",
      topArtists: [{ value: "Yosun Ocak Band", confidence: "low", source: src(box(100), "none") }],
    });
    const narrow = partialRight("Yosun Ocak Band 3 Ef", "Yosun Ocak Band");
    const span = checkTextSpan(narrow);
    expect(span.complete).toBe(false);
    const wideBox = extentToBox(box(100), narrow.evidence, span.extent);
    expect(wideBox.x1).toBeGreaterThan(box(100).x1);
    for (const wideText of ["Yosun Ocak Band 3 Ef", "Yosun Ocak Band 3Ef", "Yosun Ocak Band • Ef"]) {
      const refined = await refineParsedPage(
        parsed,
        reader({ [boxKey(box(100))]: narrow, [boxKey(wideBox)]: both(wideText, wideText) }),
      );
      expect(refined.topArtists[0], wideText).toMatchObject({ value: "Yosun Ocak Band", confidence: "low" });
    }
    // Eklenen metin yalnız kelimeyse genişletilmiş okuma alınır
    const word = await refineParsedPage(
      parsed,
      reader({ [boxKey(box(100))]: narrow, [boxKey(wideBox)]: both("Yosun Ocak Band Ef", "Yosun Ocak Band Ef") }),
    );
    expect(word.topArtists[0]).toMatchObject({ value: "Yosun Ocak Band Ef", confidence: "high" });
  });

  it("never gives HIGH to a value with a rank-like token between words, on the page or in the crop", async () => {
    const merged = "Mavi Okyanus 2 GECE YARISI";
    const fromPage = await refineParsedPage(
      page({ cardKind: "summary", topArtists: [{ value: merged, confidence: "high", source: src(box(100), "none") }] }),
      reader({ [boxKey(box(100))]: both(merged, merged) }),
    );
    expect(fromPage.topArtists[0]).toMatchObject({ value: merged, confidence: "low" });
    // Sayfa değerinde ortada sıra belirteci var, kırpma okuması temiz: yine yüksek güven yok
    const pageOnly = await refineParsedPage(
      page({ cardKind: "summary", topArtists: [{ value: "Lale 2 Kuzey", confidence: "low", source: src(box(100), "none") }] }),
      reader({ [boxKey(box(100))]: both("Lale Kuzey", "Lale Kuzey") }),
    );
    expect(pageOnly.topArtists[0].confidence).toBe("low");
    // Sayfa değeri temiz, kırpma okuması ortada sıra biçimli belirteç gösteriyor
    const cropOnly = await refineParsedPage(
      page({
        cardKind: "summary",
        topArtists: [{ value: "Mavi Okyanus Ekibi", confidence: "high", source: src(box(100), "none") }],
      }),
      reader({ [boxKey(box(100))]: both("Mavi Okyanus 2 Ekibi", "Mavi Okyanus 2 Ekibi") }),
    );
    expect(cropOnly.topArtists[0].confidence).toBe("low");
    // Kenardaki rakam bu kurala girmez
    const edge = await refineParsedPage(
      page({ topArtists: [{ value: "Kervan 5", confidence: "high", source: src(box(100), "none") }] }),
      reader({ [boxKey(box(100))]: both("Kervan 5", "Kervan 5") }),
    );
    expect(edge.topArtists[0]).toMatchObject({ value: "Kervan 5", confidence: "high" });
  });

  it("never gives HIGH when the crop has no ink context to prove the span complete", async () => {
    const reading = both("Kuzey Rüzgarı", "Kuzey Rüzgarı");
    const withoutContext: LineReading = { ...reading, evidence: { ...reading.evidence, context: undefined } };
    const refined = await refineParsedPage(
      page({ topArtists: [{ value: "Kuzey Rüzgarı", confidence: "high", source: src(box(100), "none") }] }),
      reader({ [boxKey(box(100))]: withoutContext }),
    );
    expect(refined.topArtists[0]).toMatchObject({ value: "Kuzey Rüzgarı", confidence: "low" });
  });

  it("needs a matching full-span re-read before a low-confidence page line can be HIGH", async () => {
    const parsed = page({
      topArtists: [{ value: "Kuzey Rüzgarı", confidence: "low", source: src(box(100), "none", 30) }],
    });
    const narrow = both("Kuzey Rüzgarı", "Kuzey Rüzgarı");
    const fullBox = probeBox(box(100), narrow.evidence);
    expect(fullBox).not.toBeNull();
    const key = boxKey(fullBox ?? box(100));

    const unconfirmed = await refineParsedPage(parsed, reader({ [boxKey(box(100))]: narrow }));
    expect(unconfirmed.topArtists[0]).toMatchObject({ value: "Kuzey Rüzgarı", confidence: "low" });

    const differs = await refineParsedPage(
      parsed,
      reader({ [boxKey(box(100))]: narrow, [key]: both("Kuzey Rüzgan", "Kuzey Rüzgan") }),
    );
    expect(differs.topArtists[0]).toMatchObject({ confidence: "low" });

    const confirmed = await refineParsedPage(
      parsed,
      reader({ [boxKey(box(100))]: narrow, [key]: both("Kuzey Rüzgarı", "Kuzey Rüzgarı") }),
    );
    expect(confirmed.topArtists[0]).toMatchObject({ value: "Kuzey Rüzgarı", confidence: "high" });
  });

  it("minutes stay low when unexplained ink sits beside the number", async () => {
    const parsed = page({
      cardKind: "minutes",
      minutes: { value: 418, confidence: "high", source: src(box(100), "none") },
    });
    const refined = await refineParsedPage(parsed, reader({ [boxKey(box(100))]: partial("27 418", "418") }));
    expect(refined.minutes).toMatchObject({ value: 418, confidence: "low" });
  });

  it("re-applies the gates after refinement: a truncated crop reading is canonical and low", async () => {
    const parsed = page({
      cardKind: "top_genre",
      topGenre: { value: "Indie Pop", confidence: "high", source: src(box(100), "none") },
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

  it("addsRankOrSymbolToken flags a digit, rank-like token or lone symbol the widened read added anywhere", () => {
    expect(addsRankOrSymbolToken("Yosun Ocak Band", "Yosun Ocak Band 3 Ef")).toBe(true);
    expect(addsRankOrSymbolToken("Ocak Band", "Yosun 3 Ocak Band")).toBe(true);
    expect(addsRankOrSymbolToken("Yosun Ocak", "Yosun Ocak 3Ef")).toBe(true);
    expect(addsRankOrSymbolToken("Yosun Ocak", "Yosun Ocak •")).toBe(true);
    expect(addsRankOrSymbolToken("Genea", "Nu Genea")).toBe(false);
    // Dar okumada zaten olan belirteç eklenmiş sayılmaz
    expect(addsRankOrSymbolToken("Kervan 5", "Lale Kervan 5")).toBe(false);
  });

  it("hasInteriorRankToken finds a lone 1–5 between words only", () => {
    expect(hasInteriorRankToken("Mavi Okyanus 2 GECE YARISI")).toBe(true);
    expect(hasInteriorRankToken("Lale 3. Kuzey")).toBe(true);
    expect(hasInteriorRankToken("Lale #4 Kuzey")).toBe(true);
    expect(hasInteriorRankToken("Kervan 5")).toBe(false);
    expect(hasInteriorRankToken("2 Kervan")).toBe(false);
    expect(hasInteriorRankToken("Lale 21 Kuzey")).toBe(false);
    expect(hasInteriorRankToken("Lale 7 Kuzey")).toBe(false);
    // Ayraçlı biçimler: virgül, noktalı virgül, kesme, tırnak, eğik çizgi (ortada ve sonda)
    for (const value of ["KUZEY 3, VADI", "KUZEY 3; VADI", "KUZEY 3' VADI", "KUZEY 3’ VADI", 'KUZEY 3" VADI', "KUZEY 3/ VADI", "KUZEY 3,Ef", "KUZEY 3,", "KUZEY 3/"]) {
      expect(hasInteriorRankToken(value), value).toBe(true);
    }
    // Ek ayraçlar: ‘ “ ´ ` · * _ – — ! | \ (ortada, sonda ve harfe bitişik)
    for (const sep of ["‘", "“", "´", "`", "·", "*", "_", "–", "—", "!", "|", "\\"]) {
      for (const value of [`KUZEY 3${sep} VADI`, `KUZEY 3${sep}`, `KUZEY 3${sep}Ef`]) {
        expect(hasInteriorRankToken(value), value).toBe(true);
      }
    }
    // J7: kapanış ve açılı tırnaklar (” „ ‚ « » ‹ ›) da ayraçtır (f3f18b3'te sıra biçimli sayılmıyordu)
    for (const sep of ["”", "„", "‚", "«", "»", "‹", "›"]) {
      for (const value of [`KUZEY 3${sep} VADI`, `KUZEY 3${sep}`, `KUZEY 3${sep}Ef`]) {
        expect(hasInteriorRankToken(value), value).toBe(true);
      }
    }
    // "No." biçimi kapsam dışıdır
    expect(hasInteriorRankToken("Lale No.3")).toBe(false);
  });

  it("minutesValuesInText reads grouped numbers and skips noisy digits", () => {
    expect(minutesValuesInText("27.418")).toEqual([27418]);
    expect(minutesValuesInText("18,642 minutes")).toEqual([18642]);
    // Gürültülü rakamlı öbek bütün olarak okunmaz; iki motorun tek ve aynı değeri koşulu sağlanmaz
    expect(minutesValuesInText("42,l8O")).not.toContain(42180);
  });
});

describe("soft column bounds in refinement", () => {
  it("widening never reads past a soft bound: the field stays LOW and no wider crop is requested", async () => {
    const narrow = partialRight("KUZEY TEPE", "KUZEY");
    // Alan kutusu kırpma çerçevesindeki satır kutusuyla aynı genişlikte; tahmini sınır kutunun 4 px sağında
    const lineBox = narrow.evidence.lineBox;
    const fieldBox: OcrBbox = { x0: 100, y0: 100, x1: 100 + lineBox.x1 - lineBox.x0, y1: 130 };
    const soft = fieldBox.x1 + 4;
    const parsed = page({
      cardKind: "summary",
      topArtists: [
        {
          value: "KUZEY",
          confidence: "low",
          source: { ...src(fieldBox, "none"), bounds: { left: null, right: soft, leftKind: "soft", rightKind: "soft" } },
        },
      ],
    });
    const span = checkTextSpan(narrow);
    expect(span.complete).toBe(false);
    const unclipped = extentToBox(fieldBox, narrow.evidence, span.extent);
    expect(unclipped.x1).toBeGreaterThan(soft);
    const requested: OcrBbox[] = [];
    const lines: Record<string, LineReading> = {
      [boxKey(fieldBox)]: narrow,
      // Sınırın ötesini okuyan geniş kırpma tam ve iki motorda aynı olurdu
      [boxKey(unclipped)]: both("KUZEY TEPE", "KUZEY TEPE"),
    };
    const tracking: LineReader = {
      readLine: async (b) => {
        requested.push(b);
        return lines[boxKey(b)] ?? null;
      },
      readRankDigit: async () => null,
    };
    const refined = await refineParsedPage(parsed, tracking);
    expect(refined.topArtists[0]).toMatchObject({ value: "KUZEY", confidence: "low" });
    for (const b of requested) expect(b.x1, boxKey(b)).toBeLessThanOrEqual(soft);
  });
});

describe("rank-like and symbol tokens after the first word", () => {
  const artistPage = (value: string) =>
    page({ cardKind: "summary", topArtists: [{ value, confidence: "high", source: src(box(100), "none") }] });

  it.each(["KUZEY 2HAYALE", "KUZEY 3EF", "KUZEY (3) EF", "KUZEY 3: EF", "KUZEY • EF", "KUZEY ♪ EF"])(
    "'%s' read the same by the page and both engines is never HIGH",
    async (value) => {
      const refined = await refineParsedPage(artistPage(value), reader({ [boxKey(box(100))]: both(value, value) }));
      expect(refined.topArtists[0]).toMatchObject({ value, confidence: "low" });
    },
  );

  it.each(["2hayale", "3ef", "3.ef", "3-Ef", "|3Ef", "(3)Ef", "#3ef", "3,Ef", "3;Ef", "3'Ef", "3’Ef", '3"Ef', "3/Ef", "3‘Ef", "3“Ef", "3´Ef", "3`Ef", "3·Ef", "3*Ef", "3_Ef", "3–Ef", "3—Ef", "3!Ef", "3|Ef", "3\\Ef"])(
    "a widened read that adds '%s' is rejected",
    async (added) => {
      const parsed = page({
        cardKind: "summary",
        topArtists: [{ value: "KUZEY", confidence: "low", source: src(box(100), "none") }],
      });
      const narrow = partialRight(`KUZEY ${added}`, "KUZEY");
      const span = checkTextSpan(narrow);
      expect(span.complete).toBe(false);
      const wideBox = extentToBox(box(100), narrow.evidence, span.extent);
      const wide = `KUZEY ${added}`;
      expect(addsRankOrSymbolToken("KUZEY", wide)).toBe(true);
      const refined = await refineParsedPage(
        parsed,
        reader({ [boxKey(box(100))]: narrow, [boxKey(wideBox)]: both(wide, wide) }),
      );
      expect(refined.topArtists[0]).toMatchObject({ value: "KUZEY", confidence: "low" });
    },
  );

  it("a trailing bare digit with a word 55–90 px to its right (no column bound) is never HIGH ('KUZEY 3 … Vadi')", async () => {
    // Harf boyu 30: temiz mesafe 90 px. Rakamın sağında, bir zincir aralığından uzakta bir kelime
    for (const gap of [55, 70, 88]) {
      const base = both("KUZEY 3", "KUZEY 3");
      const context = base.evidence.context;
      if (!context) throw new Error("context");
      const x = base.evidence.lineBox.x1 + gap;
      const word = { x0: x, y0: 10, x1: x + 12, y1: 40, area: 360, neckY: null };
      const reading: LineReading = { ...base, evidence: { ...base.evidence, context: { ...context, components: [...context.components, word] } } };
      const refined = await refineParsedPage(artistPage("KUZEY 3"), reader({ [boxKey(box(100))]: reading }));
      expect(refined.topArtists[0], `gap ${gap}`).toMatchObject({ value: "KUZEY 3", confidence: "low" });
    }
  });

  it("controls stay HIGH-eligible: a trailing bare digit ('Maroon 5') and a first-token '2Pac'", async () => {
    for (const value of ["Maroon 5", "2Pac", "2Pac Ekibi"]) {
      const refined = await refineParsedPage(artistPage(value), reader({ [boxKey(box(100))]: both(value, value) }));
      expect(refined.topArtists[0], value).toMatchObject({ value, confidence: "high" });
    }
    // Rakamsız düz kelime eklemek serbest (düşmüş kelimeyi geri almak genişletmenin amacıdır)
    expect(addsRankOrSymbolToken("Genea", "Nu Genea")).toBe(false);
  });

  it("a crop that reads the row's glued rank digit back into the value ('2HAYALE DALDIM') is never HIGH", async () => {
    // Ayrıştırıcı sıra önekini ayırdı ("HAYALE DALDIM"); kırpma satırın rakamını da gördü
    const parsed = page({ topArtists: [{ value: "HAYALE DALDIM", confidence: "high", source: src(box(100), "none") }] });
    for (const crop of ["2HAYALE DALDIM", "2hayale daldim"]) {
      const refined = await refineParsedPage(parsed, reader({ [boxKey(box(100))]: both(crop, crop) }));
      expect(refined.topArtists[0].confidence, crop).toBe("low");
    }
    const clean = await refineParsedPage(parsed, reader({ [boxKey(box(100))]: both("HAYALE DALDIM", "HAYALE DALDIM") }));
    expect(clean.topArtists[0]).toMatchObject({ value: "HAYALE DALDIM", confidence: "high" });
  });
});
