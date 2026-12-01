"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ShareCard } from "@/components/share/ShareCard";
import { SITE } from "@/config/site";
import {
  renderShareImage,
  ShareActivationError,
  shareOrDownload,
} from "@/lib/share";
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
  error: "Olmadı, tekrar dene",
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
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const isClient = useSyncExternalStore(emptySubscribe, getIsClient, getIsServer);
  const shareText = `ESOGÜ ne dinliyor? ${SITE.name} ${campus.year}`;

  async function deliver(file: File) {
    try {
      const outcome = await shareOrDownload(file, shareText);
      setStatus(outcome === "cancelled" ? { kind: "idle" } : { kind: "done", outcome });
    } catch (error) {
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
    setStatus({ kind: "working" });
    try {
      const blob = await renderShareImage(node);
      const file = new File([blob], `esogu-wrapped-${campus.year}.png`, {
        type: "image/png",
      });
      await deliver(file);
    } catch {
      setStatus({ kind: "error" });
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
      ? "h-12 gap-2 rounded-xl border-2 border-ink px-5 text-sm font-semibold shadow-[4px_4px_0_#0b0b0b] hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#3d2bff]"
      : "gap-[2cqw] rounded-[2.6cqw] px-[5cqw] py-[3.4cqw] text-[4.2cqw] font-medium";
  const spinnerSize =
    size === "default"
      ? "size-4 border-2"
      : "size-[3.6cqw] border-[0.6cqw]";
  const iconSize = size === "default" ? "size-4" : "size-[4.2cqw]";

  return (
    <>
      <button
        type="button"
        data-story-interactive
        onClick={handleClick}
        aria-busy={status.kind === "working"}
        className={`relative inline-flex items-center justify-center bg-ink text-lime transition-[background-color,transform,box-shadow] duration-150 hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-[0.98] ${buttonSize} ${className}`}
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
