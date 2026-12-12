import "server-only";

import { UPLOAD_CLOSES_AT } from "../config/site";
import { actionError, type ActionError } from "../lib/upload-contract";
import { getKvkkController } from "./config";

/** Kapanış anı dahil: tam 20.00'de gelen istek de reddedilir. */
export function hasUploadEnded(now: Date): boolean {
  return now.getTime() >= Date.parse(UPLOAD_CLOSES_AT);
}

/**
 * Yükleme kapısı; açıksa `null`. Veri sorumlusu tanımlı değilse "henüz açılmadı",
 * süre dolduysa "kapandı" metniyle aynı `upload_closed` kodu döner.
 */
export function uploadClosedError(now: Date): { ok: false; error: ActionError<"upload_closed"> } | null {
  const closed = actionError("upload_closed");
  if (hasUploadEnded(now)) return { ok: false, error: { ...closed.error, message: "Yüklemeler kapandı." } };
  return getKvkkController() ? null : closed;
}
