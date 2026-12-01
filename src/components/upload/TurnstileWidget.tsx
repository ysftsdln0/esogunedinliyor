"use client";

import { useEffect, useRef, useState } from "react";

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark" | "auto";
      language?: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${SCRIPT_SRC}"]`,
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Turnstile yüklenemedi.")), {
        once: true,
      });
      return;
    }
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Turnstile yüklenemedi."));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

type TurnstileWidgetProps = {
  siteKey: string | null;
  mockExternal: boolean;
  resetKey: number;
  onToken: (token: string) => void;
};

export function TurnstileWidget({
  siteKey,
  mockExternal,
  resetKey,
  onToken,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!mockExternal) return;
    onTokenRef.current(`mock-turnstile-token-${resetKey}`);
  }, [mockExternal, resetKey]);

  useEffect(() => {
    if (mockExternal || !siteKey) return;
    let cancelled = false;

    void loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        setLoadFailed(false);
        if (widgetIdRef.current) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: "light",
          language: "tr",
          callback: (token) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(""),
          "error-callback": () => onTokenRef.current(""),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
          onTokenRef.current("");
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [mockExternal, siteKey]);

  useEffect(() => {
    if (mockExternal || resetKey === 0) return;
    if (widgetIdRef.current && window.turnstile) {
      onTokenRef.current("");
      window.turnstile.reset(widgetIdRef.current);
    }
  }, [mockExternal, resetKey]);

  if (mockExternal) {
    return (
      <div
        data-testid="turnstile-mock"
        className="inline-flex items-center gap-2 rounded-xl border-2 border-ink/25 bg-lime/25 px-3.5 py-2 text-xs font-semibold text-ink"
      >
        <span
          aria-hidden="true"
          className="inline-block size-2 rounded-full bg-ink"
        />
        Bot doğrulaması hazır (test modu)
      </div>
    );
  }

  if (!siteKey) {
    return (
      <p
        role="alert"
        className="rounded-xl border-2 border-orange bg-orange/15 px-3.5 py-2.5 text-xs font-medium text-ink"
      >
        Bot doğrulaması şu an yapılandırılmamış. Lütfen daha sonra tekrar dene.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div ref={containerRef} className="min-h-[65px]" />
      {loadFailed && (
        <p role="alert" className="text-xs font-medium text-orange">
          Doğrulama kutusu yüklenemedi. Reklam engelleyici açıksa kapatıp sayfayı
          yenile.
        </p>
      )}
    </div>
  );
}
