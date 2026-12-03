import { unstable_isUnrecognizedActionError } from "next/navigation";

/**
 * Yeni sürüm yayımlanınca eski sekme. Next her derlemede Server Action kimliklerini
 * yeniden üretebilir; yayından önce açılmış sekmenin action çağrısını sunucu tanımaz
 * (`409` + `x-nextjs-action-not-found: 1`) ve istemci `UnrecognizedActionError`
 * fırlatır. Yeniden denemek düzeltmez; yalnız sayfayı yenilemek düzeltir.
 */
export const STALE_DEPLOY_MESSAGE = "Site güncellendi. Devam etmek için sayfayı yenile.";
export const STALE_DEPLOY_ACTION = "Sayfayı yenile";

/** Hata, sunucunun tanımadığı (eski sürüme ait) bir Server Action çağrısından mı geliyor? */
export function isStaleDeployError(error: unknown): boolean {
  return unstable_isUnrecognizedActionError(error);
}

/** Sayfayı yeni sürümle yeniden yükler. */
export function reloadPage(): void {
  window.location.reload();
}
