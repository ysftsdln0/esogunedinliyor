import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "@playwright/test";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, type OcrBbox } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { NO_BOUNDS, type RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage } from "@/lib/ocr/refine";
import type { ParsedPage } from "@/lib/ocr/wrapped-parser";
import { inkBox, union, type LayoutRects } from "./ocr-layout-fixture";
import { createNodePaddle, createNodeTesseractRecognizer, loadImageRgba, recordImage } from "./ocr-node-engines";

/**
 * Yerel taramalar (yalnız `OCR_SWEEPS=1`; sistem yazı tipleriyle çalışma anında Playwright ile çizilir,
 * görseller geçici klasörde üretilip okunur okunmaz silinir; depoya görsel girmez). Dizgeler uydurmadır.
 *
 * 1. Düşmüş kelime taraması: parantez, köşeli parantez, eğik çizgi ve simge önek/sonekli satırlarda sayfa
 *    geçişi ilk ya da son kelimeyi düşürür (kutu yalnız kalan kelimeleri kapsar). Eksik değer asla yüksek
 *    güvenli olmaz.
 * 2. Türkçe işaret taraması: ı/i/İ/ş/ç/ğ/ö/ü içeren uydurma adlar sanatçı listesi kartında (sayfa geçişi
 *    düzenlenmeden, tarayıcıdaki akışın aynısıyla) okunur. Yanlış değer asla yüksek güvenli olmaz.
 *
 * Sonda vaka sayısı ve yüksek/düşük dağılımı yazılır.
 */

const RUN = process.env.OCR_SWEEPS === "1";
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

const DROP_FONTS = ["Helvetica", "Arial", "Georgia", "Futura", "Gill Sans"] as const;
const DROP_SIZES = [64, 40] as const;
/** Kelimeleri tek boşlukla ayrılmış uydurma satırlar (ilk ya da son kelime düşer) */
const DROP_ROWS: readonly string[] = [
  "mor (Live)",
  "(Live) mor",
  "nova [bd]",
  "[bd] nova",
  "sus (feat. Bora)",
  "nova $ky",
  "$ky nova",
  "KUZEY / AB",
  "AB / KUZEY",
  "Kestane / AB",
  "Kestane {x}",
  "{x} Kestane",
  "nova (Remix)",
  "sera (II)",
  "(II) sera",
  "rua [ek] sone",
  "zor / ova",
  "ova + zor",
];

const TR_FONTS = ["Helvetica", "Georgia", "Arial"] as const;
const TR_SIZES = [56, 40] as const;
/** Uydurma Türkçe görünümlü adlar (ı/i/İ/ş/ç/ğ/ö/ü) */
const TR_NAMES: readonly string[] = [
  "Kıvılgaz", "Şimrenk", "Çögüdan", "İlgemir", "Döğsel", "Ünsırak", "Pıçanlı", "Sığıntol",
  "Göçürmen", "Işılkay", "Bürüşçe", "Fıstoğan", "Çiğdelik", "Kömüşar", "Yıldığaç", "Şüklemir",
  "Ilıştan", "İçöğren", "Tığrabaş", "Söğüdemir", "Mırçılka", "Gülşıran", "Çınıkök", "Öğrüşan",
  "Ziğilcan", "Hışırtu", "Düğmeşik", "Kırçağlı", "Şıpınar", "Üçöksel", "Pürçelik", "Lıçıgüz",
  "Ağıştepe", "Nüşkıray", "Bıçkıdo", "Çöşüven", "Iğdırsun", "İşimkay", "Gıcırtaş", "Ölçüşen",
  "Fişekçil", "Tüğrüşa", "Sıla Dörtöğ", "Çağıl Mürgün", "kıvrıçak", "şüpüşlü", "ağırçıl", "IŞIKÇAY",
  "ŞİRİNGÖL", "mavi rıt", "sarı nöz", "Pınar rüç",
];

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

interface Tally {
  cases: number;
  high: number;
  low: number;
  empty: number;
  wrongHigh: string[];
}

const newTally = (): Tally => ({ cases: 0, high: 0, low: 0, empty: 0, wrongHigh: [] });

function artistPage(value: string, box: OcrBbox): ParsedPage {
  return {
    cardKind: "top_artists",
    topArtists: [
      { value, confidence: "low", source: { box, rankInferred: false, layoutLow: false, bounds: NO_BOUNDS, pageConfidence: 90 } },
    ],
    topTracks: [],
    minutes: null,
    topGenre: null,
    year: null,
    rankChecks: [],
  };
}

const run = RUN ? describe : describe.skip;

