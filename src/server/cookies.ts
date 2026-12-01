import "server-only";

/** Kişisel kart tokenı (httpOnly). Düz token yalnızca bu çerezde ve kart linkinde bulunur. */
export const CARD_COOKIE = "esogu_kart";
export const CARD_COOKIE_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

/** Panel oturumu (httpOnly, yalnızca `/panel` altında gönderilir). */
export const ADMIN_COOKIE = "esogu_panel";
export const ADMIN_COOKIE_PATH = "/panel";
export const ADMIN_SESSION_HOURS = 8;

export const cardCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/",
  maxAge: CARD_COOKIE_MAX_AGE_SECONDS,
} as const;

export const adminCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: ADMIN_COOKIE_PATH,
  maxAge: ADMIN_SESSION_HOURS * 60 * 60,
} as const;
