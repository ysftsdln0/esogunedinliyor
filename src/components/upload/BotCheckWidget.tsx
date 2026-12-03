"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { StaleDeployNotice } from "@/components/StaleDeployNotice";
import { BOT_CHECK_OUTDATED_MESSAGE, settleBotCheckStart } from "@/components/upload/bot-check-start";
import { cachedLoader } from "@/lib/cached-import";
import { STALE_DEPLOY_MESSAGE, UPLOAD_RELOAD_NOTE } from "@/lib/stale-deploy";
import type { BotChallenge } from "@/lib/upload-contract";
import { requestBotChallenge } from "@/server/actions/bot-check";

/**
 * Kendi sunucumuzda doğrulanan ALTCHA proof-of-work kutusu. Widget betiği
 * paketle birlikte bizim origin'imizden gelir (CDN yok); meydan okuma
 * `requestBotChallenge` Server Action'ıyla alınır, çözüm tarayıcıda Web
 * Worker'larda hesaplanır. Hiçbir üçüncü tarafa istek gitmez.
 */

type WidgetState = "loading" | "verifying" | "verified" | "error";

const STATE_TEXT: Record<WidgetState, string> = {
  loading: "Doğrulama hazırlanıyor…",
  verifying: "Doğrulanıyor…",
  verified: "Doğrulandı",
  error: "Doğrulama yüklenemedi.",
};

interface AltchaStateDetail {
  state?: string;
  payload?: string | null;
}

/** Eşzamanlı worker sayısı; düşük uç telefonlarda arayüzü kilitlememek için en fazla 4. */
function workerCount(): number {
  const cores = typeof navigator === "undefined" ? 2 : navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(4, cores));
}

/**
 * Web Component'i yalnızca tarayıcıda, bir kez kaydeder (SSR'da `customElements` yok).
 * Reddedilen yükleme unutulur; sonraki meydan okuma (ör. yeni okumadan sonra kontrol
 * ekranı yeniden açılınca) modülü yeniden yükler. Yükleme hatasında "Tekrar dene"
 * çıkmaz, yenileme uyarısı gösterilir.
 */
const loadAltcha = cachedLoader(() => import("altcha").then(() => import("altcha/i18n/tr")));

/** Yenileme gerektiren hata: tanınmayan action ya da yüklenemeyen widget modülü. */
type ReloadReason = "stale" | "outdated";

type BotCheckWidgetProps = {
  /** Değiştiğinde yeni meydan okuma alınır (ör. başarısız gönderimden sonra; çözümler tek kullanımlıktır). */
  resetKey: number;
  /** Doğrulanınca çözüm yükü, geçersizleşince boş dize. */
  onPayload: (payload: string) => void;
};

