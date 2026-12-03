import { isStaleDeployError } from "@/lib/stale-deploy";
import type { BotChallenge, BotChallengeResult } from "@/lib/upload-contract";

/**
 * Widget modülü yüklenemediğinde (eski sekmenin parçası 404 ya da bağlantı koptu) nötr
 * metin: "Site güncellendi" her zaman doğru olmaz.
 */
export const BOT_CHECK_OUTDATED_MESSAGE = "Doğrulama yüklenemedi. Devam etmek için sayfayı yenile.";

/** Açılış bu süreyi aşarsa kutu yavaş yükleme notunu gösterir; beklemek yine varsayılandır. */
export const BOT_CHECK_SLOW_MS = 10_000;
export const BOT_CHECK_SLOW_MESSAGE = "Doğrulama yavaş yükleniyor; bağlantın yavaşsa biraz bekle.";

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

/** Eşzamanlı fırlatmayı da reddedilen söze çevirir; çağrı yine hemen yapılır. */
async function attempt<T>(call: () => Promise<T>): Promise<T> {
  return call();
}

/**
 * Widget modülünü yükler, meydan okumayı ister ve tek sonuç döndürür; söz reddedilmez.
 * Süre sınırı yoktur: Next action'ları sırayla ve süre sınırı olmadan yürütür, yavaşlık
 * öğrencinin bağlantısındandır; geç gelen başarı atılmaz (yavaşlık notu kutununki).
 * - Action eski sekme hatasıyla reddedilirse modül beklenmeden `stale`.
 * - Diğer hâllerde ikisi de bitince `settleBotCheckStart`: modül önce reddedilse de
 *   action'ın eski sekme bilgisi beklenir.
 */
export function startBotCheck(
  loadModule: () => Promise<unknown>,
  requestChallenge: () => Promise<BotChallengeResult>,
): Promise<BotCheckStart> {
  const moduleLoad = attempt(loadModule);
  const challenge = attempt(requestChallenge);
  const staleAction = new Promise<BotCheckStart>((resolve) => {
    challenge.catch((error: unknown) => {
      if (isStaleDeployError(error)) resolve({ kind: "stale" });
    });
  });
  const both = Promise.allSettled([moduleLoad, challenge]).then(([loaded, requested]) =>
    settleBotCheckStart(loaded, requested));
  // Beklenmeyen biçimde bir yanıt da (sonuç çevrilirken fırlar) görünür hataya düşer.
  return Promise.race([staleAction, both]).catch((): BotCheckStart => ({ kind: "error", message: null }));
}
