"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { ShareCard } from "@/components/share/ShareCard";
import {
  canPreRenderWebShare,
  downloadFile,
  renderShareImage,
  ShareActivationError,
  ShareRenderTimeoutError,
  shareOrDownload,
  shouldUseWebShare,
} from "@/components/share/share-client";
import { SITE } from "@/config/site";
import type { CampusStats, PersonalStats } from "@/lib/types";

type Status =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "ready"; file: File }
  | { kind: "done"; outcome: "shared" | "downloaded" }
  | { kind: "error"; reason: "timeout" | "render" };

type TrackedStatus = {
  cardKey: string;
  status: Status;
};

type CachedRender = {
  key: string;
  file: File;
};

type InFlightRender = {
  key: string;
  controller: AbortController;
  userTriggered: boolean;
};

const LABELS: Record<Exclude<Status["kind"], "done">, string> = {
  idle: "Story’de paylaş",
  working: "Hazırlanıyor",
  ready: "Görsel hazır — paylaş",
  error: "Görsel hazırlanamadı. Tekrar dene.",
};

function getHelperText(status: Status): string | null {
  if (status.kind === "ready") {
    return "Paylaşım menüsünü açmak için bir kez daha dokun.";
  }
  if (status.kind === "error") {
    return status.reason === "timeout"
      ? "Görsel hazırlama zaman aşımına uğradı."
      : "Görsel oluşturulurken bir hata oluştu.";
  }
  return null;
}

type ShareButtonProps = {
  campus: CampusStats;
  personal: PersonalStats | null;
  size?: "stage" | "default";
  className?: string;
};

const emptySubscribe = () => () => {};
const getIsClient = () => true;
const getIsServer = () => false;

