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
import { Iridescence } from "@/components/wrapped/Iridescence";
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
  return <DemoBadge className="text-cream" />;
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
        className="inline-flex h-13 items-center rounded-full border border-salmon/70 px-7 text-base font-semibold text-salmon transition-[background-color,transform] duration-150 ease-out hover:bg-salmon/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon active:scale-[0.98]"
      >
        Kartını gör
      </Link>
    );
  }

  if (status?.open) {
    return (
      <Link
        href="/yukle"
        className="inline-flex h-13 items-center rounded-full border border-salmon/70 px-7 text-base font-semibold text-salmon transition-[background-color,transform] duration-150 ease-out hover:bg-salmon/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon active:scale-[0.98]"
      >
        Wrapped’ını yükle
      </Link>
    );
  }

  return (
    <span
      aria-disabled="true"
      className="inline-flex h-13 items-center gap-2.5 rounded-full border border-salmon/30 px-5 text-sm font-medium text-salmon/85"
    >
      <span aria-hidden="true" className="size-2 rounded-full bg-salmon/70" />
      Yükleme yakında açılıyor
    </span>
  );
}

function UploadCtaFallback() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-13 w-44 rounded-full border border-salmon/20"
    />
  );
}

async function Participation() {
  const stats = await readCampusStats();
  if (!stats) {
    return (
      <p role="status" className="text-base font-semibold text-salmon">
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
      <div className="h-[clamp(4.5rem,20vw,9rem)] w-3/4 rounded-xl bg-salmon/10" />
      <div className="mt-4 h-10 w-2/3 rounded-xl bg-salmon/10" />
    </div>
  );
}

export default function Home() {
  return (
    <main className="min-h-dvh overflow-x-clip bg-night text-salmon">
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

      <section className="grid md:grid-cols-2">
        <CountdownPanel
          revealLabel={revealLabel}
          countdown={<Countdown target={REVEAL_AT} />}
        />

        <div className="grain relative isolate overflow-hidden bg-night px-6 py-14 text-salmon sm:px-10 sm:py-20">
          <Iridescence
            variant="wave"
            className="absolute -bottom-[30%] -right-[40%] -z-10 h-[90%] w-[120%] rotate-180 opacity-60"
          />
          <Suspense fallback={<ParticipationFallback />}>
            <Participation />
          </Suspense>
        </div>
      </section>

      <footer className="flex flex-col gap-2 bg-night-deep px-6 py-8 text-sm font-normal text-cream/75 sm:flex-row sm:items-center sm:justify-between sm:px-10">
        <span>
          <span className="headline-x text-salmon">{SITE.handle}</span> ·
          ESOGÜ öğrencileri için gönüllü bir proje
        </span>
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/kvkk" className="underline underline-offset-4 hover:text-cream">
            KVKK
          </Link>
          <span>{SITE.disclaimer}</span>
        </div>
      </footer>
    </main>
  );
}
