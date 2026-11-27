"use client";

import { useRef, useState } from "react";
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
  working: "Hazırlanıyor…",
  ready: "Hazır, paylaş",
  done: "",
  error: "Olmadı, tekrar dene",
};

type ShareButtonProps = {
  campus: CampusStats;
  personal: PersonalStats | null;
  className?: string;
};

export function ShareButton({ campus, personal, className = "" }: ShareButtonProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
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
        ? "Paylaşıldı ✓"
        : "İndirildi ✓"
      : LABELS[status.kind];

  return (
    <>
      <button
        type="button"
        data-story-interactive
        onClick={handleClick}
        aria-busy={status.kind === "working"}
        className={`relative inline-flex items-center justify-center gap-[2cqw] rounded-full bg-ink px-[5cqw] py-[3.6cqw] text-[4.4cqw] font-bold text-lime transition-transform hover:scale-[1.02] focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-95 ${className}`}
      >
        {status.kind === "working" && (
          <span className="size-[3.6cqw] animate-spin rounded-full border-[0.7cqw] border-current border-t-transparent" />
        )}
        {label}
      </button>
      {typeof document !== "undefined" &&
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
