import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  OCR_LANGS,
  foldForMatch,
  parseWrappedOcr,
  preprocessRgbaPrimary,
  tesseractPageToOcrPage,
  type OcrPage,
} from "@/lib/ocr";

const FIXTURE_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

interface ExpectedManifest {
  trTopArtists: { file: string; year: number; topArtists: string[] };
  trTopSongs: { file: string; year: number; topTracks: { title: string; artist: string }[] };
  trMinutesGenre: { file: string; year: number; minutes: number; topGenre: string };
  enSummary: {
    file: string;
    year: number;
    topArtists: string[];
    topTracks: { title: string; artist: null }[];
    minutes: number;
    topGenre: string;
  };
  enColorfulMinutes: { file: string; year: number; minutes: number };
  notWrapped: { file: string };
}

const EXPECTED: ExpectedManifest = JSON.parse(
  readFileSync(resolve(FIXTURE_DIR, "expected.json"), "utf8"),
) as ExpectedManifest;

// ---------------------------------------------------------------------------
// Harici bağımlılıksız (yalnız node:zlib) PNG RGBA çözme / kodlama yardımcıları
// Böylece Node testi de tarayıcıdaki preprocessRgbaPrimary hattını birebir çalıştırır.
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngToRgba(png: Buffer): { width: number; height: number; rgba: Uint8ClampedArray } {
  let offset = 8; // PNG imzası
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idatChunks: Buffer[] = [];

  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString("ascii");
    const data = png.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Desteklenmeyen PNG biçimi: bitDepth=${bitDepth}, colorType=${colorType}`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const recon = new Uint8Array(height * stride);

  for (let y = 0; y < height; y += 1) {
    const filterType = raw[y * (stride + 1)];
    const rowInStart = y * (stride + 1) + 1;
    const rowOutStart = y * stride;

    for (let x = 0; x < stride; x += 1) {
      const byte = raw[rowInStart + x];
      const left = x >= bpp ? recon[rowOutStart + x - bpp] : 0;
      const up = y > 0 ? recon[rowOutStart - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? recon[rowOutStart - stride + x - bpp] : 0;

      let value: number;
      if (filterType === 0) value = byte;
      else if (filterType === 1) value = (byte + left) & 0xff;
      else if (filterType === 2) value = (byte + up) & 0xff;
      else if (filterType === 3) value = (byte + ((left + up) >>> 1)) & 0xff;
      else if (filterType === 4) value = (byte + paethPredictor(left, up, upLeft)) & 0xff;
      else throw new Error(`Bilinmeyen PNG filtresi: ${filterType}`);

      recon[rowOutStart + x] = value;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  if (bpp === 4) {
    rgba.set(recon);
  } else {
    for (let i = 0; i < width * height; i += 1) {
      rgba[i * 4] = recon[i * 3];
      rgba[i * 4 + 1] = recon[i * 3 + 1];
      rgba[i * 4 + 2] = recon[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
  }
  return { width, height, rgba };
}

function encodePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(rgba: Uint8ClampedArray, width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    const outStart = y * (stride + 1);
    raw[outStart] = 0; // filter None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), outStart + 1);
  }

  return Buffer.concat([
    signature,
    encodePngChunk("IHDR", ihdr),
    encodePngChunk("IDAT", deflateSync(raw)),
    encodePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function preprocessFixturePng(fileName: string): { buffer: Buffer; width: number; height: number } {
  const png = readFileSync(resolve(FIXTURE_DIR, fileName));
  const decoded = decodePngToRgba(png);
  const primary = preprocessRgbaPrimary(decoded.rgba, decoded.width, decoded.height);
  return {
    buffer: encodeRgbaToPng(primary.data, decoded.width, decoded.height),
    width: decoded.width,
    height: decoded.height,
  };
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function isCloseNameMatch(actual: string | null | undefined, expected: string): boolean {
  if (!actual) return false;
  const a = foldForMatch(actual);
  const b = foldForMatch(expected);
  if (a === b) return true;
  const maxDist = Math.max(1, Math.floor(b.length * 0.15));
  return levenshtein(a, b) <= maxDist;
}

describe("real tesseract.js OCR end-to-end on synthetic Wrapped fixtures", () => {
  let worker: Worker;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("OCR çalışma anında hiçbir ağ/CDN isteği yapmamalı!");
    });
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, {
      langPath: LANG_DIR,
      gzip: true,
      cacheMethod: "none",
    });
  }, 60_000);

  afterAll(async () => {
    await worker?.terminate();
    fetchSpy?.mockRestore();
  });

  async function recognizeFixture(fileName: string): Promise<OcrPage> {
    const prepared = preprocessFixturePng(fileName);
    const result = await worker.recognize(prepared.buffer, {}, { text: true, blocks: true });
    return tesseractPageToOcrPage(result.data, prepared.width, prepared.height);
  }

  it(
    "reads Turkish Wrapped cards with >= 80% artist/track accuracy, exact minutes, and flags non-Wrapped image",
    async () => {
      const pages = [
        await recognizeFixture(EXPECTED.trTopArtists.file),
        await recognizeFixture(EXPECTED.trTopSongs.file),
        await recognizeFixture(EXPECTED.trMinutesGenre.file),
        await recognizeFixture(EXPECTED.notWrapped.file),
      ];

      const draft = parseWrappedOcr(pages);

      const artistExactMatches = EXPECTED.trTopArtists.topArtists.filter(
        (exp, idx) => draft.topArtists[idx]?.value === exp,
      ).length;
      const artistCloseMatches = EXPECTED.trTopArtists.topArtists.filter((exp, idx) =>
        isCloseNameMatch(draft.topArtists[idx]?.value, exp),
      ).length;

      const trackTitleExactMatches = EXPECTED.trTopSongs.topTracks.filter(
        (exp, idx) => draft.topTracks[idx]?.title === exp.title,
      ).length;
      const trackArtistExactMatches = EXPECTED.trTopSongs.topTracks.filter(
        (exp, idx) => draft.topTracks[idx]?.artist === exp.artist,
      ).length;

      expect(artistExactMatches / EXPECTED.trTopArtists.topArtists.length).toBeGreaterThanOrEqual(0.8);
      expect(artistCloseMatches / EXPECTED.trTopArtists.topArtists.length).toBe(1);
      expect(trackTitleExactMatches / EXPECTED.trTopSongs.topTracks.length).toBeGreaterThanOrEqual(0.8);
      expect(trackArtistExactMatches / EXPECTED.trTopSongs.topTracks.length).toBeGreaterThanOrEqual(0.8);
      expect(draft.minutes?.value).toBe(EXPECTED.trMinutesGenre.minutes);
      expect(draft.topGenre?.value).toBe(EXPECTED.trMinutesGenre.topGenre);
      expect(draft.year).toBe(EXPECTED.trTopArtists.year);
      expect(draft.unreadableImages).toEqual([3]);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    60_000,
  );

  it(
    "reads two-column English summary card with >= 80% artist/song accuracy and exact minutes",
    async () => {
      const page = await recognizeFixture(EXPECTED.enSummary.file);
      const draft = parseWrappedOcr([page]);

      const artistExactMatches = EXPECTED.enSummary.topArtists.filter(
        (exp, idx) => draft.topArtists[idx]?.value === exp,
      ).length;
      const artistCloseMatches = EXPECTED.enSummary.topArtists.filter((exp, idx) =>
        isCloseNameMatch(draft.topArtists[idx]?.value, exp),
      ).length;
      const trackExactMatches = EXPECTED.enSummary.topTracks.filter(
        (exp, idx) => draft.topTracks[idx]?.title === exp.title,
      ).length;

      expect(draft.recognizedCards).toEqual(["summary"]);
      expect(artistExactMatches / EXPECTED.enSummary.topArtists.length).toBeGreaterThanOrEqual(0.8);
      expect(artistCloseMatches / EXPECTED.enSummary.topArtists.length).toBe(1);
      expect(trackExactMatches / EXPECTED.enSummary.topTracks.length).toBeGreaterThanOrEqual(0.8);
      expect(draft.minutes?.value).toBe(EXPECTED.enSummary.minutes);
      expect(draft.topGenre?.value).toBe(EXPECTED.enSummary.topGenre);
      expect(draft.year).toBe(EXPECTED.enSummary.year);
      expect(draft.unreadableImages).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    60_000,
  );

  it(
    "reads colorful magenta/yellow English minutes card with exact minutes and year",
    async () => {
      const page = await recognizeFixture(EXPECTED.enColorfulMinutes.file);
      const draft = parseWrappedOcr([page]);

      expect(draft.recognizedCards).toEqual(["minutes"]);
      expect(draft.minutes?.value).toBe(EXPECTED.enColorfulMinutes.minutes);
      expect(draft.year).toBe(EXPECTED.enColorfulMinutes.year);
      expect(draft.unreadableImages).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    60_000,
  );
});
