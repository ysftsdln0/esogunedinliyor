import { isStaleDeployError } from "@/lib/stale-deploy";
import type { LoginResult } from "@/lib/upload-contract";
import { loginAdmin, logoutAdmin } from "@/server/actions/admin";

/** Giriş sonucu; `"stale_deploy"`: action sunucuda tanınmadı (site güncellendi). */
export type LoginFormState = LoginResult | "stale_deploy";

/**
 * Giriş formunun action'ı. Eski sekmede tanınmayan action `"stale_deploy"` olur; diğer
 * her hata (başarılı girişin Next yönlendirmesi dahil) olduğu gibi iletilir.
 */
export async function submitAdminLogin(prev: LoginFormState, formData: FormData): Promise<LoginFormState> {
  try {
    return await loginAdmin(prev === "stale_deploy" ? null : prev, formData);
  } catch (error) {
    if (isStaleDeployError(error)) return "stale_deploy";
    throw error;
  }
}

/**
 * Çıkış. Eski sekmede tanınmayan action `onStale()` çağırır; diğer her hata (çıkışın
 * Next yönlendirmesi dahil) olduğu gibi iletilir.
 */
export async function submitAdminLogout(onStale: () => void): Promise<void> {
  try {
    await logoutAdmin();
  } catch (error) {
    if (isStaleDeployError(error)) {
      onStale();
      return;
    }
    throw error;
  }
}
