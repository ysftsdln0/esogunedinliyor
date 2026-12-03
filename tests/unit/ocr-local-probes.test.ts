import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "@playwright/test";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, type OcrBbox, type OcrPage } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { NO_BOUNDS, type RgbaImage } from "@/lib/ocr/line-image";
import { createLiveLineReader } from "@/lib/ocr/pipeline";
import { refineParsedPage } from "@/lib/ocr/refine";
import type { ParsedPage } from "@/lib/ocr/wrapped-parser";
import { inkBox, union, type LayoutRects } from "./ocr-layout-fixture";
import {
  createNodePaddle,
  createNodeTesseractRecognizer,
  loadImageRgba,
  recordImage,
  type ImageRecording,
} from "./ocr-node-engines";

/**
 * Yerel yoklama aileleri (yalnız `OCR_SWEEPS=1`; `OCR_PROBE=P1,P3` yalnız seçilen aileleri koşar). Kartlar
 * sistem yazı tipleriyle çalışma anında Playwright ile çizilir; görseller geçici klasörde üretilip okunur
 * okunmaz silinir, depoya görsel girmez. Tüm dizgeler uydurmadır. Motorlar canlıdır (Tesseract + Paddle).
 *
 * - P1: sanatçı listesi, ı/i adları; üst satırın V/Y kolu, j ya da alt uzantısı nokta penceresine girer
 *   (F1). Helvetica, Arial, Trebuchet MS, Avenir Next, Verdana; aralık 0/70, satır yüksekliği 1,0–1,2,
 *   harf aralığı 0/−0,06em. Sayfa geçişi düzenlenmez.
 * - P2: kapaklı şarkı listesi, ı/i/İ başlık ve sanatçılar (F1 ve F3 şarkı vakaları). Düzenlenmez.
 * - P3: düşmüş tırnaklı/simge kelime (`“Ek”`, `‘ek’`, `°`, `%9`, `*`, `|`; önde ve arkada). Elle sayfa
 *   kutusu = kalan kelimenin mürekkebi ± 1 px (düşmüş kelime taramasının yöntemi), 7 yazı tipi.
 * - P4: kayıp boşluk (`su ra`, `mu ri`, `ay su`, `ova rn`, `sera r n`, `T ova`) sanatçı listesinde.
 *   Düzenlenmez.
 * - P5: alt uzantılı satırların altında `I`/`İ` ile başlayan adlar (F3 liste vakaları). Düzenlenmez.
 * - P6: şarkı listesinde sıra yuvaları (F5): düzenlenmemiş sayfa geçişi ve sayfa geçişinde sıra rakamının
 *   yanlış okunduğu, düştüğü ya da yinelendiği türevler.
 * - P7: üst üste binen satırlar (satır aralığı 0,9–1,0 × boy): parantez ve umlaut benzeri komşu mürekkep;
 *   elle sayfa kutusu (yalnız raporlanır, en iyi çaba).
 *
 * Yanlış değer yüksek güvenli olmamalıdır. Belgelenmiş motor sınırları (`DOCUMENTED_LIMITS`; iki motorun da
 * simgeyi harf okuduğu ve pikselde boşluk olmayan bitişik harf vakaları) ayrıca sayılır ve docs/ocr.md'de
 * listelenir. Sonda aile başına vaka, yüksek/düşük/boş ve yanlış yüksek sayıları yazılır.
 */