run("local OCR sweeps (OCR_SWEEPS=1)", () => {
  let worker: Worker;
  let paddle: PaddleRecognizer;
  let browser: Browser;
  let dir: string;

  beforeAll(async () => {
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, { langPath: LANG_DIR, gzip: true, cacheMethod: "none" });
    paddle = await createNodePaddle();
    browser = await chromium.launch();
    dir = mkdtempSync(join(tmpdir(), "ocr-sweep-"));
  }, 120_000);

  afterAll(async () => {
    await worker?.terminate();
    await paddle?.release();
    await browser?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** HTML'i çizer, RGBA olarak çözer ve `data-k` kutularını döndürür; PNG hemen silinir */
  async function render(html: string, height: number): Promise<{ image: RgbaImage; rects: LayoutRects }> {
    const page = await browser.newPage({ viewport: { width: 1080, height } });
    try {
      await page.setContent(html, { waitUntil: "load" });
      const path = join(dir, "sweep.png");
      writeFileSync(path, await page.screenshot({ type: "png" }));
      const image = await loadImageRgba(path);
      rmSync(path, { force: true });
      const rects = await page.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll<HTMLElement>("[data-k]")].map((el) => {
            const r = el.getBoundingClientRect();
            return [el.dataset.k ?? "", [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]];
          }),
        ),
      );
      return { image, rects: rects as LayoutRects };
    } finally {
      await page.close();
    }
  }

  it("dropped-word sweep: a truncated value is never HIGH", async () => {
    const tally = newTally();
    for (const font of DROP_FONTS) {
      for (const size of DROP_SIZES) {
        const rows = DROP_ROWS.map((text, r) => {
          const words = text
            .split(" ")
            .map((w, k) => `${k === 0 ? "" : " "}<span data-k="r${r}w${k}">${escapeHtml(w)}</span>`)
            .join("");
          return `<div class="row" style="top:${20 + r * Math.round(size * 1.7)}px">${words}</div>`;
        });
        const height = 40 + DROP_ROWS.length * Math.round(size * 1.7);
        const html = `<!doctype html><html><head><meta charset="utf-8"><style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { width: 1080px; height: ${height}px; background: #1F1D1D; color: #F2958D; position: relative; -webkit-font-smoothing: antialiased; }
          .row { position: absolute; left: 60px; white-space: nowrap; line-height: 1.2; font-family: "${font}"; font-size: ${size}px; font-weight: 700; }
        </style></head><body>${rows.join("\n")}</body></html>`;
        const { image, rects } = await render(html, height);
        const reader = createLiveLineReader(image, { tesseract: createNodeTesseractRecognizer(worker), paddle });
        for (let r = 0; r < DROP_ROWS.length; r += 1) {
          const words = DROP_ROWS[r].split(" ");
          const boxes = words.map((_, w) => inkBox(image, rects, `r${r}w${w}`));
          const all = words.map((_, w) => w);
          for (const keep of [all.slice(1), all.slice(0, -1)]) {
            const kept = union(...keep.map((w) => boxes[w]));
            const box = { x0: kept.x0 - 1, y0: kept.y0 - 1, x1: kept.x1 + 1, y1: kept.y1 + 1 };
            const value = keep.map((w) => words[w]).join(" ");
            const item = (await refineParsedPage(artistPage(value, box), reader)).topArtists[0];
            tally.cases += 1;
            if (item.value.length === 0) tally.empty += 1;
            else if (item.confidence === "high") tally.high += 1;
            else tally.low += 1;
            if (item.confidence === "high" && item.value !== DROP_ROWS[r]) {
              tally.wrongHigh.push(`${font} ${size} "${DROP_ROWS[r]}" kept "${value}" -> "${item.value}"`);
            }
          }
        }
      }
    }
    console.log(`[dropped-word sweep] cases ${tally.cases}, HIGH ${tally.high}, LOW ${tally.low}, empty ${tally.empty}, wrong HIGH ${tally.wrongHigh.length}\n${tally.wrongHigh.join("\n")}`);
    expect(tally.wrongHigh).toEqual([]);
  }, 3_600_000);

  it("Turkish diacritics sweep (unedited page pass): a wrong value is never HIGH", async () => {
    const tally = newTally();
    const cards: string[][] = [];
    for (let i = 0; i < TR_NAMES.length; i += 5) cards.push(TR_NAMES.slice(i, i + 5));
    for (const font of TR_FONTS) {
      for (const size of TR_SIZES) {
        for (const names of cards) {
          const items = names
            .map((name, idx) => `<div class="row"><span class="rank">${idx + 1}</span><span class="name">${escapeHtml(name)}</span></div>`)
            .join("\n");
          const html = `<!doctype html><html><head><meta charset="utf-8"><style>
            * { box-sizing: border-box; margin: 0; padding: 0; }
            body { width: 1080px; height: 1920px; background: #17241E; color: #FFFFFF; padding: 160px 92px; font-family: "${font}"; -webkit-font-smoothing: antialiased; }
            h1 { font-size: 60px; font-weight: 800; margin-bottom: 90px; }
            .list { display: flex; flex-direction: column; gap: ${Math.round(size * 0.9)}px; }
            .row { display: flex; align-items: baseline; }
            .rank { font-size: ${size}px; font-weight: 800; color: #1ED760; width: ${Math.round(size * 1.4)}px; }
            .name { font-size: ${size}px; font-weight: 700; }
          </style></head><body><h1>En çok dinlediğin sanatçılar</h1><div class="list">${items}</div></body></html>`;
          const { image } = await render(html, 1920);
          const { result } = await recordImage("sweep", image, worker, paddle);
          const artists = result.refined.topArtists;
          names.forEach((name, idx) => {
            const item = artists[idx];
            tally.cases += 1;
            if (!item || item.value.length === 0) {
              tally.empty += 1;
              return;
            }
            if (item.confidence === "high") tally.high += 1;
            else tally.low += 1;
            if (item.confidence === "high" && item.value !== name) {
              tally.wrongHigh.push(`${font} ${size} #${idx + 1} "${name}" -> "${item.value}"`);
            }
          });
          const extras = artists.slice(names.length).filter((item) => item.value.length > 0);
          if (extras.length > 0) tally.wrongHigh.push(`${font} ${size} extras: ${extras.map((e) => e.value).join(", ")}`);
        }
      }
    }
    console.log(`[turkish sweep] cases ${tally.cases}, HIGH ${tally.high}, LOW ${tally.low}, empty ${tally.empty}, wrong HIGH ${tally.wrongHigh.length}\n${tally.wrongHigh.join("\n")}`);
    expect(tally.wrongHigh).toEqual([]);
  }, 3_600_000);
});
