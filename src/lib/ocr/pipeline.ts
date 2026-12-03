import { readLineBox, readRankDigit, type LineEngines, type RankDigitReading } from "./line-engines";
import type { RgbaImage } from "./line-image";
import type { LineReading } from "./line-merge";
import { boxKey, lineKey, type LineReader } from "./refine";
import type { OcrPage } from "./types";
import { parseWrappedOcr } from "./wrapped-parser";
import { draftQualityScore, shouldRunColorSecondPass } from "./scoring";

/**
 * Görsel başına ortak akış (tarayıcı `runOcr` ve Node testleri aynı kodu kullanır):
 * 1. Sayfa geçişi (gri) ve gerekirse ikinci geçiş; puanı yüksek olan sayfa seçilir.
 * 2. Seçilen sayfa ayrıştırılır, alan kutuları orijinal görselden kırpılıp iki motorla okunur.
 */
export interface PagePasses {
  /** Birinci (maskeli gri) geçiş */
  primary: () => Promise<OcrPage>;
  /** İkinci geçiş yapılamıyorsa `null` */
  secondary: (() => Promise<OcrPage>) | null;
  /** İkinci geçiş başlamadan önce çağrılır (ilerleme) */
  onSecondaryStart?: () => void;
}

export interface ChosenPage {
  chosen: OcrPage;
  passes: OcrPage[];
  chosenIndex: number;
}

export async function recognizePagePasses(passes: PagePasses): Promise<ChosenPage> {
  const page1 = await passes.primary();
  const draft1 = parseWrappedOcr([page1]);
  if (passes.secondary === null || !shouldRunColorSecondPass(draft1)) {
    return { chosen: page1, passes: [page1], chosenIndex: 0 };
  }
  passes.onSecondaryStart?.();
  const page2 = await passes.secondary();
  const draft2 = parseWrappedOcr([page2]);
  const second = draftQualityScore(draft2) > draftQualityScore(draft1);
  return { chosen: second ? page2 : page1, passes: [page1, page2], chosenIndex: second ? 1 : 0 };
}

/** Kırpmaları canlı motorlarla okuyan okuyucu; aynı kutu bir kez okunur */
export function createLiveLineReader(image: RgbaImage, engines: LineEngines): LineReader {
  const lines = new Map<string, Promise<LineReading | null>>();
  const digits = new Map<string, Promise<RankDigitReading | null>>();
  return {
    readLine(box, bounds) {
      const key = lineKey(box, bounds);
      let pending = lines.get(key);
      if (!pending) {
        pending = readLineBox(image, box, engines, bounds).then((result) => result?.reading ?? null);
        lines.set(key, pending);
      }
      return pending;
    },
    readRankDigit(box) {
      const key = boxKey(box);
      let pending = digits.get(key);
      if (!pending) {
        pending = readRankDigit(image, box, engines);
        digits.set(key, pending);
      }
      return pending;
    },
  };
}
