"use client";

import { motion } from "motion/react";
import { Burst, Rings, Sparkle } from "@/components/shapes";
import { CountUp } from "@/components/story/CountUp";
import { pop, rise, stagger } from "@/components/story/motion";
import { CardShell, Eyebrow, MaskLine } from "@/components/story/primitives";
import { fitSize } from "@/lib/fit";
import { describeShare, formatNumber, formatShare, formatYears, minutesToYears } from "@/lib/format";
import type { CampusStats } from "@/lib/types";

const spin = (seconds: number) => ({
  animate: { rotate: 360 },
  transition: { duration: seconds, repeat: Infinity, ease: "linear" as const },
});

/** 1 · Katılım */
export function ParticipationCard({ campus }: { campus: CampusStats }) {
  const years = minutesToYears(campus.totalMinutes);
  return (
    <CardShell className="bg-blue text-paper">
      <motion.div {...spin(40)} className="absolute -bottom-[30cqw] -left-[30cqw] -z-10 size-[95cqw]">
        <Rings color="#c6f432" count={5} className="size-full" />
      </motion.div>
      <motion.div {...spin(14)} className="absolute right-[6cqw] top-[24cqw] -z-10 size-[16cqw]">
        <Sparkle color="#ff7a1a" className="size-full" />
      </motion.div>

      <motion.div variants={stagger(0.1, 0.12)} initial="hidden" animate="show" className="flex h-full flex-col">
        <Eyebrow className="text-lime">ESOGÜ Wrapped {campus.year}</Eyebrow>
        <MaskLine className="headline mt-[3cqw] text-[14cqw] uppercase">Bu yıl</MaskLine>
        <motion.div variants={rise} className="mt-[1cqw] shrink-0">
          <CountUp
            value={campus.participants}
            className="headline block text-[35cqw] leading-[0.88]! text-lime"
          />
        </motion.div>
        <MaskLine className="headline mt-[1cqw] text-[14cqw] uppercase">ESOGÜ’lü</MaskLine>
        <MaskLine className="headline text-[14cqw] uppercase">katıldı</MaskLine>

        <div className="mt-auto flex flex-col gap-[3cqw]">
          <motion.div
            variants={rise}
            className="-rotate-2 self-start rounded-[3cqw] bg-lime px-[4.5cqw] py-[3cqw] text-ink"
          >
            <p className="text-[3.4cqw] font-bold uppercase tracking-[0.14em]">Toplam dinleme</p>
            <p className="headline text-[11cqw]">
              <CountUp value={campus.totalMinutes} duration={2} delay={0.6} /> dk
            </p>
          </motion.div>
          <motion.div
            variants={pop}
            className="rotate-3 self-end rounded-full bg-pink px-[6cqw] py-[3.4cqw] text-ink"
          >
            <span className="headline text-[10cqw] uppercase">= {formatYears(years)} yıl müzik</span>
          </motion.div>
        </div>
      </motion.div>
    </CardShell>
  );
}

