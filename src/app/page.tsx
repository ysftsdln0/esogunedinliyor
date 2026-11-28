import { Suspense } from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { Countdown } from "@/components/landing/Countdown";
import { CoverWall, CoverWallFallback } from "@/components/landing/CoverWall";
import { Marquee } from "@/components/landing/Marquee";
import { StoryPhonePreview } from "@/components/landing/StoryPhonePreview";
import { REVEAL_AT, SITE } from "@/config/site";
import { formatNumber, formatYears, minutesToYears } from "@/lib/format";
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
    <>
      {stats.participants > 0 ? (
        <>
          <p className="headline text-[clamp(4.5rem,20vw,10.5rem)] tabular-nums">
            {formatNumber(stats.participants)}
          </p>
          <p className="headline mt-2 text-[clamp(2rem,7vw,3.5rem)] uppercase">
            ESOGÜ’lü katıldı
          </p>
          <p className="mt-6 max-w-sm text-base font-normal leading-relaxed text-ink/85">
            Toplam {formatNumber(stats.totalMinutes)} dakika. Arka arkaya
            çalsan {formatYears(years)} yıl sürerdi.
          </p>
        </>
      ) : (
        <>
          <p className="headline text-[clamp(3.25rem,14vw,6.5rem)] uppercase">
            İlk sen ol
          </p>
          <p className="mt-6 max-w-sm text-base font-normal leading-relaxed text-ink/85">
            Henüz katılım yok. Yükleme açıldığında sayaç burada dönmeye
            başlayacak.
          </p>
        </>
      )}
    </>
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
      <section className="flex min-h-dvh flex-col justify-between gap-8 bg-lime px-6 py-6 sm:px-10 sm:py-8">
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="headline-wide text-lg lowercase">
              {SITE.handle}
            </span>
            <Suspense fallback={null}>
              <HeroDemoBadge />
            </Suspense>
          </div>
          <span className="shrink-0 text-sm font-medium text-ink/75 tabular-nums">
            Wrapped {SITE.year}
          </span>
        </header>

        <div className="mx-auto my-auto grid w-full max-w-6xl items-center gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-12">
          <div className="flex flex-col items-start">
            <h1 className="headline text-[clamp(3.75rem,12vw,9.5rem)] leading-[0.94]! uppercase">
              <span className="block">ESOGÜ</span>
              <span className="block">ne</span>
              <span className="mt-[0.06em] block">dinliyor?</span>
            </h1>

            <p className="mt-6 max-w-md text-base font-normal leading-relaxed text-ink/85 sm:text-lg">
              Eskişehir Osmangazi’nin müzik yılı tek hikâyede: kampüsün bir
              numaralı sanatçısı, en çok dönen şarkılar, fakülteler arası
              kapışma ve kimsenin bilmediği niş köşe.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <a
                href="#kampus-hikayesi"
                className="group inline-flex h-12 items-center gap-3 rounded-xl bg-ink px-6 text-base font-medium text-lime transition-[background-color,transform] duration-150 hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:scale-[0.98]"
              >
                Hikâyeyi gör
                <svg
                  viewBox="0 0 16 16"
                  className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 8h10M9 4l4 4-4 4" />
                </svg>
              </a>

              <span
                aria-disabled="true"
                className="inline-flex h-12 items-center gap-2 rounded-xl border border-ink/25 px-4 text-sm font-normal text-ink/75"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-ink/50"
                />
                Yükleme yakında açılıyor
              </span>
            </div>
          </div>

          <div className="w-full">
            <Suspense fallback={<CoverWallFallback />}>
              <HeroCoverWall />
            </Suspense>
          </div>
        </div>

        <div className="mx-auto hidden w-full max-w-6xl border-t border-ink/15 pt-4 text-xs font-normal text-ink/70 sm:flex sm:items-center sm:justify-between">
          <span>Eskişehir Osmangazi Üniversitesi · {SITE.year}</span>
          <span>{SITE.disclaimer}</span>
        </div>
      </section>

      <StoryPhonePreview />

      <Marquee items={MARQUEE} />

      <section className="grid md:grid-cols-2">
        <div className="bg-blue px-6 py-12 text-paper sm:px-10 sm:py-16">
          <h2 className="headline text-[clamp(3rem,11vw,5.5rem)] uppercase">
            Açılışa kalan
          </h2>
          <div className="mt-8 max-w-xl">
            <Countdown target={REVEAL_AT} />
          </div>
          <p className="mt-6 text-base font-normal text-paper/80">
            Kampüs hikâyesi {revealLabel} itibarıyla herkese açılıyor
          </p>
        </div>

        <div className="bg-pink px-6 py-12 text-ink sm:px-10 sm:py-16">
          <Suspense fallback={<ParticipationFallback />}>
            <Participation />
          </Suspense>
        </div>
      </section>

      <footer className="flex flex-col gap-2 bg-ink px-6 py-8 text-sm font-normal text-paper/70 sm:flex-row sm:items-center sm:justify-between sm:px-10">
        <span>
          <span className="headline-wide text-paper">{SITE.handle}</span> ·
          ESOGÜ öğrencileri için gönüllü bir proje
        </span>
        <span>{SITE.disclaimer}</span>
      </footer>
    </main>
  );
}
