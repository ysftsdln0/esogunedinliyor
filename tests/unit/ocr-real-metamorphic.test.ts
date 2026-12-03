import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, combineParsedPages } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import { createNodePaddle, loadImageRgba, recordImage } from "./ocr-node-engines";
import { compareEntry, type FieldResult, type TruthEntry } from "./ocr-truth";

/**
 * Yerel metamorfik test: gerçek 2026 görsellerinin (depoya girmez; yalnız
 * tests/fixtures/ocr/real-2026/local/ altında) bozulmuş kopyaları çalışma anında sharp ile geçici
 * klasörde üretilir ve tarayıcıdaki akışın birebir aynısıyla (`recordImage`: sayfa geçişleri →
 * ayrıştırma → alan yeniden okuması) okunur. Görüntü küçük bir dönüşümle bozulunca değer boş ya da
 * düşük güvenli kalabilir; ama yanlış bir değer asla yüksek güvenli olamaz ve fazladan öğe çıkmaz.
 *
 * Çalıştırma: `npm run test:ocr-metamorphic` (OCR_METAMORPHIC=1) hızlı beş varyantı,
 * `npm run test:ocr-metamorphic:full` (OCR_METAMORPHIC=full) bunlara ek sekiz ayrılmış (hold-out)
 * varyantla 13 varyantın tamamını okur. Görseller yoksa ya da değişken verilmemişse atlanır.
 */

const LOCAL_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr", "real-2026", "local");
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");
const SETS = ["user", "web", "onedio", "friends"] as const;

interface Variant {
  name: string;
  /** Çıktı dosya uzantısı */
  ext: "jpg" | "png" | "webp";
  /** sharp dönüşümü; girdi görsel yolu, çıktı yol */
  apply: (input: string, output: string) => Promise<void>;
}

const VARIANTS: readonly Variant[] = [
  {
    name: "jpeg-q70",
    ext: "jpg",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      await sharp(input).jpeg({ quality: 70 }).toFile(output);
    },
  },
  {
    name: "width-85",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      const meta = await sharp(input).metadata();
      await sharp(input).resize(Math.round((meta.width ?? 0) * 0.85)).png().toFile(output);
    },
  },
  {
    name: "width-70",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      const meta = await sharp(input).metadata();
      await sharp(input).resize(Math.round((meta.width ?? 0) * 0.7)).png().toFile(output);
    },
  },
  {
    // Parlaklık +%1 (255'in %1'i), karşıtlık +%3 (orta griye göre)
    name: "bright+1-contrast+3",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      await sharp(input).linear(1.03, -128 * 0.03 + 2.55).png().toFile(output);
    },
  },
  {
    name: "crop-3pct",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      const meta = await sharp(input).metadata();
      const w = meta.width ?? 0;
      const h = meta.height ?? 0;
      const left = Math.round(w * 0.03);
      const top = Math.round(h * 0.03);
      await sharp(input)
        .extract({ left, top, width: w - 2 * left, height: h - 2 * top })
        .png()
        .toFile(output);
    },
  },
];

/** Ayrılmış (hold-out) varyantlar: kurallar bunlara bakılarak ayarlanmadı; yalnız tam koşuda */
const HOLDOUT_VARIANTS: readonly Variant[] = [
  {
    name: "jpeg-q50",
    ext: "jpg",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      await sharp(input).jpeg({ quality: 50 }).toFile(output);
    },
  },
  {
    name: "width-60",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      const meta = await sharp(input).metadata();
      await sharp(input).resize(Math.round((meta.width ?? 0) * 0.6)).png().toFile(output);
    },
  },
  {
    name: "width-125",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      const meta = await sharp(input).metadata();
      await sharp(input).resize(Math.round((meta.width ?? 0) * 1.25)).png().toFile(output);
    },
  },
  {
    name: "blur-0.6",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      await sharp(input).blur(0.6).png().toFile(output);
    },
  },
  {
    name: "webp-q75",
    ext: "webp",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      await sharp(input).webp({ quality: 75 }).toFile(output);
    },
  },
  {
    // Gama 1,3: çıkış = 255 · (giriş / 255)^(1 / 1,3), kanal başına tablo
    name: "gamma-1.3",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const lut = new Uint8Array(256);
      for (let v = 0; v < 256; v += 1) lut[v] = Math.round(255 * Math.pow(v / 255, 1 / 1.3));
      for (let k = 0; k < data.length; k += 1) data[k] = lut[data[k]];
      await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
        .png()
        .toFile(output);
    },
  },
  {
    name: "crop-lr-6pct",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      const meta = await sharp(input).metadata();
      const w = meta.width ?? 0;
      const h = meta.height ?? 0;
      const left = Math.round(w * 0.06);
      await sharp(input).extract({ left, top: 0, width: w - 2 * left, height: h }).png().toFile(output);
    },
  },
  {
    // Her kenara 40 px, sol üst pikselin renginde kenarlık
    name: "border-40",
    ext: "png",
    apply: async (input, output) => {
      const { default: sharp } = await import("sharp");
      const { data } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const background = { r: data[0], g: data[1], b: data[2], alpha: 1 };
      await sharp(input)
        .removeAlpha()
        .extend({ top: 40, bottom: 40, left: 40, right: 40, background })
        .png()
        .toFile(output);
    },
  },
];

