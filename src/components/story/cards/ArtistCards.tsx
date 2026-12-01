"use client";

import * as m from "motion/react-m";
import { CoverArt } from "@/components/CoverArt";
import { CountUp } from "@/components/story/CountUp";
import {
  EqualizerBars,
  SoundRings,
  Sparkle,
  Starburst,
} from "@/components/story/StoryDecor";
import {
  EASE,
  popBounce,
  rise,
  slamIn,
  slideIn,
  stagger,
  stampIn,
} from "@/components/story/motion";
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

const MOSAIC_TILTS = [-2.4, 2, -1.6, 2.2, 1.8, -2.2, 2.4, -1.8, -2, 1.5, -2.2, 2] as const;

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
      {/* Canlı arka plan grafikleri */}
      <Starburst
        points={14}
        innerRatio={0.6}
        color="#ff4fb6"
        className="absolute -right-[18cqw] -top-[8cqw] -z-10 size-[52cqw] opacity-40"
      />
      <SoundRings
        color="#c6f432"
        className="absolute -left-[22cqw] top-[10cqw] -z-10 size-[70cqw] opacity-25"
      />
      <Sparkle
        color="#c6f432"
        delay="120ms"
        className="absolute right-[8cqw] top-[24cqw] -z-10 size-[6.5cqw]"
      />
      <Sparkle
        color="#ff7a1a"
        delay="540ms"
        className="absolute bottom-[20cqw] right-[5cqw] -z-10 size-[5.5cqw]"
      />

      <m.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col justify-between gap-[3.5cqw]"
      >
        <div>
          <MaskLine className="headline text-[11.5cqw] uppercase">Bu yıl</MaskLine>
          <m.div variants={slamIn} className="mt-[0.8cqw] shrink-0">
            <CountUp
              value={campus.participants}
              duration={1}
              delay={0.08}
              className="headline block text-[31cqw] leading-[0.88]! text-lime drop-shadow-[0_4px_0_rgba(11,11,11,0.35)]"
            />
          </m.div>
          <MaskLine className="headline mt-[0.8cqw] text-[11.5cqw] uppercase">
            ESOGÜ’lü katıldı
          </MaskLine>
        </div>

        {mosaic.length > 0 && (
          <m.div
            variants={stagger(0.14, 0.035)}
            aria-hidden="true"
            className="grid grid-cols-4 gap-[2.4cqw]"
          >
            {mosaic.map((tile, i) => (
              <m.div key={tile.key} variants={popBounce}>
                <div
                  style={{
                    transform: `rotate(${MOSAIC_TILTS[i % MOSAIC_TILTS.length]}deg)`,
                  }}
                >
                  <CoverArt
                    name={tile.name}
                    imageUrl={tile.imageUrl}
                    className="rounded-[1.8cqw] ring-[1.5px] ring-ink/60 shadow-[2px_3px_0_rgba(11,11,11,0.45)]"
                  />
                </div>
              </m.div>
            ))}
          </m.div>
        )}

        {campus.totalMinutes > 0 ? (
          <m.div
            variants={rise}
            className="grid grid-cols-[1.5fr_0.85fr] gap-[4cqw] border-t border-paper/25 pt-[3.6cqw]"
          >
            <div className="min-w-0">
              <p className="text-[3.4cqw] font-normal text-paper/80">
                Toplam dinleme
              </p>
              <p className="headline mt-[1cqw] whitespace-nowrap text-[8.4cqw] text-lime tabular-nums">
                <CountUp value={campus.totalMinutes} duration={1} delay={0.15} /> dk
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[3.4cqw] font-normal text-paper/80">
                Arka arkaya
              </p>
              <p className="headline mt-[1cqw] whitespace-nowrap text-[8.4cqw] text-paper tabular-nums">
                {formatYears(years)} yıl
              </p>
            </div>
          </m.div>
        ) : (
          <m.div
            variants={rise}
            className="border-t border-paper/25 pt-[3.6cqw]"
          >
            <p className="text-[3.4cqw] font-normal text-paper/80">
              Kampüs istatistikleri
            </p>
            <p className="headline mt-[1cqw] text-[7.6cqw] uppercase text-lime">
              Açılışta açıklanacak
            </p>
            <p className="mt-[1.4cqw] text-[3.5cqw] font-normal leading-snug text-paper/85">
              Toplam dinleme ve kampüs sıralaması 12 Aralık 20:00’de açılıyor.
            </p>
          </m.div>
        )}
      </m.div>
    </CardShell>
  );
}

