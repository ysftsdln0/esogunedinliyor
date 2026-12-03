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
  /**
   * "Sayfayı yenile" düğmesi. Başarısız bir işlemden sonra çağıran odağı buraya taşır
   * (engelli gönderimde ise odak kapsayıcıya gider).
   */
  buttonRef?: Ref<HTMLButtonElement>;
  /** Varsayılan `STALE_DEPLOY_MESSAGE` yerine (ör. başlık zaten "Site güncellendi" diyorsa). */
  message?: string;
  /** Mesajın altındaki kısa not (ör. yenileyince nelerin kaybolacağı). */
  detail?: string;
  detailClassName?: string;
};

/**
 * Eski sekmede Server Action tanınmadığında (`isStaleDeployError`) ya da sayfanın bir
 * parçası yüklenemediğinde gösterilen ortak uyarı: yeniden deneme yerine sayfayı
 * yenileten tek düğme.
 */
export function StaleDeployNotice({
  className,
  messageClassName,
  buttonClassName,
  id,
  ref,
  tabIndex,
  buttonRef,
  message = STALE_DEPLOY_MESSAGE,
  detail,
  detailClassName,
}: StaleDeployNoticeProps) {
  return (
    <div ref={ref} id={id} tabIndex={tabIndex} role="alert" data-testid="stale-deploy-notice" className={className}>
      <p className={messageClassName}>{message}</p>
      {detail && <p className={detailClassName}>{detail}</p>}
      <button ref={buttonRef} type="button" onClick={reloadPage} className={buttonClassName}>
        {STALE_DEPLOY_ACTION}
      </button>
    </div>
  );
}
