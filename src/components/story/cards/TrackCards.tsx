"use client";

import { motion } from "motion/react";
import { CoverArt } from "@/components/CoverArt";
import { rise, scaleIn, slideIn, stagger } from "@/components/story/motion";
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
      <motion.div
        variants={stagger(0.06, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="flex shrink-0 items-center gap-[4.5cqw] border-b border-ink/15 pb-[4cqw]">
          <motion.div variants={scaleIn} className="shrink-0">
            <CoverArt
              name={top.title}
              imageUrl={top.imageUrl}
              className="size-[27cqw] rounded-[2cqw]"
              alt={`${top.title} kapak görseli`}
            />
          </motion.div>
          <div className="flex min-w-0 flex-1 flex-col">
            <motion.p
              variants={rise}
              className="text-[3.5cqw] font-medium text-ink/65"
            >
              #1 · Kampüsün şarkısı
            </motion.p>
            <MaskLine
              className="headline mt-[1.2cqw] uppercase"
              style={{ fontSize: fitSize(top.title, 15.5, 96, "cqw") }}
            >
              {top.title}
            </MaskLine>
            <motion.p
              variants={rise}
              className="mt-[1.4cqw] truncate text-[4.5cqw] font-medium text-ink"
            >
              {top.artist}
            </motion.p>
            <motion.p
              variants={rise}
              className="mt-[1.2cqw] text-[3.4cqw] font-normal text-ink/65 tabular-nums"
            >
              {formatNumber(top.listeners)} kişinin top listesinde
            </motion.p>
          </div>
        </div>

        {rest.length > 0 && (
          <motion.ol
            variants={stagger(0.16, 0.04)}
            className="mt-[2cqw] flex min-h-0 flex-1 flex-col justify-between"
          >
            {rest.slice(0, 9).map((track) => (
              <motion.li
                key={track.rank}
                variants={slideIn}
                className="flex flex-1 items-center gap-[2.6cqw] border-b border-ink/12 py-[0.75cqw] last:border-b-0"
              >
                <span className="headline w-[6cqw] text-[5.4cqw] text-ink/65 tabular-nums">
                  {track.rank}
                </span>
                <CoverArt
                  name={track.title}
                  imageUrl={track.imageUrl}
                  className="size-[7.4cqw] shrink-0 rounded-[1cqw]"
                />
                <span className="headline min-w-0 flex-1 truncate pb-[0.04em] pt-[0.14em] text-[5.6cqw] leading-[0.92]! uppercase">
                  {track.title}
                </span>
                <span className="max-w-[28cqw] truncate text-right text-[3.3cqw] font-normal text-ink/70">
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
