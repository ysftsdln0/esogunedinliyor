"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ShareCard } from "@/components/share/ShareCard";
import {
  renderShareImage,
  ShareActivationError,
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
  | { kind: "error" };

const LABELS: Record<Status["kind"], string> = {
  idle: "Story’de paylaş",
  working: "Hazırlanıyor",
  ready: "Hazır, paylaş",
  done: "",
  error: "Görsel hazırlanamadı. Tekrar dene.",
};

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
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const isClient = useSyncExternalStore(emptySubscribe, getIsClient, getIsServer);
  const shareText = `ESOGÜ ne dinliyor? ${SITE.name} ${campus.year}`;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  async function deliver(file: File) {
    try {
      const outcome = await shareOrDownload(file, shareText);
      if (!mountedRef.current) return;
      setStatus(outcome === "cancelled" ? { kind: "idle" } : { kind: "done", outcome });
    } catch (error) {
      if (!mountedRef.current) return;
      setStatus(
        error instanceof ShareActivationError ? { kind: "ready", file } : { kind: "error" },
      );
    }
  }

  async function handleClick() {
    if (status.kind === "working") return;
    if (status.kind === "ready") {
      await deliver(status.file);
      return;
    }
    const node = cardRef.current;
    if (!node) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus({ kind: "working" });
    try {
      const blob = await renderShareImage(node, { signal: controller.signal });
      if (!mountedRef.current || controller.signal.aborted) return;
      const file = new File([blob], `esogu-wrapped-${campus.year}.png`, {
        type: "image/png",
      });
      if (shouldUseWebShare(file)) {
        setStatus({ kind: "ready", file });
      }
      await deliver(file);
    } catch {
      if (!mountedRef.current || abortRef.current !== controller) return;
      setStatus({ kind: "error" });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }

  const label =
    status.kind === "done"
      ? status.outcome === "shared"
        ? "Paylaşıldı"
        : "İndirildi"
      : LABELS[status.kind];

  const buttonSize =
    size === "default"
      ? "min-h-12 gap-2 rounded-xl border-2 border-ink px-5 py-2 text-center text-sm leading-tight font-semibold shadow-[4px_4px_0_#0b0b0b] hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#3d2bff]"
      : `gap-[2cqw] rounded-[2.6cqw] px-[4.5cqw] py-[3.4cqw] text-center leading-tight font-medium ${
          status.kind === "error" ? "text-[3.3cqw]" : "text-[4.2cqw]"
        }`;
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
    <>
      <button
        type="button"
        data-story-interactive
        data-share-status={status.kind}
        onClick={handleClick}
        aria-busy={status.kind === "working"}
        className={`relative inline-flex items-center justify-center transition-[background-color,transform,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-[0.98] ${toneClass} ${buttonSize} ${className}`}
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
    </>
  );
}
