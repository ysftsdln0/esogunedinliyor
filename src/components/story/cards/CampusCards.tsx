"use client";

import { motion } from "motion/react";
import { CoverArt } from "@/components/CoverArt";
import { CountUp } from "@/components/story/CountUp";
import {
  ConfettiBurst,
  EqualizerBars,
  Sparkle,
  Starburst,
  WaveRibbon,
} from "@/components/story/StoryDecor";
import {
  popBounce,
  rise,
  slamIn,
  stagger,
} from "@/components/story/motion";
import { CardLead, CardShell, MaskLine } from "@/components/story/primitives";
import { fitSize } from "@/lib/fit";
import { formatNumber } from "@/lib/format";
import type { CampusStats } from "@/lib/types";

/** CountUp'a sabit referansla verilir; her çizimde animasyon baştan başlamasın. */
const formatPercent = (value: number) => `%${value}`;
const formatMinutes = (value: number) => `${formatNumber(value)} dk`;

const BAR_SPRING = {
  type: "spring" as const,
  stiffness: 170,
  damping: 18,
};

/** 5 · Tür dağılımı */
export function GenreCard({ campus }: { campus: CampusStats }) {
  const genres = campus.genres.slice(0, 7);
  const [top, ...rest] = genres;
  if (!top) return null;
  const max = Math.max(...genres.map((g) => g.share), 0.0001);

  return (
    <CardShell className="bg-orange text-ink">
      <Starburst
        points={14}
        innerRatio={0.62}
        color="#c6f432"
        className="absolute -bottom-[16cqw] -right-[16cqw] -z-10 size-[50cqw] opacity-40"
      />
      <WaveRibbon
        color="#0b0b0b"
        className="absolute -right-[6cqw] top-[15cqw] -z-10 h-[5cqw] w-[38cqw] rotate-6 opacity-18"
      />
      <Sparkle
        color="#3d2bff"
        delay="200ms"
        className="absolute right-[7cqw] top-[19cqw] -z-10 size-[5.5cqw]"
      />

      <motion.div
        variants={stagger(0.05, 0.045)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <MaskLine className="headline text-[14cqw] uppercase">
          Tür dağılımı
        </MaskLine>

        <motion.div
          variants={slamIn}
          className="mt-[3.6cqw] shrink-0 rounded-[2.8cqw] border-2 border-ink bg-ink p-[4.2cqw] text-lime shadow-[5px_5px_0_#3d2bff]"
        >
          <div className="flex items-center justify-between gap-[2cqw]">
            <p className="text-[3.3cqw] font-medium text-paper/75">
              Kampüsün bir numaralı türü
            </p>
            <EqualizerBars
              count={4}
              colors={["#c6f432", "#ff4fb6", "#ff7a1a", "#f4f1ea"]}
              className="h-[3.4cqw]"
              barClassName="w-[0.85cqw] rounded-full"
            />
          </div>
          <div className="mt-[1.4cqw] flex items-baseline justify-between gap-[3cqw]">
            <span className="headline min-w-0 truncate pb-[0.04em] pt-[0.14em] text-[10.5cqw] leading-[0.92]! uppercase">
              {top.name}
            </span>
            <CountUp
              value={Math.round(top.share * 100)}
              format={formatPercent}
              delay={0.18}
              duration={1}
              className="headline shrink-0 text-[10.5cqw] tabular-nums"
            />
          </div>
          <div className="mt-[2.6cqw] h-[2.4cqw] overflow-hidden rounded-full bg-paper/15">
            <motion.div
              className="h-full w-full origin-left rounded-full bg-lime"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ ...BAR_SPRING, delay: 0.22 }}
            />
          </div>
        </motion.div>

        <ul className="mt-[3cqw] flex min-h-0 flex-1 flex-col justify-between">
          {rest.map((genre, i) => {
            const ratio = genre.share / max;
            const typeSize = Math.round((5.2 + ratio * 3.6) * 10) / 10;
            return (
              <motion.li
                key={genre.name}
                variants={rise}
                className="flex flex-1 flex-col justify-center gap-[1.3cqw] border-b border-ink/18 py-[1.1cqw] last:border-b-0"
              >
                <div className="flex items-baseline justify-between gap-[3cqw]">
                  <span
                    className="headline min-w-0 truncate pb-[0.04em] pt-[0.14em] leading-[0.92]! uppercase"
                    style={{ fontSize: `${typeSize}cqw` }}
                  >
                    {genre.name}
                  </span>
                  <CountUp
                    value={Math.round(genre.share * 100)}
                    format={formatPercent}
                    delay={0.26 + i * 0.05}
                    duration={0.9}
                    className="headline shrink-0 tabular-nums"
                    style={{ fontSize: `${typeSize}cqw` }}
                  />
                </div>
                <div className="h-[1.7cqw] overflow-hidden rounded-full bg-ink/18">
                  <motion.div
                    className="h-full w-full origin-left rounded-full bg-ink"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: ratio }}
                    transition={{ ...BAR_SPRING, delay: 0.26 + i * 0.05 }}
                  />
                </div>
              </motion.li>
            );
          })}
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
      <ConfettiBurst
        palette={["#c6f432", "#ff4fb6", "#ff7a1a", "#f4f1ea"]}
        count={16}
      />
      <Starburst
        points={14}
        innerRatio={0.6}
        color="#c6f432"
        className="absolute -right-[14cqw] top-[10cqw] -z-10 size-[44cqw] opacity-28"
      />
      <Sparkle
        color="#ff4fb6"
        delay="180ms"
        className="absolute left-[4cqw] top-[20cqw] -z-10 size-[6cqw]"
      />
      <Sparkle
        color="#c6f432"
        delay="520ms"
        className="absolute bottom-[10cqw] right-[5cqw] -z-10 size-[5.5cqw]"
      />

      <motion.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="shrink-0 border-b border-paper/25 pb-[4cqw]">
          <CardLead className="text-paper/80">En çok dinleyen fakülte</CardLead>
          <div className="mt-[2cqw] flex items-end justify-between gap-[4cqw]">
            <div className="min-w-0 flex-1">
              <MaskLine
                className="headline uppercase text-lime drop-shadow-[0_3px_0_rgba(11,11,11,0.35)]"
                style={{ fontSize: fitSize(winner.shortName, 18.5, 130, "cqw") }}
              >
                {winner.shortName}
              </MaskLine>
              <motion.p
                variants={rise}
                className="mt-[2cqw] flex items-baseline gap-[1.8cqw]"
              >
                <CountUp
                  value={winner.avgMinutes}
                  format={formatMinutes}
                  delay={0.22}
                  duration={1.1}
                  className="headline text-[9.5cqw] text-paper tabular-nums"
                />
                <span className="text-[3.5cqw] font-normal text-paper/80">
                  kişi başı
                </span>
              </motion.p>
            </div>

            <motion.div
              variants={popBounce}
              className="flex shrink-0 flex-col items-end gap-[1.2cqw]"
            >
              <CoverArt
                name={winner.topArtist}
                imageUrl={winner.topArtistImageUrl}
                className="size-[17cqw] rounded-[2cqw] border-2 border-lime shadow-[4px_4px_0_#ff4fb6]"
              />
              <span className="max-w-[26cqw] truncate text-[3cqw] font-medium text-paper/85">
                {winner.topArtist}
              </span>
            </motion.div>
          </div>
        </div>

        <div className="mt-[3.5cqw] flex min-h-0 flex-1 flex-col">
          <p className="mb-[1.5cqw] text-[3.4cqw] font-medium text-paper/75">
            Fakültelerin bir numaraları
          </p>
          <motion.ol
            variants={stagger(0.14, 0.04)}
            className="flex min-h-0 flex-1 flex-col justify-between"
          >
            {ranked.map((faculty, i) => {
              const isWinner = i === 0;
              return (
                <motion.li
                  key={faculty.id}
                  variants={rise}
                  className="flex flex-1 items-center gap-[2.4cqw] border-b border-paper/15 py-[1cqw] last:border-b-0"
                >
                  <span
                    className={`headline w-[5.2cqw] text-[5.4cqw] tabular-nums ${
                      isWinner ? "text-lime" : "text-paper/65"
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span
                    className={`headline flex min-w-0 flex-1 items-center gap-[1.8cqw] truncate pb-[0.04em] pt-[0.14em] text-[5.8cqw] leading-[0.92]! uppercase ${
                      isWinner ? "text-lime" : "text-paper"
                    }`}
                  >
                    <span className="truncate">{faculty.shortName}</span>
                    {isWinner && (
                      <EqualizerBars
                        count={3}
                        colors={["#c6f432", "#ff4fb6", "#ff7a1a"]}
                        className="h-[3.2cqw] shrink-0"
                        barClassName="w-[0.75cqw] rounded-full"
                      />
                    )}
                  </span>
                  <div className="flex shrink-0 items-center gap-[2cqw]">
                    <CoverArt
                      name={faculty.topArtist}
                      imageUrl={faculty.topArtistImageUrl}
                      className="size-[6.8cqw] shrink-0 rounded-[0.9cqw]"
                    />
                    <span
                      className={`w-[22cqw] truncate text-right text-[3.3cqw] ${
                        isWinner
                          ? "font-semibold text-lime"
                          : "font-normal text-paper/85"
                      }`}
                    >
                      {faculty.topArtist}
                    </span>
                  </div>
                </motion.li>
              );
            })}
          </motion.ol>
        </div>
      </motion.div>
    </CardShell>
  );
}

const STICKER_TILT = [-2.6, 2.2, 1.9, -2.4, -1.9, 2.5, 1.7, -2.1] as const;
const STICKER_ACCENTS = [
  { border: "border-lime/55", shadow: "#c6f432", tag: "text-lime" },
  { border: "border-pink/55", shadow: "#ff4fb6", tag: "text-pink" },
  { border: "border-orange/55", shadow: "#ff7a1a", tag: "text-orange" },
  { border: "border-blue/80", shadow: "#3d2bff", tag: "text-lime" },
] as const;

/** 7 · Niş köşe */
export function NicheCard({ campus }: { campus: CampusStats }) {
  const artists = campus.nicheArtists.slice(0, 8);
  return (
    <CardShell className="bg-ink text-paper">
      <Starburst
        points={12}
        innerRatio={0.5}
        color="#3d2bff"
        reverse
        className="absolute -bottom-[14cqw] -right-[14cqw] -z-10 size-[46cqw] opacity-35"
      />
      <Sparkle
        color="#c6f432"
        delay="0ms"
        className="absolute right-[8cqw] top-[16cqw] -z-10 size-[6cqw]"
      />
      <Sparkle
        color="#ff4fb6"
        delay="460ms"
        className="absolute right-[20cqw] top-[24cqw] -z-10 size-[4.5cqw]"
      />
      <Sparkle
        color="#ff7a1a"
        delay="820ms"
        className="absolute bottom-[10cqw] left-[4cqw] -z-10 size-[5.5cqw]"
      />

      <motion.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="shrink-0">
          <CardLead className="text-lime">Niş köşe</CardLead>
          <MaskLine className="headline mt-[1.5cqw] text-[12cqw] uppercase">
            Sadece 1–2 kişinin
          </MaskLine>
          <MaskLine className="headline text-[12cqw] uppercase text-lime">
            listesinde
          </MaskLine>
          <motion.p
            variants={rise}
            className="mt-[2cqw] text-[3.8cqw] font-normal leading-snug text-paper/80"
          >
            Kampüste neredeyse kimsenin dinlemediği sanatçılar. Belki biri senin
            gizli hazinendir.
          </motion.p>
        </div>

        <motion.ul
          variants={stagger(0.14, 0.045)}
          className="mt-[4cqw] grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-[3cqw]"
        >
          {artists.map((artist, i) => {
            const accent = STICKER_ACCENTS[i % STICKER_ACCENTS.length];
            const tilt = STICKER_TILT[i % STICKER_TILT.length];
            return (
              <motion.li key={artist.name} variants={popBounce} className="flex items-center">
                <div
                  style={{
                    transform: `rotate(${tilt}deg)`,
                  }}
                  className="w-full"
                >
                  <div
                    style={{
                      animationDelay: `${i * 340}ms`,
                      boxShadow: `3px 3px 0 ${accent.shadow}`,
                    }}
                    className={`flex w-full animate-rock items-center gap-[2.2cqw] rounded-[2.2cqw] border ${accent.border} bg-paper/10 p-[2.2cqw]`}
                  >
                    <CoverArt
                      name={artist.name}
                      imageUrl={artist.imageUrl}
                      className="size-[11cqw] shrink-0 rounded-[1.2cqw]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="headline truncate pb-[0.04em] pt-[0.14em] text-[4.8cqw] leading-[0.94]! uppercase text-paper">
                        {artist.name}
                      </p>
                      <p className={`mt-[0.6cqw] text-[3cqw] font-semibold tabular-nums ${accent.tag}`}>
                        {artist.listeners} kişi
                      </p>
                    </div>
                  </div>
                </div>
              </motion.li>
            );
          })}
        </motion.ul>
      </motion.div>
    </CardShell>
  );
}
