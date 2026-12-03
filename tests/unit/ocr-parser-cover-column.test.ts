import { describe, expect, it } from "vitest";
import { parseWrappedPage, type OcrLine, type OcrPage } from "@/lib/ocr";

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
    expect(parsed.topTracks.every((t) => t.titleSource?.structuralLow === false)).toBe(true);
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
    expect(second.titleSource?.structuralLow).toBe(true);
    expect(second.artistSource?.structuralLow).toBe(true);
    expect(second.confidence).toBe("low");
    expect(parsed.topTracks[0].confidence).toBe("high");
  });

  it("marks a row low when a cover crumb line ends within one line height of the text", () => {
    const lines = [1, 2, 3, 4, 5].flatMap((r) => [rankDigit(r), ...row(r)]);
    lines.push(line("ve", ROW(4) + 2, 170, 196, 20, 40));
    const parsed = parseWrappedPage(page(lines));
    expect(parsed.topTracks[3].title).toBe("Kırık Saat");
    expect(parsed.topTracks[3].titleSource?.structuralLow).toBe(true);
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
    expect(third.titleSource?.structuralLow).toBe(true);
    expect(third.confidence).toBe("low");
    expect(parsed.rankChecks).toContainEqual(expect.objectContaining({ list: "tracks", index: 2, rank: 3 }));
  });
});
