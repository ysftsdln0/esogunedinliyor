import { getStoryData } from "@/app/hikaye/actions";
import { demoEmptyCampusStats } from "@/data/demo";
import { isStaleDeployError } from "@/lib/stale-deploy";
import type { CampusStats, PersonalStats } from "@/lib/types";

/** Hikâyenin yükleme dışındaki durumlarını ?onizleme=hata|bos|anonim ile gösterir. */
export type PreviewScenario = "normal" | "hata" | "bos" | "anonim";

export function parsePreviewScenario(search: string): PreviewScenario {
  const value = new URLSearchParams(search).get("onizleme");
  return value === "hata" || value === "bos" || value === "anonim" ? value : "normal";
}

export interface StoryData {
  campus: CampusStats;
  personal: PersonalStats | null;
}

const MIN_INTRO_MS = 900;

async function readScenario(scenario: PreviewScenario): Promise<StoryData> {
  if (scenario === "bos") return { campus: demoEmptyCampusStats, personal: null };

  const error = "Kampüs verisine şu an ulaşılamıyor.";
  if (scenario === "hata") throw new Error(error);

  const data = await getStoryData().catch((cause: unknown) => {
    // Eski sekme (site güncellendi) olduğu gibi iletilir: hikâye ekranı yenilemeyi önerir.
    if (isStaleDeployError(cause)) throw cause;
    throw new Error(error);
  });
  return scenario === "anonim" ? { campus: data.campus, personal: null } : data;
}

/** Açılış animasyonu görünür kalsın diye veri veya hata en az 900 ms sonra gösterilir. */
export async function loadStoryData(
  scenario: PreviewScenario = "normal",
): Promise<StoryData> {
  const [data] = await Promise.allSettled([
    readScenario(scenario),
    new Promise<void>((resolve) => setTimeout(resolve, MIN_INTRO_MS)),
  ]);
  if (data.status === "rejected") throw data.reason;
  return data.value;
}
