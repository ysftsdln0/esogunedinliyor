"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { StaleDeployNotice } from "@/components/StaleDeployNotice";
import { CardShell } from "@/components/story/primitives";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { SITE } from "@/config/site";
import { STALE_DEPLOY_RELOAD_HINT } from "@/lib/stale-deploy";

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
        className={`touch-target relative grid shrink-0 place-items-center rounded-lg transition-colors duration-150 hover:bg-current/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current ${onClose ? "size-9" : "size-[7.5cqw] max-h-9 max-w-9"}`}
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
  { delay: "0ms", color: "#ff7a52" },
  { delay: "140ms", color: "#35ec86" },
  { delay: "280ms", color: "#2fcaf5" },
  { delay: "100ms", color: "#5c6cff" },
  { delay: "220ms", color: "#f5a69a" },
] as const;

/** Hikâye verisi yüklenirken gösterilen canlı açılış ekranı. */
export function StoryLoading({ onClose }: CloseProps) {
  return (
    <CardShell className="bg-night text-salmon">
      <Iridescence
        variant="wave"
        className="absolute -left-[30cqw] -top-[42cqw] -z-10 h-[120cqw] w-[160cqw]"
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

        <p className="mt-[8cqw] text-[3.8cqw] font-medium text-salmon/80">
          {SITE.handle} · {SITE.year}
        </p>
        <p className="headline-x mt-[3cqw] text-[8.4cqw]">ESOGÜ’nün sesi</p>
        <p className="headline-x text-[8.4cqw]">hazırlanıyor</p>
        <p className="mt-[4cqw] text-[4cqw] font-normal text-salmon/80">
          Kampüs istatistikleri yükleniyor
        </p>
      </div>
    </CardShell>
  );
}

type StoryErrorProps = CloseProps & {
  message: string;
  /** Hikâye action'ı sunucuda tanınmadı (site güncellendi): tekrar dene yerine yenileme. */
  staleDeploy?: boolean;
  onRetry: () => void;
};

const STORY_PRIMARY_BUTTON =
  "inline-flex w-full items-center justify-center rounded-full bg-salmon px-[6cqw] py-[3.8cqw] text-[4.4cqw] font-semibold text-night transition-[background-color,transform] duration-150 hover:bg-salmon/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon active:scale-[0.98]";

/** Veri yüklenemediğinde gösterilen hata ekranı. */
export function StoryError({ message, staleDeploy = false, onRetry, onClose }: StoryErrorProps) {
  if (staleDeploy) {
    return (
      <CardShell
        className={`bg-night text-salmon ${onClose ? "pt-[calc(max(16.5cqw,48px)+var(--story-safe-top,0px))]!" : ""}`}
      >
        <StateTopBar onClose={onClose} />

        <div data-story-tone="dark" className="flex h-full flex-col">
          <p className="text-[3.8cqw] font-medium text-salmon/80">Yeni sürüm</p>
          <h1 className="headline-x mt-[2cqw] text-[10cqw]">Site güncellendi</h1>

          {/* Başlık "Site güncellendi" der; uyarı yalnız yönergeyi söyler (iki kez okunmaz). */}
          <StaleDeployNotice
            message={STALE_DEPLOY_RELOAD_HINT}
            className="mt-[6cqw] flex flex-1 flex-col border-t border-salmon/25 pt-[5cqw]"
            messageClassName="max-w-[82cqw] text-[4.8cqw] font-medium leading-snug"
            buttonClassName={`${STORY_PRIMARY_BUTTON} mt-auto`}
          />
          <ReturnAction
            onClose={onClose}
            className="mt-[2.4cqw] inline-flex w-full items-center justify-center rounded-full border border-salmon/50 px-[6cqw] py-[3.4cqw] text-[4.2cqw] font-medium transition-colors duration-150 hover:bg-salmon/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
          >
            {onClose ? "Hikâyeyi kapat" : "Ana sayfaya dön"}
          </ReturnAction>
        </div>
      </CardShell>
    );
  }

  return (
    <CardShell
      className={`bg-night text-salmon ${onClose ? "pt-[calc(max(16.5cqw,48px)+var(--story-safe-top,0px))]!" : ""}`}
    >
      <StateTopBar onClose={onClose} />

      <div role="alert" data-story-tone="dark" className="flex h-full flex-col">
        <p className="text-[3.8cqw] font-medium text-salmon/80">
          Bağlantı sorunu
        </p>
        <h1 className="headline-x mt-[2cqw] text-[10cqw]">Bir terslik çıktı</h1>

        <div className="mt-[6cqw] border-t border-salmon/25 pt-[5cqw]">
          <p className="max-w-[82cqw] text-[4.8cqw] font-medium leading-snug">
            {message}
          </p>
          <p className="mt-[2.4cqw] max-w-[80cqw] text-[4cqw] font-normal text-salmon/80">
            İnternet bağlantını kontrol edip tekrar deneyebilirsin.
          </p>
        </div>

        <div className="mt-auto flex flex-col gap-[2.4cqw]">
          <button
            type="button"
            onClick={onRetry}
            className={STORY_PRIMARY_BUTTON}
          >
            Tekrar dene
          </button>
          <ReturnAction
            onClose={onClose}
            className="inline-flex w-full items-center justify-center rounded-full border border-salmon/50 px-[6cqw] py-[3.4cqw] text-[4.2cqw] font-medium transition-colors duration-150 hover:bg-salmon/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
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
      className={`bg-indigo text-lilac ${onClose ? "pt-[calc(max(16.5cqw,48px)+var(--story-safe-top,0px))]!" : ""}`}
    >
      <StateTopBar
        badge={isDemo ? <DemoBadge size="stage" compact={Boolean(onClose)} /> : undefined}
        onClose={onClose}
      />

      <div className="flex h-full flex-col">
        <p className="text-[3.8cqw] font-medium text-lilac/85">
          ESOGÜ Wrapped {SITE.year}
        </p>
        <h1 className="headline-x mt-[3cqw] text-[9.6cqw]">Henüz yeterli katılım yok</h1>

        <div className="mt-[6cqw] border-t border-lilac/25 pt-[5cqw]">
          <p className="max-w-[82cqw] text-[4.8cqw] font-medium leading-snug">
            Kampüs hikâyesi öğrenciler Wrapped’larını paylaştıkça oluşacak.
          </p>
          <p className="mt-[2.4cqw] max-w-[80cqw] text-[4cqw] font-normal text-lilac/85">
            Yükleme açıldığında ilk katılanlardan ol, kampüsün bu yılki sesini
            birlikte çıkaralım.
          </p>
        </div>

        <div className="mt-auto">
          <ReturnAction
            onClose={onClose}
            className="inline-flex w-full items-center justify-center rounded-full bg-lilac px-[6cqw] py-[3.8cqw] text-[4.4cqw] font-semibold text-indigo-deep transition-[background-color,transform] duration-150 hover:bg-lilac/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lilac active:scale-[0.98]"
          >
            {onClose ? "Hikâyeyi kapat" : "Ana sayfaya dön"}
          </ReturnAction>
        </div>
      </div>
    </CardShell>
  );
}