export function ShareButton({
  campus,
  personal,
  size = "stage",
  className = "",
}: ShareButtonProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const sharingRef = useRef(false);
  const cacheRef = useRef<CachedRender | null>(null);
  const inFlightRef = useRef<InFlightRender | null>(null);
  const helperId = useId();
  const cardKey = useMemo(
    () => JSON.stringify({ campus, personal }),
    [campus, personal],
  );
  const [cached, setCached] = useState<CachedRender | null>(null);
  const [trackedStatus, setTrackedStatus] = useState<TrackedStatus>(() => ({
    cardKey,
    status: { kind: "idle" },
  }));
  const isClient = useSyncExternalStore(emptySubscribe, getIsClient, getIsServer);
  const shareText = `ESOGÜ ne dinliyor? ${SITE.name} ${campus.year}`;

  const status: Status =
    trackedStatus.cardKey === cardKey ? trackedStatus.status : { kind: "idle" };
  const cachedFile = cached?.key === cardKey ? cached.file : null;

  const beginRender = useCallback(
    (jobKey: string, year: number, userTriggered: boolean) => {
      const existingCache = cacheRef.current;
      if (existingCache?.key === jobKey) {
        if (userTriggered) {
          setTrackedStatus({
            cardKey: jobKey,
            status: { kind: "ready", file: existingCache.file },
          });
        }
        return;
      }

      const currentJob = inFlightRef.current;
      if (currentJob?.key === jobKey) {
        if (userTriggered) {
          currentJob.userTriggered = true;
          setTrackedStatus({ cardKey: jobKey, status: { kind: "working" } });
        }
        return;
      }

      if (currentJob) {
        currentJob.controller.abort();
        inFlightRef.current = null;
      }

      const node = cardRef.current;
      if (!node) return;

      const controller = new AbortController();
      const job: InFlightRender = { key: jobKey, controller, userTriggered };
      inFlightRef.current = job;

      if (userTriggered) {
        setTrackedStatus({ cardKey: jobKey, status: { kind: "working" } });
      }

      void renderShareImage(node, { signal: controller.signal })
        .then((blob) => {
          if (
            !mountedRef.current ||
            controller.signal.aborted ||
            inFlightRef.current !== job
          ) {
            return;
          }
          inFlightRef.current = null;
          const file = new File([blob], `esogu-wrapped-${year}.png`, {
            type: "image/png",
          });
          const nextCache: CachedRender = { key: jobKey, file };
          cacheRef.current = nextCache;
          setCached(nextCache);

          if (!job.userTriggered) {
            // Arka plan ön-hazırlığı tamamlandı; kullanıcı dokunana kadar idle kalır.
            return;
          }

          if (shouldUseWebShare(file)) {
            // Kullanıcı görsel hazır olmadan dokundu; iOS kullanıcı aktivasyonu
            // düşmüş olabileceğinden açık ikinci adım durumuna geç.
            setTrackedStatus({ cardKey: jobKey, status: { kind: "ready", file } });
            return;
          }

          downloadFile(file);
          setTrackedStatus({
            cardKey: jobKey,
            status: { kind: "done", outcome: "downloaded" },
          });
        })
        .catch((error: unknown) => {
          if (
            !mountedRef.current ||
            controller.signal.aborted ||
            inFlightRef.current !== job
          ) {
            return;
          }
          inFlightRef.current = null;
          if (!job.userTriggered) {
            // Sessiz arka plan ön-hazırlığı başarısız olursa kullanıcıya erken hata gösterme.
            return;
          }
          const reason =
            error instanceof ShareRenderTimeoutError ? "timeout" : "render";
          setTrackedStatus({
            cardKey: jobKey,
            status: { kind: "error", reason },
          });
        });
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      inFlightRef.current?.controller.abort();
      inFlightRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let observer: IntersectionObserver | null = null;
    let idleId: number | null = null;
    let timeoutId: number | null = null;

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const cancelPendingTriggers = () => {
      observer?.disconnect();
      observer = null;
      if (idleId !== null) {
        win.cancelIdleCallback?.(idleId);
        idleId = null;
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    if (
      isClient &&
      canPreRenderWebShare() &&
      cacheRef.current?.key !== cardKey
    ) {
      const triggerPreRender = () => {
        if (cancelled) return;
        cancelPendingTriggers();
        beginRender(cardKey, campus.year, false);
      };

      const buttonNode = buttonRef.current;
      if (buttonNode && typeof IntersectionObserver !== "undefined") {
        observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
              triggerPreRender();
            }
          },
          { threshold: 0.01 },
        );
        observer.observe(buttonNode);
      }

      if (typeof win.requestIdleCallback === "function") {
        idleId = win.requestIdleCallback(triggerPreRender, { timeout: 1500 });
      } else {
        timeoutId = window.setTimeout(triggerPreRender, 300);
      }
    }

    return () => {
      cancelled = true;
      cancelPendingTriggers();
      if (inFlightRef.current?.key === cardKey) {
        inFlightRef.current.controller.abort();
        inFlightRef.current = null;
      }
    };
  }, [isClient, cardKey, campus.year, beginRender]);

  const deliverFile = useCallback((file: File, jobKey: string, text: string) => {
    if (sharingRef.current) return;
    sharingRef.current = true;
    // shareOrDownload() ilk await'ten önce navigator.share() çağırır; tıklama
    // aktivasyonunun korunması için handleClick içinde senkron tetiklenir.
    void shareOrDownload(file, text)
      .then((outcome) => {
        if (!mountedRef.current) return;
        setTrackedStatus({
          cardKey: jobKey,
          status:
            outcome === "cancelled"
              ? { kind: "idle" }
              : { kind: "done", outcome },
        });
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        setTrackedStatus({
          cardKey: jobKey,
          status:
            error instanceof ShareActivationError
              ? { kind: "ready", file }
              : { kind: "error", reason: "render" },
        });
      })
      .finally(() => {
        sharingRef.current = false;
      });
  }, []);

  function handleClick() {
    if (status.kind === "working") return;
    const readyFile = status.kind === "ready" ? status.file : cachedFile;
    if (readyFile) {
      deliverFile(readyFile, cardKey, shareText);
      return;
    }
    beginRender(cardKey, campus.year, true);
  }

  const label =
    status.kind === "done"
      ? status.outcome === "shared"
        ? "Paylaşıldı"
        : "İndirildi"
      : LABELS[status.kind];
  const helperText = getHelperText(status);

  const buttonSize =
    size === "default"
      ? "min-h-12 gap-2 rounded-xl border-2 border-ink px-5 py-2 text-center text-sm leading-tight font-semibold shadow-[4px_4px_0_#0b0b0b] hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#3d2bff]"
      : `gap-[2cqw] rounded-[2.6cqw] px-[4.5cqw] py-[3.4cqw] text-center leading-tight font-medium ${
          status.kind === "error" ? "text-[3.3cqw]" : "text-[4.2cqw]"
        }`;
  const helperClass =
    size === "default"
      ? "mt-1.5 w-0 min-w-full text-xs font-medium leading-snug text-ink/80"
      : "mt-[1.4cqw] w-0 min-w-full text-[2.8cqw] font-medium leading-tight text-ink/80";
  const spinnerSize =
    size === "default"
      ? "size-4 shrink-0 border-2"
      : "size-[3.6cqw] shrink-0 border-[0.6cqw]";
  const iconSize = size === "default" ? "size-4 shrink-0" : "size-[4.2cqw] shrink-0";
  const toneClass =
    status.kind === "error"
      ? "bg-ink text-paper hover:bg-ink/90"
      : "bg-ink text-lime hover:bg-ink/90";

  return (
    <div className={`inline-flex flex-col ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        data-story-interactive
        data-share-status={status.kind}
        data-share-ready={cachedFile ? "true" : undefined}
        aria-describedby={helperText ? helperId : undefined}
        onClick={handleClick}
        aria-busy={status.kind === "working"}
        className={`relative inline-flex w-full items-center justify-center transition-[background-color,transform,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-[0.98] ${toneClass} ${buttonSize}`}
      >
        {status.kind === "working" && (
          <span className={`animate-spin rounded-full border-current border-t-transparent ${spinnerSize}`} />
        )}
        {status.kind === "done" && (
          <svg
            viewBox="0 0 24 24"
            className={iconSize}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 13l4 4L19 7" />
          </svg>
        )}
        {label}
      </button>
      {helperText && (
        <p
          id={helperId}
          data-share-helper={status.kind}
          aria-live="polite"
          className={helperClass}
        >
          {helperText}
        </p>
      )}
      <span className="sr-only" aria-live="polite">
        {status.kind === "idle" ? "" : label}
      </span>
      {isClient &&
        createPortal(
          <div
            aria-hidden="true"
            className="pointer-events-none fixed left-[-20000px] top-0 overflow-hidden"
          >
            <ShareCard ref={cardRef} campus={campus} personal={personal} />
          </div>,
          document.body,
        )}
    </div>
  );
}
