"use client";

import { useMemo } from "react";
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
import { StoryPlayer, type StoryCardDef } from "@/components/story/StoryPlayer";
import {
  StoryEmpty,
  StoryError,
  StoryLoading,
} from "@/components/story/StoryStates";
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
      render: () => <ParticipationCard campus={campus} />,
    },
  ];

  if (campus.topArtists.length > 0) {
    cards.push(
      {
        id: "top-artist",
        label: "Kampüsün 1 numaralı sanatçısı",
        tone: "dark",
        render: () => <TopArtistCard campus={campus} />,
      },
      {
        id: "top-artists",
        label: "Top 10 sanatçı",
        tone: "light",
        render: () => <TopArtistsCard campus={campus} />,
      },
    );
  }

  if (campus.topTracks.length > 0) {
    cards.push({
      id: "top-tracks",
      label: "Kampüsün 1 numaralı şarkısı ve Top 10 şarkı",
      tone: "light",
      render: () => <TopTracksCard campus={campus} />,
    });
  }

  if (campus.genres.length > 0) {
    cards.push({
      id: "genres",
      label: "Tür dağılımı",
      tone: "light",
      render: () => <GenreCard campus={campus} />,
    });
  }

  if (campus.faculties.length > 0) {
    cards.push({
      id: "faculties",
      label: "Fakülte kapışması",
      tone: "dark",
      render: () => <FacultyCard campus={campus} />,
    });
  }

  if (campus.nicheArtists.length > 0) {
    cards.push({
      id: "niche",
      label: "Niş köşe",
      tone: "dark",
      render: () => <NicheCard campus={campus} />,
    });
  }

  cards.push({
    id: "personal",
    label: "Sen ve ESOGÜ",
    tone: "light",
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
};

export function StoryStage({ active = true, onClose }: StoryStageProps) {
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
        <StoryPlayer cards={cards} isDemo={isDemo} active={active} onClose={onClose} />
      )}
    </div>
  );
}

export function StoryExperience() {
  return (
    <main className="relative flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden bg-ink text-paper md:gap-4 md:px-6 md:py-5">
      <div className="relative h-dvh w-full overflow-hidden bg-ink md:aspect-[9/16] md:h-[min(calc(100dvh-5rem),860px)] md:w-auto md:max-w-[92vw] md:rounded-[28px] md:shadow-[0_24px_80px_rgba(0,0,0,0.75)] md:ring-1 md:ring-paper/15">
        <StoryStage />
      </div>

      <p className="hidden text-center text-xs font-medium tracking-wide text-paper/55 md:block">
        ← / → kart değiştir · Boşluk duraklat · Basılı tut durdur ·{" "}
        {SITE.disclaimer}
      </p>
    </main>
  );
}
