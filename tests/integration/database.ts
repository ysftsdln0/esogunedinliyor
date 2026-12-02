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
