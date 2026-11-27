"use client";

import { motion } from "motion/react";
import { Blob, Burst } from "@/components/shapes";
import { pop, rise, stagger } from "@/components/story/motion";
import { CardShell, Eyebrow, MaskLine } from "@/components/story/primitives";
import { fitSize } from "@/lib/fit";
import { formatNumber } from "@/lib/format";
import type { CampusStats } from "@/lib/types";

const rowIn = {
  hidden: { opacity: 0, x: 60 },
  show: {
    opacity: 1,
    x: 0,
    transition: { type: "spring" as const, stiffness: 280, damping: 24 },
  },
};

/** 4 · Kampüsün #1 şarkısı + top 10 şarkı */
export function TopTracksCard({ campus }: { campus: CampusStats }) {
  const [top, ...rest] = campus.topTracks;
  if (!top) return null;
  return (
    <CardShell className="bg-paper text-ink">
      <motion.div
        animate={{ rotate: 360 }}
        transition={{ duration: 26, repeat: Infinity, ease: "linear" }}
        className="absolute -right-[22cqw] top-[10cqw] -z-10 size-[62cqw]"
      >
        <Burst color="#ff7a1a" className="size-full" />
      </motion.div>
      <motion.div
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 0.5, type: "spring", stiffness: 120, damping: 16 }}
        className="absolute -bottom-[34cqw] -left-[30cqw] -z-10 size-[110cqw]"
      >
        <Blob color="#ff4fb6" className="size-full" />
      </motion.div>

      <motion.div
        variants={stagger(0.1, 0.12)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <Eyebrow>Kampüsün #1 şarkısı</Eyebrow>
        <MaskLine
          className="headline mt-[2cqw] uppercase"
          style={{ fontSize: fitSize(top.title, 26, 170, "cqw") }}
        >
          {top.title}
        </MaskLine>
        <motion.p variants={rise} className="mt-[2cqw] text-[6cqw] font-bold">
          {top.artist}
        </motion.p>
        <motion.span
          variants={pop}
          className="mt-[3cqw] -rotate-2 self-start rounded-full bg-ink px-[4cqw] py-[2cqw] text-[3.8cqw] font-bold text-lime"
        >
          {formatNumber(top.listeners)} kişinin top listesinde
        </motion.span>

        {rest.length > 0 && (
          <div className="mt-auto">
            <Eyebrow className="mb-[1.2cqw]">Top 10’un devamı</Eyebrow>
            <motion.ol variants={stagger(0.2, 0.06)} className="flex flex-col">
              {rest.slice(0, 9).map((track) => (
                <motion.li
                  key={track.rank}
                  variants={rowIn}
                  className="flex items-baseline gap-[3cqw] border-b-[0.4cqw] border-ink/15 py-[0.65cqw] last:border-b-0"
                >
                  <span className="headline w-[7cqw] text-[6cqw] tabular-nums">
                    {track.rank}
                  </span>
                  <span className="headline min-w-0 flex-1 truncate pb-[0.06em] pt-[0.18em] text-[6cqw] leading-[0.92]! uppercase">
                    {track.title}
                  </span>
                  <span className="max-w-[32cqw] truncate text-[3.4cqw] font-semibold">
                    {track.artist}
                  </span>
                </motion.li>
              ))}
            </motion.ol>
          </div>
        )}
      </motion.div>
    </CardShell>
  );
}
