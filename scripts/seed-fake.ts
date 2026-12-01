import { parseArgs } from "node:util";
import { loadEnvConfig } from "@next/env";
import { createDb } from "../src/server/db";
import { assertSafeSeedTarget, seedFakeData } from "./seed-fake-data";

function integer(value: string, name: string, min: number, max: number): number {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`--${name} ${min}–${max} aralığında bir tam sayı olmalı.`);
  }
  return number;
}

async function main() {
  const { values } = parseArgs({
    options: {
      count: { type: "string", default: "1500" },
      seed: { type: "string", default: "42" },
      reset: { type: "boolean", default: false },
      "allow-production": { type: "boolean", default: false },
      "allow-remote": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log("npm run seed:fake -- [--count 1500] [--seed 42] [--reset] [--allow-production] [--allow-remote]");
    console.log("--reset mevcut sentetik gönderimleri ve olayları siler, ortak kataloğu korur.");
    return;
  }
  const count = integer(values.count, "count", 1, Number.MAX_SAFE_INTEGER);
  const seed = integer(values.seed, "seed", 0, 2 ** 32 - 1);
  loadEnvConfig(process.cwd(), true);
  const url = assertSafeSeedTarget({
    nodeEnv: process.env.NODE_ENV,
    databaseUrl: process.env.DATABASE_URL,
    allowProduction: values["allow-production"],
    allowRemote: values["allow-remote"],
  });

  const { db, close } = createDb(url);
  try {
    const { inserted } = await seedFakeData(db, { count, seed, reset: values.reset });
    console.log(`${inserted}/${count} sentetik gönderim eklendi (tohum: ${seed}).`);
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Sentetik veri üretilemedi.");
  process.exitCode = 1;
});
