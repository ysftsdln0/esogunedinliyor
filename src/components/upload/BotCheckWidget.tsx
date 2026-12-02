"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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

let altchaModule: Promise<unknown> | null = null;

/** Web Component'i yalnızca tarayıcıda, bir kez kaydeder (SSR'da `customElements` yok). */
function loadAltcha(): Promise<unknown> {
  altchaModule ??= import("altcha").then(() => import("altcha/i18n/tr"));
  return altchaModule;
}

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
      setState("loading");
      void Promise.all([loadAltcha(), requestBotChallenge()])
        .then(([, result]) => {
          if (cancelled || runRef.current !== run) return;
          if (!result.ok) {
            if (result.error.code === "rate_limited") setErrorText(result.error.message);
            setState("error");
            return;
          }
          mountWidget(result.data, run, start);
        })
        .catch(() => {
          if (!cancelled && runRef.current === run) setState("error");
        });
    };
    start();
    return () => {
      cancelled = true;
      runRef.current += 1;
      mount?.replaceChildren();
    };
  }, [resetKey, retryKey, mountWidget]);

  return (
    <div data-testid="bot-check" data-state={state} className="bot-check-dark w-full min-w-0 max-w-full space-y-2">
      <div ref={mountRef} className="min-h-[56px] w-full min-w-0 max-w-full overflow-hidden" />
      <p aria-live="polite" className="sr-only">
        {state === "error" && errorText ? errorText : STATE_TEXT[state]}
      </p>
      {state === "loading" && (
        <p className="text-xs font-medium text-cream/75">{STATE_TEXT.loading}</p>
      )}
      {state === "error" && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs font-medium text-danger">
          <span>{errorText ?? "Doğrulama yüklenemedi. Bağlantını kontrol edip tekrar dene."}</span>
          <button
            type="button"
            onClick={() => setRetryKey((key) => key + 1)}
            className="rounded-full border border-cream/45 px-3 py-1 font-semibold text-cream transition-colors hover:bg-cream/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
          >
            Tekrar dene
          </button>
        </div>
      )}
    </div>
  );
}
