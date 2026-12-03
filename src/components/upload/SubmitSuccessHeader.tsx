"use client";

import type { RefObject } from "react";
import { ConfettiBurst } from "@/components/story/ConfettiBurst";
import * as ui from "@/components/upload/ui";

const CONFETTI_COLORS = ["#f5a69a", "#aea8f8", "#a8e8bf", "#f4abdb", "#f7efe7"] as const;

type SubmitSuccessHeaderProps = {
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** Kısa kutlama oynuyor mu? Bitince (ya da atlanınca) kart görünür. */
  celebrating: boolean;
  /** Kutlamayı atlama düğmesi; üst bileşen düğme kalkarken odağı başlığa taşır. */
  skipButtonRef: RefObject<HTMLButtonElement | null>;
  onSkip: () => void;
};

/**
 * Gönderim sonrası başarı başlığı. Kutlama sırasında onay işareti büyüyerek gelir ve
 * konfeti düşer; hareket azaltılmışsa kutlama hiç başlamaz (üst bileşen karar verir),
 * işaret durağan görünür. Başlık iki durumda da aynı öğedir, odak kaybolmaz.
 */
export function SubmitSuccessHeader({
  headingRef,
  celebrating,
  skipButtonRef,
  onSkip,
}: SubmitSuccessHeaderProps) {
  return (
    <div
      data-testid="submit-success"
      data-celebrating={celebrating || undefined}
      className={`${ui.panel} relative isolate overflow-hidden`}
    >
      {celebrating && <ConfettiBurst palette={CONFETTI_COLORS} count={22} className="h-full!" />}

      <div className="relative z-20 flex items-start gap-4">
        <span
          aria-hidden="true"
          className={`grid size-12 shrink-0 place-items-center rounded-full bg-mint text-moss sm:size-14 ${
            celebrating ? "animate-hero-burst" : ""
          }`}
        >
          <svg viewBox="0 0 24 24" fill="none" className="size-6 sm:size-7">
            <path
              d="M5 12.5l4.5 4.5L19 7.5"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <div className="min-w-0">
          <p className={ui.eyebrow}>Tamamlandı</p>
          <h1 ref={headingRef} tabIndex={-1} className={ui.stepHeading}>
            Wrapped’ın eklendi
          </h1>
          <p className={ui.lead}>
            {celebrating
              ? "Kişisel kartın hazırlanıyor…"
              : "Yalnızca onayladığın özet veriler kaydedildi. Kişisel kartın hazır."}
          </p>
        </div>
      </div>

      {celebrating && (
        <div className="relative z-20 flex justify-end">
          <button ref={skipButtonRef} type="button" onClick={onSkip} className={`${ui.smallSecondaryButton} h-11!`}>
            Kartımı hemen göster
          </button>
        </div>
      )}
    </div>
  );
}
