"use client";

import { motion } from "motion/react";
import { Burst, Rings } from "@/components/shapes";
import { ShareButton } from "@/components/share/ShareButton";
import { CountUp } from "@/components/story/CountUp";
import { pop, rise, stagger } from "@/components/story/motion";
import { CardShell, Eyebrow, MaskLine } from "@/components/story/primitives";
import { fitSize } from "@/lib/fit";
import { formatNumber, formatRank } from "@/lib/format";
import type { CampusStats, PersonalStats } from "@/lib/types";

const formatPercent = (value: number) => `%${value}`;

type PersonalCardProps = {
  campus: CampusStats;
  personal: PersonalStats | null;
  onRestart: () => void;
};

/** 8 · Sen ve ESOGÜ */
export function PersonalCard({ campus, personal, onRestart }: PersonalCardProps) {
  return (
    <CardShell className="bg-lime text-ink">
      <motion.div
        animate={{ rotate: 360 }}
        transition={{ duration: 30, repeat: Infinity, ease: "linear" }}
        className="absolute -right-[26cqw] top-[16cqw] -z-10 size-[70cqw]"
      >
        <Burst color="#ff4fb6" className="size-full" />
      </motion.div>
      <div className="absolute -right-[12cqw] top-[24cqw] -z-10 size-[54cqw] opacity-25">
        <Rings color="#0b0b0b" className="size-full" />
      </div>

      <motion.div
        variants={stagger(0.1, 0.1)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <Eyebrow>Sen ve ESOGÜ</Eyebrow>
        {personal ? (
          <PersonalBody campus={campus} personal={personal} />
        ) : (
          <AnonymousBody />
        )}

        <motion.div variants={rise} className="mt-auto flex shrink-0 gap-[2.4cqw] pt-[3cqw]">
          <ShareButton campus={campus} personal={personal} className="flex-1" />
          <button
            type="button"
            data-story-interactive
            onClick={onRestart}
            className="inline-flex items-center justify-center gap-[1.6cqw] rounded-full border-[0.6cqw] border-ink px-[4.4cqw] py-[3cqw] text-[4.2cqw] font-bold transition-transform hover:bg-ink/10 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-95"
          >
            <svg viewBox="0 0 24 24" className="size-[4.4cqw]" aria-hidden="true">
              <path
                d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Baştan izle
          </button>
        </motion.div>
      </motion.div>
    </CardShell>
  );
}

function PersonalBody({
  campus,
  personal,
}: {
  campus: CampusStats;
  personal: PersonalStats;
}) {
  const faculty = campus.faculties.find((f) => f.id === personal.facultyId);
  const rank = personal.topArtist.campusRank;

  return (
    <>
      <MaskLine className="headline mt-[1.5cqw] text-[12.5cqw] uppercase">Top</MaskLine>
      <motion.div variants={rise} className="shrink-0">
        <CountUp
          value={personal.listenerTopPercent}
          format={formatPercent}
          className="headline block text-[32cqw] leading-[0.88]!"
        />
      </motion.div>
      <MaskLine className="headline mt-[1cqw] text-[12.5cqw] uppercase">dinleyici</MaskLine>
      <motion.p variants={rise} className="mt-[1.2cqw] text-[4cqw] font-semibold">
        Bu yıl {formatNumber(personal.minutes)} dakika dinledin.
      </motion.p>

      <motion.div
        variants={pop}
        className="mt-[3cqw] rounded-[4cqw] bg-ink px-[5cqw] py-[3.5cqw] text-paper"
      >
        <p className="text-[3.4cqw] font-bold uppercase tracking-[0.14em] text-lime">
          Senin #1’in
        </p>
        <p
          className="headline mt-[0.8cqw] truncate pb-[0.06em] pt-[0.18em] leading-[0.92]! uppercase"
          style={{ fontSize: fitSize(personal.topArtist.name, 12, 120, "cqw") }}
        >
          {personal.topArtist.name}
        </p>
        <p className="mt-[0.8cqw] text-[4.5cqw] font-semibold">
          {rank === null ? (
            "→ kampüs listesinde yok. Öncüsün."
          ) : (
            <>
              → kampüsün{" "}
              <span className="headline text-[7.8cqw] text-lime">{formatRank(rank)}</span>
            </>
          )}
        </p>
      </motion.div>

      <div className="mt-[2.2cqw] grid grid-cols-2 gap-[2.2cqw]">
        <motion.div variants={pop} className="rounded-[4cqw] bg-pink px-[4cqw] py-[3cqw]">
          <p className="text-[3cqw] font-bold uppercase tracking-[0.1em]">Zevk farklılığı</p>
          <p className="headline mt-[0.8cqw] pb-[0.04em] pt-[0.16em] text-[8.6cqw] leading-[0.92]! uppercase">
            Üst %{personal.tasteDistinctTopPercent}
          </p>
        </motion.div>
        <motion.div
          variants={pop}
          className="rounded-[4cqw] bg-blue px-[4cqw] py-[3cqw] text-paper"
        >
          <p className="text-[3cqw] font-bold uppercase tracking-[0.1em]">Fakülte</p>
          <p
            className="headline mt-[0.8cqw] truncate pb-[0.06em] pt-[0.18em] leading-[0.92]! uppercase"
            style={{ fontSize: fitSize(faculty?.shortName ?? "—", 8.8, 68, "cqw") }}
          >
            {faculty?.shortName ?? "—"}
          </p>
        </motion.div>
      </div>
    </>
  );
}

const TEASERS = [
  { label: "Dinleyici sıran", value: "Top %?" },
  { label: "#1’in kampüste", value: "#?" },
  { label: "Zevk farklılığı", value: "Üst %?" },
  { label: "Fakülten", value: "?" },
] as const;

function AnonymousBody() {
  return (
    <>
      <MaskLine className="headline mt-[1.5cqw] text-[13.5cqw] uppercase">Burada</MaskLine>
      <MaskLine className="headline text-[13.5cqw] uppercase">sen</MaskLine>
      <MaskLine className="headline text-[13.5cqw] uppercase">olacaksın</MaskLine>
      <motion.p variants={rise} className="mt-[2cqw] text-[4.2cqw] font-semibold leading-snug">
        Wrapped’ını yükleyince burada sen olacaksın: kampüsteki dinleyici sıran,
        #1’inin kampüsteki yeri, fakülten ve zevkinin ne kadar farklı olduğu.
      </motion.p>

      <motion.ul variants={stagger(0.1, 0.08)} className="mt-[2.5cqw] grid grid-cols-2 gap-[2cqw]">
        {TEASERS.map((teaser) => (
          <motion.li
            key={teaser.label}
            variants={pop}
            className="rounded-[3.6cqw] border-[0.6cqw] border-dashed border-ink/60 px-[3.4cqw] py-[2.2cqw]"
          >
            <p className="text-[2.9cqw] font-bold uppercase tracking-[0.1em] text-ink/70">
              {teaser.label}
            </p>
            <p className="headline mt-[0.6cqw] pb-[0.04em] pt-[0.16em] text-[7.8cqw] leading-[0.92]! uppercase text-ink/50">
              {teaser.value}
            </p>
          </motion.li>
        ))}
      </motion.ul>
      <motion.p variants={rise} className="mt-[2cqw] text-[3.4cqw] font-bold uppercase tracking-[0.12em]">
        Yükleme yakında açılıyor
      </motion.p>
    </>
  );
}
