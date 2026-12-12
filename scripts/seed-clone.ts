import { parseArgs } from "node:util";
import { loadEnvConfig } from "@next/env";
import { createDb } from "../src/server/db";
import { cloneSubmissions, undoClones } from "./seed-clone-data";
import { assertSafeSeedTarget } from "./seed-fake-data";

function integer(value: string, name: string, min: number, max: number): number {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`--${name} ${min}–${max} aralığında bir tam sayı olmalı.`);
  }
  return number;
}

const HELP = `npm run seed:clone -- [--count 350] [--seed 1] [--max-attempts 20] [--commit] [--undo]
                       [--allow-production] [--allow-remote]
Gerçek gönderimlerden yayımlanan sonucu değiştirmeyen klonlar üretir.
Varsayılan kuru çalıştırmadır (--dry-run): önce/sonra tablosu yazılır, her şey geri alınır.
--commit  kapıyı geçen ilk denemeyi kaydeder.
--undo    tüm klon gönderimleri siler (yine --commit olmadan geri alınır).`;

async function main() {
  const { values } = parseArgs({
    options: {
      count: { type: "string", default: "350" },
      seed: { type: "string", default: "1" },
      "max-attempts": { type: "string", default: "20" },
      "dry-run": { type: "boolean" },
      commit: { type: "boolean", default: false },
      undo: { type: "boolean", default: false },
      "allow-production": { type: "boolean", default: false },
      "allow-remote": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  if (values.commit && values["dry-run"]) throw new Error("--dry-run ve --commit birlikte kullanılamaz.");
  const count = integer(values.count, "count", 1, 100_000);
  const seed = integer(values.seed, "seed", 0, 2 ** 32 - 1);
  const maxAttempts = integer(values["max-attempts"], "max-attempts", 1, 1000);
  loadEnvConfig(process.cwd(), true);
  const url = assertSafeSeedTarget({
    nodeEnv: process.env.NODE_ENV,
    databaseUrl: process.env.DATABASE_URL,
    allowProduction: values["allow-production"],
    allowRemote: values["allow-remote"],
  });

  const { db, close } = createDb(url);
  try {
    if (values.undo) {
      const report = await undoClones(db, { commit: values.commit });
      console.log(`${report.deleted} klon gönderim ${report.committed ? "silindi (COMMIT)" : "silinecekti (kuru çalıştırma, ROLLBACK)"};`
        + ` katılımcı ${report.participantsBefore} → ${report.participantsAfter}.`);
      return;
    }
    await cloneSubmissions(db, { count, seed, commit: values.commit, maxAttempts });
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Klon gönderimler üretilemedi.");
  process.exitCode = 1;
});
