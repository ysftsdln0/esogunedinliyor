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
import { CardLead, CardShell, MaskLine, WrappedHeading } from "@/components/story/primitives";
import { Iridescence } from "@/components/wrapped/Iridescence";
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

/** Tür çubuklarının holografik dolgusu. */
const HOLO_BAR =
  "linear-gradient(90deg, #f6d76a 0%, #a9d4f5 38%, #b2aef7 66%, #a3dc74 100%)";

/** 5 · Tür dağılımı */
export function GenreCard({ campus }: { campus: CampusStats }) {
  const genres = campus.genres.slice(0, 7);
  const [top, ...rest] = genres;
  if (!top) return null;
  const max = Math.max(...genres.map((g) => g.share), 0.0001);

  return (
    <CardShell className="bg-[radial-gradient(110%_60%_at_80%_0%,#1f4a33_0%,#12291d_55%,#0b1a12_100%)] text-mint">
      <m.div
        variants={stagger(0.05, 0.045)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <WrappedHeading className="text-[7.6cqw]">Tür dağılımı</WrappedHeading>

        <m.div variants={scaleIn} className="mt-[7cqw] shrink-0">
          <p className="text-[3.8cqw] font-normal">Kampüsün bir numaralı türü</p>
          <div className="mt-[1.6cqw] flex items-baseline justify-between gap-[3cqw]">
            <span
              className="headline-x min-w-0 truncate leading-[1.05]!"
              style={{ fontSize: fitSize(top.name, 11, 74, "cqw") }}
            >
              {top.name}
            </span>
            <CountUp
              value={Math.round(top.share * 100)}
              format={formatPercent}
              delay={0.18}
              duration={1}
              className="shrink-0 text-[9cqw] font-bold leading-none tabular-nums"
            />
          </div>
          <div className="mt-[3cqw] h-[2.2cqw] overflow-hidden rounded-full bg-mint/15">
            <m.div
              className="h-full w-full origin-left rounded-full"
              style={{ backgroundImage: HOLO_BAR }}
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ ...BAR_SPRING, delay: 0.22 }}
            />
          </div>
        </m.div>

        <ul className="mt-[6cqw] flex min-h-0 flex-1 flex-col justify-between">
          {rest.map((genre, i) => {
            const ratio = genre.share / max;
            return (
              <m.li
                key={genre.name}
                variants={rise}
                className="flex flex-1 flex-col justify-center gap-[1.4cqw] py-[1cqw]"
              >
                <div className="flex items-baseline justify-between gap-[3cqw]">
                  <span className="min-w-0 truncate text-[5cqw] font-bold leading-tight">
                    {genre.name}
                  </span>
                  <CountUp
                    value={Math.round(genre.share * 100)}
                    format={formatPercent}
                    delay={0.26 + i * 0.05}
                    duration={0.9}
                    className="shrink-0 text-[4.6cqw] font-normal tabular-nums"
                  />
                </div>
                <div className="h-[1.2cqw] overflow-hidden rounded-full bg-mint/12">
                  <m.div
                    className="h-full w-full origin-left rounded-full bg-mint/85"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: ratio }}
                    transition={{ ...BAR_SPRING, delay: 0.26 + i * 0.05 }}
                  />
                </div>
              </m.li>
            );
          })}
        </ul>
      </m.div>
    </CardShell>
  );
}

