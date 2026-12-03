import "server-only";

import { sql } from "drizzle-orm";
import type { Db } from "./db";

/**
 * Gönderim kilidi: gönderim transaction'ı, Spotify yeniden eşleştirmesi ve
 * kapak budama (`pruneUnreferencedCovers`) bu kilitle sıralanır. Transaction
 * seviyesindedir (`pg_advisory_xact_lock`), commit veya rollback'te kendiliğinden
 * bırakılır; bu yüzden yalnızca bir transaction içinde anlamlıdır. Aynı
 * transaction'da ikinci kez alınması sorun değildir.
 */
export const SUBMIT_LOCK = sql`select pg_advisory_xact_lock(hashtext('esoguwrapped:submit'))`;

export async function lockSubmissions(tx: Pick<Db, "execute">): Promise<void> {
  await tx.execute(SUBMIT_LOCK);
}
