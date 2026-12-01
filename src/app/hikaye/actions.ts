"use server";

import { getCampusStats, getPersonalStats } from "@/lib/stats";

export async function getStoryData() {
  const [campus, personal] = await Promise.all([getCampusStats(), getPersonalStats()]);
  return { campus, personal };
}
