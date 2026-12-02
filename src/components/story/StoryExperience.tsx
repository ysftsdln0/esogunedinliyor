"use client";

import { useCallback, useState } from "react";
import type { StoryAccent, StoryCardDef } from "@/components/story/StoryPlayer";
import { StoryStage } from "@/components/story/StoryStage";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { SITE } from "@/config/site";

export { StoryStage } from "@/components/story/StoryStage";

/** Masaüstünde 9:16 sahnenin çevresi, o anki kartın zeminine göre tonlanır. */
const STAGE_GLOW: Record<StoryAccent, string> = {
  night: "#3a2a28",
  indigo: "#2f2878",
  moss: "#1d4630",
  plum: "#4a2153",
  wine: "#552629",
  deep: "#2a2547",
};

export function StoryExperience() {
  const [accent, setAccent] = useState<StoryAccent>("night");
  const handleCardChange = useCallback((card: StoryCardDef) => {
    if (card.accent) setAccent(card.accent);
  }, []);

  return (
    <main className="grain relative isolate flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden bg-night-deep text-cream md:gap-4 md:px-6 md:py-5">
      {/* Masaüstü görünümde 9:16 sahnenin etrafındaki yumuşak ışık ve holografik iz */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 hidden overflow-hidden md:block"
      >
        <div
          className="absolute inset-0 transition-[background-color] duration-700"
          style={{
            backgroundColor: STAGE_GLOW[accent],
            maskImage: "radial-gradient(55% 60% at 50% 50%, #000 0%, transparent 100%)",
            WebkitMaskImage: "radial-gradient(55% 60% at 50% 50%, #000 0%, transparent 100%)",
          }}
        />
        <Iridescence
          variant="arc"
          drift
          className="absolute -left-[8vw] -top-[14vh] h-[60vh] w-[70vw] opacity-60"
        />
        <Iridescence
          variant="wave"
          className="absolute -bottom-[22vh] -right-[10vw] h-[58vh] w-[52vw] rotate-180 opacity-35"
        />
      </div>

      <div className="relative h-dvh w-full animate-cover-in overflow-hidden bg-night md:aspect-[9/16] md:h-[min(calc(100dvh-5rem),860px)] md:w-auto md:max-w-[92vw] md:rounded-[28px] md:shadow-[0_24px_80px_rgba(0,0,0,0.75)] md:ring-1 md:ring-cream/15">
        <StoryStage onCardChange={handleCardChange} />
      </div>

      <p className="hidden items-center gap-2 text-center text-xs font-normal text-cream/70 md:flex">
        <span className="inline-flex items-center gap-1">
          <kbd className="rounded border border-cream/20 bg-cream/10 px-1.5 py-0.5 font-sans text-[11px] text-cream/90">
            ←
          </kbd>
          <kbd className="rounded border border-cream/20 bg-cream/10 px-1.5 py-0.5 font-sans text-[11px] text-cream/90">
            →
          </kbd>
          <span>kart değiştir</span>
        </span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex items-center gap-1">
          <kbd className="rounded border border-cream/20 bg-cream/10 px-1.5 py-0.5 font-sans text-[11px] text-cream/90">
            Boşluk
          </kbd>
          <span>duraklat</span>
        </span>
        <span aria-hidden="true">·</span>
        <span>Basılı tut durdur</span>
        <span aria-hidden="true">·</span>
        <span>{SITE.disclaimer}</span>
      </p>
    </main>
  );
}
