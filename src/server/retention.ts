import "server-only";

import { lte, type SQL } from "drizzle-orm";
import { pruneBotCheckReplays } from "./bot-check";
import { pruneUnreferencedCovers } from "./covers";
import type { Db } from "./db";
import { prunePreviewCovers } from "./preview-covers";
import { pruneRateLimits } from "./rate-limit";
import { lockSubmissions } from "./submit-lock";
import { events, submissions } from "./schema";

const DAY_MS = 86_400_000;

type DeleteDb = Pick<Db, "execute" | "delete">;

/**
 * Gönderim silmenin tek yolu (saklama işi ve panelden kalıcı silme). Çağıran bunu
 * bir transaction içinde çalıştırmalıdır. Sıralar (`submission_artists`,
 * `submission_tracks`) ON DELETE CASCADE ile, token özeti ve içerik parmak izi
 * satırla birlikte silinir; ardından hiçbir gönderimin başvurmadığı kapaklar
 * (`cover_images`) temizlenir. Sanatçı/şarkı katalog satırları (`artists`,
 * `tracks`) kişisel veri olmadığı için kalır.
 */
export async function removeSubmissions(tx: DeleteDb, where: SQL | undefined): Promise<{ deleted: number; coversPruned: number }> {
  // Kilit silmeden önce alınır: gönderim transaction'ı kilidi tutarken bu transaction'ın
  // satır kilitlerini beklemesin (kilit sırası hep aynı: önce gönderim kilidi).
  await lockSubmissions(tx);
  const deleted = await tx.delete(submissions).where(where).returning({ id: submissions.id });
  const coversPruned = await pruneUnreferencedCovers(tx);
  return { deleted: deleted.length, coversPruned };
}

/**
 * Saatlik saklama işi (`npm run cleanup`): penceresi dolan hız sınırı sayaçları
 * (`RATE_LIMITS`: `submit` 24 saat, `rejected`, `bot_check` ve `cover_preview`
 * 1 saat, `login` 15 dakika), 30 günü dolan olaylar ve 365 günü dolan gönderimler
 * (`removeSubmissions`: ilişki satırları, içerik parmak izi ve artık kullanılmayan
 * kapak görselleriyle birlikte) silinir. Ardından süresi dolan ALTCHA tekrar
 * oynatma kayıtları (`bot_check_replays`) ve kontrol ekranı önizleme kapakları
 * (`cover_previews`, 24 saat) silinir.
 */
export async function cleanupExpiredData(db: Db, now: Date): Promise<void> {
  const submissionCutoff = new Date(now.getTime() - 365 * DAY_MS);
  const eventCutoff = new Date(now.getTime() - 30 * DAY_MS);
  await db.transaction(async (tx) => {
    await pruneRateLimits(tx, now);
    await tx.delete(events).where(lte(events.createdAt, eventCutoff));
    await removeSubmissions(tx, lte(submissions.createdAt, submissionCutoff));
    await pruneBotCheckReplays(tx, now);
    await prunePreviewCovers(tx, now);
  });
}
