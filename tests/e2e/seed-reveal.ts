import { createHash } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { assertSafeSeedTarget } from "../../scripts/seed-fake-data";
import { createDb } from "../../src/server/db";
import { normalizeName } from "../../src/server/normalize";
import { artists, submissions, submissionArtists } from "../../src/server/schema";
import { CAMPUS_LEADER, PERSONAL_ARTIST, PERSONAL_TOKEN } from "./reveal-fixture";

async function main() {
  const url = assertSafeSeedTarget({ nodeEnv: process.env.NODE_ENV, databaseUrl: process.env.E2E_DATABASE_URL });
  if (new URL(url).pathname !== "/esoguwrapped_e2e") throw new Error("Expected the disposable E2E database.");

  const { db, close } = createDb(url);
  try {
    await db.transaction(async (tx) => {
      const [leader, personal] = await tx.insert(artists)
        .values([CAMPUS_LEADER, PERSONAL_ARTIST].map((name) => ({ name, nameNorm: normalizeName(name) })))
        .returning({ id: artists.id });
      // The leader wins on first-place votes across the seeded lists.
      // The fixture card has a ranked artist of its own, with no leader in its list.
      await tx.update(submissionArtists).set({ artistId: leader.id }).where(eq(submissionArtists.rank, 1));
      const [excluded] = await tx.select({ id: submissions.id }).from(submissions)
        .where(eq(submissions.flagged, false)).orderBy(submissions.id).limit(1);
      await tx.update(submissionArtists).set({ artistId: personal.id })
        .where(and(eq(submissionArtists.rank, 2), ne(submissionArtists.submissionId, excluded.id)));
      const [card] = await tx.insert(submissions).values({
        tokenHash: createHash("sha256").update(PERSONAL_TOKEN).digest(),
        facultyId: "fen",
        departmentId: "fizik",
        minutes: 32_000,
        entryMethod: "manual",
        createdAt: new Date("2026-12-01T00:00:00Z"),
      }).returning({ id: submissions.id });
      await tx.insert(submissionArtists).values({
        submissionId: card.id, artistId: personal.id, rank: 1,
      });
    });
  } finally {
    await close();
  }
}

main().catch(() => {
  console.error("Could not seed the E2E reveal fixture.");
  process.exitCode = 1;
});
