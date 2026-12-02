import "server-only";

import { isIP } from "node:net";
import { ConfigError, isProduction, trustProxy } from "./config";

/** Geliştirmede güvenilir IP çıkarılamadığında kullanılan ortak kova. Üretimde kullanılmaz. */
export const UNKNOWN_CLIENT_IP = "unknown";

type HeaderReader = Pick<Headers, "get">;

/**
 * İstemci IP'si yalnızca `TRUST_PROXY=1` iken ve Nginx'in yazdığı `X-Real-IP`
 * başlığından okunur. İstemcinin kendi gönderdiği `X-Forwarded-For` zinciri
 * sahtelenebileceği için kullanılmaz. Nginx örneği `proxy_set_header X-Real-IP $remote_addr`.
 *
 * Üretimde kapalı kalır: `TRUST_PROXY=1` değilse veya başlık eksik/geçersizse
 * `ConfigError` fırlatır (istek `server_misconfigured` ile reddedilir). Geliştirmede
 * aynı durumlarda ortak `UNKNOWN_CLIENT_IP` kovası kullanılır.
 */
export function getClientIp(headers: HeaderReader): string {
  if (!trustProxy()) return UNKNOWN_CLIENT_IP;
  const value = headers.get("x-real-ip")?.trim() ?? "";
  if (isIP(value)) return value.toLowerCase();
  if (isProduction()) throw new ConfigError("Güvenilir vekil geçerli bir X-Real-IP yazmadı.", "client_ip");
  return UNKNOWN_CLIENT_IP;
}