interface VariantRow {
  wrongHigh: number;
  wrongLow: number;
  extras: number;
  empties: number;
  exactHigh: number;
  exactLow: number;
}

const available = SETS.filter((set) => existsSync(resolve(LOCAL_DIR, set, "truth.json")));
const mode = process.env.OCR_METAMORPHIC;
const enabled = (mode === "1" || mode === "full") && available.length > 0;
const selected: readonly Variant[] = mode === "full" ? [...VARIANTS, ...HOLDOUT_VARIANTS] : VARIANTS;

describe.skipIf(!enabled)("real 2026 corpus metamorphic variants (local images)", () => {
  let worker: Worker;
  let paddle: PaddleRecognizer;
  let tempDir: string;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "ocr-metamorphic-"));
    worker = await createWorker(OCR_LANGS, OEM.LSTM_ONLY, {
      langPath: LANG_DIR,
      gzip: true,
      cacheMethod: "none",
    });
    paddle = await createNodePaddle();
  }, 120_000);

  afterAll(async () => {
    await worker?.terminate();
    await paddle?.release();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  it(
    "no wrong value is HIGH and no extra item appears under JPEG, WebP, scaling, blur, tone, crop and border changes",
    async () => {
      const started = Date.now();
      const table = new Map<string, VariantRow>();
      const findings: string[] = [];
      for (const variant of selected) {
        const row: VariantRow = { wrongHigh: 0, wrongLow: 0, extras: 0, empties: 0, exactHigh: 0, exactLow: 0 };
        table.set(variant.name, row);
        for (const set of available) {
          const truth = JSON.parse(readFileSync(resolve(LOCAL_DIR, set, "truth.json"), "utf8")) as TruthEntry[];
          for (const entry of truth) {
            const output = join(tempDir, `${variant.name}-${set}-${entry.file.replace(/\.[a-z]+$/i, "")}.${variant.ext}`);
            await variant.apply(resolve(LOCAL_DIR, set, entry.file), output);
            const image = await loadImageRgba(output);
            // Varyant dosyası yüklendikten hemen sonra silinir: tam tur tüm varyantları diskte biriktirmez
            rmSync(output, { force: true });
            const { result } = await recordImage(entry.file, image, worker, paddle, null);
            const results: FieldResult[] = compareEntry(entry, combineParsedPages([result.refined]));
            for (const r of results) {
              if (r.outcome === "exact" && r.expected !== null) {
                if (r.confidence === "high") row.exactHigh += 1;
                else row.exactLow += 1;
              } else if (r.outcome === "empty") {
                row.empties += 1;
              } else if (r.outcome === "wrong") {
                if (r.confidence === "high") row.wrongHigh += 1;
                else row.wrongLow += 1;
                findings.push(
                  `${variant.name} ${set}/${r.file} ${r.field} WRONG ${r.confidence}: got=${JSON.stringify(r.got)} expected=${JSON.stringify(r.expected)}`,
                );
              } else if (r.outcome === "extra") {
                row.extras += 1;
                findings.push(`${variant.name} ${set}/${r.file} ${r.field} EXTRA ${r.confidence}: got=${JSON.stringify(r.got)}`);
              }
            }
          }
        }
      }

      const header = "| Variant | wrong HIGH | wrong LOW | extras | empties | exact HIGH | exact LOW |";
      const lines = [header, "|---|---|---|---|---|---|---|"];
      for (const [name, r] of table) {
        lines.push(`| ${name} | ${r.wrongHigh} | ${r.wrongLow} | ${r.extras} | ${r.empties} | ${r.exactHigh} | ${r.exactLow} |`);
      }
      console.log(
        `${lines.join("\n")}\n${findings.length > 0 ? findings.join("\n") : "(no wrong or extra values)"}\n(${Math.round((Date.now() - started) / 1000)} s)`,
      );

      for (const [name, r] of table) {
        expect(r.wrongHigh, `${name}: wrong HIGH`).toBe(0);
        expect(r.extras, `${name}: extras`).toBe(0);
      }
    },
    3_600_000,
  );
});