/** 2 · Kampüsün #1 sanatçısı */
export function TopArtistCard({ campus }: { campus: CampusStats }) {
  const top = campus.topArtists[0];
  if (!top) return null;
  const letters = Array.from(top.name);
  return (
    <CardShell className="bg-ink text-paper">
      <motion.div variants={stagger(0.15, 0.14)} initial="hidden" animate="show" className="flex h-full flex-col">
        <Eyebrow className="text-lime">Kampüsün bu yılki</Eyebrow>
        <MaskLine className="headline mt-[2cqw] text-[15cqw] uppercase">bir numarası</MaskLine>

        <div className="relative grid flex-1 place-items-center">
          <motion.div
            className="absolute size-[86cqw] rounded-full bg-pink"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ delay: 0.7, type: "spring", stiffness: 120, damping: 14 }}
          />
          <motion.div
            className="absolute size-[104cqw]"
            initial={{ opacity: 0, rotate: -40 }}
            animate={{ opacity: 1, rotate: 0 }}
            transition={{ delay: 0.9, duration: 1.4, ease: "easeOut" }}
          >
            <Rings color="#c6f432" count={3} className="size-full" />
          </motion.div>
          <motion.span
            className="headline absolute -top-[2cqw] left-0 text-[30cqw] text-lime"
            initial={{ opacity: 0, x: -30, rotate: -12 }}
            animate={{ opacity: 1, x: 0, rotate: -8 }}
            transition={{ delay: 1.2, type: "spring", stiffness: 200, damping: 14 }}
          >
            #1
          </motion.span>
          <h2
            className="headline relative max-w-[78cqw] break-words text-center uppercase text-ink"
            style={{ fontSize: fitSize(top.name, 22, 150, "cqw") }}
            aria-label={top.name}
          >
            {letters.map((letter, i) => (
              <motion.span
                key={`${letter}-${i}`}
                aria-hidden="true"
                className="inline-block"
                initial={{ opacity: 0, y: "60%", scale: 1.6 }}
                animate={{ opacity: 1, y: "0%", scale: 1 }}
                transition={{ delay: 1 + i * 0.05, type: "spring", stiffness: 300, damping: 16 }}
              >
                {letter === " " ? "\u00a0" : letter}
              </motion.span>
            ))}
          </h2>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 1.8, duration: 0.5 }}
          className="flex flex-col gap-[3cqw]"
        >
          <p className="text-[5.2cqw] font-semibold leading-tight">
            {describeShare(top.topListShare)} onu top 5’ine koydu.
          </p>
          <div className="flex flex-wrap gap-[2cqw]">
            <span className="rounded-full bg-lime px-[3.4cqw] py-[1.6cqw] text-[3.6cqw] font-bold text-ink">
              {formatNumber(top.firstPlaceCount)} kişinin bir numarası
            </span>
            <span className="rounded-full border-[0.5cqw] border-paper/60 px-[3.4cqw] py-[1.6cqw] text-[3.6cqw] font-bold">
              {formatShare(top.topListShare)} top listede
            </span>
          </div>
        </motion.div>
      </motion.div>
    </CardShell>
  );
}

/** 3 · Top 10 sanatçı */
export function TopArtistsCard({ campus }: { campus: CampusStats }) {
  return (
    <CardShell className="bg-pink text-ink">
      <motion.div {...spin(22)} className="absolute -right-[16cqw] top-[14cqw] -z-10 size-[48cqw] opacity-90">
        <Burst color="#ff7a1a" className="size-full" />
      </motion.div>
      <motion.div variants={stagger(0.1, 0.1)} initial="hidden" animate="show" className="flex h-full flex-col">
        <Eyebrow>Kampüsün</Eyebrow>
        <MaskLine className="headline mt-[1cqw] text-[15cqw] uppercase">Top 10</MaskLine>
        <MaskLine className="headline text-[15cqw] uppercase">sanatçısı</MaskLine>
        <motion.ol variants={stagger(0.35, 0.07)} className="mt-[3cqw] flex flex-col">
          {campus.topArtists.slice(0, 10).map((artist) => (
            <motion.li
              key={artist.rank}
              variants={slideInRow}
              className={`flex items-center gap-[3cqw] border-b-[0.4cqw] border-ink/20 px-[2cqw] py-[0.9cqw] last:border-b-0 ${
                artist.rank === 1 ? "rounded-[2cqw] border-b-0 bg-ink text-lime" : ""
              }`}
            >
              <span className="headline w-[8cqw] text-[7cqw] tabular-nums">{artist.rank}</span>
              <span className="headline min-w-0 flex-1 truncate pb-[0.06em] pt-[0.18em] text-[7cqw] leading-[0.92]! uppercase">
                {artist.name}
              </span>
              <span className="text-[3.6cqw] font-bold tabular-nums">
                {formatShare(artist.topListShare)}
              </span>
            </motion.li>
          ))}
        </motion.ol>
      </motion.div>
    </CardShell>
  );
}

const slideInRow = {
  hidden: { opacity: 0, x: 60 },
  show: { opacity: 1, x: 0, transition: { type: "spring" as const, stiffness: 280, damping: 24 } },
};
