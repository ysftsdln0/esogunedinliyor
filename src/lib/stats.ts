import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";
import { cache } from "react";
import { demoCampusStats, demoPersonalStats } from "@/data/demo";
import type { CampusStats, PersonalStats } from "@/lib/types";
import { getNow, isMockExternalEnabled } from "@/server/config";
import { getDb } from "@/server/db";
import { CAMPUS_STATS_CACHE_TAG, computeCampusStats, computePersonalStats, isCampusRevealed } from "@/server/stats";

export function isDemoSource(): boolean {
  return process.env.DATA_SOURCE === "demo" || !process.env.DATABASE_URL;
}

async function getRevealedCampusStats() {
  "use cache";
  cacheLife({ stale: 300, revalidate: 240, expire: 300 });
  cacheTag(CAMPUS_STATS_CACHE_TAG);
  return computeCampusStats(getDb(), new Date());
}

export const getCampusStats = cache(async (): Promise<CampusStats> => {
  await connection();
  if (isDemoSource()) return demoCampusStats;

  const now = getNow();
  if (isMockExternalEnabled()) {
    return computeCampusStats(getDb(), now);
  }
  return isCampusRevealed(now)
    ? getRevealedCampusStats()
    : computeCampusStats(getDb(), now);
});

/** Canlı kullanımda kimliği doğrulanmış gönderim kimliği sunucu tarafından verilir. */
export async function getPersonalStats(submissionId?: string): Promise<PersonalStats | null> {
  if (isDemoSource()) return demoPersonalStats;
  return submissionId ? computePersonalStats(getDb(), submissionId, getNow()) : null;
}
