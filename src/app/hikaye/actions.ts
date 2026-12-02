"use server";

import { getCampusStats, getPersonalStats, isDemoSource } from "@/lib/stats";
import { getViewerPersonalStats } from "@/server/card";
import { guardedRead, readOrThrow } from "@/server/safe-read";

/**
 * Hikâye verisi. Kampüs verisi okunamazsa ayrıntısız bir hata fırlatılır (istemci
 * Türkçe hata ekranını gösterir); kişisel kart okunamazsa hikâye kişisel bölüm
 * olmadan devam eder. Sürücü hataları yalnızca kodla günlüğe yazılır.
 */
export async function getStoryData() {
  const [campus, personal] = await Promise.all([
    readOrThrow("campus_stats_failed", () => getCampusStats()),
    guardedRead("personal_stats_failed", () => isDemoSource() ? getPersonalStats() : getViewerPersonalStats()),
  ]);
  return { campus, personal: personal.ok ? personal.value : null };
}
