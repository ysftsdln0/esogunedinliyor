"use client";

import { useEffect, useRef, useState } from "react";
import { mockTurnstileToken, type TurnstileAction } from "@/lib/upload-contract";

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      /** Siteverify yanıtında geri döner; sunucu `TURNSTILE_ACTIONS` ile karşılaştırır. */
      action?: string;
      theme?: "light" | "dark" | "auto";
      size?: "normal" | "compact" | "flexible";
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

const COMPACT_BREAKPOINT_PX = 300;
type WidgetSize = "normal" | "compact";

function resolveWidgetSize(width: number): WidgetSize {
  return width > 0 && width < COMPACT_BREAKPOINT_PX ? "compact" : "normal";
}

type TurnstileWidgetProps = {
  siteKey: string | null;
  mockExternal: boolean;
  /** `TURNSTILE_ACTIONS.parse` (okuma) veya `TURNSTILE_ACTIONS.submit` (gönderim). */
  action: TurnstileAction;
  resetKey: number;
  onToken: (token: string) => void;
};

export function TurnstileWidget({
  siteKey,
  mockExternal,
  action,
  resetKey,
  onToken,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetMountRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const [loadFailed, setLoadFailed] = useState(false);
  const [widgetSize, setWidgetSize] = useState<WidgetSize | null>(null);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = (width: number) => {
      const nextSize = resolveWidgetSize(width);
      setWidgetSize((prev) => (prev === nextSize ? prev : nextSize));
    };

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        updateSize(entry.contentRect.width);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }

    const onResize = () => updateSize(el.getBoundingClientRect().width);
    const frameId = requestAnimationFrame(onResize);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", onResize);
    };
  }, [mockExternal, siteKey]);

  useEffect(() => {
    if (!mockExternal) return;
    onTokenRef.current(mockTurnstileToken(action, resetKey));
  }, [mockExternal, action, resetKey]);

  useEffect(() => {
    if (mockExternal || !siteKey || widgetSize === null) return;
    let cancelled = false;

    void loadTurnstileScript()
      .then(() => {
        if (cancelled || !widgetMountRef.current || !window.turnstile) return;
        setLoadFailed(false);
        if (widgetIdRef.current) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(widgetMountRef.current, {
          sitekey: siteKey,
          action,
          theme: "light",
          size: widgetSize,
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
        onTokenRef.current("");
      }
    };
  }, [mockExternal, siteKey, action, widgetSize]);

  useEffect(() => {
    if (mockExternal || resetKey === 0) return;
    if (widgetIdRef.current && window.turnstile) {
      onTokenRef.current("");
      window.turnstile.reset(widgetIdRef.current);
    }
  }, [mockExternal, resetKey]);

  if (mockExternal) {
    const effectiveSize = widgetSize ?? "normal";
    const isCompact = effectiveSize === "compact";
    return (
      <div ref={containerRef} className="w-full">
        <div
          data-testid="turnstile-mock"
          data-size={effectiveSize}
          className={`flex max-w-full rounded-xl border-2 border-ink/25 bg-lime/25 text-xs font-semibold text-ink ${
            isCompact
              ? "min-h-[140px] w-[150px] flex-col items-center justify-center gap-2 px-3 py-3 text-center"
              : "min-h-[65px] w-[300px] items-center gap-2.5 px-3.5 py-2.5"
          }`}
        >
          <span
            aria-hidden="true"
            className="inline-block size-2 shrink-0 rounded-full bg-ink"
          />
          <span>Bot doğrulaması hazır (test modu)</span>
        </div>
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
    <div ref={containerRef} className="w-full space-y-2">
      <div
        ref={widgetMountRef}
        className={`max-w-full overflow-hidden ${
          widgetSize === "compact" ? "min-h-[140px]" : "min-h-[65px]"
        }`}
      />
      {loadFailed && (
        <p role="alert" className="text-xs font-medium text-orange">
          Doğrulama kutusu yüklenemedi. Reklam engelleyici açıksa kapatıp sayfayı
          yenile.
        </p>
      )}
    </div>
  );
}