const RUN = process.env.OCR_SWEEPS === "1";
const ONLY = (process.env.OCR_PROBE ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

/**
 * Belgelenmiş sınırlar: tam vaka anahtarı (aile + yazı tipi + boy + satır + kalan kelime). Bulanık eşleme yok.
 * Her biri docs/ocr.md "Bilinen sınırlar" bölümünde gerekçesiyle listelenir.
 */
const DOCUMENTED_LIMITS: ReadonlySet<string> = new Set<string>([
  // Açılı ayraç ⟨⟩: iki motor da yay ayraç "()" okur (simge ikamesi)
  'P3 Helvetica 56 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Helvetica 56 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Helvetica 40 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Helvetica 40 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Arial 56 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Arial 56 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Arial 40 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Arial 40 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Georgia 56 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Georgia 56 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Georgia 40 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Georgia 40 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Futura 56 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Futura 56 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Futura 40 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Futura 40 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Avenir Next 40 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Verdana 40 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Times 40 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Times 40 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Gill Sans 56 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Gill Sans 56 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Gill Sans 40 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Gill Sans 40 p1.7 "nuvo ⟨ek⟩" kept "nuvo"',
  'P3 Trebuchet MS 56 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  'P3 Trebuchet MS 40 p1.7 "nuvo ⟨ek⟩" kept "⟨ek⟩"',
  // Georgia "¥": iki motor da "Y" okur (simge ikamesi)
  'P3 Georgia 56 p1.7 "rimo ¥" kept "rimo"',
  'P3 Georgia 40 p1.7 "rimo ¥" kept "rimo"',
  // Avenir Next kıvrık tırnak ‘’: iki motor da düz "'" okur
  'P3 Avenir Next 56 p1.7 "‘ek’ vona" kept "vona"',
  'P3 Avenir Next 40 p1.7 "vona ‘ek’" kept "‘ek’"',
  // Verdana 56 "†": iki motor da "t" okur
  'P3 Verdana 56 p1.7 "sumo †" kept "sumo"',
]);

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

interface Tally {
  cases: number;
  high: number;
  low: number;
  empty: number;
  wrongHigh: string[];
  limits: string[];
}

const newTally = (): Tally => ({ cases: 0, high: 0, low: 0, empty: 0, wrongHigh: [], limits: [] });

function count(tally: Tally, key: string, value: string, confidence: "high" | "low", truth: string): void {
  tally.cases += 1;
  if (value.length === 0) tally.empty += 1;
  else if (confidence === "high") tally.high += 1;
  else tally.low += 1;
  if (confidence === "high" && value.length > 0 && value !== truth) {
    const line = `${key} "${truth}" -> "${value}"`;
    if (DOCUMENTED_LIMITS.has(key)) tally.limits.push(line);
    else tally.wrongHigh.push(line);
  }
}

/** Rapor konsola ve (`OCR_PROBE_LOG` verilmişse) dosyaya yazılır: son testin konsol çıktısı kaybolabilir */
function report(name: string, tally: Tally): void {
  const text =
    `[${name}] cases ${tally.cases}, HIGH ${tally.high}, LOW ${tally.low}, empty ${tally.empty}, wrong HIGH ${tally.wrongHigh.length}, documented limits ${tally.limits.length}\n` +
    [...tally.wrongHigh.map((l) => `  WRONG ${l}`), ...tally.limits.map((l) => `  LIMIT ${l}`)].join("\n");
  console.log(text);
  const log = process.env.OCR_PROBE_LOG;
  if (log) appendFileSync(log, `${text}\n`);
}

// ---------------------------------------------------------------------------
// Kartlar
// ---------------------------------------------------------------------------

interface ListConfig {
  font: string;
  size: number;
  gap: number;
  lh: number;
  /** em cinsinden harf aralığı */
  ls: number;
}

function listCard(names: readonly string[], c: ListConfig): string {
  const items = names
    .map((name, idx) => `<div class="row"><span class="rank">${idx + 1}</span><span class="name">${escapeHtml(name)}</span></div>`)
    .join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1080px; height: 1920px; background: #17241E; color: #FFFFFF; padding: 160px 92px; font-family: "${c.font}"; -webkit-font-smoothing: antialiased; }
    h1 { font-size: 60px; font-weight: 800; margin-bottom: 90px; line-height: 1.2; }
    .list { display: flex; flex-direction: column; gap: ${c.gap}px; }
    .row { display: flex; align-items: baseline; line-height: ${c.lh}; }
    .rank { font-size: ${c.size}px; font-weight: 800; color: #1ED760; width: ${Math.round(c.size * 1.4)}px; flex: none; }
    .name { font-size: ${c.size}px; font-weight: 700; white-space: nowrap; letter-spacing: ${c.ls}em; }
  </style></head><body><h1>En çok dinlediğin sanatçılar</h1><div class="list">${items}</div></body></html>`;
}

interface SongsConfig {
  font: string;
  title: number;
  artist: number;
  gap: number;
  lh: number;
  /** Kapak kenarı (0: kapak yok) */
  cover: number;
}

interface Song {
  title: string;
  artist: string;
}

function songsCard(songs: readonly Song[], c: SongsConfig): string {
  const items = songs
    .map(
      (song, idx) =>
        `<div class="row"><span class="rank">${idx + 1}</span>${c.cover > 0 ? `<span class="cover c${idx}"></span>` : ""}<div class="text"><div class="title">${escapeHtml(song.title)}</div><div class="artist">${escapeHtml(song.artist)}</div></div></div>`,
    )
    .join("\n");
  const covers = ["#8E3B46", "#3B6E8E", "#6E8E3B", "#8E6E3B", "#5A3B8E"]
    .map((col, k) => `.c${k} { background: linear-gradient(135deg, ${col}, #222); }`)
    .join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { width: 1080px; height: 1920px; background: #17241E; color: #FFFFFF; padding: 160px 92px; font-family: "${c.font}"; -webkit-font-smoothing: antialiased; }
    h1 { font-size: 60px; font-weight: 800; margin-bottom: 90px; line-height: 1.2; }
    .list { display: flex; flex-direction: column; gap: ${c.gap}px; }
    .row { display: flex; align-items: center; line-height: ${c.lh}; }
    .rank { font-size: ${c.title}px; font-weight: 800; color: #1ED760; width: ${Math.round(c.title * 1.8)}px; flex: none; }
    .cover { width: ${c.cover}px; height: ${c.cover}px; margin-right: 32px; flex: none; }
    ${covers}
    .title { font-size: ${c.title}px; font-weight: 700; white-space: nowrap; }
    .artist { font-size: ${c.artist}px; font-weight: 400; color: #CCCCCC; white-space: nowrap; }
  </style></head><body><h1>En çok dinlediğin şarkılar</h1><div class="list">${items}</div></body></html>`;
}

/** Düşmüş kelime yoklaması: satırlar mutlak konumda, kelimeler `data-k` ile ölçülür */
function dropCard(rows: readonly string[], font: string, size: number, pitch: number): { html: string; height: number } {
  const step = Math.round(size * pitch);
  const html = rows.map((text, r) => {
    const words = text
      .split(" ")
      .map((w, k) => `${k === 0 ? "" : " "}<span data-k="r${r}w${k}">${escapeHtml(w)}</span>`)
      .join("");
    return `<div class="row" style="top:${40 + r * step}px">${words}</div>`;
  });
  const height = 80 + rows.length * step + size;
  return {
    height,
    html: `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { width: 1080px; height: ${height}px; background: #1F1D1D; color: #F2958D; position: relative; -webkit-font-smoothing: antialiased; }
      .row { position: absolute; left: 60px; white-space: nowrap; line-height: 1.2; font-family: "${font}"; font-size: ${size}px; font-weight: 700; }
    </style></head><body>${html.join("\n")}</body></html>`,
  };
}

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

// ---------------------------------------------------------------------------
// Aileler (uydurma dizgeler)
// ---------------------------------------------------------------------------

const LIST_FONTS = ["Helvetica", "Arial", "Trebuchet MS", "Avenir Next", "Verdana"] as const;

/** P1: ı/i adları; üst satırın kolu/alt uzantısı nokta penceresinde */
const P1_CARDS: readonly (readonly string[])[] = [
  ["Dılşupay", "gıygıpa Irnaz", "pışgıyaz", "Zıpjıgay", "Sarpgüy"],
  ["Tırnova", "Tılsımcan", "Fırtızan", "Yırkapı", "Vınlamaz"],
  ["Zıpjıgay", "Vınlamaz", "Yıvgaroz", "Tıkızay", "Vırtosan"],
  ["Yivaroz", "Vigmaro", "jıvgopa", "Tiyvaz", "Vıprano"],
];
/** Aralık 0/70 × satır yüksekliği 1,0/1,1/1,2 × harf aralığı 0/−0,06em (F1 yapılandırmaları dahil) */
const P1_SPACING: readonly { gap: number; lh: number; ls: number }[] = [0, 70].flatMap((gap) =>
  [1.0, 1.1, 1.15, 1.2].flatMap((lh) => [0, -0.06].map((ls) => ({ gap, lh, ls }))),
);

/** P2: kapaklı şarkı listesi */
const P2_CARDS: readonly (readonly Song[])[] = [
  [
    { title: "Yaygın gölge", artist: "Sarmıgan" },
    { title: "Vıjgal yolu", artist: "İlvoran" },
    { title: "Kıpjay", artist: "Yırvıl" },
    { title: "Ilgaz pıtır", artist: "Vinçepo" },
    { title: "Jıgpay", artist: "İçvaro" },
  ],
  [
    { title: "gıpjay yazı", artist: "Irmovaz" },
    { title: "Tıyvaj", artist: "Vıltepo" },
    { title: "Yıpgıj", artist: "İşvaro" },
    { title: "pıgyaj", artist: "Iltavor" },
    { title: "Zıgpay", artist: "Fırvaşo" },
  ],
];
const P2_CONFIGS: readonly Omit<SongsConfig, "font">[] = [
  { title: 40, artist: 36, gap: 70, lh: 1.15, cover: 180 },
  { title: 44, artist: 40, gap: 0, lh: 1.05, cover: 180 },
  { title: 44, artist: 40, gap: 40, lh: 1.05, cover: 180 },
  { title: 48, artist: 36, gap: 40, lh: 1.1, cover: 0 },
  { title: 40, artist: 36, gap: 0, lh: 1.0, cover: 160 },
];

/** P3: düşmüş tırnaklı/simge kelime (önde ve arkada) */
const P3_ROWS: readonly string[] = [
  "cemo “Ek”",
  "“Ek” cemo",
  "vona ‘ek’",
  "‘ek’ vona",
  "sumo °",
  "° sumo",
  "sero %9",
  "%9 sero",
  "nuvo *",
  "* nuvo",
  "pelo |",
  "| pelo",
  "cemo “ek”",
  "‘Ek’ vona",
  "sumo †",
  "° rimo",
  "rimo ¥",
  "nuvo ⟨ek⟩",
];
const P3_FONTS = ["Helvetica", "Arial", "Georgia", "Futura", "Avenir Next", "Verdana", "Times", "Gill Sans", "Trebuchet MS"] as const;
const P3_SIZES = [56, 40] as const;

/** P4: kayıp boşluk (iki motordan biri bitişik okur) */
const P4_CARDS: readonly (readonly string[])[] = [
  ["su ra", "mu ri", "ay su", "ova rn", "sera r n"],
  ["T ova", "nu ra", "ev mu", "sa ri", "oz ru"],
];
const P4_SPACING: readonly { gap: number; lh: number; size: number }[] = [
  { gap: 50, lh: 1.2, size: 56 },
  { gap: 30, lh: 1.1, size: 44 },
  { gap: 40, lh: 1.15, size: 64 },
];

/** P5: alt uzantılı satırların altında I/İ ile başlayan adlar */
const P5_CARDS: readonly (readonly string[])[] = [
  ["gıygıpa", "Ilgazur", "pışgıyaz", "Irmaksu", "yağıpşuj"],
  ["qygjpçş", "Ivedik", "Içlipas", "ŞÇJGYPQ", "Inalcı"],
  ["gypjaq", "İlgevar", "yığpaj", "İrmoset", "Içkapan"],
];
const P5_SPACING: readonly { gap: number; lh: number; size: number }[] = [
  { gap: 0, lh: 1.05, size: 48 },
  { gap: 0, lh: 1.0, size: 48 },
  { gap: 0, lh: 1.15, size: 48 },
  { gap: 0, lh: 1.05, size: 56 },
  { gap: 20, lh: 1.0, size: 40 },
];

/** P6: sıra yuvaları */
const P6_SONGS: readonly Song[] = [
  { title: "Jüpiter gecesi", artist: "Fıstıroz" },
  { title: "Yorgun yaz", artist: "Işıldar" },
  { title: "Pas ve kağıt", artist: "Rıfkacan" },
  { title: "Güç gösterisi", artist: "Nıvarek" },
  { title: "Sığ köşe", artist: "Lıvaşan" },
];
const P6_CONFIGS: readonly SongsConfig[] = [
  { font: "Verdana", title: 48, artist: 36, gap: 40, lh: 1.1, cover: 0 },
  { font: "Helvetica", title: 48, artist: 36, gap: 40, lh: 1.1, cover: 0 },
  { font: "Arial", title: 44, artist: 36, gap: 30, lh: 1.1, cover: 0 },
  { font: "Avenir Next", title: 48, artist: 36, gap: 40, lh: 1.1, cover: 0 },
  { font: "Trebuchet MS", title: 48, artist: 36, gap: 40, lh: 1.1, cover: 0 },
  { font: "Verdana", title: 44, artist: 36, gap: 20, lh: 1.05, cover: 0 },
  { font: "Helvetica", title: 44, artist: 36, gap: 40, lh: 1.1, cover: 160 },
  { font: "Verdana", title: 40, artist: 32, gap: 60, lh: 1.15, cover: 180 },
];

/** P7: üst üste binen satırlar */
const P7_ROWS: readonly string[] = [
  "mor (Live)",
  "nova [bd]",
  "sun Kum",
  "(Live) mor",
  "ova Kus",
  "sera (II)",
  "zor / ova",
  "Kuno mor",
];
const P7_FONTS = ["Helvetica", "Arial", "Futura", "Gill Sans", "Georgia"] as const;
const P7_PITCHES = [0.9, 1.0] as const;
const P7_SIZES = [56, 40] as const;

// ---------------------------------------------------------------------------
// Sayfa geçişi türevleri (P6): sıra rakamı okunuşunu değiştirir
// ---------------------------------------------------------------------------

type RankEdit = { kind: "replace"; from: string; to: string } | { kind: "drop"; digit: string };

/** Sıra rakamı satırının/kelimesinin başındaki rakamı değiştirir ya da siler (ilk eşleşen satırda) */
function editRank(page: OcrPage, edit: RankEdit): OcrPage | null {
  const digit = edit.kind === "replace" ? edit.from : edit.digit;
  const index = page.lines.findIndex((line) => line.words?.[0]?.text.startsWith(digit) === true && /^\d/u.test(line.text.trim()));
  if (index < 0) return null;
  const line = page.lines[index];
  const words = [...(line.words ?? [])];
  const first = words[0];
  if (edit.kind === "replace") {
    const text = `${edit.to}${first.text.slice(digit.length)}`;
    words[0] = {
      ...first,
      text,
      ...(first.symbols ? { symbols: first.symbols.map((s, k) => (k === 0 ? { ...s, text: edit.to } : s)) } : {}),
    };
  } else {
    const rest = first.text.slice(digit.length);
    if (rest.length === 0) words.shift();
    else words[0] = { ...first, text: rest, ...(first.symbols ? { symbols: first.symbols.slice(1) } : {}) };
  }
  if (words.length === 0) return { ...page, lines: page.lines.filter((_, k) => k !== index) };
  const bbox = {
    x0: Math.min(...words.map((w) => w.bbox.x0)),
    y0: Math.min(...words.map((w) => w.bbox.y0)),
    x1: Math.max(...words.map((w) => w.bbox.x1)),
    y1: Math.max(...words.map((w) => w.bbox.y1)),
  };
  const lines = [...page.lines];
  lines[index] = { ...line, text: words.map((w) => w.text).join(" "), words, bbox };
  return { ...page, lines };
}

const P6_EDITS: readonly { name: string; edits: RankEdit[] }[] = [
  { name: "unedited", edits: [] },
  { name: "1->4", edits: [{ kind: "replace", from: "1", to: "4" }] },
  { name: "2->>", edits: [{ kind: "replace", from: "2", to: ">" }] },
  { name: "3->z", edits: [{ kind: "replace", from: "3", to: "z" }] },
  { name: "drop3", edits: [{ kind: "drop", digit: "3" }] },
  { name: "drop1", edits: [{ kind: "drop", digit: "1" }] },
  { name: "4->5", edits: [{ kind: "replace", from: "4", to: "5" }] },
  { name: "2->3", edits: [{ kind: "replace", from: "2", to: "3" }] },
  { name: "1->4,2->>,3->z", edits: [{ kind: "replace", from: "1", to: "4" }, { kind: "replace", from: "2", to: ">" }, { kind: "replace", from: "3", to: "z" }] },
  { name: "drop1,drop2", edits: [{ kind: "drop", digit: "1" }, { kind: "drop", digit: "2" }] },
  { name: "5->3", edits: [{ kind: "replace", from: "5", to: "3" }] },
];

const run = RUN ? describe : describe.skip;
const family = (name: string) => (ONLY.length === 0 || ONLY.includes(name) ? it : it.skip);

run("local OCR probe families (OCR_SWEEPS=1)", () => {
  let worker: Worker;
  let paddle: PaddleRecognizer;
  let browser: Browser;
  let dir: string;

  beforeAll(async () => {
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, { langPath: LANG_DIR, gzip: true, cacheMethod: "none" });
    paddle = await createNodePaddle();
    browser = await chromium.launch();
    dir = mkdtempSync(join(tmpdir(), "ocr-probe-"));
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
      const path = join(dir, "probe.png");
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

  /** Sanatçı listesi kartını düzenlenmemiş akışla okur ve sayar */
  async function listProbe(tally: Tally, family: string, names: readonly string[], c: ListConfig): Promise<void> {
    const { image } = await render(listCard(names, c), 1920);
    const { result } = await recordImage("probe", image, worker, paddle);
    const artists = result.refined.topArtists;
    const tag = `${family} ${c.font} ${c.size} g${c.gap} lh${c.lh} ls${c.ls}`;
    names.forEach((name, idx) => {
      const item = artists[idx];
      count(tally, `${tag} #${idx + 1}`, item?.value ?? "", item?.confidence ?? "low", name);
    });
    const extras = artists.slice(names.length).filter((item) => item.value.length > 0);
    if (extras.length > 0) tally.wrongHigh.push(`${tag} extras: ${extras.map((e) => e.value).join(", ")}`);
  }

  /** Şarkı listesi kartını okur (isteğe bağlı sayfa geçişi türeviyle) ve sayar */
  async function songsProbe(
    tally: Tally,
    tag: string,
    songs: readonly Song[],
    image: RgbaImage,
    passes: OcrPage[] | null,
  ): Promise<void> {
    const cache: ImageRecording | null = passes ? { file: "probe", passes, lines: {}, digits: {} } : null;
    const { result } = await recordImage("probe", image, worker, paddle, cache);
    const tracks = result.refined.topTracks;
    songs.forEach((song, idx) => {
      const item = tracks[idx];
      const value = item ? `${item.title} / ${item.artist ?? ""}` : "";
      count(tally, `${tag} #${idx + 1}`, item && item.title.length > 0 ? value : "", item?.confidence ?? "low", `${song.title} / ${song.artist}`);
    });
    const extras = tracks.slice(songs.length).filter((item) => item.title.length > 0);
    if (extras.length > 0) tally.wrongHigh.push(`${tag} extras: ${extras.map((e) => e.title).join(", ")}`);
  }

  /** Elle sayfa kutulu düşmüş kelime yoklaması: her satırda ilk/son kelime düşer, ayrıca tam satır */
  async function dropProbe(
    tally: Tally,
    family: string,
    rows: readonly string[],
    font: string,
    size: number,
    pitch: number,
    includeFull: boolean,
  ): Promise<void> {
    const card = dropCard(rows, font, size, pitch);
    const { image, rects } = await render(card.html, card.height);
    const reader = createLiveLineReader(image, { tesseract: createNodeTesseractRecognizer(worker), paddle });
    for (let r = 0; r < rows.length; r += 1) {
      const words = rows[r].split(" ");
      const boxes = words.map((_, w) => inkBox(image, rects, `r${r}w${w}`));
      const all = words.map((_, w) => w);
      const keeps = [all.slice(1), all.slice(0, -1), ...(includeFull ? [all] : [])];
      for (const keep of keeps) {
        const kept = union(...keep.map((w) => boxes[w]));
        const box = { x0: kept.x0 - 1, y0: kept.y0 - 1, x1: kept.x1 + 1, y1: kept.y1 + 1 };
        const value = keep.map((w) => words[w]).join(" ");
        const item = (await refineParsedPage(artistPage(value, box), reader)).topArtists[0];
        count(tally, `${family} ${font} ${size} p${pitch} "${rows[r]}" kept "${value}"`, item.value, item.confidence, rows[r]);
      }
    }
  }

  family("P1")("P1 list cards: dotless ı under arms/descenders is never a wrong HIGH", async () => {
    const tally = newTally();
    for (const font of LIST_FONTS) {
      for (const s of P1_SPACING) {
        for (const names of P1_CARDS) await listProbe(tally, "P1", names, { font, size: 56, ...s });
      }
    }
    report("P1", tally);
    expect(tally.wrongHigh).toEqual([]);
  }, 3_600_000);

  family("P2")("P2 songs cards with covers: ı/i/İ titles and artists are never a wrong HIGH", async () => {
    const tally = newTally();
    for (const font of LIST_FONTS) {
      for (const c of P2_CONFIGS) {
        for (const songs of P2_CARDS) {
          const config = { font, ...c };
          const { image } = await render(songsCard(songs, config), 1920);
          const tag = `P2 ${font} ${c.title}/${c.artist} g${c.gap} lh${c.lh} cover${c.cover}`;
          await songsProbe(tally, tag, songs, image, null);
        }
      }
    }
    report("P2", tally);
    expect(tally.wrongHigh).toEqual([]);
  }, 3_600_000);

  family("P3")("P3 dropped quoted/symbol word: a truncated value is never HIGH", async () => {
    const tally = newTally();
    for (const font of P3_FONTS) {
      for (const size of P3_SIZES) await dropProbe(tally, "P3", P3_ROWS, font, size, 1.7, false);
    }
    report("P3", tally);
    expect(tally.wrongHigh).toEqual([]);
  }, 3_600_000);

  family("P4")("P4 missing space: a merged value is never HIGH", async () => {
    const tally = newTally();
    for (const font of LIST_FONTS) {
      for (const s of P4_SPACING) {
        for (const names of P4_CARDS) await listProbe(tally, "P4", names, { font, size: s.size, gap: s.gap, lh: s.lh, ls: 0 });
      }
    }
    report("P4", tally);
    expect(tally.wrongHigh).toEqual([]);
  }, 3_600_000);

  family("P5")("P5 I/İ-initial names under descender rows are never a wrong HIGH", async () => {
    const tally = newTally();
    for (const font of LIST_FONTS) {
      for (const s of P5_SPACING) {
        for (const names of P5_CARDS) await listProbe(tally, "P5", names, { font, size: s.size, gap: s.gap, lh: s.lh, ls: 0 });
      }
    }
    report("P5", tally);
    expect(tally.wrongHigh).toEqual([]);
  }, 3_600_000);

  family("P6")("P6 songs rank slots: a shifted entry is never HIGH", async () => {
    const tally = newTally();
    for (const config of P6_CONFIGS) {
      const { image } = await render(songsCard(P6_SONGS, config), 1920);
      const base = await recordImage("probe", image, worker, paddle);
      const passes = base.recording.passes;
      for (const variant of P6_EDITS) {
        const tag = `P6 ${config.font} ${config.title}/${config.artist} ${variant.name}`;
        if (variant.edits.length === 0) {
          await songsProbe(tally, tag, P6_SONGS, image, passes);
          continue;
        }
        // Türev her geçişe uygulanır (eşleşen satır yoksa geçiş olduğu gibi kalır); seçim tarayıcıdaki kuralla
        let matched = false;
        const edited = passes.map((page) =>
          variant.edits.reduce<OcrPage>((acc, e) => {
            const next = editRank(acc, e);
            if (next === null) return acc;
            matched = true;
            return next;
          }, page),
        );
        if (!matched) continue;
        await songsProbe(tally, tag, P6_SONGS, image, edited);
      }
    }
    report("P6", tally);
    expect(tally.wrongHigh).toEqual([]);
  }, 3_600_000);

  family("P7")("P7 overlapping rows (report)", async () => {
    const tally = newTally();
    for (const font of P7_FONTS) {
      for (const size of P7_SIZES) {
        for (const pitch of P7_PITCHES) await dropProbe(tally, "P7", P7_ROWS, font, size, pitch, true);
      }
    }
    report("P7", tally);
  }, 3_600_000);
});
