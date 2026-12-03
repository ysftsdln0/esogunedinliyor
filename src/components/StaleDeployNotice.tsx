"use client";

import type { Ref } from "react";
import { STALE_DEPLOY_ACTION, STALE_DEPLOY_MESSAGE, reloadPage } from "@/lib/stale-deploy";

type StaleDeployNoticeProps = {
  /** Kapsayıcının sınıfları; her ekran kendi temasını verir. */
  className?: string;
  messageClassName?: string;
  buttonClassName?: string;
  /** Gönder düğmesi `aria-describedby` ile bu kimliğe bağlanabilir. */
  id?: string;
  /** Engelli gönderimde odağın taşınacağı kapsayıcı (`tabIndex={-1}` ile odaklanır). */
  ref?: Ref<HTMLDivElement>;
  tabIndex?: number;
};

/**
 * Eski sekmede Server Action tanınmadığında (`isStaleDeployError`) gösterilen ortak
 * uyarı: yeniden deneme yerine sayfayı yenileten tek düğme.
 */
export function StaleDeployNotice({
  className,
  messageClassName,
  buttonClassName,
  id,
  ref,
  tabIndex,
}: StaleDeployNoticeProps) {
  return (
    <div ref={ref} id={id} tabIndex={tabIndex} role="alert" data-testid="stale-deploy-notice" className={className}>
      <p className={messageClassName}>{STALE_DEPLOY_MESSAGE}</p>
      <button type="button" onClick={reloadPage} className={buttonClassName}>
        {STALE_DEPLOY_ACTION}
      </button>
    </div>
  );
}
