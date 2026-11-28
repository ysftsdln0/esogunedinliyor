"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { Arch, Burst, Rings, Sparkle, Squiggle } from "@/components/shapes";
import { CardShell } from "@/components/story/primitives";
import { SITE } from "@/config/site";

type CloseProps = { onClose?: () => void };

function ReturnAction({
  onClose,
  className,
  label,
  children,
}: CloseProps & { className: string; label?: string; children: ReactNode }) {
  return onClose ? (
    <button type="button" onClick={onClose} className={className} aria-label={label}>
      {children}
    </button>
  ) : (
    <Link
      href="/"
      className={className}
      aria-label={label}
    >
      {children}
    </Link>
  );
}

function StateTopBar({ badge, onClose }: CloseProps & { badge?: ReactNode }) {
  return (
    <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-[1.5cqw] px-[3cqw] pt-[calc(var(--story-safe-top,0px)+max(4cqw,env(safe-area-inset-top)))]">
      <div className={`flex min-w-0 items-center gap-[1.8cqw] ${onClose ? "flex-wrap" : ""}`}>
        <span className="headline shrink-0 whitespace-nowrap text-[3.8cqw] uppercase">
          {SITE.name}
        </span>
        {badge}
      </div>
      <ReturnAction
        onClose={onClose}
        label={onClose ? "Hikâyeyi kapat" : "Ana sayfaya dön"}
        className={`grid shrink-0 place-items-center rounded-full transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current ${onClose ? "size-11" : "size-[8cqw] max-h-10 max-w-10"}`}
      >
        <svg viewBox="0 0 24 24" className={onClose ? "size-5" : "size-[60%]"} aria-hidden="true">
          <path d="M5 5l14 14M19 5L5 19" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      </ReturnAction>
    </div>
  );
}

const EQ_BARS = [
  { color: "bg-lime", delay: "0ms" },
  { color: "bg-pink", delay: "160ms" },
  { color: "bg-orange", delay: "320ms" },
  { color: "bg-blue", delay: "120ms" },
  { color: "bg-lime", delay: "260ms" },
] as const;

/** Hikâye verisi yüklenirken gösterilen marka uyumlu açılış ekranı. */
export function StoryLoading({ onClose }: CloseProps) {
  return (
    <CardShell className="bg-ink text-paper">
      <Rings
        color="#c6f432"
        count={4}
        className="absolute -right-[26cqw] -top-[20cqw] -z-10 size-[86cqw] animate-[spin_36s_linear_infinite] opacity-40"
      />
      <Burst
        color="#ff4fb6"
        spikes={8}
        className="absolute -bottom-[24cqw] -left-[22cqw] -z-10 size-[76cqw] animate-[spin_28s_linear_infinite_reverse] opacity-85"
      />
      <StateTopBar onClose={onClose} />

      <div
        role="status"
        aria-live="polite"
        className="flex h-full flex-col items-center justify-center text-center"
      >
        <div
          aria-hidden="true"
          className="flex h-[22cqw] items-end gap-[2.4cqw]"
        >
          {EQ_BARS.map((bar, i) => (
            <span
              key={i}
              style={{ animationDelay: bar.delay }}
              className={`h-full w-[4.4cqw] origin-bottom animate-eq rounded-full ${bar.color}`}
            />
          ))}
        </div>

        <p className="mt-[8cqw] text-[3.4cqw] font-bold uppercase tracking-[0.18em] text-lime">
          {SITE.handle} · {SITE.year}
        </p>
        <p className="headline mt-[2cqw] text-[13cqw] uppercase">
          ESOGÜ’nün sesi
        </p>
        <p className="headline text-[13cqw] uppercase text-lime">
          hazırlanıyor
        </p>
        <p className="mt-[4cqw] text-[4cqw] font-medium text-paper/75">
          Kampüs istatistikleri yükleniyor…
        </p>
      </div>
    </CardShell>
  );
}

type StoryErrorProps = CloseProps & {
  message: string;
  onRetry: () => void;
};

