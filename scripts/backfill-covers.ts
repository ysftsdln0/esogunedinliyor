import { loadEnvConfig } from "@next/env";
import { backfillCovers, getCoverFetcher } from "../src/server/covers";
import { createDb } from "../src/server/db";
import { logError } from "../src/server/log";

/**
 * Kapak görseli olmayan eski satırlar için (`npm run covers:backfill`): bir gönderimin
 * başvurduğu ve Spotify kaynak adresi saklı olan her sanatçı/şarkının kapağını sunucu
 * indirir ve `cover_images`'a yazar. Tekrar çalıştırmak güvenlidir; yalnızca eksikler
 * indirilir. Başarısız indirmeler `cover_fetch_fail` olayı olarak kaydedilir.
 */
async function main() {
  loadEnvConfig(process.cwd());
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL tanımlı değil.");

  const { db, close } = createDb(url);
  try {
    const { targets, stored, failed } = await backfillCovers(db, getCoverFetcher(), new Date());
    console.log(`Kapak doldurma: ${targets} eksik, ${stored} indirildi, ${failed} başarısız.`);
    if (failed > 0) process.exitCode = 2;
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  logError("covers_backfill_failed", error);
  process.exitCode = 1;
});
