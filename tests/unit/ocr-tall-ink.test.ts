import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, type OcrBbox } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { NO_BOUNDS, type RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage, type LineReader } from "@/lib/ocr/refine";
import type { FieldSource, ParsedPage } from "@/lib/ocr/wrapped-parser";
import { FIXTURE_DIR, inkBox, loadLayout, union, type LayoutRects } from "./ocr-layout-fixture";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba } from "./ocr-node-engines";

/**
 * Satırdan uzun mürekkep açıklık zincirinden düşmez (canlı Tesseract + Paddle; uydurma dizgeler,
 * `tallInkLines`, generate-fixtures.mjs; Helvetica, Arial, Georgia, Futura, Gill Sans, Avenir Next).
 * Sayfa geçişi yalnız kalan kelimeleri kapsar: "mor (Live)" satırında yalnız "mor". Kalan kelimeler yalnız
 * x-yüksekliğindeki harflerden oluşursa satır kutusu x-yüksekliği boyundadır; parantez, köşeli parantez,
 * eğik çizgi, "$", "{}" bu kutunun 1,25 katını aşar ve eskiden metin sayılmazdı (daf207d'de "mor" HIGH).
 * Eksik değer asla yüksek güvenli olmaz. Şarkı listesi girişinde (başlık + sanatçı) başlığın düşmüş
 * "(Remix)"i de girişi yüksek güvenli yapmaz.
 */

const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface TallRow {
  font: string;
  size: number;
  words: string[];
  drop: "first" | "last";
}

interface TallPair {
  font: string;
  size: number;
  title: string[];
  artist: string[];
}

const DATA = (
  JSON.parse(readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8")) as {
    tallInkLines: { file: string; layout: string; rows: TallRow[]; pairs: TallPair[] };
  }
).tallInkLines;

function source(box: OcrBbox): FieldSource {
  return { box, rankInferred: false, layoutLow: false, bounds: NO_BOUNDS, pageConfidence: 90 };
}

function artistPage(value: string, box: OcrBbox): ParsedPage {
  return {
    cardKind: "top_artists",
    topArtists: [{ value, confidence: "low", source: source(box) }],
    topTracks: [],
    minutes: null,
    topGenre: null,
    year: null,
    rankChecks: [],
  };
}

describe("tall ink stays in the span chain (live engines)", () => {
  let worker: Worker;
  let paddle: PaddleRecognizer;
  let image: RgbaImage;
  let rects: LayoutRects;

  beforeAll(async () => {
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, { langPath: LANG_DIR, gzip: true, cacheMethod: "none" });
    paddle = await createNodePaddle();
    image = await loadImageRgba(resolve(FIXTURE_DIR, DATA.file));
    rects = loadLayout(DATA.layout);
  }, 120_000);

  afterAll(async () => {
    await worker?.terminate();
    await paddle?.release();
  });

  const liveReader = (): LineReader => createLiveLineReader(image, { tesseract: createNodeTesseractRecognizer(worker), paddle });

  /** Kalan kelimelerin sayfa geçişi kutusu: mürekkep kutularının birleşimi + 1 px */
  function keptBox(prefix: string, keep: readonly number[]): OcrBbox {
    const kept = union(...keep.map((w) => inkBox(image, rects, `${prefix}w${w}`)));
    return { x0: kept.x0 - 1, y0: kept.y0 - 1, x1: kept.x1 + 1, y1: kept.y1 + 1 };
  }

  it("covers the required strings in at least five fonts", () => {
    const fonts = new Set(DATA.rows.map((row) => row.font));
    expect(fonts.size).toBeGreaterThanOrEqual(5);
    for (const text of ["mor (Live)", "nova [bd]", "(Live) mor", "sus (feat. Bora)", "nova $ky", "KUZEY / AB", "Kestane / AB", "Kestane {x}"]) {
      expect(DATA.rows.filter((row) => row.words.join(" ") === text).length, text).toBe(fonts.size);
    }
  });

  it.each(DATA.rows.map((row, r) => [`${row.font} ${row.size}`, row.words.join(" "), row.drop, r] as const))(
    "%s: '%s' with the %s word dropped is never a truncated HIGH",
    async (_font, full, drop, r) => {
      const words = DATA.rows[r].words;
      const all = words.map((_, w) => w);
      // Düşen kelime: ilk ya da son (sonra gelen tüm ek kelimeler de düşer: "sus (feat. Bora)" → "sus")
      const keep = drop === "first" ? all.slice(1) : [0];
      const value = keep.map((w) => words[w]).join(" ");
      const item = (await refineParsedPage(artistPage(value, keptBox(`r${r}`, keep)), liveReader())).topArtists[0];
      expect(item.confidence === "high" && item.value !== full, JSON.stringify(item)).toBe(false);
    },
    120_000,
  );

  it.each(DATA.pairs.map((pair, p) => [`${pair.font} ${pair.size}`, p] as const))(
    "%s: a top-songs entry whose title lost '(Remix)' is never HIGH with the truncated title",
    async (_font, p) => {
      const pair = DATA.pairs[p];
      const title = pair.title.join(" ");
      const artist = pair.artist.join(" ");
      const page: ParsedPage = {
        cardKind: "top_tracks",
        topArtists: [],
        topTracks: [
          {
            title: pair.title[0],
            artist,
            confidence: "low",
            titleSource: source(keptBox(`p${p}t`, [0])),
            artistSource: source(keptBox(`p${p}a`, pair.artist.map((_, w) => w))),
          },
        ],
        minutes: null,
        topGenre: null,
        year: null,
        rankChecks: [],
      };
      const track = (await refineParsedPage(page, liveReader())).topTracks[0];
      expect(track.confidence === "high" && (track.title !== title || track.artist !== artist), JSON.stringify(track)).toBe(false);
    },
    120_000,
  );
});