/** 6 · Fakülte kapışması */
export function FacultyCard({ campus }: { campus: CampusStats }) {
  const ranked = [...campus.faculties].sort((a, b) => b.avgMinutes - a.avgMinutes);
  const winner = ranked[0];
  if (!winner) return null;

  return (
    <CardShell className="bg-[radial-gradient(120%_70%_at_20%_0%,#4a2253_0%,#2c1532_50%,#1a0c1e_100%)] text-orchid">
      <Iridescence
        variant="arc"
        className="absolute -right-[46cqw] -top-[44cqw] -z-10 h-[100cqw] w-[130cqw] opacity-70"
      />

      <m.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="shrink-0 pt-[4cqw]">
          <CardLead className="text-[4cqw]! font-normal!">En çok dinleyen fakülte</CardLead>
          <MaskLine
            className="headline-x mt-[2cqw]"
            style={{ fontSize: fitSize(winner.shortName, 13, 88, "cqw") }}
          >
            {winner.shortName}
          </MaskLine>
          <m.div variants={rise} className="mt-[3cqw] flex items-center gap-[3.5cqw]">
            <div className="size-[14cqw] shrink-0 overflow-hidden rounded-full ring-[0.8cqw] ring-orchid/40">
              <CoverArt
                name={winner.topArtist}
                imageUrl={winner.topArtistImageUrl}
                fill
              />
            </div>
            <div className="min-w-0">
              <CountUp
                value={winner.avgMinutes}
                format={formatMinutes}
                delay={0.22}
                duration={1.1}
                className="block text-[7.4cqw] font-bold leading-none tracking-tight tabular-nums"
              />
              <p className="mt-[1cqw] truncate text-[3.6cqw] font-normal">
                kişi başı, favorisi {winner.topArtist}
              </p>
            </div>
          </m.div>
        </div>

        <div className="mt-[6cqw] flex min-h-0 flex-1 flex-col">
          <p className="mb-[2cqw] text-[3.8cqw] font-normal">Fakültelerin bir numaraları</p>
          <m.ol
            variants={stagger(0.14, 0.04)}
            className="flex min-h-0 flex-1 flex-col justify-between"
          >
            {ranked.map((faculty, i) => (
              <m.li
                key={faculty.id}
                variants={stepIn}
                className="flex flex-1 items-center gap-[3cqw]"
              >
                <span className="w-[5cqw] shrink-0 text-[4.4cqw] font-normal tabular-nums">
                  {i + 1}
                </span>
                <span className="headline-x min-w-0 flex-1 truncate text-[4.4cqw]">
                  {faculty.shortName}
                </span>
                <span className="flex w-[34cqw] shrink-0 items-center justify-end gap-[2cqw]">
                  <span className="min-w-0 truncate text-right text-[3.4cqw] font-normal">
                    {faculty.topArtist}
                  </span>
                  <span className="size-[6.4cqw] shrink-0 overflow-hidden rounded-full">
                    <CoverArt
                      name={faculty.topArtist}
                      imageUrl={faculty.topArtistImageUrl}
                      fill
                    />
                  </span>
                </span>
              </m.li>
            ))}
          </m.ol>
        </div>
      </m.div>
    </CardShell>
  );
}

/** Bölüm kartında gösterilecek en fazla satır. */
const DEPARTMENT_CARD_LIMIT = 6;

