"use client";

import * as m from "motion/react-m";
import { CoverArt } from "@/components/CoverArt";
import { ShareButton } from "@/components/share/ShareButton";
import { CountUp } from "@/components/story/CountUp";
import { ConfettiBurst } from "@/components/story/ConfettiBurst";
import { Sparkle, Starburst } from "@/components/story/StoryDecor";
import {
  popBounce,
  rise,
  slamIn,
  stagger,
} from "@/components/story/motion";
import { CardShell, MaskLine } from "@/components/story/primitives";
import { resolveFacultyShortName } from "@/lib/faculties";
import { fitSize } from "@/lib/fit";
import { formatRank } from "@/lib/format";
import type { CampusStats, PersonalStats } from "@/lib/types";

type PersonalCardProps = {
  campus: CampusStats;
  personal: PersonalStats | null;
  onRestart: () => void;
};

/** 8 · Sen ve ESOGÜ (Kutlamalı Wrapped özet kartı düzeni) */
export function PersonalCard({ campus, personal, onRestart }: PersonalCardProps) {
  return (
    <CardShell className="bg-lime text-ink">
      <ConfettiBurst
        palette={["#ff4fb6", "#3d2bff", "#ff7a1a", "#0b0b0b", "#f4f1ea"]}
        count={24}
      />
      <Starburst
        points={14}
        innerRatio={0.6}
        color="#ff4fb6"
        className="absolute -right-[16cqw] -top-[8cqw] -z-10 size-[44cqw] opacity-55"
      />
      <Sparkle
        color="#3d2bff"
        delay="180ms"
        className="absolute left-[4cqw] top-[15cqw] -z-10 size-[5.5cqw]"
      />
      <Sparkle
        color="#ff7a1a"
        delay="560ms"
        className="absolute bottom-[16cqw] right-[4cqw] -z-10 size-[5.5cqw]"
      />

      <m.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        {personal ? (
          <PersonalSummary campus={campus} personal={personal} />
        ) : (
          <AnonymousSummary year={campus.year} />
        )}

        <m.div
          variants={rise}
          className="mt-[3.5cqw] flex shrink-0 gap-[2.4cqw]"
        >
          <ShareButton campus={campus} personal={personal} className="flex-1" />
          <button
            type="button"
            data-story-interactive
            onClick={onRestart}
            className="inline-flex items-center justify-center gap-[1.8cqw] rounded-[2.6cqw] border-2 border-ink/50 bg-paper/45 px-[4cqw] py-[3.2cqw] text-[4cqw] font-semibold transition-[background-color,transform] duration-150 hover:bg-paper/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-[0.98]"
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
        </m.div>
      </m.div>
    </CardShell>
  );
}

