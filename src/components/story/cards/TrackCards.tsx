"use client";

import { motion } from "motion/react";
import { CoverArt } from "@/components/CoverArt";
import {
  EqualizerBars,
  Sparkle,
  Starburst,
  VinylDisc,
  WaveRibbon,
} from "@/components/story/StoryDecor";
import {
  rise,
  scaleIn,
  slideIn,
  stagger,
  vinylSlide,
} from "@/components/story/motion";
import { CardShell, MaskLine } from "@/components/story/primitives";
import { fitSize } from "@/lib/fit";
import { formatNumber } from "@/lib/format";
import type { CampusStats } from "@/lib/types";

/** 4 · Kampüsün #1 şarkısı + top 10 şarkı */
export function TopTracksCard({ campus }: { campus: CampusStats }) {
  const [top, ...rest] = campus.topTracks;
  if (!top) return null;

  return (
    <CardShell className="bg-paper text-ink">
      <Starburst
        points={12}
        innerRatio={0.55}
        color="#c6f432"
        className="absolute -right-[15cqw] -top-[8cqw] -z-10 size-[44cqw] opacity-70"
      />
      <WaveRibbon
        color="#ff4fb6"
        className="absolute -left-[4cqw] bottom-[2.5cqw] -z-10 h-[4.5cqw] w-[42cqw] -rotate-3 opacity-35"
      />
      <Sparkle
        color="#ff7a1a"
        delay="220ms"
        className="absolute right-[6cqw] top-[28cqw] -z-10 size-[5.5cqw]"
      />

      <motion.div
        variants={stagger(0.05, 0.045)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="flex shrink-0 items-center gap-[5.5cqw] border-b-2 border-ink/15 pb-[4cqw]">
          {/* Kapak + arkasından dönerek çıkan vinil plak */}
          <div className="relative shrink-0 pr-[7.5cqw]">
            <motion.div
              variants={vinylSlide}
              className="pointer-events-none absolute right-0 top-[2cqw] z-0 size-[22cqw]"
            >
              <VinylDisc
                labelColor="#ff4fb6"
                accentColor="#c6f432"
                className="size-full"
              />
            </motion.div>
            <motion.div variants={scaleIn} className="relative z-10">
              <CoverArt
                name={top.title}
                imageUrl={top.imageUrl}
                className="size-[25.5cqw] rounded-[2cqw] border-2 border-ink shadow-[4px_4px_0_#3d2bff]"
                alt={`${top.title} kapak görseli`}
              />
            </motion.div>
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <motion.p
              variants={rise}
              className="inline-flex items-center gap-[1.8cqw] text-[3.5cqw] font-semibold text-blue"
            >
              <EqualizerBars
                count={3}
                colors={["#3d2bff", "#ff4fb6", "#ff7a1a"]}
                className="h-[3.2cqw]"
                barClassName="w-[0.85cqw] rounded-full"
              />
              #1 · Kampüsün şarkısı
            </motion.p>
            <MaskLine
              className="headline mt-[1.2cqw] uppercase"
              style={{ fontSize: fitSize(top.title, 15, 92, "cqw") }}
            >
              {top.title}
            </MaskLine>
            <motion.p
              variants={rise}
              className="mt-[1.4cqw] truncate text-[4.5cqw] font-semibold text-ink"
            >
              {top.artist}
            </motion.p>
            <motion.p
              variants={rise}
              className="mt-[1cqw] text-[3.4cqw] font-normal text-ink/70 tabular-nums"
            >
              {formatNumber(top.listeners)} kişinin top listesinde
            </motion.p>
          </div>
        </div>

        {rest.length > 0 && (
          <motion.ol
            variants={stagger(0.15, 0.038)}
            className="mt-[2cqw] flex min-h-0 flex-1 flex-col justify-between"
          >
            {rest.slice(0, 9).map((track) => (
              <motion.li
                key={track.rank}
                variants={slideIn}
                className="flex flex-1 items-center gap-[2.6cqw] border-b border-ink/12 py-[0.75cqw] last:border-b-0"
              >
                <span className="headline w-[6cqw] text-[5.4cqw] text-blue/80 tabular-nums">
                  {track.rank}
                </span>
                <CoverArt
                  name={track.title}
                  imageUrl={track.imageUrl}
                  className="size-[7.4cqw] shrink-0 rounded-[1.1cqw] ring-1 ring-ink/20"
                />
                <span className="headline min-w-0 flex-1 truncate pb-[0.04em] pt-[0.14em] text-[5.6cqw] leading-[0.92]! uppercase">
                  {track.title}
                </span>
                <span className="max-w-[28cqw] truncate text-right text-[3.3cqw] font-medium text-ink/70">
                  {track.artist}
                </span>
              </motion.li>
            ))}
          </motion.ol>
        )}
      </motion.div>
    </CardShell>
  );
}
