import { loadEnvConfig } from "@next/env";
import { createDb } from "../src/server/db";
import { logError } from "../src/server/log";
import { cleanupExpiredData } from "../src/server/retention";

async function main() {
  loadEnvConfig(process.cwd());
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL tanımlı değil.");

  const { db, close } = createDb(url);
  try {
    await cleanupExpiredData(db, new Date());
    console.log("Süresi dolan veriler temizlendi.");
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  logError("cleanup_failed", error);
  process.exitCode = 1;
});
