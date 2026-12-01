/**
 * Panel parolası için scrypt özeti. `server-only` içermez; `npm run admin:hash`
 * betiği de bu modülü kullanır.
 *
 * Biçim: `scrypt:N:r:p:<tuz base64url>:<özet base64url>`. `$` yerine `:`
 * kullanılır; `.env` (dotenv-expand) ve Docker Compose `$` ile değişken açar.
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 32;
export const DEFAULT_SCRYPT_COST = 2 ** 15;
const MAX_COST = 2 ** 20;
export const MAX_PASSWORD_LENGTH = 256;

function derive(password: string, salt: Buffer, cost: number, blockSize: number, parallel: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const maxmem = 256 * cost * blockSize + 1024 * 1024;
    scryptCallback(password.normalize("NFKC"), salt, KEY_LENGTH, { N: cost, r: blockSize, p: parallel, maxmem }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string, cost = DEFAULT_SCRYPT_COST): Promise<string> {
  if (!password || password.length > MAX_PASSWORD_LENGTH) throw new Error(`Parola 1–${MAX_PASSWORD_LENGTH} karakter olmalı.`);
  const salt = randomBytes(16);
  const key = await derive(password, salt, cost, 8, 1);
  return ["scrypt", cost, 8, 1, salt.toString("base64url"), key.toString("base64url")].join(":");
}

function parseHash(stored: string) {
  const [scheme, n, r, p, salt, key, ...rest] = stored.split(":");
  const cost = Number(n);
  const blockSize = Number(r);
  const parallel = Number(p);
  if (scheme !== "scrypt" || rest.length > 0 || !salt || !key) return null;
  if (!Number.isInteger(cost) || cost < 2 || cost > MAX_COST || (cost & (cost - 1)) !== 0) return null;
  if (!Number.isInteger(blockSize) || blockSize < 1 || blockSize > 16) return null;
  if (!Number.isInteger(parallel) || parallel < 1 || parallel > 4) return null;
  const expected = Buffer.from(key, "base64url");
  if (expected.length !== KEY_LENGTH) return null;
  return { cost, blockSize, parallel, salt: Buffer.from(salt, "base64url"), expected };
}

export function isValidPasswordHash(stored: string): boolean {
  return parseHash(stored) !== null;
}

/** Özet geçersizse veya parola eşleşmezse `false`; karşılaştırma sabit zamanlıdır. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed || !password || password.length > MAX_PASSWORD_LENGTH) return false;
  const key = await derive(password, parsed.salt, parsed.cost, parsed.blockSize, parsed.parallel);
  return timingSafeEqual(key, parsed.expected);
}