export function BotCheckWidget({ resetKey, onPayload }: BotCheckWidgetProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const onPayloadRef = useRef(onPayload);
  const runRef = useRef(0);
  const [state, setState] = useState<WidgetState>("loading");
  const [retryKey, setRetryKey] = useState(0);
  /** Sunucu `rate_limited` döndürdüyse onun metni; diğer hatalarda genel metin gösterilir. */
  const [errorText, setErrorText] = useState<string | null>(null);
  /** Yeniden deneme yerine yenileme gerekiyor (site güncellendi ya da modül yüklenemedi). */
  const [reloadReason, setReloadReason] = useState<ReloadReason | null>(null);
  const reloadButtonRef = useRef<HTMLButtonElement>(null);
  /** "Tekrar dene"ye basıldı, sonucu henüz gelmedi; ilk sonuçta temizlenir (tek kullanımlık). */
  const retryRequestedRef = useRef(false);
  /** "Tekrar dene" yenileme uyarısıyla sonuçlanınca artar; odak uyarının düğmesine gider. */
  const [reloadFocusKey, setReloadFocusKey] = useState(0);

  useEffect(() => {
    onPayloadRef.current = onPayload;
  }, [onPayload]);

  const mountWidget = useCallback((challenge: BotChallenge, run: number, refresh: () => void) => {
    const mount = mountRef.current;
    if (!mount) return;
    mount.replaceChildren();
    const widget = document.createElement("altcha-widget");
    widget.setAttribute("configuration", JSON.stringify({
      challenge,
      auto: "onload",
      type: "checkbox",
      language: "tr",
      hideFooter: true,
      hideLogo: true,
      humanInteractionSignature: false,
      workers: workerCount(),
    }));
    widget.style.setProperty("--altcha-max-width", "100%");
    widget.addEventListener("statechange", (event) => {
      if (runRef.current !== run) return;
      const detail = (event as CustomEvent<AltchaStateDetail>).detail ?? {};
      if (detail.state === "verified" && detail.payload) {
        onPayloadRef.current(detail.payload);
        setState("verified");
      } else if (detail.state === "verifying") {
        onPayloadRef.current("");
        setState("verifying");
      } else if (detail.state === "expired") {
        // 10 dakikalık süre doldu: yenisini al.
        onPayloadRef.current("");
        refresh();
      } else if (detail.state === "error") {
        onPayloadRef.current("");
        setState("error");
      }
    });
    mount.appendChild(widget);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const mount = mountRef.current;
    const start = () => {
      const run = runRef.current + 1;
      runRef.current = run;
      onPayloadRef.current("");
      setErrorText(null);
      setReloadReason(null);
      setState("loading");
      // `allSettled`: eski sekmede parça önce reddedilse de tanınmayan action bilgisi kaybolmaz.
      void Promise.allSettled([loadAltcha(), requestBotChallenge()]).then(([moduleLoad, challenge]) => {
        if (cancelled || runRef.current !== run) return;
        const retried = retryRequestedRef.current;
        retryRequestedRef.current = false;
        const outcome = settleBotCheckStart(moduleLoad, challenge);
        if (outcome.kind === "ready") {
          mountWidget(outcome.challenge, run, start);
          return;
        }
        if (outcome.kind === "error") {
          setErrorText(outcome.message);
        } else {
          setReloadReason(outcome.kind);
          if (retried) setReloadFocusKey((key) => key + 1);
        }
        setState("error");
      });
    };
    start();
    return () => {
      cancelled = true;
      runRef.current += 1;
      mount?.replaceChildren();
    };
  }, [resetKey, retryKey, mountWidget]);

  // Yalnız "Tekrar dene"nin hemen ardından çıkan yenileme uyarısı odağı alır. İlk açılışta
  // odak adım başlığında, sonraki süre dolumu yenilemesinde öğrencinin yazdığı alanda kalır.
  useEffect(() => {
    if (reloadFocusKey > 0) reloadButtonRef.current?.focus();
  }, [reloadFocusKey]);
  const showReload = state === "error" && reloadReason !== null;

  // Yenileme uyarısı kendi `role="alert"` kutusunda okunur; burada ikinci kez okunmaz.
  const liveText = state !== "error" ? STATE_TEXT[state] : reloadReason !== null ? "" : (errorText ?? STATE_TEXT.error);

  return (
    <div data-testid="bot-check" data-state={state} className="bot-check-dark w-full min-w-0 max-w-full space-y-2">
      <div ref={mountRef} className="min-h-[56px] w-full min-w-0 max-w-full overflow-hidden" />
      <p aria-live="polite" className="sr-only">
        {liveText}
      </p>
      {state === "loading" && (
        <p className="text-xs font-medium text-cream/75">{STATE_TEXT.loading}</p>
      )}
      {showReload && (
        <StaleDeployNotice
          buttonRef={reloadButtonRef}
          message={reloadReason === "stale" ? STALE_DEPLOY_MESSAGE : BOT_CHECK_OUTDATED_MESSAGE}
          detail={UPLOAD_RELOAD_NOTE}
          detailClassName="w-full text-cream/80"
          className="flex flex-wrap items-center gap-2 text-xs font-medium text-danger"
          buttonClassName="rounded-full border border-cream/45 px-3 py-1 font-semibold text-cream transition-colors hover:bg-cream/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
        />
      )}
      {state === "error" && reloadReason === null && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs font-medium text-danger">
          <span>{errorText ?? "Doğrulama yüklenemedi. Bağlantını kontrol edip tekrar dene."}</span>
          <button
            type="button"
            onClick={() => {
              retryRequestedRef.current = true;
              setRetryKey((key) => key + 1);
            }}
            className="rounded-full border border-cream/45 px-3 py-1 font-semibold text-cream transition-colors hover:bg-cream/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
          >
            Tekrar dene
          </button>
        </div>
      )}
    </div>
  );
}
