"use client";

import { motion, MotionConfig } from "motion/react";
import { useCallback, useMemo, useState } from "react";
import {
  SoundRings,
  Sparkle,
  Starburst,
} from "@/components/story/StoryDecor";
import {
  ParticipationCard,
  TopArtistCard,
  TopArtistsCard,
} from "@/components/story/cards/ArtistCards";
import {
  FacultyCard,
  GenreCard,
  NicheCard,
} from "@/components/story/cards/CampusCards";
import { PersonalCard } from "@/components/story/cards/PersonalCard";
import { TopTracksCard } from "@/components/story/cards/TrackCards";
import {
  StoryPlayer,
  type StoryAccent,
  type StoryCardDef,
} from "@/components/story/StoryPlayer";
import {
  StoryEmpty,
  StoryError,
  StoryLoading,
} from "@/components/story/StoryStates";
import { SPRING_POP } from "@/components/story/motion";
import { SITE } from "@/config/site";
import { useStoryData } from "@/hooks/useStoryData";
import type { CampusStats, PersonalStats } from "@/lib/types";

function buildStoryCards(
  campus: CampusStats,
  personal: PersonalStats | null,
): StoryCardDef[] {
  const cards: StoryCardDef[] = [
    {
      id: "participation",
      label: "Katılım",
      tone: "dark",
      accent: "blue",
      render: () => <ParticipationCard campus={campus} />,
    },
  ];

  if (campus.topArtists.length > 0) {
    cards.push(
      {
        id: "top-artist",
        label: "Kampüsün 1 numaralı sanatçısı",
        tone: "dark",
        accent: "ink",
        render: () => <TopArtistCard campus={campus} />,
      },
      {
        id: "top-artists",
        label: "Top 10 sanatçı",
        tone: "light",
        accent: "pink",
        render: () => <TopArtistsCard campus={campus} />,
      },
    );
  }

  if (campus.topTracks.length > 0) {
    cards.push({
      id: "top-tracks",
      label: "Kampüsün 1 numaralı şarkısı ve Top 10 şarkı",
      tone: "light",
      accent: "paper",
      render: () => <TopTracksCard campus={campus} />,
    });
  }

  if (campus.genres.length > 0) {
    cards.push({
      id: "genres",
      label: "Tür dağılımı",
      tone: "light",
      accent: "orange",
      render: () => <GenreCard campus={campus} />,
    });
  }

  if (campus.faculties.length > 0) {
    cards.push({
      id: "faculties",
      label: "Fakülte kapışması",
      tone: "dark",
      accent: "blue",
      render: () => <FacultyCard campus={campus} />,
    });
  }

  if (campus.nicheArtists.length > 0) {
    cards.push({
      id: "niche",
      label: "Niş köşe",
      tone: "dark",
      accent: "ink",
      render: () => <NicheCard campus={campus} />,
    });
  }

  cards.push({
    id: "personal",
    label: "Sen ve ESOGÜ",
    tone: "light",
    accent: "lime",
    autoAdvance: false,
    hasFooterActions: true,
    render: ({ restart }) => (
      <PersonalCard
        campus={campus}
        personal={personal}
        onRestart={restart}
      />
    ),
  });

  return cards;
}

type StoryStageProps = {
  active?: boolean;
  onClose?: () => void;
  onCardChange?: (card: StoryCardDef, index: number) => void;
};

export function StoryStage({ active = true, onClose, onCardChange }: StoryStageProps) {
  const { state, retry } = useStoryData();

  const cards = useMemo(() => {
    if (state.status !== "ready" || state.campus.participants === 0) {
      return [];
    }
    return buildStoryCards(state.campus, state.personal);
  }, [state]);

  const isDemo =
    state.status === "ready" &&
    (state.campus.source === "demo" || state.personal?.source === "demo");

  return (
    <div className="stage absolute inset-0">
      {state.status === "loading" && <StoryLoading onClose={onClose} />}
      {state.status === "error" && (
        <StoryError message={state.message} onRetry={retry} onClose={onClose} />
      )}
      {state.status === "ready" && state.campus.participants === 0 && (
        <StoryEmpty isDemo={state.campus.source === "demo"} onClose={onClose} />
      )}
      {state.status === "ready" && state.campus.participants > 0 && (
        <StoryPlayer
          cards={cards}
          isDemo={isDemo}
          active={active}
          onClose={onClose}
          onCardChange={onCardChange}
        />
      )}
    </div>
  );
}

