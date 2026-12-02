import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export function createDb(url: string) {
  const client = postgres(url, { max: 10 });
  return { db: drizzle(client), close: () => client.end() };
}

export type Db = ReturnType<typeof createDb>["db"];

const globalDb = globalThis as typeof globalThis & { wrappedDb?: Db };

export function getDb(): Db {
  if (globalDb.wrappedDb) return globalDb.wrappedDb;

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL tanımlı değil.");

  globalDb.wrappedDb = createDb(url).db;
  return globalDb.wrappedDb;
}
