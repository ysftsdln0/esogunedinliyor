import { loadEnvConfig } from "@next/env";
import { getCoverFetcher } from "../src/server/covers";
import { createDb } from "../src/server/db";
import { logError } from "../src/server/log";
import { getRematchCatalog } from "../src/server/spotify";
import { runCoversBackfill } from "../src/server/spotify-rematch";

/**
 * Eski satırların kapakları (`npm run covers:backfill`). İki adım:
 *
 * 1. Spotify yeniden eşleştirmesi: bir gönderimin başvurduğu ve `spotify_id`'si boş
 *    (ör. Spotify anahtarları yokken gelen) sanatçı/şarkılar gönderim akışının kurallarıyla
 *    yeniden aranır; eşleşene `spotify_id` ve kapak kaynağı yazılır. Kesin sonuçla
 *    aranan satır işaretlenir ve bir daha aranmaz; `--retry-not-found` ile yeniden aranır.
 * 2. Kapak indirme: kaynak adresi olup kapağı saklı olmayan her satırın kapağı indirilir.
 *
 * Tekrar çalıştırmak güvenlidir. Çıkış kodu: 0 başarı, 2 hata/başarısız indirme,
 * 3 Spotify anahtarı tanımlı değil (kapak indirme yine de çalışır).
 */
async function main() {
  loadEnvConfig(process.cwd());
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL tanımlı değil.");

  const { db, close } = createDb(url);
  try {
    process.exitCode = await runCoversBackfill(db, {
      catalog: getRematchCatalog(),
      fetcher: getCoverFetcher(),
      now: new Date(),
      retryChecked: process.argv.includes("--retry-not-found"),
    });
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  logError("covers_backfill_failed", error);
  process.exitCode = 1;
});
