"use client";

import { motion } from "motion/react";
import { Arch, Burst, Rings, Squiggle } from "@/components/shapes";
import { CountUp } from "@/components/story/CountUp";
import { EASE_OUT_EXPO, pop, rise, stagger } from "@/components/story/motion";
import { CardShell, Eyebrow, MaskLine } from "@/components/story/primitives";
import { fitSize } from "@/lib/fit";
import { formatNumber } from "@/lib/format";
import type { CampusStats } from "@/lib/types";

/** CountUp'a sabit referansla verilir; her çizimde animasyon baştan başlamasın. */
const formatPercent = (value: number) => `%${value}`;
const formatMinutes = (value: number) => `${formatNumber(value)} dk`;

const BAR_COLORS = ["bg-ink", "bg-blue", "bg-paper", "bg-pink"] as const;

/** 5 · Tür dağılımı */
export function GenreCard({ campus }: { campus: CampusStats }) {
  const genres = campus.genres.slice(0, 7);
  const max = Math.max(...genres.map((g) => g.share), 0.0001);
  return (
    <CardShell className="bg-orange text-ink">
      <motion.div
        initial={{ y: "40%" }}
        animate={{ y: "0%" }}
        transition={{ duration: 1.2, ease: EASE_OUT_EXPO }}
        className="absolute -right-[18cqw] -top-[6cqw] -z-10 w-[70cqw]"
      >
        <Arch color="#c6f432" className="w-full rotate-180" />
      </motion.div>

      <motion.div
        variants={stagger(0.1, 0.1)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <Eyebrow>Kampüs ne dinledi?</Eyebrow>
        <MaskLine className="headline mt-[1cqw] text-[17cqw] uppercase">Tür</MaskLine>
        <MaskLine className="headline text-[17cqw] uppercase">dağılımı</MaskLine>

        <ul className="mt-auto flex flex-col gap-[2cqw]">
          {genres.map((genre, i) => (
            <motion.li key={genre.name} variants={rise} className="flex flex-col gap-[0.8cqw]">
              <div className="flex items-baseline justify-between gap-[3cqw]">
                <span
                  className={`headline min-w-0 truncate pb-[0.06em] pt-[0.18em] leading-[0.92]! uppercase ${
                    i === 0 ? "text-[8.6cqw]" : "text-[6cqw]"
                  }`}
                >
                  {genre.name}
                </span>
                <CountUp
                  value={Math.round(genre.share * 100)}
                  format={formatPercent}
                  delay={0.5 + i * 0.1}
                  duration={1.2}
                  className={`headline shrink-0 ${i === 0 ? "text-[8.6cqw]" : "text-[6cqw]"}`}
                />
              </div>
              <div
                className={`overflow-hidden rounded-full bg-ink/15 ${
                  i === 0 ? "h-[5cqw]" : "h-[3cqw]"
                }`}
              >
                <motion.div
                  className={`h-full w-full origin-left rounded-full ${
                    BAR_COLORS[i % BAR_COLORS.length]
                  }`}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: genre.share / max }}
                  transition={{ delay: 0.5 + i * 0.1, duration: 1.1, ease: EASE_OUT_EXPO }}
                />
              </div>
            </motion.li>
          ))}
        </ul>
      </motion.div>
    </CardShell>
  );
}

