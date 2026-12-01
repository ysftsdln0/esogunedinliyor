import "server-only";

import { lte } from "drizzle-orm";
import type { Db } from "./db";
import { deleteExpiredDrafts } from "./drafts";
import { pruneRateLimits } from "./rate-limit";
import { events, imageHashes, submissions } from "./schema";

const DAY_MS = 86_400_000;

export async function cleanupExpiredData(db: Db, now: Date): Promise<void> {
  const submissionCutoff = new Date(now.getTime() - 365 * DAY_MS);
  const eventCutoff = new Date(now.getTime() - 30 * DAY_MS);
  await db.transaction(async (tx) => {
    await deleteExpiredDrafts(tx, now);
    await pruneRateLimits(tx, now);
    await tx.delete(events).where(lte(events.createdAt, eventCutoff));
    // The submission FK also removes fingerprints whose own retention hasn't elapsed.
    await tx.delete(submissions).where(lte(submissions.createdAt, submissionCutoff));
    await tx.delete(imageHashes).where(lte(imageHashes.createdAt, submissionCutoff));
  });
}
