import { describe, expect, it } from "vitest";
import { parseWrappedPage, type OcrLine, type OcrPage } from "@/lib/ocr";
import type { RankDigitReading } from "@/lib/ocr/line-engines";
import type { LineEvidence } from "@/lib/ocr/line-image";
import type { EngineReading, LineReading } from "@/lib/ocr/line-merge";
import { boxKey, refineParsedPage, type LineReader } from "@/lib/ocr/refine";
import type { ParsedPage } from "@/lib/ocr/wrapped-parser";

/**
 * Şarkı listesi kartı şablonu (uydurma adlar): sıra sütunu x 60–80 | kapak x 100–190 | metin x 210.
 * Her sıra 120 px; başlık satırı ve 34 px altında sanatçı satırı.
 */

interface WordSpec {
  text: string;
  x0: number;
  x1: number;
}

function line(text: string, y: number, x0: number, x1: number, height = 24, confidence = 93): OcrLine {
  return { text, confidence, bbox: { x0, y0: y, x1, y1: y + height } };
}

/** Kelime kutulu satır (kapak kırıntısı kelimesi ayrı kelime olarak okunur) */
function wordsLine(words: readonly WordSpec[], y: number, height = 24, confidence = 93): OcrLine {
  return {
    text: words.map((w) => w.text).join(" "),
    confidence,
    bbox: { x0: words[0].x0, y0: y, x1: words[words.length - 1].x1, y1: y + height },
    words: words.map((w) => ({ text: w.text, confidence, bbox: { x0: w.x0, y0: y, x1: w.x1, y1: y + height } })),
  };
}

const ROW = (rank: number): number => 300 + (rank - 1) * 120;

const TITLES = ["Gece Feneri", "Mavi Kapı", "Sessiz Liman", "Kırık Saat", "Uzak Ada"];
const ARTISTS = ["Ada Sahil", "Kum Tepesi", "Dalga Sesi", "Yel Değirmeni", "Ay Işığı"];

function row(rank: number, x0 = 210): OcrLine[] {
  const y = ROW(rank);
  return [
    line(TITLES[rank - 1], y, x0, x0 + 180),
    line(ARTISTS[rank - 1], y + 34, x0, x0 + 160, 20),
  ];
}

function page(lines: OcrLine[]): OcrPage {
  return { width: 925, height: 2000, lines: [line("My Top Songs", 150, 60, 400, 40), ...lines] };
}

function rankDigit(rank: number): OcrLine {
  return line(String(rank), ROW(rank), 60, 80);
}

