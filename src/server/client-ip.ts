import "server-only";

import { isIP } from "node:net";
import { trustProxy } from "./config";

/** Güvenilir IP çıkarılamadığında kullanılan ortak kova; hız sınırı herkes için birlikte işler. */
export const UNKNOWN_CLIENT_IP = "unknown";

type HeaderReader = Pick<Headers, "get">;

/**
 * İstemci IP'si yalnızca `TRUST_PROXY=1` iken ve Nginx'in yazdığı `X-Real-IP`
 * başlığından okunur. İstemcinin kendi gönderdiği `X-Forwarded-For` zinciri
 * sahtelenebileceği için kullanılmaz. Nginx örneği `proxy_set_header X-Real-IP $remote_addr`.
 */
export function getClientIp(headers: HeaderReader): string {
  if (!trustProxy()) return UNKNOWN_CLIENT_IP;
  const value = headers.get("x-real-ip")?.trim() ?? "";
  return isIP(value) ? value.toLowerCase() : UNKNOWN_CLIENT_IP;
}
