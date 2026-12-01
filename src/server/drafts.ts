import "server-only";

import { lt } from "drizzle-orm";
import type { Db } from "./db";
import { drafts } from "./schema";

/**
 * Süresi dolmuş okuma sonuçlarını siler (`drafts_expires_at_idx` ile ucuz).
 * Her okuma/gönderim çağrısının başında ve panel verisi okunurken çalışır;
 * böylece trafik olmasa bile panel açıldığında eski draft'lar temizlenir.
 */
export async function deleteExpiredDrafts(db: Pick<Db, "delete">, now: Date): Promise<void> {
  await db.delete(drafts).where(lt(drafts.expiresAt, now));
}
