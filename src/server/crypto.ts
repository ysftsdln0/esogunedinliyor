import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getAppSecret } from "./config";

/** Amaç etiketiyle ayrıştırılmış HMAC-SHA256; aynı sır farklı amaçlarda çakışmaz. */
export function hmac(purpose: string, value: string | Buffer, secret = getAppSecret()): Buffer {
  return createHmac("sha256", secret).update(purpose).update("\0").update(value).digest();
}

export function sha256(value: string | Buffer): Buffer {
  return createHash("sha256").update(value).digest();
}

/** Uzunluk farkını da sabit zamanlı karşılaştırır. */
export function safeEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** 256 bit rastgele, URL güvenli token. */
export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isWellFormedToken(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}