/** Veri yüklenemediğinde gösterilen hata ekranı. */
export function StoryError({ message, onRetry, onClose }: StoryErrorProps) {
  return (
    <CardShell className={`bg-orange text-ink ${onClose ? "pt-[calc(max(18.5cqw,52px)+var(--story-safe-top,0px))]!" : ""}`}>
      <Burst
        color="#c6f432"
        className="absolute -right-[20cqw] top-[18cqw] -z-10 size-[64cqw]"
      />
      <StateTopBar onClose={onClose} />

      <div role="alert" data-story-tone="light" className="flex h-full flex-col">
        <p className="text-[3.6cqw] font-bold uppercase tracking-[0.16em]">
          Bağlantı sorunu
        </p>
        <h1 className="headline mt-[2cqw] text-[17cqw] uppercase">
          Bir terslik
        </h1>
        <p className="headline text-[17cqw] uppercase">çıktı</p>

        <Squiggle color="#0b0b0b" className="mt-[5cqw] w-[42cqw]" />

        <p className="mt-[5cqw] max-w-[82cqw] text-[5cqw] font-semibold leading-snug">
          {message}
        </p>
        <p className="mt-[2.4cqw] max-w-[80cqw] text-[4cqw] font-medium text-ink/80">
          İnternet bağlantını kontrol edip tekrar deneyebilirsin.
        </p>

        <div className="mt-auto flex flex-col gap-[2.8cqw]">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex w-full items-center justify-center rounded-full bg-ink px-[6cqw] py-[4cqw] text-[4.6cqw] font-bold text-lime transition-transform hover:scale-[1.02] focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-95"
          >
            Tekrar dene
          </button>
          <ReturnAction
            onClose={onClose}
            className="inline-flex w-full items-center justify-center rounded-full border-[0.6cqw] border-ink px-[6cqw] py-[3.4cqw] text-[4.2cqw] font-bold transition-colors hover:bg-ink/10 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {onClose ? "Hikâyeyi kapat" : "Ana sayfaya dön"}
          </ReturnAction>
        </div>
      </div>
    </CardShell>
  );
}

/** Henüz hiç katılım yokken (`participants === 0`) gösterilen boş durum ekranı. */
export function StoryEmpty({ isDemo, onClose }: CloseProps & { isDemo: boolean }) {
  return (
    <CardShell className={`bg-blue text-paper ${onClose ? "pt-[calc(max(18.5cqw,52px)+var(--story-safe-top,0px))]!" : ""}`}>
      <Arch
        color="#ff4fb6"
        className="absolute -bottom-[2cqw] -left-[16cqw] -z-10 w-[96cqw]"
      />
      <Sparkle
        color="#c6f432"
        className="absolute right-[8cqw] top-[24cqw] -z-10 size-[18cqw] animate-[spin_16s_linear_infinite]"
      />
      <StateTopBar
        badge={isDemo ? <DemoBadge size="stage" tone="light" compact={Boolean(onClose)} /> : undefined}
        onClose={onClose}
      />

      <div className="flex h-full flex-col">
        <p className="text-[3.6cqw] font-bold uppercase tracking-[0.16em] text-lime">
          ESOGÜ Wrapped {SITE.year}
        </p>
        <h1 className="headline mt-[3cqw] text-[16cqw] uppercase">
          Henüz yeterli
        </h1>
        <p className="headline text-[16cqw] uppercase text-lime">katılım yok</p>

        <p className="mt-[6cqw] max-w-[82cqw] text-[5cqw] font-semibold leading-snug">
          Kampüs hikâyesi öğrenciler Wrapped’larını paylaştıkça oluşacak.
        </p>
        <p className="mt-[2.4cqw] max-w-[80cqw] text-[4cqw] font-medium text-paper/80">
          Yükleme açıldığında ilk katılanlardan ol, kampüsün bu yılki sesini
          birlikte çıkaralım.
        </p>

        <div className="mt-auto">
          <ReturnAction
            onClose={onClose}
            className="inline-flex w-full items-center justify-center rounded-full bg-lime px-[6cqw] py-[4cqw] text-[4.6cqw] font-bold text-ink transition-transform hover:scale-[1.02] focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-lime active:scale-95"
          >
            {onClose ? "Hikâyeyi kapat" : "Ana sayfaya dön"}
          </ReturnAction>
        </div>
      </div>
    </CardShell>
  );
}
