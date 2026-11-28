import { Suspense } from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { Countdown } from "@/components/landing/Countdown";
import { Marquee } from "@/components/landing/Marquee";
import { StoryPhonePreview } from "@/components/landing/StoryPhonePreview";
import { Arch, Blob, Burst, Rings, Sparkle } from "@/components/shapes";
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
  return <DemoBadge className="whitespace-nowrap" />;
}

async function Participation() {
  const stats = await getCampusStats();
  const years = minutesToYears(stats.totalMinutes);

  return (
    <>
      {stats.participants > 0 ? (
        <>
          <p className="headline text-[clamp(5rem,26vw,12rem)] tabular-nums">
            {formatNumber(stats.participants)}
          </p>
          <p className="headline mt-1 text-[clamp(2rem,8vw,3.6rem)] uppercase">
            ESOGÜ’lü katıldı
          </p>
          <p className="mt-4 max-w-sm text-base font-medium">
            Toplam {formatNumber(stats.totalMinutes)} dakika. Arka arkaya
            çalsan {formatYears(years)} yıl sürerdi.
          </p>
        </>
      ) : (
        <>
          <p className="headline text-[clamp(3.4rem,15vw,7rem)] uppercase">
            İlk sen ol
          </p>
          <p className="mt-4 max-w-sm text-base font-medium">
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
    <div aria-hidden="true" className="animate-pulse">
      <div className="h-[clamp(4.5rem,22vw,10rem)] w-3/4 rounded-xl bg-ink/15" />
      <div className="mt-3 h-10 w-2/3 rounded-xl bg-ink/15" />
    </div>
  );
}

export default function Home() {
  return (
    <main className="min-h-dvh overflow-x-clip bg-paper text-ink">
      <section className="relative isolate flex min-h-dvh flex-col justify-between gap-4 overflow-hidden bg-lime px-5 py-5 sm:gap-5 sm:px-10 sm:py-6 lg:py-8">
        <Blob
          color="#ff4fb6"
          className="pointer-events-none absolute -right-[16vw] -top-[12vw] -z-10 w-[56vw] max-w-[560px] animate-[spin_40s_linear_infinite] sm:-right-[12vw] sm:-top-[14vw] sm:w-[46vw]"
        />
        <Arch
          color="#3d2bff"
          className="pointer-events-none absolute -bottom-1 -right-[14vw] -z-10 w-[44vw] max-w-[400px] sm:-right-[6vw] sm:w-[30vw]"
        />
        <Burst
          color="#ff7a1a"
          className="pointer-events-none absolute right-[5vw] top-[34%] -z-10 w-[17vw] max-w-[160px] animate-[spin_18s_linear_infinite] sm:right-[7vw] sm:top-[44%] sm:w-[13vw]"
        />

        <header className="flex items-start justify-between gap-3 sm:items-center">
          <div className="flex flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-3">
            <span className="headline-wide text-lg lowercase tracking-tight">
              {SITE.handle}
            </span>
            <Suspense fallback={null}>
              <HeroDemoBadge />
            </Suspense>
          </div>
          <span className="shrink-0 rounded-full bg-ink px-3 py-1 text-xs font-bold uppercase tracking-[0.16em] text-lime">
            Wrapped {SITE.year}
          </span>
        </header>

        <h1 className="headline my-auto text-[length:clamp(3.6rem,min(20.5vw,20dvh),15rem)] leading-[0.94]! uppercase">
          <span className="block">ESOGÜ</span>
          <span className="block text-paper [-webkit-text-stroke:0.035em_#0b0b0b]">
            ne
          </span>
          <span className="mt-[0.12em] block">dinliyor?</span>
        </h1>

        <div className="grid max-w-3xl gap-4 sm:grid-cols-[1.2fr_1fr] sm:items-end sm:gap-6">
          <p className="text-[15px] font-semibold leading-snug sm:text-base lg:text-lg">
            Eskişehir Osmangazi’nin müzik yılı tek hikâyede: kampüsün bir
            numaralı sanatçısı, en çok dönen şarkılar, fakülteler arası kapışma
            ve kimsenin bilmediği niş köşe.
          </p>
          <div className="flex flex-col items-start gap-2.5 sm:gap-3">
            <a
              href="#kampus-hikayesi"
              className="group inline-flex items-center gap-3 rounded-full bg-ink py-3 pl-6 pr-4 text-base font-bold text-lime transition-transform hover:-rotate-2 hover:scale-[1.03] focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-ink active:scale-95 sm:py-3.5 sm:pl-7 sm:pr-5 sm:text-lg"
            >
              Hikâyeyi gör
              <span className="grid size-8 place-items-center rounded-full bg-lime text-ink transition-transform group-hover:translate-x-1 sm:size-9">
                →
              </span>
            </a>
            <span
              aria-disabled="true"
              className="inline-flex cursor-not-allowed items-center gap-2 rounded-full border-2 border-dashed border-ink/50 px-3.5 py-1.5 text-xs font-semibold text-ink/75 sm:px-4 sm:py-2 sm:text-sm"
            >
              <span className="size-2 rounded-full bg-ink/45" />
              Yükleme yakında açılıyor
            </span>
          </div>
        </div>
      </section>

      <StoryPhonePreview />

      <Marquee items={MARQUEE} />

      <section className="grid md:grid-cols-2">
        <div className="relative isolate overflow-hidden bg-blue px-5 py-12 text-paper sm:px-10 sm:py-16">
          <Rings
            color="#c6f432"
            className="absolute -bottom-24 -right-24 -z-10 w-80 opacity-60"
          />
          <p className="text-sm font-bold uppercase tracking-[0.18em] text-lime">
            Büyük açılış
          </p>
          <h2 className="headline mt-2 text-[clamp(3rem,13vw,6rem)] uppercase">
            Açılışa kalan
          </h2>
          <div className="mt-6 max-w-xl">
            <Countdown target={REVEAL_AT} />
          </div>
          <p className="mt-5 text-base font-medium text-paper/80">
            Kampüs hikâyesi {revealLabel} itibarıyla herkese açılıyor.
          </p>
        </div>

        <div className="relative isolate overflow-hidden bg-pink px-5 py-12 sm:px-10 sm:py-16">
          <Sparkle
            color="#0b0b0b"
            className="absolute right-6 top-8 -z-10 w-16 animate-[spin_12s_linear_infinite] sm:w-24"
          />
          <p className="text-sm font-bold uppercase tracking-[0.18em]">
            Şu ana kadar
          </p>
          <div className="mt-2">
            <Suspense fallback={<ParticipationFallback />}>
              <Participation />
            </Suspense>
          </div>
        </div>
      </section>

      <footer className="flex flex-col gap-2 bg-ink px-5 py-8 text-sm text-paper/70 sm:flex-row sm:items-center sm:justify-between sm:px-10">
        <span>
          <span className="headline-wide text-paper">{SITE.handle}</span> ·
          ESOGÜ öğrencileri için, gönüllü bir proje.
        </span>
        <span>{SITE.disclaimer}</span>
      </footer>
    </main>
  );
}
