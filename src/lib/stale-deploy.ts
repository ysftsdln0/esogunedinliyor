import { unstable_isUnrecognizedActionError } from "next/navigation";

/**
 * Yeni sürüm yayımlanınca eski sekme. Next her derlemede Server Action kimliklerini
 * yeniden üretebilir; yayından önce açılmış sekmenin action çağrısını sunucu tanımaz
 * (`409` + `x-nextjs-action-not-found: 1`) ve istemci `UnrecognizedActionError`
 * fırlatır. Yeniden denemek düzeltmez; yalnız sayfayı yenilemek düzeltir.
 */
/** Başlığı zaten "Site güncellendi" diyen ekranlar için yalnız yönerge. */
export const STALE_DEPLOY_RELOAD_HINT = "Devam etmek için sayfayı yenile.";
export const STALE_DEPLOY_MESSAGE = `Site güncellendi. ${STALE_DEPLOY_RELOAD_HINT}`;
export const STALE_DEPLOY_ACTION = "Sayfayı yenile";
/** `/yukle`'de yenilemeden önce: seçilen görseller ve okuma sonuçları sayfayla gider. */
export const UPLOAD_RELOAD_NOTE = "Yenileyince seçtiğin görselleri yeniden eklemen gerekecek.";

/** Hata, sunucunun tanımadığı (eski sürüme ait) bir Server Action çağrısından mı geliyor? */
export function isStaleDeployError(error: unknown): boolean {
  return unstable_isUnrecognizedActionError(error);
}

/** Sayfayı yeni sürümle yeniden yükler. */
export function reloadPage(): void {
  window.location.reload();
}
