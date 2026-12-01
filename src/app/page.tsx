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

async function HeroDemoBadge() {
  const stats = await getCampusStats();
  if (stats.source !== "demo") return null;
  return <DemoBadge className="text-ink" />;
}

async function HeroCoverWall() {
  const stats = await getCampusStats();
  return <CoverWall artists={stats.topArtists} />;
}

async function Participation() {
  const stats = await getCampusStats();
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
        <span>{SITE.disclaimer}</span>
      </footer>
    </main>
  );
}
