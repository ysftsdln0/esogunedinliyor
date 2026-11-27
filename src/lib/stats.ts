import {
  demoCampusStats,
  demoEmptyCampusStats,
  demoPersonalStats,
} from "@/data/demo";
import type { CampusStats, PersonalStats } from "@/lib/types";

/**
 * Kampüs istatistikleri.
 * Faz 1: örnek veri seti döner (`source: "demo"`).
 */
export async function getCampusStats(): Promise<CampusStats> {
  return demoCampusStats;
}

/**
 * Oturumdaki katılımcının kişisel karşılaştırması.
 * Wrapped yüklememiş kullanıcı için `null` döner.
 * Faz 1: örnek kişi döner (`source: "demo"`).
 */
export async function getPersonalStats(): Promise<PersonalStats | null> {
  return demoPersonalStats;
}

/**
 * Önizleme senaryoları: hikâyenin yükleme dışındaki durumlarını
 * `?onizleme=hata|bos|anonim` ile göstermeye yarar.
 */
export type PreviewScenario = "normal" | "hata" | "bos" | "anonim";

export function parsePreviewScenario(search: string): PreviewScenario {
  const value = new URLSearchParams(search).get("onizleme");
  return value === "hata" || value === "bos" || value === "anonim"
    ? value
    : "normal";
}

export interface StoryData {
  campus: CampusStats;
  personal: PersonalStats | null;
}

const MIN_INTRO_MS = 900;

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Hikâye için gereken tüm veriyi birlikte yükler. Açılış animasyonu
 * görünür kalsın diye en az `MIN_INTRO_MS` sürer.
 */
export async function loadStoryData(
  scenario: PreviewScenario = "normal",
): Promise<StoryData> {
  const [campus, personal] = await Promise.all([
    getCampusStats(),
    getPersonalStats(),
    wait(MIN_INTRO_MS),
  ]);

  switch (scenario) {
    case "hata":
      throw new Error("Kampüs verisine şu an ulaşılamıyor.");
    case "bos":
      return { campus: demoEmptyCampusStats, personal: null };
    case "anonim":
      return { campus, personal: null };
    default:
      return { campus, personal };
  }
}
