"use client";

import * as m from "motion/react-m";
import { CoverArt } from "@/components/CoverArt";
import { CountUp } from "@/components/story/CountUp";
import {
  dealIn,
  rise,
  scaleIn,
  stagger,
  stepIn,
} from "@/components/story/motion";
import { CardShell, MaskLine, WrappedHeading } from "@/components/story/primitives";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { TradingCard } from "@/components/wrapped/TradingCard";
import { displayParticipants } from "@/config/site";
import { fitSize } from "@/lib/fit";
import {
  describeShare,
  formatNumber,
  formatShare,
  formatYears,
  minutesToYears,
} from "@/lib/format";
import type { CampusStats, RankedArtist } from "@/lib/types";

/** Kademeli listelerde satırların yatay kayması (Wrapped'ın merdiven dizilimi). */
const LADDER = [0, 9, 3, 12, 6] as const;

function artistStats(artist: RankedArtist) {
  return [
    { label: "Top listede", value: formatShare(artist.topListShare) },
    { label: "Bir numarası", value: `${formatNumber(artist.firstPlaceCount)} kişi` },
  ] as const;
}

/** 1 · Katılım */
export function ParticipationCard({ campus }: { campus: CampusStats }) {
  const years = minutesToYears(campus.totalMinutes);
  const mosaic = [
    ...campus.topArtists.slice(0, 5).map((a) => ({
      key: `a-${a.rank}`,
      name: a.name,
      imageUrl: a.imageUrl,
    })),
    ...campus.topTracks.slice(0, 5).map((t) => ({
      key: `t-${t.rank}`,
      name: t.title,
      imageUrl: t.imageUrl,
    })),
  ].slice(0, 5);
  const participantCount = displayParticipants(campus.participants);
  const count = formatNumber(participantCount);
  const minutesLabel = `${formatNumber(campus.totalMinutes)} dk`;
  const yearsLabel = `${formatYears(years)} yıl`;
  // İki sütun yan yana; uzun dakika sayısı komşu sütuna taşmasın.
  const statSize = fitSize(
    minutesLabel.length >= yearsLabel.length ? minutesLabel : yearsLabel,
    7.2,
    72,
    "cqw",
  );

  return (
    <CardShell className="bg-night text-salmon">
      <Iridescence
        variant="wave"
        className="absolute -left-[30cqw] -top-[42cqw] -z-10 h-[130cqw] w-[160cqw]"
      />
      <div className="absolute inset-x-0 top-0 -z-10 h-[30cqw] bg-gradient-to-b from-night/60 to-transparent" />

      <m.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col justify-end gap-[6cqw]"
      >
        <div>
          <MaskLine className="headline-x text-[8.5cqw]">Bu yıl</MaskLine>
          <m.div variants={scaleIn} className="shrink-0">
            <CountUp
              value={participantCount}
              duration={1}
              delay={0.08}
              className="headline-x block leading-[0.98]! tabular-nums"
              style={{ fontSize: fitSize(count, 30, 112, "cqw") }}
            />
          </m.div>
          <MaskLine className="headline-x text-[8.5cqw]">ESOGÜ’lü katıldı</MaskLine>
        </div>

        {mosaic.length > 0 && (
          <m.div
            variants={stagger(0.14, 0.05)}
            aria-hidden="true"
            className="flex items-end"
          >
            {mosaic.map((tile, i) => (
              <m.div
                key={tile.key}
                variants={rise}
                style={{ width: `${22 - i * 2.2}cqw`, marginTop: `${i * 2}cqw` }}
                className="shrink-0"
              >
                <CoverArt name={tile.name} imageUrl={tile.imageUrl} />
              </m.div>
            ))}
          </m.div>
        )}

        {campus.totalMinutes > 0 ? (
          <m.div variants={rise} className="grid grid-cols-2 gap-[5cqw]">
            <div className="min-w-0">
              <p className="text-[3.8cqw] font-normal">Toplam dinleme</p>
              <p
                style={{ fontSize: statSize }}
                className="mt-[1.4cqw] whitespace-nowrap font-bold leading-none tracking-tight tabular-nums"
              >
                <CountUp value={campus.totalMinutes} duration={1} delay={0.15} /> dk
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[3.8cqw] font-normal">Arka arkaya</p>
              <p
                style={{ fontSize: statSize }}
                className="mt-[1.4cqw] whitespace-nowrap font-bold leading-none tracking-tight tabular-nums"
              >
                {yearsLabel}
              </p>
            </div>
          </m.div>
        ) : (
          <m.div variants={rise}>
            <p className="text-[3.8cqw] font-normal">Kampüs istatistikleri</p>
            <p className="headline-x mt-[1.4cqw] text-[6.4cqw]">Açılışta açıklanacak</p>
            <p className="mt-[1.6cqw] text-[3.7cqw] font-normal leading-snug text-salmon/85">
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
    <CardShell className="bg-[radial-gradient(120%_70%_at_50%_100%,#3b3492_0%,#27225c_45%,#16133a_100%)] text-lilac">
      <m.div
        variants={stagger(0.05, 0.06)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col items-center"
      >
        <WrappedHeading className="text-[7.4cqw]">Kampüsün bir numarası</WrappedHeading>

        <div className="flex min-h-0 w-full flex-1 items-center justify-center py-[3cqw]">
          <m.div custom={-3} variants={dealIn} className="w-[74cqw] max-w-full">
            <TradingCard
              rank={1}
              name={top.name}
              imageUrl={top.imageUrl}
              alt={`${top.name} kapak görseli`}
              rankLabel="1. kampüs sanatçısı"
              serial={formatNumber(top.listeners)}
              stats={artistStats(top)}
            />
          </m.div>
        </div>

        <m.p
          variants={rise}
          className="shrink-0 text-center text-[4.6cqw] font-semibold leading-snug"
        >
          {describeShare(top.topListShare)} onu top 5’ine koydu
        </m.p>
        <m.p
          variants={rise}
          className="mt-[1.2cqw] shrink-0 text-center text-[3.6cqw] font-normal text-lilac/85 tabular-nums"
        >
          {formatNumber(top.firstPlaceCount)} kişinin bir numarası
        </m.p>
      </m.div>
    </CardShell>
  );
}

/** Kart destesinin yerleşimi: üstte iki büyük, altta üç küçük, hafif eğik. */
const DECK = [
  { tilt: -4, className: "w-[43cqw]" },
  { tilt: 3, className: "-ml-[3cqw] mt-[4cqw] w-[40cqw]" },
  { tilt: -2, className: "w-[33cqw]" },
  { tilt: 2.5, className: "-ml-[4cqw] w-[33cqw]" },
  { tilt: 4, className: "-ml-[4cqw] mt-[2cqw] w-[32cqw]" },
] as const;

/** 3 · Top 10 sanatçı */
export function TopArtistsCard({ campus }: { campus: CampusStats }) {
  const artists = campus.topArtists.slice(0, 10);
  const deck = artists.slice(0, 5);
  const rest = artists.slice(5);
  if (deck.length === 0) return null;

  const renderDeckCard = (artist: RankedArtist, i: number) => {
    const slot = DECK[i];
    return (
      <m.div
        key={artist.rank}
        custom={slot.tilt}
        variants={dealIn}
        className={`shrink-0 ${slot.className}`}
        style={{ zIndex: 10 - i }}
      >
        <TradingCard
          rank={artist.rank}
          name={artist.name}
          imageUrl={artist.imageUrl}
          rankLabel={`${artist.rank}. sanatçı`}
          serial={formatNumber(artist.listeners)}
          stats={artistStats(artist)}
        />
      </m.div>
    );
  };

  return (
    <CardShell className="bg-[radial-gradient(120%_60%_at_50%_100%,#3b3492_0%,#27225c_50%,#16133a_100%)] text-lilac">
      <m.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col justify-center-safe"
      >
        <WrappedHeading className="text-[7.6cqw]">Top 10 sanatçı</WrappedHeading>

        <m.div
          variants={stagger(0.1, 0.07)}
          aria-hidden="true"
          className="mt-[3cqw] flex shrink-0 flex-col items-center"
        >
          <div className="flex justify-center">{deck.slice(0, 2).map(renderDeckCard)}</div>
          <div className="-mt-[3cqw] flex justify-center">
            {deck.slice(2).map((artist, i) => renderDeckCard(artist, i + 2))}
          </div>
        </m.div>

        <m.ol
          variants={stagger(0.3, 0.05)}
          className="mt-[5cqw] flex shrink-0 flex-col gap-[1.2cqw]"
        >
          {/* Ekran okuyucular için ilk beş de listede; görsel deste aria-hidden. */}
          {deck.map((artist) => (
            <li key={artist.rank} className="sr-only">
              {artist.rank}. {artist.name}, top listede {formatShare(artist.topListShare)}
            </li>
          ))}
          {rest.map((artist, i) => (
            <m.li
              key={artist.rank}
              variants={stepIn}
              style={{ paddingLeft: `${16 + LADDER[i % LADDER.length]}cqw` }}
              className="flex min-w-0 items-baseline gap-[4cqw]"
            >
              <span className="w-[5cqw] shrink-0 text-right text-[4.6cqw] font-normal tabular-nums">
                {artist.rank}
              </span>
              <span className="headline-x min-w-0 truncate text-[5cqw]">{artist.name}</span>
            </m.li>
          ))}
        </m.ol>
      </m.div>
    </CardShell>
  );
}
