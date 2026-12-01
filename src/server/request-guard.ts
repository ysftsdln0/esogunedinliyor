import "server-only";

import { getAppOrigin, trustProxy } from "./config";

type HeaderReader = Pick<Headers, "get">;

function originOf(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Server Action CSRF savunması. Next, `Origin` başlığı hiç yoksa isteği uyarıyla
 * geçirir; burada başlık zorunludur ve `APP_ORIGIN` (yoksa Host) ile birebir eşleşmelidir.
 */
export function isSameOriginRequest(headers: HeaderReader): boolean {
  const origin = originOf(headers.get("origin") ?? "");
  if (!origin) return false;

  const configured = getAppOrigin();
  if (configured) return origin === originOf(configured);

  const forwardedHost = trustProxy() ? headers.get("x-forwarded-host")?.split(",")[0]?.trim() : undefined;
  const host = forwardedHost || headers.get("host");
  return Boolean(host) && new URL(origin).host === host;
}
