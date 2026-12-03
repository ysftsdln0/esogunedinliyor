import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWorker, OEM, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OCR_LANGS, combineParsedPages } from "@/lib/ocr";
import type { PaddleRecognizer } from "@/lib/ocr/line-engines";
import {
  createNodePaddle,
  loadImageRgba,
  recordImage,
  serializeRecordings,
  type ImageRecording,
} from "./ocr-node-engines";
import { compareEntry, formatSummary, summarize, type TruthEntry } from "./ocr-truth";

/**
 * Yerel kabul testi: gerçek 2026 ekran görüntüleri (depoya girmez; yalnız
 * tests/fixtures/ocr/real-2026/local/ altında, gitignore'da) tarayıcıdaki akışın birebir aynısıyla
 * okunur ve beklentilerle `===` karşılaştırılır. Klasör yoksa atlanır.
 *
 * - OCR_RECORD=1: kayıtları yazar (user/web/onedio → depoya girer; friends → yalnız yerel klasöre).
 * - OCR_CACHE=1: geliştirme kısayolu; var olan kayıttaki sayfa geçişleri ve kırpma okumaları yeniden
 *   kullanılır, yalnız yeni kutular canlı okunur. Rapor sayıları bu kip olmadan alınmalıdır.
 */

const REAL_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr", "real-2026");
const LOCAL_DIR = resolve(REAL_DIR, "local");
const RECORDING_DIR = resolve(REAL_DIR, "recordings");
const LANG_DIR = resolve(process.cwd(), "public", "ocr", "lang");

/** friends kümesi özeldir: kaydı da depoya girmez */
const SETS = ["user", "web", "onedio", "friends"] as const;
type SetName = (typeof SETS)[number];

function recordingPath(set: SetName): string {
  return set === "friends"
    ? resolve(LOCAL_DIR, set, "recording.json")
    : resolve(RECORDING_DIR, `${set}.json`);
}

const available = SETS.filter((set) => existsSync(resolve(LOCAL_DIR, set, "truth.json")));
const record = process.env.OCR_RECORD === "1";
const useCache = process.env.OCR_CACHE === "1";

describe.skipIf(available.length === 0)("real 2026 corpus acceptance (local images)", () => {
  let worker: Worker;
  let paddle: PaddleRecognizer;

  beforeAll(async () => {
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
  });

  for (const set of available) {
    it(
      `${set}: exact-mode entries match exactly, no wrong value at any confidence`,
      async () => {
        const truth = JSON.parse(
          readFileSync(resolve(LOCAL_DIR, set, "truth.json"), "utf8"),
        ) as TruthEntry[];
        const cachePath = recordingPath(set);
        const cache =
          useCache && existsSync(cachePath)
            ? (JSON.parse(readFileSync(cachePath, "utf8")) as ImageRecording[])
            : [];

        const recordings: ImageRecording[] = [];
        const results = [];
        const started = Date.now();
        for (const entry of truth) {
          const image = await loadImageRgba(resolve(LOCAL_DIR, set, entry.file));
          const cached = cache.find((rec) => rec.file === entry.file) ?? null;
          const t0 = Date.now();
          const { result, recording } = await recordImage(entry.file, image, worker, paddle, cached);
          if (process.env.OCR_TIMING === "1") {
            console.log(`timing ${set}/${entry.file} ${Date.now() - t0} ms`);
          }
          recordings.push(recording);
          results.push(compareEntry(entry, combineParsedPages([result.refined])));
        }
        const summary = summarize(truth, results);
        console.log(`${formatSummary(set, summary)}\n  (${Date.now() - started} ms)`);

        if (record || useCache) {
          mkdirSync(RECORDING_DIR, { recursive: true });
          writeFileSync(cachePath, serializeRecordings(recordings));
        }

        expect(summary.wrongHigh).toBe(0);
        // exact kipi: tam eşleşme; safety kipi: boş serbest, yanlış değer hiçbir güvenle yok
        expect(summary.results.filter((r) => r.outcome === "wrong" || r.outcome === "extra")).toEqual([]);
        expect(summary.exactModeHits).toBe(summary.exactModeFields);
      },
      900_000,
    );
  }
});
