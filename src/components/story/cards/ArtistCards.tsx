"use client";

import { motion } from "motion/react";
import { CoverArt } from "@/components/CoverArt";
import { CountUp } from "@/components/story/CountUp";
import { rise, scaleIn, slideIn, stagger } from "@/components/story/motion";
import { CardLead, CardShell, MaskLine } from "@/components/story/primitives";
import { fitSize } from "@/lib/fit";
import {
  describeShare,
  formatNumber,
  formatShare,
  formatYears,
  minutesToYears,
} from "@/lib/format";
import type { CampusStats } from "@/lib/types";

/** 1 · Katılım */
export function ParticipationCard({ campus }: { campus: CampusStats }) {
  const years = minutesToYears(campus.totalMinutes);
  const mosaic = [
    ...campus.topArtists.slice(0, 10).map((a) => ({
      key: `a-${a.rank}`,
      name: a.name,
      imageUrl: a.imageUrl,
    })),
    ...campus.topTracks.slice(0, 6).map((t) => ({
      key: `t-${t.rank}`,
      name: t.title,
      imageUrl: t.imageUrl,
    })),
  ].slice(0, 12);

  return (
    <CardShell className="bg-blue text-paper">
      <motion.div
        variants={stagger(0.06, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col justify-between gap-[4cqw]"
      >
        <div>
          <MaskLine className="headline text-[11.5cqw] uppercase">Bu yıl</MaskLine>
          <motion.div variants={rise} className="mt-[0.8cqw] shrink-0">
            <CountUp
              value={campus.participants}
              duration={1}
              delay={0.1}
              className="headline block text-[31cqw] leading-[0.88]! text-lime"
            />
          </motion.div>
          <MaskLine className="headline mt-[0.8cqw] text-[11.5cqw] uppercase">
            ESOGÜ’lü katıldı
          </MaskLine>
        </div>

        {mosaic.length > 0 && (
          <motion.div
            variants={stagger(0.14, 0.03)}
            aria-hidden="true"
            className="grid grid-cols-4 gap-[2.4cqw]"
          >
            {mosaic.map((tile) => (
              <motion.div key={tile.key} variants={scaleIn}>
                <CoverArt
                  name={tile.name}
                  imageUrl={tile.imageUrl}
                  className="rounded-[1.6cqw]"
                />
              </motion.div>
            ))}
          </motion.div>
        )}

        <motion.div
          variants={rise}
          className="grid grid-cols-[1.5fr_0.85fr] gap-[4cqw] border-t border-paper/20 pt-[4cqw]"
        >
          <div className="min-w-0">
            <p className="text-[3.4cqw] font-normal text-paper/75">
              Toplam dinleme
            </p>
            <p className="headline mt-[1cqw] whitespace-nowrap text-[8.4cqw] text-lime tabular-nums">
              <CountUp value={campus.totalMinutes} duration={1} delay={0.15} /> dk
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[3.4cqw] font-normal text-paper/75">
              Arka arkaya
            </p>
            <p className="headline mt-[1cqw] whitespace-nowrap text-[8.4cqw] text-paper tabular-nums">
              {formatYears(years)} yıl
            </p>
          </div>
        </motion.div>
      </motion.div>
    </CardShell>
  );
}

/** 2 · Kampüsün #1 sanatçısı */
export function TopArtistCard({ campus }: { campus: CampusStats }) {
  const top = campus.topArtists[0];
  if (!top) return null;

  return (
    <CardShell className="bg-ink text-paper">
      <motion.div
        variants={stagger(0.06, 0.06)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="flex items-baseline justify-between gap-[3cqw]">
          <CardLead className="text-paper/75">Kampüsün bir numarası</CardLead>
          <motion.span
            variants={rise}
            className="headline text-[10cqw] text-lime tabular-nums"
          >
            #1
          </motion.span>
        </div>

        <motion.div
          variants={scaleIn}
          className="relative -mx-[6cqw] mt-[3cqw] min-h-0 flex-1 overflow-hidden border-y border-paper/15"
        >
          <CoverArt
            name={top.name}
            imageUrl={top.imageUrl}
            fill
            alt={`${top.name} kapak görseli`}
          />
        </motion.div>

        <div className="mt-[4cqw] shrink-0">
          <MaskLine
            className="headline uppercase text-paper"
            style={{ fontSize: fitSize(top.name, 22, 165, "cqw") }}
          >
            {top.name}
          </MaskLine>
          <motion.p
            variants={rise}
            className="mt-[2.4cqw] text-[4.8cqw] font-medium leading-snug text-lime"
          >
            {describeShare(top.topListShare)} onu top 5’ine koydu
          </motion.p>
          <motion.p
            variants={rise}
            className="mt-[1.2cqw] text-[3.5cqw] font-normal text-paper/70 tabular-nums"
          >
            {formatNumber(top.firstPlaceCount)} kişinin bir numarası ·{" "}
            {formatShare(top.topListShare)} top listede
          </motion.p>
        </div>
      </motion.div>
    </CardShell>
  );
}

/** 3 · Top 10 sanatçı */
export function TopArtistsCard({ campus }: { campus: CampusStats }) {
  const [first, ...rest] = campus.topArtists.slice(0, 10);
  if (!first) return null;

  return (
    <CardShell className="bg-pink text-ink">
      <motion.div
        variants={stagger(0.06, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <MaskLine className="headline text-[13cqw] uppercase">
          Top 10 sanatçı
        </MaskLine>

        <motion.div
          variants={slideIn}
          className="mt-[3.5cqw] flex shrink-0 items-center gap-[3cqw] rounded-[2.4cqw] bg-ink px-[3cqw] py-[2.4cqw] text-lime"
        >
          <span className="headline w-[6.5cqw] text-[8cqw] tabular-nums">
            {first.rank}
          </span>
          <CoverArt
            name={first.name}
            imageUrl={first.imageUrl}
            className="size-[12cqw] shrink-0 rounded-[1.2cqw]"
          />
          <span className="headline min-w-0 flex-1 truncate pb-[0.04em] pt-[0.14em] text-[8cqw] leading-[0.92]! uppercase">
            {first.name}
          </span>
          <span className="shrink-0 text-[3.8cqw] font-medium tabular-nums">
            {formatShare(first.topListShare)}
          </span>
        </motion.div>

        <motion.ol
          variants={stagger(0.16, 0.04)}
          className="mt-[2.4cqw] flex min-h-0 flex-1 flex-col justify-between"
        >
          {rest.map((artist) => (
            <motion.li
              key={artist.rank}
              variants={slideIn}
              className="flex flex-1 items-center gap-[2.8cqw] border-b border-ink/15 py-[0.8cqw] last:border-b-0"
            >
              <span className="headline w-[6.5cqw] text-[5.8cqw] text-ink/70 tabular-nums">
                {artist.rank}
              </span>
              <CoverArt
                name={artist.name}
                imageUrl={artist.imageUrl}
                className="size-[7.6cqw] shrink-0 rounded-[1cqw]"
              />
              <span className="headline min-w-0 flex-1 truncate pb-[0.04em] pt-[0.14em] text-[6cqw] leading-[0.92]! uppercase">
                {artist.name}
              </span>
              <span className="shrink-0 text-[3.5cqw] font-medium text-ink/80 tabular-nums">
                {formatShare(artist.topListShare)}
              </span>
            </motion.li>
          ))}
        </motion.ol>
      </motion.div>
    </CardShell>
  );
}
