import Link from "next/link";
import { Suspense } from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { Countdown } from "@/components/landing/Countdown";
import { IntroCurtain } from "@/components/landing/IntroCurtain";
import {
  CountdownPanel,
  HeroStage,
  ParticipationPanel,
  ParticipationSkeleton,
} from "@/components/landing/HeroMotion";
import { Marquee } from "@/components/landing/Marquee";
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

/** Yükleme düğmesinin altındaki satır: desteklenen yıl sonu özetleri. */
const SUPPORTED_SERVICES_NOTE = "Spotify Wrapped, YouTube Music Recap ve Apple Music Replay ile çalışır.";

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

/**
 * Hero'daki ikinci düğmenin yuvası: gerçek bağlantı, kapalı durum ve akış beklenirken
 * gösterilen yer tutucu aynı kutuyu paylaşır (mobilde ızgara hücresini doldurur,
 * geniş ekranda aynı yükseklik), böylece içerik geldiğinde düzen kaymaz.
 */
const CTA_SLOT_CLASS = "h-12 w-full rounded-full sm:h-13 sm:w-auto";

const CTA_LINK_CLASS = `${CTA_SLOT_CLASS} inline-flex animate-fade-in items-center justify-center whitespace-nowrap border border-salmon/70 px-4 text-[15px] font-semibold text-salmon transition-[background-color,transform] duration-150 ease-out hover:bg-salmon/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon active:scale-[0.98] sm:px-7 sm:text-base`;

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
        className={CTA_LINK_CLASS}
      >
        Kartını gör
      </Link>
    );
  }

  if (status?.open) {
    return (
      <Link
        href="/yukle"
        className={CTA_LINK_CLASS}
      >
        Wrapped’ını yükle
      </Link>
    );
  }

  return (
    <span
      aria-disabled="true"
      className={`${CTA_SLOT_CLASS} inline-flex animate-fade-in items-center justify-center gap-2 border border-salmon/30 px-3 text-center text-[13px] font-medium leading-tight text-salmon/85 sm:gap-2.5 sm:px-5 sm:text-sm`}
    >
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-salmon/70" />
      {status?.ended ? "Yüklemeler kapandı" : "Yükleme yakında açılıyor"}
    </span>
  );
}

function UploadCtaFallback() {
  return (
    <span
      aria-hidden="true"
      data-testid="hero-cta-placeholder"
      className={`${CTA_SLOT_CLASS} inline-flex border border-salmon/20 sm:w-48`}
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

export default function Home() {
  return (
    <main className="min-h-dvh overflow-x-clip bg-night text-salmon">
      <IntroCurtain />
      <HeroStage
        demoBadge={
          <Suspense fallback={null}>
            <HeroDemoBadge />
          </Suspense>
        }
        uploadCta={
          <Suspense fallback={<UploadCtaFallback />}>
            <HeroUploadCta />
          </Suspense>
        }
        uploadNote={SUPPORTED_SERVICES_NOTE}
      />

      <Marquee items={MARQUEE} />

      <section className="grid md:grid-cols-2">
        <CountdownPanel
          revealLabel={revealLabel}
          countdown={<Countdown target={REVEAL_AT} />}
        />

        <div
          data-testid="campus-pulse"
          className="grain relative isolate overflow-hidden bg-night px-6 py-14 text-salmon sm:px-10 sm:py-20"
        >
          <Iridescence
            variant="wave"
            className="absolute -bottom-[30%] -right-[40%] -z-10 h-[90%] w-[120%] rotate-180 opacity-60"
          />
          <Suspense fallback={<ParticipationSkeleton />}>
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
          <Link href="/kvkk" className="touch-target relative underline underline-offset-4 hover:text-cream">
            KVKK
          </Link>
          <span>{SITE.disclaimer}</span>
          <a
            href={SITE.creator.url}
            target="_blank"
            rel="noopener noreferrer"
            className="touch-target relative underline underline-offset-4 hover:text-cream"
          >
            Built by {SITE.creator.name}
          </a>
        </div>
      </footer>
    </main>
  );
}
