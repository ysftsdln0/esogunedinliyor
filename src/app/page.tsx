import Link from "next/link";
import { Suspense } from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { Countdown } from "@/components/landing/Countdown";
import { CoverWall, CoverWallFallback } from "@/components/landing/CoverWall";
import {
  CountdownPanel,
  HeroStage,
  ParticipationPanel,
} from "@/components/landing/HeroMotion";
import { Marquee } from "@/components/landing/Marquee";
import { StoryPhonePreview } from "@/components/landing/StoryPhonePreview";
import { Sparkle, Starburst } from "@/components/story/StoryDecor";
import { REVEAL_AT, SITE } from "@/config/site";
import { minutesToYears } from "@/lib/format";
import { getCampusStats } from "@/lib/stats";
import { getOwnCardPath, getUploadStatus } from "@/server/card";
import { guardedRead } from "@/server/safe-read";

const revealLabel = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Istanbul",
}).format(new Date(REVEAL_AT));

const MARQUEE = [
  "Kampüsün #1’i kim?",
  "Hangi fakülte daha çok dinliyor?",
  "Niş köşede kim var?",
  "Sen kampüste kaçıncısın?",
];

/** Kampüs verisi; okunamazsa `null` (hata yalnızca kodla günlüğe yazılır). */
async function readCampusStats() {
  const result = await guardedRead("campus_stats_failed", () => getCampusStats());
  return result.ok ? result.value : null;
}

async function HeroDemoBadge() {
  const stats = await readCampusStats();
  if (stats?.source !== "demo") return null;
  return <DemoBadge className="text-ink" />;
}

async function HeroCoverWall() {
  const stats = await readCampusStats();
  if (!stats) return <CoverWallFallback />;
  return <CoverWall artists={stats.topArtists} />;
}

async function HeroUploadCta() {
  const [statusRead, cardPathRead] = await Promise.all([
    guardedRead("server_misconfigured", () => getUploadStatus()),
    guardedRead("card_read_failed", () => getOwnCardPath()),
  ]);
  const status = statusRead.ok ? statusRead.value : null;
  const cardPath = cardPathRead.ok ? cardPathRead.value : null;

  if (cardPath) {
    return (
      <Link
        href={cardPath}
        className="group inline-flex h-13 items-center gap-2.5 rounded-xl border-2 border-ink bg-paper px-5 text-base font-semibold text-ink shadow-[4px_4px_0_#0b0b0b] transition-[transform,box-shadow] duration-150 ease-out hover:-translate-y-0.5 hover:shadow-[6px_6px_0_#3d2bff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:translate-y-px"
      >
        Kartını gör
        <svg
          viewBox="0 0 16 16"
          className="size-4 transition-transform duration-150 group-hover:translate-x-1"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      </Link>
    );
  }

  if (status?.open) {
    return (
      <Link
        href="/yukle"
        className="group inline-flex h-13 items-center gap-2.5 rounded-xl border-2 border-ink bg-paper px-5 text-base font-semibold text-ink shadow-[4px_4px_0_#0b0b0b] transition-[transform,box-shadow] duration-150 ease-out hover:-translate-y-0.5 hover:shadow-[6px_6px_0_#3d2bff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:translate-y-px"
      >
        Wrapped’ını yükle
        <svg
          viewBox="0 0 16 16"
          className="size-4 transition-transform duration-150 group-hover:translate-x-1"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      </Link>
    );
  }

  return (
    <span
      aria-disabled="true"
      className="inline-flex h-13 items-center gap-2.5 rounded-xl border-2 border-ink/30 bg-paper/55 px-4 text-sm font-medium text-ink/80 backdrop-blur-[2px]"
    >
      <span
        aria-hidden="true"
        className="size-2 animate-pulse rounded-full bg-orange"
      />
      Yükleme yakında açılıyor
    </span>
  );
}

function UploadCtaFallback() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-13 w-44 rounded-xl border-2 border-ink/20 bg-paper/40"
    />
  );
}

async function Participation() {
  const stats = await readCampusStats();
  if (!stats) {
    return (
      <p role="status" className="text-base font-semibold text-ink">
        Katılım verisine şu an ulaşılamıyor. Birkaç dakika sonra sayfayı yenile.
      </p>
    );
  }
  const years = minutesToYears(stats.totalMinutes);

  return (
    <ParticipationPanel
      participants={stats.participants}
      totalMinutes={stats.totalMinutes}
      years={years}
    />
  );
}

function ParticipationFallback() {
  return (
    <div aria-hidden="true">
      <div className="h-[clamp(4.5rem,20vw,9rem)] w-3/4 rounded-xl bg-ink/12" />
      <div className="mt-4 h-10 w-2/3 rounded-xl bg-ink/12" />
    </div>
  );
}

export default function Home() {
  return (
    <main className="min-h-dvh overflow-x-clip bg-paper text-ink">
      <HeroStage
        demoBadge={
          <Suspense fallback={null}>
            <HeroDemoBadge />
          </Suspense>
        }
        coverWall={
          <Suspense fallback={<CoverWallFallback />}>
            <HeroCoverWall />
          </Suspense>
        }
        uploadCta={
          <Suspense fallback={<UploadCtaFallback />}>
            <HeroUploadCta />
          </Suspense>
        }
      />

      <StoryPhonePreview />

      <Marquee items={MARQUEE} />

      <section className="grid border-b-2 border-ink md:grid-cols-2">
        <CountdownPanel
          revealLabel={revealLabel}
          countdown={<Countdown target={REVEAL_AT} />}
        />

        <div className="relative isolate overflow-hidden bg-pink px-6 py-12 text-ink sm:px-10 sm:py-16 md:border-l-2 md:border-ink">
          <Starburst
            points={12}
            innerRatio={0.55}
            color="#c6f432"
            className="absolute -bottom-16 -right-16 -z-10 size-52 opacity-45"
          />
          <Sparkle
            color="#3d2bff"
            delay="240ms"
            className="absolute right-10 top-10 -z-10 size-7"
          />
          <Suspense fallback={<ParticipationFallback />}>
            <Participation />
          </Suspense>
        </div>
      </section>

      <footer className="flex flex-col gap-2 bg-ink px-6 py-8 text-sm font-normal text-paper/75 sm:flex-row sm:items-center sm:justify-between sm:px-10">
        <span>
          <span className="headline-wide text-lime">{SITE.handle}</span> ·
          ESOGÜ öğrencileri için gönüllü bir proje
        </span>
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/kvkk" className="underline underline-offset-4 hover:text-paper">
            KVKK
          </Link>
          <span>{SITE.disclaimer}</span>
        </div>
      </footer>
    </main>
  );
}
