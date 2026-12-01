import { createHash } from "node:crypto";
import type { NicheArtist } from "../lib/types";

export const GROUP_MINIMUM = 10;

export function meetsGroupThreshold(participants: number, minimum = GROUP_MINIMUM): boolean {
  return participants >= minimum;
}

export function topPercent(
  cohort: readonly number[],
  value: number,
  better: "higher" | "lower",
): number {
  if (cohort.length === 0) return 100;

  const ahead = cohort.filter((score) => better === "higher" ? score > value : score < value).length;
  return Math.min(100, Math.ceil(((ahead + 1) / cohort.length) * 100));
}

type NicheCandidate = {
  id: string;
  name: string;
  imageUrl: string | null;
  listeners: number;
};

export function selectNicheArtists(candidates: readonly NicheCandidate[], seed: string): NicheArtist[] {
  return candidates
    .filter(({ listeners }) => listeners === 1 || listeners === 2)
    .map((artist) => ({
      artist,
      order: createHash("sha256").update(seed).update("\0").update(artist.id).digest("hex"),
    }))
    .sort((a, b) => a.order.localeCompare(b.order))
    .slice(0, 8)
    .map(({ artist: { name, listeners, imageUrl } }) => ({
      name,
      listeners,
      imageUrl: imageUrl ?? undefined,
    }));
}
