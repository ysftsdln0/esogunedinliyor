"use client";

import { useMemo } from "react";
import {
  ParticipationCard,
  TopArtistCard,
  TopArtistsCard,
} from "@/components/story/cards/ArtistCards";
import {
  DepartmentCard,
  FacultyCard,
  GenreCard,
  NicheCard,
} from "@/components/story/cards/CampusCards";
import { PersonalCard } from "@/components/story/cards/PersonalCard";
import { TopTracksCard } from "@/components/story/cards/TrackCards";
import {
  StoryPlayer,
  type StoryCardDef,
} from "@/components/story/StoryPlayer";
import {
  StoryEmpty,
  StoryError,
  StoryLoading,
} from "@/components/story/StoryStates";
import { useStoryData } from "@/hooks/useStoryData";
import type { CampusStats, PersonalStats } from "@/lib/types";

export function buildStoryCards(
  campus: CampusStats,
  personal: PersonalStats | null,
): StoryCardDef[] {
  const cards: StoryCardDef[] = [
    {
      id: "participation",
      label: "Katılım",
      tone: "dark",
      accent: "night",
      render: () => <ParticipationCard campus={campus} />,
    },
  ];

  if (campus.topArtists.length > 0) {
    cards.push(
      {
        id: "top-artist",
        label: "Kampüsün 1 numaralı sanatçısı",
        tone: "dark",
        accent: "indigo",
        render: () => <TopArtistCard campus={campus} />,
      },
      {
        id: "top-artists",
        label: "Top 10 sanatçı",
        tone: "dark",
        accent: "indigo",
        render: () => <TopArtistsCard campus={campus} />,
      },
    );
  }

  if (campus.topTracks.length > 0) {
    cards.push({
      id: "top-tracks",
      label: "Kampüsün 1 numaralı şarkısı ve Top 10 şarkı",
      tone: "dark",
      accent: "night",
      render: () => <TopTracksCard campus={campus} />,
    });
  }

  if (campus.genres.length > 0) {
    cards.push({
      id: "genres",
      label: "Tür dağılımı",
      tone: "dark",
      accent: "moss",
      render: () => <GenreCard campus={campus} />,
    });
  }

  if (campus.faculties.length > 0) {
    cards.push({
      id: "faculties",
      label: "Fakülte kapışması",
      tone: "dark",
      accent: "plum",
      render: () => <FacultyCard campus={campus} />,
    });
  }

  if (campus.departments.length > 0) {
    cards.push({
      id: "departments",
      label: "En çok dinleyen bölüm",
      tone: "dark",
      accent: "wine",
      render: () => <DepartmentCard campus={campus} />,
    });
  }

  if (campus.nicheArtists.length > 0) {
    cards.push({
      id: "niche",
      label: "Niş köşe",
      tone: "dark",
      accent: "deep",
      render: () => <NicheCard campus={campus} />,
    });
  }

  cards.push({
    id: "personal",
    label: "Sen ve ESOGÜ",
    tone: "dark",
    accent: "night",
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

export type StoryStageProps = {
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
        <StoryError
          message={state.message}
          staleDeploy={state.staleDeploy}
          onRetry={retry}
          onClose={onClose}
        />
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
