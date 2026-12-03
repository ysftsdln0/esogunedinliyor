"use server";

import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { actionError, type SubmitResult } from "../../lib/upload-contract";
import { getBotCheckVerifier } from "../bot-check";
import { ConfigError, getNow } from "../config";
import { getCatalogLookupCache } from "../catalog-cache";
import { CARD_COOKIE, cardCookieOptions } from "../cookies";
import { getCoverFetcher } from "../covers";
import { getDb } from "../db";
import { logError } from "../log";
import { guardRequest } from "../request-guard";
import { getMusicCatalog } from "../spotify";
import { submitWrappedCore } from "../upload";

/**
 * Kontrol ekranı → kart. Girdi `SubmitInput` (yalnızca onaylanmış metin; görsel yok).
 * Başarıda kart tokenı httpOnly çereze yazılır ve kişisel kart döner.
 * Bu cihazda geçerli bir kart çerezi varsa `already_submitted` + `cardPath` döner.
 */
export async function submitWrapped(input: unknown): Promise<SubmitResult> {
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  const cookieStore = await cookies();
  try {
    const db = getDb();
    const { result, issuedToken } = await submitWrappedCore({
      db,
      now: getNow(),
      ip: guard.ip,
      botCheck: getBotCheckVerifier(db),
      catalog: getMusicCatalog(),
      // Kontrol ekranı önizlemesiyle aynı önbellek: orada aranan adlar yeniden aranmaz.
      lookupCache: getCatalogLookupCache(),
      covers: getCoverFetcher(),
      // Bütçede bitmeyen kapak indirmeleri yanıttan sonra tamamlanır.
      waitUntil: (work) => after(() => work),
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
