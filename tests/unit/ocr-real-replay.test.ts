import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { combineParsedPages } from "@/lib/ocr";
import { replayImage, type ImageRecording } from "./ocr-node-engines";
import { compareEntry, formatSummary, summarize, type TruthEntry } from "./ocr-truth";

/**
 * Görselsiz (CI) kabul testi: gerçek 2026 ekran görüntülerinin kayıtlı motor çıktıları (sayfa
 * geçişleri, alan kırpmalarının iki motorlu okumaları ve piksel bileşen kutuları; piksel yok)
 * tarayıcıdaki akışla aynı kodla oynatılır. Ayrıştırıcı değişip yeni bir kutu okunması gerekirse
 * test "kayıtta yok" der: `npm run ocr:record` ile yeniden kaydedin (yerel görseller gerekir).
 */

const REAL_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr", "real-2026");
const SETS = ["user", "web", "onedio"] as const;

describe("real 2026 corpus acceptance (recorded engine outputs)", () => {
  for (const set of SETS) {
    it(`${set}: exact-mode entries match exactly, no wrong value at any confidence`, async () => {
      const truth = JSON.parse(
        readFileSync(resolve(REAL_DIR, "truth", `${set}.json`), "utf8"),
      ) as TruthEntry[];
      const recordings = JSON.parse(
        readFileSync(resolve(REAL_DIR, "recordings", `${set}.json`), "utf8"),
      ) as ImageRecording[];

      const results = [];
      const misses: string[] = [];
      for (const entry of truth) {
        const recording = recordings.find((rec) => rec.file === entry.file);
        expect(recording, `kayıt yok: ${entry.file}`).toBeDefined();
        if (!recording) continue;
        const replay = await replayImage(recording);
        misses.push(...replay.misses.map((miss) => `${entry.file} ${miss}`));
        results.push(compareEntry(entry, combineParsedPages([replay.result.refined])));
      }
      const summary = summarize(truth, results);
      console.log(formatSummary(set, summary));

      expect(misses).toEqual([]);
      expect(summary.wrongHigh).toBe(0);
      expect(summary.results.filter((r) => r.outcome === "wrong" || r.outcome === "extra")).toEqual([]);
      expect(summary.exactModeHits).toBe(summary.exactModeFields);
    });
  }
});
