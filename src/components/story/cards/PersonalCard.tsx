"use client";

import { ShareButton } from "@/components/share/ShareButton";
import { SummaryPoster } from "@/components/wrapped/SummaryPoster";
import type { CampusStats, PersonalStats } from "@/lib/types";

type PersonalCardProps = {
  campus: CampusStats;
  personal: PersonalStats | null;
  onRestart: () => void;
};

/** 8 · Sen ve ESOGÜ (Wrapped 2026 özet afişi düzeni) */
export function PersonalCard({ campus, personal, onRestart }: PersonalCardProps) {
  const footer = (
    <div className="flex gap-[2.4cqw]">
      <ShareButton campus={campus} personal={personal} className="flex-1" />
      <button
        type="button"
        data-story-interactive
        onClick={onRestart}
        className="inline-flex items-center justify-center gap-[1.8cqw] rounded-full border-[0.4cqw] border-salmon/60 px-[4.5cqw] py-[3.2cqw] text-[4cqw] font-semibold text-salmon transition-[background-color,transform] duration-150 hover:bg-salmon/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon active:scale-[0.98]"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-[4.2cqw]"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" />
        </svg>
        Baştan izle
      </button>
    </div>
  );

  return (
    <div className="absolute inset-0">
      {personal ? (
        <SummaryPoster
          kind="personal"
          campus={campus}
          personal={personal}
          chrome="story"
          footer={footer}
          animated
        />
      ) : (
        <SummaryPoster
          kind="anonymous"
          year={campus.year}
          chrome="story"
          footer={footer}
          animated
        />
      )}
    </div>
  );
}
