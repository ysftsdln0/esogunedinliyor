import "server-only";

import { randomBytes } from "node:crypto";
import type { LoginErrorCode } from "../lib/upload-contract";
import { getAdminPasswordHash } from "./config";
import { ADMIN_SESSION_HOURS } from "./cookies";
import { hmac, safeEqual, sha256 } from "./crypto";
import type { Db } from "./db";
import { recordEvent } from "./events";
import { isValidPasswordHash, verifyPassword } from "./password";
import { consumeRateLimit } from "./rate-limit";

// ---------------------------------------------------------------------------
// Oturum çerezi: v1.<bitiş ms>.<nonce>.<HMAC>
// Parola özeti HMAC girdisine katılır; parola değişince tüm oturumlar düşer.
// ---------------------------------------------------------------------------

function sessionMac(expiresAt: number, nonce: string, passwordHash: string): Buffer {
  return hmac("admin-session", `v1.${expiresAt}.${nonce}.${sha256(passwordHash).toString("base64url")}`);
}

export function createSessionValue(now: Date, passwordHash: string): string {
  const expiresAt = now.getTime() + ADMIN_SESSION_HOURS * 3_600_000;
  const nonce = randomBytes(16).toString("base64url");
  return `v1.${expiresAt}.${nonce}.${sessionMac(expiresAt, nonce, passwordHash).toString("base64url")}`;
}

export function verifySessionValue(value: string | undefined, now: Date, passwordHash = getAdminPasswordHash()): boolean {
  if (!value || !passwordHash || value.length > 256) return false;
  const [version, expires, nonce, mac, ...rest] = value.split(".");
  if (version !== "v1" || rest.length > 0 || !nonce || !mac || !/^\d{13}$/.test(expires ?? "")) return false;
  const expiresAt = Number(expires);
  const remaining = expiresAt - now.getTime();
  if (remaining <= 0 || remaining > ADMIN_SESSION_HOURS * 3_600_000) return false;
  return safeEqual(Buffer.from(mac, "base64url"), sessionMac(expiresAt, nonce, passwordHash));
}

export type LoginOutcome =
  | { ok: true; sessionValue: string }
  | { ok: false; code: LoginErrorCode; retryAfterSeconds?: number };

/** Hız sınırı (IP başına 5/15 dk) her denemeyi sayar; ardından parola sabit zamanlı doğrulanır. */
export async function attemptLogin(
  context: { db: Pick<Db, "insert">; now: Date; ip: string },
  password: string,
): Promise<LoginOutcome> {
  const passwordHash = getAdminPasswordHash();
  if (!passwordHash || !isValidPasswordHash(passwordHash)) return { ok: false, code: "admin_disabled" };

  const limit = await consumeRateLimit(context.db, "login", context.ip, context.now);
  if (!limit.allowed) {
    await recordEvent(context.db, "rate_limited", { bucket: "login" }, context.now);
    return { ok: false, code: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };
  }

  if (!(await verifyPassword(password, passwordHash))) return { ok: false, code: "invalid_credentials" };
  return { ok: true, sessionValue: createSessionValue(context.now, passwordHash) };
}
