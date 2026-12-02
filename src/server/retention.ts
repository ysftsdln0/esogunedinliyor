import "server-only";

import { lte } from "drizzle-orm";
import { pruneBotCheckReplays } from "./bot-check";
import { pruneUnreferencedCovers } from "./covers";
import type { Db } from "./db";
import { pruneRateLimits } from "./rate-limit";
import { events, submissions } from "./schema";

const DAY_MS = 86_400_000;

/**
 * Saatlik saklama işi (`npm run cleanup`): penceresi dolan hız sınırı sayaçları
 * (`RATE_LIMITS`: `submit` 24 saat, `rejected` ve `bot_check` 1 saat, `login`
 * 15 dakika), 30 günü dolan olaylar ve 365 günü dolan gönderimler (ilişki satırları ve
 * içerik parmak izi satırla birlikte) silinir. Ardından hiçbir gönderimin başvurmadığı
 * kapak görselleri (`cover_images`) ve süresi dolan ALTCHA tekrar oynatma
 * kayıtları (`bot_check_replays`) silinir.
 */
export async function cleanupExpiredData(db: Db, now: Date): Promise<void> {
  const submissionCutoff = new Date(now.getTime() - 365 * DAY_MS);
  const eventCutoff = new Date(now.getTime() - 30 * DAY_MS);
  await db.transaction(async (tx) => {
    await pruneRateLimits(tx, now);
    await tx.delete(events).where(lte(events.createdAt, eventCutoff));
    await tx.delete(submissions).where(lte(submissions.createdAt, submissionCutoff));
    await pruneUnreferencedCovers(tx);
    await pruneBotCheckReplays(tx, now);
  });
}