/** 6b · En çok dinleyen bölüm (fakülte kartının dilinde, somon vurgulu) */
export function DepartmentCard({ campus }: { campus: CampusStats }) {
  const ranked = [...campus.departments]
    .sort((a, b) => b.avgMinutes - a.avgMinutes)
    .slice(0, DEPARTMENT_CARD_LIMIT);
  const winner = ranked[0];
  if (!winner) return null;

  return (
    <CardShell className="bg-[radial-gradient(120%_70%_at_80%_0%,#55252a_0%,#331618_50%,#1c0c0d_100%)] text-salmon">
      <Iridescence
        variant="arc"
        className="absolute -bottom-[52cqw] -left-[50cqw] -z-10 h-[100cqw] w-[130cqw] opacity-60"
      />

      <m.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="shrink-0 pt-[4cqw]">
          <CardLead className="text-[4cqw]! font-normal!">En çok dinleyen bölüm</CardLead>
          <MaskLine
            className="headline-x mt-[2cqw]"
            style={{ fontSize: fitSize(winner.shortName, 13, 88, "cqw") }}
          >
            {winner.shortName}
          </MaskLine>
          <m.p variants={rise} className="mt-[1cqw] text-[3.6cqw] font-normal text-salmon/80">
            {winner.facultyShortName}
          </m.p>
          <m.div variants={rise} className="mt-[3cqw] flex items-center gap-[3.5cqw]">
            <div className="size-[14cqw] shrink-0 overflow-hidden rounded-full ring-[0.8cqw] ring-salmon/40">
              <CoverArt
                name={winner.topArtist}
                imageUrl={winner.topArtistImageUrl}
                fill
              />
            </div>
            <div className="min-w-0">
              <CountUp
                value={winner.avgMinutes}
                format={formatMinutes}
                delay={0.22}
                duration={1.1}
                className="block text-[7.4cqw] font-bold leading-none tracking-tight tabular-nums"
              />
              <p className="mt-[1cqw] truncate text-[3.6cqw] font-normal">
                kişi başı, favorisi {winner.topArtist}
              </p>
            </div>
          </m.div>
        </div>

        <div className="mt-[6cqw] flex min-h-0 flex-1 flex-col">
          <p className="mb-[2cqw] text-[3.8cqw] font-normal">
            Bölümlerin ortalaması ve bir numaraları
          </p>
          <m.ol
            variants={stagger(0.14, 0.04)}
            className="flex min-h-0 flex-1 flex-col justify-between"
          >
            {ranked.map((department, i) => (
              <m.li
                key={department.id}
                variants={stepIn}
                className="flex flex-1 items-center gap-[3cqw]"
              >
                <span className="w-[5cqw] shrink-0 text-[4.4cqw] font-normal tabular-nums">
                  {i + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className="headline-x truncate pb-[0.04em] pt-[0.14em] leading-[1.02]!"
                    style={{ fontSize: fitSize(department.shortName, 4.4, 62, "cqw") }}
                  >
                    {department.shortName}
                  </span>
                  <span className="truncate text-[3cqw] font-normal text-salmon/75">
                    {department.facultyShortName} · {department.topArtist}
                  </span>
                </span>
                <span className="shrink-0 text-right text-[3.6cqw] font-semibold tabular-nums">
                  {formatMinutes(department.avgMinutes)}
                </span>
                <span className="size-[6.4cqw] shrink-0 overflow-hidden rounded-full">
                  <CoverArt
                    name={department.topArtist}
                    imageUrl={department.topArtistImageUrl}
                    fill
                  />
                </span>
              </m.li>
            ))}
          </m.ol>
        </div>
      </m.div>
    </CardShell>
  );
}

const STICKER_TILT = [-3, 2.4, 2, -2.6, -2, 2.8, 1.8, -2.2] as const;

/** 7 · Niş köşe */
export function NicheCard({ campus }: { campus: CampusStats }) {
  const artists = campus.nicheArtists.slice(0, 8);
  return (
    <CardShell className="bg-night-deep text-lilac">
      <Iridescence
        variant="swirl"
        className="absolute -bottom-[62cqw] -left-[30cqw] -z-10 h-[120cqw] w-[160cqw] opacity-50"
      />

      <m.div
        variants={stagger(0.05, 0.05)}
        initial="hidden"
        animate="show"
        className="flex h-full flex-col"
      >
        <div className="shrink-0 pt-[3cqw]">
          <CardLead className="text-[4cqw]! font-normal!">Niş köşe</CardLead>
          <MaskLine className="headline-x mt-[2cqw] text-[8.2cqw]">Sadece 1–2</MaskLine>
          <MaskLine className="headline-x text-[8.2cqw]">kişinin listesinde</MaskLine>
          <m.p
            variants={rise}
            className="mt-[3cqw] text-[3.9cqw] font-normal leading-snug text-lilac/85"
          >
            Kampüste neredeyse kimsenin dinlemediği sanatçılar. Belki biri senin
            gizli hazinendir.
          </m.p>
        </div>

        <m.ul
          variants={stagger(0.14, 0.05)}
          className="mt-[5cqw] grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-x-[4cqw] gap-y-[3cqw]"
        >
          {artists.map((artist, i) => (
            <m.li
              key={artist.name}
              custom={STICKER_TILT[i % STICKER_TILT.length]}
              variants={dealIn}
              className="flex items-center"
            >
              <div className="flex w-full items-center gap-[2.6cqw] rounded-[3cqw] bg-[#121212] p-[2.2cqw] pr-[3cqw] shadow-[0_2cqw_5cqw_rgb(0_0_0/45%),inset_0_0_0_0.4cqw_rgb(174_168_248/25%)]">
                <div className="size-[12cqw] shrink-0 rounded-full bg-[conic-gradient(from_200deg,#f6d76a,#a9d4f5,#b2aef7,#a3dc74,#f6d76a)] p-[0.6cqw]">
                  <CoverArt
                    name={artist.name}
                    imageUrl={artist.imageUrl}
                    fill
                    className="rounded-full"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="headline line-clamp-2 break-words pb-[0.04em] pt-[0.14em] leading-[0.98]! text-cream"
                    style={{ fontSize: fitSize(artist.name, 5.2, 46, "cqw") }}
                  >
                    {artist.name}
                  </p>
                  <p className="mt-[0.4cqw] text-[3.2cqw] font-semibold tabular-nums">
                    {artist.listeners} kişi
                  </p>
                </div>
              </div>
            </m.li>
          ))}
        </m.ul>
      </m.div>
    </CardShell>
  );
}
