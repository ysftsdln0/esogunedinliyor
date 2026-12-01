"use server";

import { getCampusStats, getPersonalStats, isDemoSource } from "@/lib/stats";
import { getViewerPersonalStats } from "@/server/card";

export async function getStoryData() {
  const [campus, personal] = await Promise.all([
    getCampusStats(),
    isDemoSource() ? getPersonalStats() : getViewerPersonalStats(),
  ]);
  return { campus, personal };
}
