import "server-only";

import { getClientIp } from "./client-ip";
import { ConfigError, getAppOrigin, trustProxy } from "./config";
import { getDb } from "./db";
import { recordEvent } from "./events";
import { logError } from "./log";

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
 * geçirir; burada başlık zorunludur ve tam origin (şema + host + port) `APP_ORIGIN`
 * ile birebir eşleşmelidir.
 *
 * Üretimde yalnızca `APP_ORIGIN` kullanılır; eksik veya `https://` değilse
 * `ConfigError` fırlatır. Host / `X-Forwarded-Host` karşılaştırması yalnızca
 * geliştirmede ve `APP_ORIGIN` boşken yapılır.
 */
export function isSameOriginRequest(headers: HeaderReader): boolean {
  const origin = originOf(headers.get("origin") ?? "");
  if (!origin) return false;

  const configured = getAppOrigin();
  if (configured) return origin === configured;

  const forwardedHost = trustProxy() ? headers.get("x-forwarded-host")?.split(",")[0]?.trim() : undefined;
  const host = forwardedHost || headers.get("host");
  return Boolean(host) && new URL(origin).host === host;
}

export type RequestGuardResult =
  | { ok: true; ip: string }
  | { ok: false; code: "origin_rejected" | "server_misconfigured" };

/** Yapılandırma hatasını günlüğe ve `events` tablosuna (yalnızca neden koduyla) yazar. */
export async function reportMisconfiguration(error: ConfigError): Promise<void> {
  logError("server_misconfigured", error);
  try {
    await recordEvent(getDb(), "server_misconfigured", { reason: error.reason });
  } catch (dbError) {
    logError("event_write_failed", dbError);
  }
}

/**
 * Her Server Action'ın ilk adımı: Origin kontrolü ve istemci IP'si. Üretimde
 * `APP_ORIGIN`, `TRUST_PROXY` veya `X-Real-IP` eksikse istek kapalı kalır
 * (`server_misconfigured`) ve bir `server_misconfigured` olayı yazılır.
 */
export async function guardRequest(headers: HeaderReader): Promise<RequestGuardResult> {
  try {
    if (!isSameOriginRequest(headers)) return { ok: false, code: "origin_rejected" };
    return { ok: true, ip: getClientIp(headers) };
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    await reportMisconfiguration(error);
    return { ok: false, code: "server_misconfigured" };
  }
}
