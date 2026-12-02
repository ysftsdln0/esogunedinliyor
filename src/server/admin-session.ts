import "server-only";

import { cookies } from "next/headers";
import { connection } from "next/server";
import type { Dashboard } from "../lib/upload-contract";
import { getDashboard } from "./admin";
import { verifySessionValue } from "./admin-auth";
import { getNow } from "./config";
import { ADMIN_COOKIE } from "./cookies";
import { getDb } from "./db";

/** Sunucu bileşenleri ve action'lar için panel oturumu kontrolü. */
export async function isAdminAuthenticated(): Promise<boolean> {
  await connection();
  return verifySessionValue((await cookies()).get(ADMIN_COOKIE)?.value, getNow());
}

/**
 * `/panel` sayfası için: oturum yoksa `null` döner, sayfa `/panel/giris`'e
 * yönlendirmelidir. Veri yalnızca oturum doğrulandıktan sonra okunur.
 */
export async function getAdminDashboard(): Promise<Dashboard | null> {
  if (!(await isAdminAuthenticated())) return null;
  return getDashboard(getDb(), getNow());
}