/** 2 · Kampüsün #1 sanatçısı */
export function TopArtistCard({ campus }: { campus: CampusStats }) {
  const top = campus.topArtists[0];
  if (!top) return null;

  return (
    <CardShell className="bg-ink text-paper">
      <Starburst
        points={12}
        innerRatio={0.55}
        color="#ff4fb6"
        className="absolute -right-[14cqw] top-[8cqw] -z-10 size-[38cqw] opacity-35"
      />
      <Sparkle
        color="#c6f432"
        delay="160ms"
        className="absolute bottom-[18cqw] right-[6cqw] z-10 size-[6cqw]"
      />
      <Sparkle
        color="#ff7a1a"
        delay="620ms"
        className="absolute left-[5cqw] top-[23cqw] z-10 size-[5cqw]"
      />

      <m.div
        variants={stagger(0.05, 0.06)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="flex items-center justify-between gap-[3cqw]">
          <div className="flex items-center gap-[2cqw]">
            <EqualizerBars
              count={3}
              colors={["#c6f432", "#ff4fb6", "#ff7a1a"]}
              className="h-[4cqw]"
              barClassName="w-[1cqw] rounded-full"
            />
            <CardLead className="text-paper/85">Kampüsün bir numarası</CardLead>
          </div>
          <m.span
            variants={stampIn}
            className="headline inline-flex items-center justify-center rounded-[2cqw] bg-lime px-[2.8cqw] py-[0.8cqw] text-[8.5cqw] text-ink tabular-nums shadow-[3px_3px_0_#ff4fb6]"
          >
            #1
          </m.span>
        </div>

        <m.div
          initial={{ opacity: 0, scale: 1.12 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.62, delay: 0.08, ease: EASE }}
          className="relative -mx-[6cqw] mt-[3cqw] min-h-0 flex-1 overflow-hidden border-y-2 border-lime/70"
        >
          <CoverArt
            name={top.name}
            imageUrl={top.imageUrl}
            fill
            alt={`${top.name} kapak görseli`}
          />
        </m.div>

        <div className="mt-[4cqw] shrink-0">
          <MaskLine
            className="headline uppercase text-paper"
            style={{ fontSize: fitSize(top.name, 22, 165, "cqw") }}
          >
            {top.name}
          </MaskLine>
          <m.p
            variants={rise}
            className="mt-[2.2cqw] text-[4.8cqw] font-medium leading-snug text-lime"
          >
            {describeShare(top.topListShare)} onu top 5’ine koydu
          </m.p>
          <m.p
            variants={rise}
            className="mt-[1.2cqw] text-[3.5cqw] font-normal text-paper/75 tabular-nums"
          >
            {formatNumber(top.firstPlaceCount)} kişinin bir numarası ·{" "}
            {formatShare(top.topListShare)} top listede
          </m.p>
        </div>
      </m.div>
    </CardShell>
  );
}

/** 3 · Top 10 sanatçı */
export function TopArtistsCard({ campus }: { campus: CampusStats }) {
  const [first, ...rest] = campus.topArtists.slice(0, 10);
  if (!first) return null;

  return (
    <CardShell className="bg-pink text-ink">
      <Starburst
        points={14}
        innerRatio={0.58}
        color="#c6f432"
        className="absolute -right-[16cqw] -top-[8cqw] -z-10 size-[46cqw] opacity-65"
      />
      <Starburst
        points={10}
        innerRatio={0.52}
        color="#ff7a1a"
        reverse
        className="absolute -bottom-[14cqw] -left-[16cqw] -z-10 size-[40cqw] opacity-40"
      />
      <Sparkle
        color="#3d2bff"
        delay="240ms"
        className="absolute right-[7cqw] top-[18cqw] -z-10 size-[5.5cqw]"
      />

      <m.div
        variants={stagger(0.05, 0.045)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <MaskLine className="headline text-[13cqw] uppercase">
          Top 10 sanatçı
        </MaskLine>

        <m.div
          variants={slamIn}
          className="mt-[3.2cqw] flex shrink-0 items-center gap-[3cqw] rounded-[2.6cqw] border-2 border-ink bg-ink px-[3cqw] py-[2.4cqw] text-lime shadow-[4px_4px_0_#c6f432]"
        >
          <span className="headline w-[6.5cqw] text-[8cqw] tabular-nums">
            {first.rank}
          </span>
          <CoverArt
            name={first.name}
            imageUrl={first.imageUrl}
            className="size-[12cqw] shrink-0 rounded-[1.4cqw]"
          />
          <span className="headline min-w-0 flex-1 truncate pb-[0.04em] pt-[0.14em] text-[8cqw] leading-[0.92]! uppercase">
            {first.name}
          </span>
          <div className="flex shrink-0 items-center gap-[1.8cqw]">
            <EqualizerBars
              count={3}
              colors={["#c6f432", "#ff4fb6", "#ff7a1a"]}
              className="h-[3.6cqw]"
              barClassName="w-[0.9cqw] rounded-full"
            />
            <span className="text-[3.8cqw] font-medium tabular-nums">
              {formatShare(first.topListShare)}
            </span>
          </div>
        </m.div>

        <m.ol
          variants={stagger(0.15, 0.038)}
          className="mt-[2.4cqw] flex min-h-0 flex-1 flex-col justify-between"
        >
          {rest.map((artist) => (
            <m.li
              key={artist.rank}
              variants={slideIn}
              className="flex flex-1 items-center gap-[2.8cqw] border-b border-ink/18 py-[0.8cqw] last:border-b-0"
            >
              <span className="headline w-[6.5cqw] text-[5.8cqw] text-ink/75 tabular-nums">
                {artist.rank}
              </span>
              <CoverArt
                name={artist.name}
                imageUrl={artist.imageUrl}
                className="size-[7.6cqw] shrink-0 rounded-[1.1cqw] ring-1 ring-ink/30"
              />
              <span className="headline min-w-0 flex-1 truncate pb-[0.04em] pt-[0.14em] text-[6cqw] leading-[0.92]! uppercase">
                {artist.name}
              </span>
              <span className="shrink-0 text-[3.5cqw] font-semibold text-ink/85 tabular-nums">
                {formatShare(artist.topListShare)}
              </span>
            </m.li>
          ))}
        </m.ol>
      </m.div>
    </CardShell>
  );
}
