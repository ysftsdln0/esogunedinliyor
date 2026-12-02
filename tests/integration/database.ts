import { sql } from "drizzle-orm";
import { createDb, type Db } from "../../src/server/db";

export function connectTestDb() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Entegrasyon testleri için npm run test:int kullanın.");
  return createDb(url);
}

export async function clearStatsFixtures(db: Db) {
  await db.execute(sql`truncate submissions, submission_artists, submission_tracks,
    artists, tracks, events, cover_images`);
}

/** Verilmemiş advisory kilit bekleyen bağlantı sayısı. */
export async function advisoryWaiters(db: Db): Promise<number> {
  const rows = await db.execute<{ count: number }>(sql`select count(*)::int as count from pg_locks
    where locktype = 'advisory' and not granted`);
  return rows[0]?.count ?? 0;
}

export async function waitFor(condition: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("koşul 5 sn içinde gerçekleşmedi");
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
}
