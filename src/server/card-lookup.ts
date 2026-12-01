import "server-only";

import { and, eq, lte } from "drizzle-orm";
import type { PersonalStats } from "../lib/types";
import { isWellFormedToken, safeEqual, sha256 } from "./crypto";
import type { Db } from "./db";
import { submissions } from "./schema";
import { computePersonalStats } from "./stats";

/** Düz token saklanmaz; SHA-256 özeti ile aranır ve sabit zamanlı doğrulanır. */
export async function findSubmissionIdByToken(
  db: Pick<Db, "select">,
  token: string,
  now?: Date,
): Promise<string | null> {
  if (!isWellFormedToken(token)) return null;
  const tokenHash = sha256(token);
  const [row] = await db.select({ id: submissions.id, tokenHash: submissions.tokenHash })
    .from(submissions)
    .where(and(eq(submissions.tokenHash, tokenHash), now && lte(submissions.createdAt, now)))
    .limit(1);
  return row && safeEqual(Buffer.from(row.tokenHash), tokenHash) ? row.id : null;
}

/** `/sen/[token]` için kişisel kart; token geçersizse `null`. */
export async function lookupCard(db: Db, token: string, now: Date): Promise<PersonalStats | null> {
  const submissionId = await findSubmissionIdByToken(db, token, now);
  return submissionId ? computePersonalStats(db, submissionId, now) : null;
}
