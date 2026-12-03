import { isStaleDeployError } from "@/lib/stale-deploy";
import type { BotChallenge, BotChallengeResult } from "@/lib/upload-contract";

/**
 * Widget modülü yüklenemediğinde (eski sekmenin parçası 404 ya da bağlantı koptu) ya da
 * açılış zaman aşımına uğradığında nötr metin: "Site güncellendi" her zaman doğru olmaz.
 */
export const BOT_CHECK_OUTDATED_MESSAGE = "Doğrulama yüklenemedi. Devam etmek için sayfayı yenile.";

/** Widget modülü ile meydan okumanın birlikte bitmesi için tanınan süre. */
export const BOT_CHECK_START_TIMEOUT_MS = 15_000;

/** Bot doğrulamasının açılış sonucu (widget modülü + meydan okuma action'ı). */
export type BotCheckStart =
  | { kind: "ready"; challenge: BotChallenge }
  /** Meydan okuma action'ı sunucuda tanınmadı (site güncellendi): yalnız yenileme düzeltir. */
  | { kind: "stale" }
  /**
   * Widget modülü (dinamik `import()` / parça) yüklenemedi ya da açılış zaman aşımına
   * uğradı. Eski sekmede eski parça 404 verebilir; bağlantı kopmuş ya da istek asılı
   * kalmış da olabilir. Hepsinde sayfayı yenilemek önerilir.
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

/**
 * Widget modülünü yükler, meydan okumayı ister ve tek sonuç döndürür; asılı kalan istek
 * kutuyu "hazırlanıyor"da bırakmaz.
 * - Action eski sekme hatasıyla reddedilirse modül beklenmeden `stale`.
 * - `timeoutMs` içinde ikisi de bitmezse `outdated` (yenileme uyarısı). "Tekrar dene"
 *   yetmezdi: Next action'ları sırayla yürütür (asılı action yenisini de bekletir),
 *   asılı modül yüklemesinin sözü de paylaşılır.
 * - Diğer hâllerde `settleBotCheckStart`: modül önce reddedilse de (süre içinde) action'ın
 *   eski sekme bilgisi beklenir.
 */
export function startBotCheck(
  loadModule: () => Promise<unknown>,
  requestChallenge: () => Promise<BotChallengeResult>,
  timeoutMs: number = BOT_CHECK_START_TIMEOUT_MS,
): Promise<BotCheckStart> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ kind: "outdated" }), timeoutMs);
    const finish = (outcome: BotCheckStart) => {
      clearTimeout(timer);
      resolve(outcome);
    };
    const moduleLoad = loadModule();
    const challenge = requestChallenge();
    challenge.catch((error: unknown) => {
      if (isStaleDeployError(error)) finish({ kind: "stale" });
    });
    void Promise.allSettled([moduleLoad, challenge]).then(([loaded, requested]) => {
      finish(settleBotCheckStart(loaded, requested));
    });
  });
}
