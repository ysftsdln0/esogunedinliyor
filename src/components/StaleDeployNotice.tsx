"use client";

import { STALE_DEPLOY_ACTION, STALE_DEPLOY_MESSAGE, reloadPage } from "@/lib/stale-deploy";

type StaleDeployNoticeProps = {
  /** Kapsayıcının sınıfları; her ekran kendi temasını verir. */
  className?: string;
  messageClassName?: string;
  buttonClassName?: string;
};

/**
 * Eski sekmede Server Action tanınmadığında (`isStaleDeployError`) gösterilen ortak
 * uyarı: yeniden deneme yerine sayfayı yenileten tek düğme.
 */
export function StaleDeployNotice({ className, messageClassName, buttonClassName }: StaleDeployNoticeProps) {
  return (
    <div role="alert" data-testid="stale-deploy-notice" className={className}>
      <p className={messageClassName}>{STALE_DEPLOY_MESSAGE}</p>
      <button type="button" onClick={reloadPage} className={buttonClassName}>
        {STALE_DEPLOY_ACTION}
      </button>
    </div>
  );
}
