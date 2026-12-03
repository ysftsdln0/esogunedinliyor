import { isStaleDeployError } from "@/lib/stale-deploy";
import type { BotChallenge, BotChallengeResult } from "@/lib/upload-contract";

/**
 * Widget modülü yüklenemediğinde (eski sekmenin parçası 404 ya da bağlantı koptu) nötr
 * metin: "Site güncellendi" her zaman doğru olmaz.
 */
export const BOT_CHECK_OUTDATED_MESSAGE = "Doğrulama yüklenemedi. Devam etmek için sayfayı yenile.";

/** Bot doğrulamasının açılış sonucu (widget modülü + meydan okuma action'ı). */
export type BotCheckStart =
  | { kind: "ready"; challenge: BotChallenge }
  /** Meydan okuma action'ı sunucuda tanınmadı (site güncellendi): yalnız yenileme düzeltir. */
  | { kind: "stale" }
  /**
   * Widget modülü (dinamik `import()` / parça) yüklenemedi. Eski sekmede eski parça 404
   * verebilir; bağlantı kopmuş da olabilir. İkisinde de sayfayı yenilemek önerilir.
   */
  | { kind: "outdated" }
  /** Geçici hata; `message` sunucunun `rate_limited` metni, diğer hâllerde `null`. */
  | { kind: "error"; message: string | null };

/**
 * İki yüklemenin (`Promise.allSettled`) sonucunu tek duruma çevirir. Öncelik: tanınmayan
 * action (eski sekme) > modül yüklenemedi > action hatası. `Promise.all` ilk reddi
 * döndürürdü; eski sekmede önce parça reddedilirse "site güncellendi" bilgisi kaybolurdu.
 */
export function settleBotCheckStart(
  moduleLoad: PromiseSettledResult<unknown>,
  challenge: PromiseSettledResult<BotChallengeResult>,
): BotCheckStart {
  if (challenge.status === "rejected" && isStaleDeployError(challenge.reason)) return { kind: "stale" };
  if (moduleLoad.status === "rejected") return { kind: "outdated" };
  if (challenge.status === "rejected") return { kind: "error", message: null };
  const result = challenge.value;
  if (!result.ok) {
    return { kind: "error", message: result.error.code === "rate_limited" ? result.error.message : null };
  }
  return { kind: "ready", challenge: result.data };
}
