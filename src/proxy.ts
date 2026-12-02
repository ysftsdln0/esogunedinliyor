import { NextResponse, type NextRequest } from "next/server";
import { findSubmissionIdByToken } from "@/server/card-lookup";
import { getNow } from "@/server/config";
import { isWellFormedToken } from "@/server/crypto";
import { getDb } from "@/server/db";
import { logError } from "@/server/log";

export const config = { matcher: "/sen/:token" };

export async function proxy(request: NextRequest) {
  const token = request.nextUrl.pathname.split("/")[2];
  if (token === "bulunamadi") return NextResponse.next();

  // A static notFound() keeps the HTTP status before Cache Components streams the shell.
  const missing = () => NextResponse.rewrite(new URL("/sen/bulunamadi", request.url));
  if (!isWellFormedToken(token) || !process.env.DATABASE_URL) return missing();

  try {
    const exists = await findSubmissionIdByToken(getDb(), token, getNow());
    return exists ? NextResponse.next() : missing();
  } catch (error) {
    logError("card_read_failed", error);
    return NextResponse.next();
  }
}
