import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/server/db";

export async function GET(): Promise<Response> {
  await connection();

  let ok = false;
  try {
    await getDb().execute(sql`SELECT 1`);
    ok = true;
  } catch {
    // Keep the public health response independent of database error details.
  }

  return Response.json({ ok }, {
    status: ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