describe("song list with a cover column", () => {
  it("keeps clean rows certain", () => {
    const parsed = parseWrappedPage(page([1, 2, 3, 4, 5].flatMap((r) => [rankDigit(r), ...row(r)])));
    expect(parsed.topTracks.map((t) => [t.title, t.artist, t.confidence])).toEqual(
      TITLES.map((title, i) => [title, ARTISTS[i], "high"]),
    );
    expect(parsed.topTracks.every((t) => t.titleSource?.layoutLow === false && !t.titleSource.rankInferred)).toBe(true);
  });

  it("marks a row low when cover crumb words were trimmed from its line", () => {
    const y = ROW(2);
    const lines = [1, 3, 4, 5].flatMap((r) => [rankDigit(r), ...row(r)]);
    lines.push(
      rankDigit(2),
      wordsLine(
        [
          { text: "XN", x0: 150, x1: 180 },
          { text: "Mavi", x0: 210, x1: 270 },
          { text: "Kapı", x0: 280, x1: 340 },
        ],
        y,
      ),
      wordsLine(
        [
          { text: "Kum", x0: 210, x1: 260 },
          { text: "Tepesi", x0: 270, x1: 350 },
        ],
        y + 34,
        20,
      ),
    );
    const parsed = parseWrappedPage(page(lines));
    const second = parsed.topTracks[1];
    expect([second.title, second.artist]).toEqual(["Mavi Kapı", "Kum Tepesi"]);
    expect(second.titleSource?.layoutLow).toBe(true);
    expect(second.artistSource?.layoutLow).toBe(true);
    expect(second.confidence).toBe("low");
    expect(parsed.topTracks[0].confidence).toBe("high");
  });

  it("marks a row low when a cover crumb line ends within one line height of the text", () => {
    const lines = [1, 2, 3, 4, 5].flatMap((r) => [rankDigit(r), ...row(r)]);
    lines.push(line("ve", ROW(4) + 2, 170, 196, 20, 40));
    const parsed = parseWrappedPage(page(lines));
    expect(parsed.topTracks[3].title).toBe("Kırık Saat");
    expect(parsed.topTracks[3].titleSource?.layoutLow).toBe(true);
    expect(parsed.topTracks[3].confidence).toBe("low");
    expect(parsed.topTracks[2].confidence).toBe("high");
  });

  it("infers a row whose rank digit is unreadable from the row pitch, at low confidence with a digit re-read", () => {
    // 3. sıranın rakamı okunamadı (küçük işaret); metin sütunu biraz kaymış (kapak kırıntısı yok)
    const lines = [1, 2, 4, 5].flatMap((r) => [rankDigit(r), ...row(r)]);
    lines.push(line("~", ROW(3) + 6, 62, 76, 10, 30), ...row(3, 240));
    const parsed = parseWrappedPage(page(lines));
    const third = parsed.topTracks[2];
    expect([third.title, third.artist]).toEqual([TITLES[2], ARTISTS[2]]);
    // Yalnız sıra çıkarımı gerekçesi: rakam doğrulaması kaldırabilir; yerleşim gerekçesi yok
    expect(third.titleSource?.rankInferred).toBe(true);
    expect(third.titleSource?.layoutLow).toBe(false);
    expect(third.confidence).toBe("low");
    expect(parsed.rankChecks).toContainEqual(expect.objectContaining({ list: "tracks", index: 2, rank: 3 }));
  });

  it("inferred rank + cover crumb stays LOW after the rank digit is confirmed", async () => {
    // 3. satır: sıra rakamı okunamadı ("~") VE metnin hemen solunda bir kapak kırıntısı satırı var.
    // Rakam doğrulaması yalnız sıra çıkarımı gerekçesini kaldırır; kapak sütunu gerekçesi kalır.
    const lines = [1, 2, 4, 5].flatMap((r) => [rankDigit(r), ...row(r)]);
    lines.push(line("~", ROW(3) + 6, 62, 76, 10, 30), ...row(3, 240), line("ve", ROW(3) + 2, 200, 226, 20, 40));
    const parsed = parseWrappedPage(page(lines));
    const third = parsed.topTracks[2];
    expect([third.title, third.artist]).toEqual([TITLES[2], ARTISTS[2]]);
    expect(third.titleSource?.rankInferred).toBe(true);
    expect(third.titleSource?.layoutLow).toBe(true);
    expect(parsed.rankChecks).toContainEqual(expect.objectContaining({ list: "tracks", index: 2, rank: 3 }));

    const confirmed: RankDigitReading = { constrained: 3, free: null, paddle: "3", paddleAvailable: true };
    const refined = await refineParsedPage(parsed, agreeingReader(parsed, confirmed));
    expect(refined.topTracks[2]).toMatchObject({ title: TITLES[2], artist: ARTISTS[2], confidence: "low" });
    // Aynı okuyucuyla temiz satırlar yüksek güvenlidir (test okuyucusu çalışıyor)
    expect(refined.topTracks[0].confidence).toBe("high");
  });

  it("a confirmed inferred rank without any layout reason becomes HIGH", async () => {
    const lines = [1, 2, 4, 5].flatMap((r) => [rankDigit(r), ...row(r)]);
    lines.push(line("~", ROW(3) + 6, 62, 76, 10, 30), ...row(3, 240));
    const parsed = parseWrappedPage(page(lines));
    const confirmed: RankDigitReading = { constrained: 3, free: null, paddle: "3", paddleAvailable: true };
    const refined = await refineParsedPage(parsed, agreeingReader(parsed, confirmed));
    expect(refined.topTracks[2]).toMatchObject({ title: TITLES[2], confidence: "high" });
  });

  it("rank confirmation without Paddle (same-engine free read only) keeps the inferred row LOW", async () => {
    const lines = [1, 2, 4, 5].flatMap((r) => [rankDigit(r), ...row(r)]);
    lines.push(line("~", ROW(3) + 6, 62, 76, 10, 30), ...row(3, 240));
    const parsed = parseWrappedPage(page(lines));
    const weak: RankDigitReading = { constrained: 3, free: "3", paddle: null, paddleAvailable: false };
    const refined = await refineParsedPage(parsed, agreeingReader(parsed, weak));
    expect(refined.topTracks[2]).toMatchObject({ title: TITLES[2], confidence: "low" });
  });
});

/**
 * Sayfa değerini iki motorun aynen okuduğu, her alan kutusunda tam açıklıklı (yoklama bölgesi geniş)
 * okuyucu; sıra rakamı okuması verilir.
 */
function agreeingReader(parsed: ParsedPage, digit: RankDigitReading): LineReader {
  const texts = new Map<string, string>();
  for (const track of parsed.topTracks) {
    if (track.titleSource) texts.set(boxKey(track.titleSource.box), track.title);
    if (track.artistSource && track.artist !== null) texts.set(boxKey(track.artistSource.box), track.artist);
  }
  return {
    async readLine(box) {
      const text = texts.get(boxKey(box));
      return text === undefined ? null : agreeingReading(text);
    },
    async readRankDigit() {
      return digit;
    },
  };
}

function agreeingReading(text: string): LineReading {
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
    if (/[çşÇŞ]/u.test(ch)) components.push({ x0: x + 4, y0: 42, x1: x + 9, y1: 47, area: 25, neckY: null });
    glyphs.push({ ch, x0: x, x1: x + w });
    x += w + 2;
  }
  const engine = (): EngineReading => ({ text, confidence: 95, glyphs: [...glyphs] });
  const evidence: LineEvidence = {
    width: x + 8,
    height: 52,
    lineBox: { x0: 4, y0: 10, x1: x, y1: 40 },
    components,
    context: { x0: 4 - 45, x1: x + 45, components },
  };
  return { tesseract: engine(), paddle: engine(), evidence };
}
