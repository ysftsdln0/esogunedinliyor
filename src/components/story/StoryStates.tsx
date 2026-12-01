"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { Sparkle, Starburst } from "@/components/story/StoryDecor";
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
    <Link href="/" className={className} aria-label={label}>
      {children}
    </Link>
  );
}

function StateTopBar({ badge, onClose }: CloseProps & { badge?: ReactNode }) {
  return (
    <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-[2cqw] px-[4cqw] pt-[calc(var(--story-safe-top,0px)+max(3.6cqw,env(safe-area-inset-top)))]">
      <div className="flex min-w-0 items-center gap-[2cqw]">
        <span className="shrink-0 whitespace-nowrap text-[clamp(10px,3.2cqw,13px)] font-medium leading-none">
          {SITE.name}
        </span>
        {badge}
      </div>
      <ReturnAction
        onClose={onClose}
        label={onClose ? "Hikâyeyi kapat" : "Ana sayfaya dön"}
        className={`grid shrink-0 place-items-center rounded-lg transition-colors duration-150 hover:bg-current/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current ${onClose ? "size-9" : "size-[7.5cqw] max-h-9 max-w-9"}`}
      >
        <svg
          viewBox="0 0 24 24"
          className={onClose ? "size-4" : "size-[55%]"}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </ReturnAction>
    </div>
  );
}

const EQ_BARS = [
  { delay: "0ms", color: "#c6f432" },
  { delay: "140ms", color: "#ff4fb6" },
  { delay: "280ms", color: "#3d2bff" },
  { delay: "100ms", color: "#ff7a1a" },
  { delay: "220ms", color: "#c6f432" },
] as const;

/** Hikâye verisi yüklenirken gösterilen canlı açılış ekranı. */
export function StoryLoading({ onClose }: CloseProps) {
  return (
    <CardShell className="bg-ink text-paper">
      <Starburst
        points={14}
        innerRatio={0.58}
        color="#3d2bff"
        className="absolute -right-[16cqw] -top-[10cqw] -z-10 size-[52cqw] opacity-40"
      />
      <Starburst
        points={10}
        innerRatio={0.5}
        color="#ff4fb6"
        reverse
        className="absolute -bottom-[14cqw] -left-[16cqw] -z-10 size-[46cqw] opacity-35"
      />
      <Sparkle
        color="#c6f432"
        delay="180ms"
        className="absolute left-[14cqw] top-[26cqw] -z-10 size-[6cqw]"
      />
      <Sparkle
        color="#ff7a1a"
        delay="540ms"
        className="absolute bottom-[24cqw] right-[14cqw] -z-10 size-[6cqw]"
      />

      <StateTopBar onClose={onClose} />

      <div
        role="status"
        aria-live="polite"
        className="flex h-full flex-col items-center justify-center text-center"
      >
        <div
          aria-hidden="true"
          className="flex h-[18cqw] items-end gap-[2.4cqw]"
        >
          {EQ_BARS.map((bar, i) => (
            <span
              key={i}
              style={{ animationDelay: bar.delay, backgroundColor: bar.color }}
              className="h-full w-[3.8cqw] origin-bottom animate-eq rounded-[1cqw]"
            />
          ))}
        </div>

        <p className="mt-[8cqw] text-[3.8cqw] font-medium text-paper/75">
          {SITE.handle} · {SITE.year}
        </p>
        <p className="headline mt-[2cqw] text-[13cqw] uppercase">
          ESOGÜ’nün sesi
        </p>
        <p className="headline text-[13cqw] uppercase text-lime">
          hazırlanıyor
        </p>
        <p className="mt-[4cqw] text-[4cqw] font-normal text-paper/75">
          Kampüs istatistikleri yükleniyor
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
    <CardShell
      className={`bg-orange text-ink ${onClose ? "pt-[calc(max(16.5cqw,48px)+var(--story-safe-top,0px))]!" : ""}`}
    >
      <StateTopBar onClose={onClose} />

      <div role="alert" data-story-tone="light" className="flex h-full flex-col">
        <p className="text-[3.8cqw] font-medium text-ink/75">
          Bağlantı sorunu
        </p>
        <h1 className="headline mt-[2cqw] text-[17cqw] uppercase">
          Bir terslik
        </h1>
        <p className="headline text-[17cqw] uppercase">çıktı</p>

        <div className="mt-[6cqw] border-t border-ink/20 pt-[5cqw]">
          <p className="max-w-[82cqw] text-[4.8cqw] font-medium leading-snug">
            {message}
          </p>
          <p className="mt-[2.4cqw] max-w-[80cqw] text-[4cqw] font-normal text-ink/80">
            İnternet bağlantını kontrol edip tekrar deneyebilirsin.
          </p>
        </div>

        <div className="mt-auto flex flex-col gap-[2.4cqw]">
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex w-full items-center justify-center rounded-[2.6cqw] bg-ink px-[6cqw] py-[3.8cqw] text-[4.4cqw] font-medium text-lime transition-[background-color,transform] duration-150 hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-[0.98]"
          >
            Tekrar dene
          </button>
          <ReturnAction
            onClose={onClose}
            className="inline-flex w-full items-center justify-center rounded-[2.6cqw] border border-ink/40 px-[6cqw] py-[3.4cqw] text-[4.2cqw] font-medium transition-colors duration-150 hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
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
    <CardShell
      className={`bg-blue text-paper ${onClose ? "pt-[calc(max(16.5cqw,48px)+var(--story-safe-top,0px))]!" : ""}`}
    >
      <StateTopBar
        badge={isDemo ? <DemoBadge size="stage" compact={Boolean(onClose)} /> : undefined}
        onClose={onClose}
      />

      <div className="flex h-full flex-col">
        <p className="text-[3.8cqw] font-medium text-lime">
          ESOGÜ Wrapped {SITE.year}
        </p>
        <h1 className="headline mt-[3cqw] text-[16cqw] uppercase">
          Henüz yeterli
        </h1>
        <p className="headline text-[16cqw] uppercase text-lime">katılım yok</p>

        <div className="mt-[6cqw] border-t border-paper/20 pt-[5cqw]">
          <p className="max-w-[82cqw] text-[4.8cqw] font-medium leading-snug">
            Kampüs hikâyesi öğrenciler Wrapped’larını paylaştıkça oluşacak.
          </p>
          <p className="mt-[2.4cqw] max-w-[80cqw] text-[4cqw] font-normal text-paper/80">
            Yükleme açıldığında ilk katılanlardan ol, kampüsün bu yılki sesini
            birlikte çıkaralım.
          </p>
        </div>

        <div className="mt-auto">
          <ReturnAction
            onClose={onClose}
            className="inline-flex w-full items-center justify-center rounded-[2.6cqw] bg-lime px-[6cqw] py-[3.8cqw] text-[4.4cqw] font-medium text-ink transition-[background-color,transform] duration-150 hover:bg-lime/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lime active:scale-[0.98]"
          >
            {onClose ? "Hikâyeyi kapat" : "Ana sayfaya dön"}
          </ReturnAction>
        </div>
      </div>
    </CardShell>
  );
}