/** 6 · Fakülte kapışması */
export function FacultyCard({ campus }: { campus: CampusStats }) {
  const ranked = [...campus.faculties].sort((a, b) => b.avgMinutes - a.avgMinutes);
  const winner = ranked[0];
  if (!winner) return null;
  return (
    <CardShell className="bg-blue text-paper">
      <motion.div
        animate={{ rotate: 360 }}
        transition={{ duration: 18, repeat: Infinity, ease: "linear" }}
        className="absolute -right-[14cqw] top-[30cqw] -z-10 size-[54cqw]"
      >
        <Burst color="#ff4fb6" spikes={8} className="size-full" />
      </motion.div>

      <motion.div
        variants={stagger(0.1, 0.1)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <Eyebrow className="text-lime">Fakülte kapışması</Eyebrow>
        <MaskLine className="headline mt-[1cqw] text-[13cqw] uppercase">En çok</MaskLine>
        <MaskLine className="headline text-[13cqw] uppercase">dinleyen</MaskLine>
        <motion.p
          variants={pop}
          className="headline mt-[2cqw] origin-left uppercase text-lime"
          style={{ fontSize: fitSize(winner.shortName, 24, 150, "cqw") }}
        >
          {winner.shortName}
        </motion.p>
        <motion.p variants={rise} className="mt-[2cqw] text-[4.6cqw] font-semibold">
          Kişi başı{" "}
          <CountUp
            value={winner.avgMinutes}
            format={formatMinutes}
            delay={0.8}
            className="headline text-[7cqw] text-lime"
          />
        </motion.p>

        <div className="mt-auto">
          <Eyebrow className="mb-[1.2cqw] text-lime">Her fakültenin #1’i</Eyebrow>
          <motion.ol variants={stagger(0.15, 0.07)} className="flex flex-col gap-[1cqw]">
            {ranked.map((faculty, i) => (
              <motion.li
                key={faculty.id}
                variants={rise}
                className={`flex items-center gap-[3cqw] rounded-[2cqw] px-[2.4cqw] py-[1cqw] ${
                  i === 0 ? "bg-lime text-ink" : "bg-paper/10"
                }`}
              >
                <span className="headline w-[5cqw] text-[5.2cqw] tabular-nums">{i + 1}</span>
                <span className="headline min-w-0 flex-1 truncate pb-[0.06em] pt-[0.18em] text-[5.2cqw] leading-[0.92]! uppercase">
                  {faculty.shortName}
                </span>
                <span className="max-w-[38cqw] truncate text-[3.5cqw] font-bold">
                  {faculty.topArtist}
                </span>
              </motion.li>
            ))}
          </motion.ol>
        </div>
      </motion.div>
    </CardShell>
  );
}

const STICKER_STYLES = [
  "bg-lime text-ink",
  "bg-pink text-ink",
  "bg-orange text-ink",
  "bg-paper text-ink",
  "bg-blue text-paper",
] as const;
const STICKER_TILT = [-6, 4, -3, 7, -8, 3, -4, 6] as const;

/** 7 · Niş köşe */
export function NicheCard({ campus }: { campus: CampusStats }) {
  const artists = campus.nicheArtists.slice(0, 10);
  return (
    <CardShell className="bg-ink text-paper">
      <motion.div
        animate={{ rotate: -360 }}
        transition={{ duration: 50, repeat: Infinity, ease: "linear" }}
        className="absolute -bottom-[40cqw] -right-[40cqw] -z-10 size-[110cqw] opacity-50"
      >
        <Rings color="#ff4fb6" count={6} className="size-full" />
      </motion.div>

      <motion.div
        variants={stagger(0.1, 0.1)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <Eyebrow className="text-lime">Niş köşe</Eyebrow>
        <MaskLine className="headline mt-[1cqw] text-[13.5cqw] uppercase">Sadece</MaskLine>
        <MaskLine className="headline text-[13.5cqw] uppercase text-lime">1–2 kişinin</MaskLine>
        <MaskLine className="headline text-[13.5cqw] uppercase">listesinde</MaskLine>
        <motion.div variants={rise} className="mt-[2.4cqw] w-[38cqw] shrink-0 text-pink">
          <Squiggle className="w-full" />
        </motion.div>
        <motion.p variants={rise} className="mt-[2.4cqw] text-[4.4cqw] font-medium leading-snug">
          Kampüste neredeyse kimsenin dinlemediği sanatçılar. Belki de biri senin
          gizli hazinendir.
        </motion.p>

        <motion.ul
          variants={stagger(0.3, 0.09)}
          className="mt-auto flex flex-wrap content-end gap-[2.2cqw] pt-[3cqw]"
        >
          {artists.map((artist, i) => (
            <motion.li key={artist.name} variants={pop}>
              <div
                style={{ transform: `rotate(${STICKER_TILT[i % STICKER_TILT.length]}deg)` }}
                className={`flex items-baseline gap-[1.3cqw] rounded-[2.2cqw] px-[2.8cqw] py-[1.4cqw] ${
                  STICKER_STYLES[i % STICKER_STYLES.length]
                }`}
              >
                <span className="headline pb-[0.04em] pt-[0.14em] text-[5.4cqw] leading-[0.92]! uppercase">
                  {artist.name}
                </span>
                <span className="whitespace-nowrap text-[2.8cqw] font-bold">
                  {artist.listeners} kişi
                </span>
              </div>
            </motion.li>
          ))}
        </motion.ul>
      </motion.div>
    </CardShell>
  );
}
