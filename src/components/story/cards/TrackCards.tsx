"use client";

import * as m from "motion/react-m";
import { CoverArt } from "@/components/CoverArt";
import { stagger, stepIn } from "@/components/story/motion";
import { CardShell, WrappedHeading } from "@/components/story/primitives";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { formatNumber } from "@/lib/format";
import type { CampusStats } from "@/lib/types";

/** İlk beş şarkının kapak genişliği (cqw); Wrapped'taki küçülen merdiven. */
const COVER_SIZES = [23, 20.5, 18.5, 16.5, 14.5] as const;

/** 4 · Kampüsün #1 şarkısı + top 10 şarkı */
export function TopTracksCard({ campus }: { campus: CampusStats }) {
  const tracks = campus.topTracks.slice(0, 10);
  const featured = tracks.slice(0, 5);
  const rest = tracks.slice(5);
  const [top] = tracks;
  if (!top) return null;

  return (
    <CardShell className="bg-night text-salmon">
      <Iridescence
        variant="wave"
        className="absolute -left-[30cqw] -top-[46cqw] -z-10 h-[84cqw] w-[160cqw]"
      />
      <div className="absolute inset-x-0 top-0 -z-10 h-[30cqw] bg-gradient-to-b from-night/60 to-transparent" />

      <m.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col justify-center-safe"
      >
        <div className="mt-[8cqw] shrink-0">
          <WrappedHeading className="text-[7.6cqw]">Top şarkılar</WrappedHeading>
        </div>

        <m.ol variants={stagger(0.12, 0.06)} className="mt-[5cqw] shrink-0">
          {featured.map((track, i) => (
            <m.li
              key={track.rank}
              variants={stepIn}
              className="flex items-center"
            >
              <span className="w-[13cqw] shrink-0 pl-[1cqw] text-[5.4cqw] font-normal tabular-nums">
                {track.rank}
              </span>
              <div className="shrink-0" style={{ width: `${COVER_SIZES[i]}cqw` }}>
                <CoverArt
                  name={track.title}
                  imageUrl={track.imageUrl}
                  alt={i === 0 ? `${track.title} kapak görseli` : undefined}
                />
              </div>
              <div className="min-w-0 flex-1 pl-[3cqw]">
                <p className="headline-x truncate text-[4.4cqw] leading-tight">{track.title}</p>
                <p className="mt-[0.6cqw] truncate text-[3.9cqw] font-normal leading-tight">
                  {track.artist}
                </p>
                {i === 0 && (
                  <p className="mt-[0.8cqw] truncate text-[3.2cqw] font-normal text-salmon/80 tabular-nums">
                    {formatNumber(top.listeners)} kişinin top listesinde
                  </p>
                )}
              </div>
            </m.li>
          ))}
        </m.ol>

        {rest.length > 0 && (
          <m.ol
            variants={stagger(0.45, 0.05)}
            className="mt-[7cqw] grid shrink-0 grid-cols-2 gap-x-[5cqw] gap-y-[1.6cqw] pb-[1cqw]"
          >
            {rest.map((track) => (
              <m.li key={track.rank} variants={stepIn} className="flex min-w-0 items-baseline gap-[2.4cqw]">
                <span className="w-[5cqw] shrink-0 text-[3.8cqw] font-normal tabular-nums">
                  {track.rank}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[3.8cqw] font-bold leading-tight">
                    {track.title}
                  </span>
                  <span className="block truncate text-[3.2cqw] font-normal leading-tight text-salmon/80">
                    {track.artist}
                  </span>
                </span>
              </m.li>
            ))}
          </m.ol>
        )}
      </m.div>
    </CardShell>
  );
}
