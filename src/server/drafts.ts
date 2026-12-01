import "server-only";

import { lte } from "drizzle-orm";
import type { Db } from "./db";
import { drafts } from "./schema";

/** Süresi dolmuş okuma sonuçlarını siler. */
export async function deleteExpiredDrafts(db: Pick<Db, "delete">, now: Date): Promise<void> {
  await db.delete(drafts).where(lte(drafts.expiresAt, now));
}
