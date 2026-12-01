"use server";

import { cookies, headers } from "next/headers";
import {
  PARSE_FORM_FIELDS, actionError,
  type ParseResult, type SubmitResult,
} from "../../lib/upload-contract";
import { ConfigError, getNow } from "../config";
import { CARD_COOKIE, cardCookieOptions } from "../cookies";
import { getDb } from "../db";
import { logError } from "../log";
import { guardRequest } from "../request-guard";
import { getMusicCatalog } from "../spotify";
import { getTurnstileVerifier } from "../turnstile";
import { parseScreenshotsCore, submitWrappedCore } from "../upload";
import { getVisionClient } from "../vision";

/**
 * Adım 2 → 3. FormData: `images` (1–5 dosya), `turnstileToken`, `kvkkConsent`.
 * Görseller yalnızca bellekte işlenir; diske veya veritabanına yazılmaz.
 */
export async function parseScreenshots(formData: FormData): Promise<ParseResult> {
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  const token = formData.get(PARSE_FORM_FIELDS.turnstileToken);
  const consent = formData.get(PARSE_FORM_FIELDS.kvkkConsent);
  const kvkkConsent = consent === "true" || consent === "on" || consent === "1";
  try {
    return await parseScreenshotsCore({
      db: getDb(),
      now: getNow(),
      ip: guard.ip,
      turnstile: getTurnstileVerifier(),
      vision: getVisionClient(),
    }, {
      images: formData.getAll(PARSE_FORM_FIELDS.images),
      turnstileToken: typeof token === "string" ? token : "",
      kvkkConsent,
    });
  } catch (error) {
    logError("parse_failed", error);
    if (error instanceof ConfigError) return actionError("server_misconfigured");
    return actionError("vision_failed");
  }
}

/**
 * Adım 3 → 4. Başarıda kart tokenı httpOnly çereze yazılır ve kişisel kart döner.
 * Bu cihazda geçerli bir kart çerezi varsa `already_submitted` + `cardPath` döner.
 */
export async function submitWrapped(input: unknown): Promise<SubmitResult> {
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  const cookieStore = await cookies();
  try {
    const { result, issuedToken } = await submitWrappedCore({
      db: getDb(),
      now: getNow(),
      ip: guard.ip,
      turnstile: getTurnstileVerifier(),
      catalog: getMusicCatalog(),
      existingCardToken: cookieStore.get(CARD_COOKIE)?.value ?? null,
    }, input);
    if (issuedToken) cookieStore.set(CARD_COOKIE, issuedToken, cardCookieOptions);
    return result;
  } catch (error) {
    logError("submit_failed", error);
    if (error instanceof ConfigError) return actionError("server_misconfigured");
    return actionError("submit_failed");
  }
}
