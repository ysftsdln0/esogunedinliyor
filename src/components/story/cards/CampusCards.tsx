"use client";

import { motion } from "motion/react";
import { CoverArt } from "@/components/CoverArt";
import { CountUp } from "@/components/story/CountUp";
import { EASE, rise, scaleIn, stagger } from "@/components/story/motion";
import { CardLead, CardShell, MaskLine } from "@/components/story/primitives";
import { fitSize } from "@/lib/fit";
import { formatNumber } from "@/lib/format";
import type { CampusStats } from "@/lib/types";

/** CountUp'a sabit referansla verilir; her çizimde animasyon baştan başlamasın. */
const formatPercent = (value: number) => `%${value}`;
const formatMinutes = (value: number) => `${formatNumber(value)} dk`;

/** 5 · Tür dağılımı */
export function GenreCard({ campus }: { campus: CampusStats }) {
  const genres = campus.genres.slice(0, 7);
  const [top, ...rest] = genres;
  if (!top) return null;
  const max = Math.max(...genres.map((g) => g.share), 0.0001);

  return (
    <CardShell className="bg-orange text-ink">
      <motion.div
        variants={stagger(0.06, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <MaskLine className="headline text-[14cqw] uppercase">
          Tür dağılımı
        </MaskLine>

        <motion.div
          variants={rise}
          className="mt-[4cqw] shrink-0 rounded-[2.6cqw] bg-ink p-[4.2cqw] text-lime"
        >
          <p className="text-[3.3cqw] font-medium text-paper/70">
            Kampüsün bir numaralı türü
          </p>
          <div className="mt-[1.4cqw] flex items-baseline justify-between gap-[3cqw]">
            <span className="headline min-w-0 truncate pb-[0.04em] pt-[0.14em] text-[10.5cqw] leading-[0.92]! uppercase">
              {top.name}
            </span>
            <CountUp
              value={Math.round(top.share * 100)}
              format={formatPercent}
              delay={0.2}
              duration={1}
              className="headline shrink-0 text-[10.5cqw] tabular-nums"
            />
          </div>
          <div className="mt-[2.6cqw] h-[2.2cqw] overflow-hidden rounded-full bg-paper/15">
            <motion.div
              className="h-full w-full origin-left rounded-full bg-lime"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ delay: 0.25, duration: 0.7, ease: EASE }}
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
                className="flex flex-1 flex-col justify-center gap-[1.3cqw] border-b border-ink/15 py-[1.2cqw] last:border-b-0"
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
                    delay={0.28 + i * 0.05}
                    duration={0.9}
                    className="headline shrink-0 tabular-nums"
                    style={{ fontSize: `${typeSize}cqw` }}
                  />
                </div>
                <div className="h-[1.6cqw] overflow-hidden rounded-full bg-ink/15">
                  <motion.div
                    className="h-full w-full origin-left rounded-full bg-ink"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: ratio }}
                    transition={{ delay: 0.28 + i * 0.05, duration: 0.65, ease: EASE }}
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
      <motion.div
        variants={stagger(0.06, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="shrink-0 border-b border-paper/20 pb-[4cqw]">
          <CardLead className="text-paper/75">En çok dinleyen fakülte</CardLead>
          <div className="mt-[2cqw] flex items-end justify-between gap-[4cqw]">
            <div className="min-w-0 flex-1">
              <MaskLine
                className="headline uppercase text-lime"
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
                  delay={0.25}
                  duration={1.1}
                  className="headline text-[9.5cqw] text-paper tabular-nums"
                />
                <span className="text-[3.5cqw] font-normal text-paper/75">
                  kişi başı
                </span>
              </motion.p>
            </div>

            <motion.div
              variants={scaleIn}
              className="flex shrink-0 flex-col items-end gap-[1.2cqw]"
            >
              <CoverArt
                name={winner.topArtist}
                imageUrl={winner.topArtistImageUrl}
                className="size-[17cqw] rounded-[1.8cqw]"
              />
              <span className="max-w-[26cqw] truncate text-[3cqw] font-normal text-paper/75">
                {winner.topArtist}
              </span>
            </motion.div>
          </div>
        </div>

        <div className="mt-[3.5cqw] flex min-h-0 flex-1 flex-col">
          <p className="mb-[1.5cqw] text-[3.4cqw] font-medium text-paper/70">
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
                      isWinner ? "text-lime" : "text-paper/60"
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span
                    className={`headline min-w-0 flex-1 truncate pb-[0.04em] pt-[0.14em] text-[5.8cqw] leading-[0.92]! uppercase ${
                      isWinner ? "text-lime" : "text-paper"
                    }`}
                  >
                    {faculty.shortName}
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
                          ? "font-medium text-lime"
                          : "font-normal text-paper/80"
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

const STICKER_TILT = [-2.2, 1.8, 1.6, -2, -1.6, 2.2, 1.4, -1.8] as const;

/** 7 · Niş köşe */
export function NicheCard({ campus }: { campus: CampusStats }) {
  const artists = campus.nicheArtists.slice(0, 8);
  return (
    <CardShell className="bg-ink text-paper">
      <motion.div
        variants={stagger(0.06, 0.05)}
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
            className="mt-[2cqw] text-[3.8cqw] font-normal leading-snug text-paper/75"
          >
            Kampüste neredeyse kimsenin dinlemediği sanatçılar. Belki biri senin
            gizli hazinendir.
          </motion.p>
        </div>

        <motion.ul
          variants={stagger(0.14, 0.04)}
          className="mt-[4cqw] grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-[3cqw]"
        >
          {artists.map((artist, i) => (
            <motion.li key={artist.name} variants={scaleIn} className="flex items-center">
              <div
                style={{
                  transform: `rotate(${STICKER_TILT[i % STICKER_TILT.length]}deg)`,
                }}
                className="flex w-full items-center gap-[2.2cqw] rounded-[2.2cqw] border border-paper/12 bg-paper/8 p-[2.2cqw]"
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
                  <p className="mt-[0.6cqw] text-[3cqw] font-normal text-paper/65 tabular-nums">
                    {artist.listeners} kişi
                  </p>
                </div>
              </div>
            </motion.li>
          ))}
        </motion.ul>
      </motion.div>
    </CardShell>
  );
}