const STAGE_PALETTE: Record<
  StoryAccent,
  { burstA: string; burstB: string; ring: string; sparkle: string }
> = {
  blue: { burstA: "#c6f432", burstB: "#ff4fb6", ring: "#3d2bff", sparkle: "#c6f432" },
  ink: { burstA: "#c6f432", burstB: "#ff7a1a", ring: "#ff4fb6", sparkle: "#c6f432" },
  pink: { burstA: "#ff4fb6", burstB: "#c6f432", ring: "#ff4fb6", sparkle: "#ff7a1a" },
  paper: { burstA: "#ff7a1a", burstB: "#3d2bff", ring: "#c6f432", sparkle: "#ff4fb6" },
  orange: { burstA: "#ff7a1a", burstB: "#c6f432", ring: "#ff7a1a", sparkle: "#c6f432" },
  lime: { burstA: "#c6f432", burstB: "#ff4fb6", ring: "#c6f432", sparkle: "#3d2bff" },
};

export function StoryExperience() {
  const [accent, setAccent] = useState<StoryAccent>("blue");
  const handleCardChange = useCallback((card: StoryCardDef) => {
    if (card.accent) setAccent(card.accent);
  }, []);
  const colors = STAGE_PALETTE[accent];

  return (
    <MotionConfig reducedMotion="user">
      <main className="relative isolate flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden bg-ink text-paper md:gap-4 md:px-6 md:py-5">
        {/* Masaüstü görünümde 9:16 sahnenin etrafını canlandıran reaktif Wrapped fonu */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 hidden overflow-hidden md:block"
        >
          <div className="absolute -left-24 -top-24 size-96 opacity-30 transition-colors duration-500">
            <Starburst points={14} innerRatio={0.6} color={colors.burstA} className="size-full" />
          </div>
          <div className="absolute -bottom-28 -right-24 size-[26rem] opacity-25 transition-colors duration-500">
            <Starburst
              points={12}
              innerRatio={0.54}
              color={colors.burstB}
              reverse
              className="size-full"
            />
          </div>
          <SoundRings
            color={colors.ring}
            className="absolute left-1/2 top-1/2 size-[min(86vh,760px)] -translate-x-1/2 -translate-y-1/2 opacity-22"
          />
          <Sparkle
            color={colors.sparkle}
            delay="0ms"
            className="absolute left-[14%] top-[30%] size-8 opacity-80"
          />
          <Sparkle
            color={colors.burstB}
            delay="450ms"
            className="absolute right-[15%] top-[24%] size-7 opacity-80"
          />
          <Sparkle
            color={colors.burstA}
            delay="800ms"
            className="absolute bottom-[24%] left-[18%] size-6 opacity-75"
          />
          <Sparkle
            color={colors.sparkle}
            delay="1100ms"
            className="absolute bottom-[28%] right-[16%] size-8 opacity-80"
          />

          {/* Arka planda yavaş akan dev tipografi şeridi */}
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 -rotate-6 opacity-[0.06]">
            <div className="flex w-max animate-marquee gap-10">
              {Array.from({ length: 6 }, (_, i) => (
                <span
                  key={i}
                  className="headline whitespace-nowrap text-[14vh] uppercase text-paper"
                >
                  {SITE.name} {SITE.year} ·
                </span>
              ))}
            </div>
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={SPRING_POP}
          className="relative h-dvh w-full overflow-hidden bg-ink md:aspect-[9/16] md:h-[min(calc(100dvh-5rem),860px)] md:w-auto md:max-w-[92vw] md:rounded-[28px] md:shadow-[0_24px_80px_rgba(0,0,0,0.75)] md:ring-2 md:ring-paper/20"
        >
          <StoryStage onCardChange={handleCardChange} />
        </motion.div>

        <p className="hidden items-center gap-2 text-center text-xs font-normal text-paper/70 md:flex">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-paper/20 bg-paper/10 px-1.5 py-0.5 font-mono text-[11px] text-paper/90">
              ←
            </kbd>
            <kbd className="rounded border border-paper/20 bg-paper/10 px-1.5 py-0.5 font-mono text-[11px] text-paper/90">
              →
            </kbd>
            <span>kart değiştir</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded border border-paper/20 bg-paper/10 px-1.5 py-0.5 font-mono text-[11px] text-paper/90">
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
    </MotionConfig>
  );
}