function PersonalSummary({
  campus,
  personal,
}: {
  campus: CampusStats;
  personal: PersonalStats;
}) {
  const facultyShortName = resolveFacultyShortName(personal.facultyId, campus.faculties);
  const rank = personal.topArtist.campusRank;
  const comparisonAvailable = personal.comparisonAvailable !== false;
  const campusPending = personal.campusPending === true;
  const topGenreLabel = personal.topGenre.trim() || "—";

  return (
    <>
      <div className="flex shrink-0 items-center gap-[4cqw]">
        <m.div variants={popBounce} className="shrink-0">
          <CoverArt
            name={personal.topArtist.name}
            imageUrl={personal.topArtist.imageUrl}
            className="size-[25cqw] rounded-[2.4cqw] border-2 border-ink shadow-[4px_4px_0_#0b0b0b]"
            alt={`${personal.topArtist.name} kapak görseli`}
          />
        </m.div>
        <div className="min-w-0 flex-1">
          <m.p
            variants={rise}
            className="text-[3.3cqw] font-semibold text-ink/75"
          >
            Sen ve ESOGÜ · {campus.year}
          </m.p>
          {comparisonAvailable ? (
            <MaskLine className="headline mt-[1cqw] text-[9.5cqw] uppercase tabular-nums">
              Top %{personal.listenerTopPercent} dinleyici
            </MaskLine>
          ) : (
            <m.p
              variants={rise}
              className="headline mt-[1cqw] text-[6.4cqw] leading-[1.02]! uppercase"
            >
              Yeterli katılım olunca hesaplanacak
            </m.p>
          )}
          <m.p
            variants={rise}
            className="mt-[1.4cqw] text-[3.5cqw] font-semibold leading-snug text-ink/90"
          >
            {campusPending ? (
              <>Kampüs sırası açılışta belli olacak</>
            ) : rank === null ? (
              <>Senin #1’in kampüs listesinde yok</>
            ) : (
              <>
                Senin #1’in → kampüsün{" "}
                <span className="rounded bg-ink px-[1.4cqw] py-[0.3cqw] font-semibold text-lime tabular-nums">
                  {formatRank(rank)}
                </span>
              </>
            )}
          </m.p>
        </div>
      </div>

      <m.div
        variants={slamIn}
        className="mt-[3.5cqw] flex min-h-0 flex-1 flex-col rounded-[3.2cqw] border-2 border-ink bg-ink p-[4.2cqw] text-paper shadow-[5px_5px_0_#3d2bff]"
      >
        <div className="grid min-h-0 flex-1 grid-cols-2 gap-[4cqw]">
          <div className="flex min-w-0 flex-col">
            <p className="mb-[2cqw] shrink-0 text-[3.3cqw] font-semibold text-lime">
              Top sanatçılar
            </p>
            <ol className="flex min-h-0 flex-1 flex-col justify-between">
              {personal.topArtists.slice(0, 5).map((artist, i) => (
                <li
                  key={`${artist.name}-${i}`}
                  className="flex flex-1 items-center gap-[2cqw] border-b border-paper/10 py-[0.8cqw] last:border-b-0"
                >
                  <span className="w-[3.2cqw] shrink-0 text-[3.3cqw] font-medium text-paper/55 tabular-nums">
                    {i + 1}
                  </span>
                  <CoverArt
                    name={artist.name}
                    imageUrl={artist.imageUrl}
                    className="size-[7.6cqw] shrink-0 rounded-[1cqw]"
                  />
                  <span className="min-w-0 flex-1 truncate text-[3.6cqw] font-medium text-paper">
                    {artist.name}
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <div className="flex min-w-0 flex-col">
            <p className="mb-[2cqw] shrink-0 text-[3.3cqw] font-semibold text-pink">
              Top şarkılar
            </p>
            {personal.topTracks.length > 0 ? (
              <ol className="flex min-h-0 flex-1 flex-col justify-between">
                {personal.topTracks.slice(0, 5).map((track, i) => (
                  <li
                    key={`${track.title}-${i}`}
                    className="flex flex-1 items-center gap-[2cqw] border-b border-paper/10 py-[0.8cqw] last:border-b-0"
                  >
                    <span className="w-[3.2cqw] shrink-0 text-[3.3cqw] font-medium text-paper/55 tabular-nums">
                      {i + 1}
                    </span>
                    <CoverArt
                      name={track.title}
                      imageUrl={track.imageUrl}
                      className="size-[7.6cqw] shrink-0 rounded-[1cqw]"
                    />
                    <span className="min-w-0 flex-1 truncate text-[3.6cqw] font-medium text-paper">
                      {track.title}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[3.3cqw] text-paper/55">Şarkı eklenmedi</p>
            )}
          </div>
        </div>

        <div className="mt-[3cqw] shrink-0 border-t border-paper/15 pt-[3cqw]">
          <div className="grid grid-cols-2 items-end gap-[4cqw]">
            <div className="min-w-0">
              <p className="text-[3.1cqw] font-normal text-paper/65">
                Dinleme dakikası
              </p>
              <CountUp
                value={personal.minutes}
                delay={0.15}
                duration={1}
                className="headline mt-[1cqw] block text-[8.8cqw] text-lime tabular-nums"
              />
            </div>
            <div className="min-w-0">
              <p className="text-[3.1cqw] font-normal text-paper/65">Top tür</p>
              <p
                className="headline mt-[1cqw] pb-[0.04em] pt-[0.14em] leading-[0.94]! uppercase text-paper"
                style={{ fontSize: fitSize(topGenreLabel, 6.2, 92, "cqw") }}
              >
                {topGenreLabel}
              </p>
            </div>
          </div>

          <div className="mt-[2.6cqw] flex items-center justify-between gap-[2cqw] border-t border-paper/10 pt-[2.2cqw] text-[3.1cqw] font-normal text-paper/75 tabular-nums">
            <span className="truncate">{facultyShortName}</span>
            <span className="shrink-0 text-lime">
              {comparisonAvailable
                ? `Üst %${personal.tasteDistinctTopPercent} farklı zevk`
                : "Yeterli katılım olunca hesaplanacak"}
            </span>
          </div>
        </div>
      </m.div>
    </>
  );
}

const SKELETON_ROWS = [1, 2, 3, 4, 5] as const;

function AnonymousSummary({ year }: { year: number }) {
  return (
    <>
      <div className="flex shrink-0 items-center gap-[4cqw]">
        <m.div
          variants={popBounce}
          aria-hidden="true"
          className="grid size-[24cqw] shrink-0 place-items-center rounded-[2.2cqw] border-2 border-dashed border-ink/50 bg-paper/40"
        >
          <span className="headline text-[11cqw] text-ink/55">?</span>
        </m.div>
        <div className="min-w-0 flex-1">
          <m.p
            variants={rise}
            className="text-[3.3cqw] font-semibold text-ink/75"
          >
            Sen ve ESOGÜ · {year}
          </m.p>
          <MaskLine className="headline mt-[1cqw] text-[9cqw] uppercase">
            Burada sen olacaksın
          </MaskLine>
          <m.p
            variants={rise}
            className="mt-[1.2cqw] text-[3.4cqw] font-medium leading-snug text-ink/80"
          >
            Wrapped’ını yükleyince burada sen olacaksın
          </m.p>
        </div>
      </div>

      <m.div
        variants={slamIn}
        className="mt-[3.5cqw] flex min-h-0 flex-1 flex-col rounded-[3.2cqw] border-2 border-ink bg-ink p-[4.2cqw] text-paper shadow-[5px_5px_0_#3d2bff]"
      >
        <div className="grid min-h-0 flex-1 grid-cols-2 gap-[4cqw]">
          <div className="flex min-w-0 flex-col">
            <p className="mb-[2cqw] shrink-0 text-[3.3cqw] font-semibold text-lime">
              Top sanatçılar
            </p>
            <ol
              className="flex min-h-0 flex-1 flex-col justify-between"
              aria-hidden="true"
            >
              {SKELETON_ROWS.map((n) => (
                <li
                  key={n}
                  className="flex flex-1 items-center gap-[2cqw] border-b border-paper/10 py-[0.8cqw] last:border-b-0"
                >
                  <span className="w-[3.2cqw] shrink-0 text-[3.3cqw] font-medium text-paper/40 tabular-nums">
                    {n}
                  </span>
                  <span className="size-[7.6cqw] shrink-0 rounded-[1cqw] border border-dashed border-paper/25 bg-paper/5" />
                  <span
                    className="h-[2.4cqw] rounded bg-paper/15"
                    style={{ width: `${66 - n * 6}%` }}
                  />
                </li>
              ))}
            </ol>
          </div>

          <div className="flex min-w-0 flex-col">
            <p className="mb-[2cqw] shrink-0 text-[3.3cqw] font-semibold text-pink">
              Top şarkılar
            </p>
            <ol
              className="flex min-h-0 flex-1 flex-col justify-between"
              aria-hidden="true"
            >
              {SKELETON_ROWS.map((n) => (
                <li
                  key={n}
                  className="flex flex-1 items-center gap-[2cqw] border-b border-paper/10 py-[0.8cqw] last:border-b-0"
                >
                  <span className="w-[3.2cqw] shrink-0 text-[3.3cqw] font-medium text-paper/40 tabular-nums">
                    {n}
                  </span>
                  <span className="size-[7.6cqw] shrink-0 rounded-[1cqw] border border-dashed border-paper/25 bg-paper/5" />
                  <span
                    className="h-[2.4cqw] rounded bg-paper/15"
                    style={{ width: `${62 - n * 5}%` }}
                  />
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="mt-[3cqw] shrink-0 border-t border-paper/15 pt-[3cqw]">
          <div className="grid grid-cols-2 gap-[4cqw]">
            <div>
              <p className="text-[3.1cqw] font-normal text-paper/65">
                Dinleme dakikası
              </p>
              <p className="headline mt-[1cqw] text-[8cqw] text-paper/35">
                ——
              </p>
            </div>
            <div>
              <p className="text-[3.1cqw] font-normal text-paper/65">Top tür</p>
              <p className="headline mt-[1cqw] text-[8cqw] text-paper/35">
                ——
              </p>
            </div>
          </div>
          <div className="mt-[2.6cqw] border-t border-paper/10 pt-[2.2cqw]">
            <p className="text-[3.2cqw] font-medium text-lime">
              Yükleme yakında açılıyor
            </p>
          </div>
        </div>
      </m.div>
    </>
  );
}
