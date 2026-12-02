import type { ReactNode } from "react";
import { CountUp } from "@/components/story/CountUp";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { SITE } from "@/config/site";
import { formatNumber, formatYears } from "@/lib/format";

type HeroStageProps = {
  demoBadge: ReactNode;
  coverWall: ReactNode;
  uploadCta: ReactNode;
};

/**
 * Ana sayfa hero sahnesi: grenli koyu zemin, üstte holografik dalga ve geniş
 * Archivo başlık. Görsel dosyası yok; başlık JS beklemeden ilk boyamada görünür.
 */
export function HeroStage({ demoBadge, coverWall, uploadCta }: HeroStageProps) {
  return (
    <section className="grain relative isolate flex min-h-dvh flex-col justify-between gap-8 overflow-hidden bg-night px-6 py-6 text-salmon sm:px-10 sm:py-8">
      <Iridescence
        variant="arc"
        drift
        className="absolute -left-[45%] -top-[26%] -z-10 h-[70%] w-[190%] sm:-left-[20%] sm:-top-[38%] sm:h-[92%] sm:w-[120%]"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 -z-10 h-28 bg-gradient-to-b from-night/60 to-transparent"
      />

      <header className="mx-auto flex w-full max-w-6xl animate-hero-header items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-cream">
          <span className="headline-x text-base">{SITE.handle}</span>
          {demoBadge}
        </div>
        <span className="headline-x text-sm text-cream tabular-nums sm:text-base">
          Wrapped {SITE.year}
        </span>
      </header>

      <div className="mx-auto mt-[18vh] grid w-full max-w-6xl items-end gap-12 sm:mt-[22vh] lg:mt-auto lg:grid-cols-[1.25fr_0.75fr] lg:gap-10">
        <div className="flex flex-col items-start">
          <h1 className="headline-x text-[clamp(2.9rem,12.4vw,6.4rem)] leading-[0.98]!">
            <span className="block animate-hero-line">ESOGÜ</span>
            <span style={{ animationDelay: "55ms" }} className="block animate-hero-line">
              ne dinliyor?
            </span>
          </h1>

          <p
            style={{ animationDelay: "120ms" }}
            className="mt-6 max-w-md animate-hero-rise text-base font-normal leading-relaxed text-salmon/90 sm:text-lg"
          >
            Eskişehir Osmangazi’nin müzik yılı tek hikâyede: kampüsün bir
            numaralı sanatçısı, en çok dönen şarkılar, fakülteler arası
            kapışma ve kimsenin bilmediği niş köşe.
          </p>

          <div
            style={{ animationDelay: "170ms" }}
            className="mt-8 flex animate-hero-rise flex-wrap items-center gap-3"
          >
            <a
              href="#kampus-hikayesi"
              className="inline-flex h-13 items-center rounded-full bg-salmon px-7 text-base font-semibold text-night transition-[background-color,transform] duration-150 ease-out hover:bg-[#f8b8ae] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon active:scale-[0.98]"
            >
              Hikâyeyi gör
            </a>

            {uploadCta}
          </div>
        </div>

        <div className="w-full">{coverWall}</div>
      </div>

      <div
        style={{ animationDelay: "240ms" }}
        className="mx-auto hidden w-full max-w-6xl animate-hero-rise pt-4 text-xs font-normal text-salmon/75 sm:flex sm:items-center sm:justify-between"
      >
        <span>Eskişehir Osmangazi Üniversitesi · {SITE.year}</span>
        <span>{SITE.disclaimer}</span>
      </div>
    </section>
  );
}

/** Geri sayım paneli. */
export function CountdownPanel({
  revealLabel,
  countdown,
}: {
  revealLabel: string;
  countdown: ReactNode;
}) {
  return (
    <div className="grain relative isolate overflow-hidden bg-[radial-gradient(120%_80%_at_50%_100%,#3b3492_0%,#27225c_55%,#16133a_100%)] px-6 py-14 text-lilac sm:px-10 sm:py-20">
      <div className="scroll-reveal">
        <p className="text-base font-normal">Geri sayım</p>
        <h2 className="headline-x mt-3 text-[clamp(2.2rem,7vw,4rem)] leading-[1.02]!">
          Açılışa kalan
        </h2>
        <div className="mt-8 max-w-xl">{countdown}</div>
        <p className="mt-6 text-base font-normal text-lilac/85">
          Kampüs hikâyesi {revealLabel} itibarıyla herkese açılıyor
        </p>
      </div>
    </div>
  );
}

/** Katılım paneli: ekrana girince sayaç sıfırdan akarak sayar. */
export function ParticipationPanel({
  participants,
  totalMinutes,
  years,
}: {
  participants: number;
  totalMinutes: number;
  years: number;
}) {
  return (
    <div className="scroll-reveal relative z-10">
      <p className="text-base font-normal">Canlı kampüs nabzı</p>

      {participants > 0 ? (
        <>
          <p className="headline-x mt-3 text-[clamp(4rem,17vw,9rem)] leading-none! tabular-nums">
            <CountUp value={participants} duration={1.1} delay={0.1} />
          </p>
          <p className="headline-x mt-2 text-[clamp(1.6rem,5vw,2.6rem)]">
            ESOGÜ’lü katıldı
          </p>
          {totalMinutes > 0 ? (
            <p className="mt-6 max-w-sm text-base font-normal leading-relaxed text-salmon/90">
              Toplam {formatNumber(totalMinutes)} dakika. Arka arkaya çalsan{" "}
              <span className="font-bold text-salmon">{formatYears(years)} yıl</span>{" "}
              sürerdi.
            </p>
          ) : (
            <p className="mt-6 max-w-sm text-base font-normal leading-relaxed text-salmon/90">
              Toplam dinleme süresi ve kampüs sıralaması açılışta açıklanacak.
            </p>
          )}
        </>
      ) : (
        <>
          <p className="headline-x mt-3 text-[clamp(2.6rem,10vw,5rem)]">İlk sen ol</p>
          <p className="mt-6 max-w-sm text-base font-normal leading-relaxed text-salmon/90">
            Henüz katılım yok. Yükleme açıldığında sayaç burada dönmeye
            başlayacak.
          </p>
        </>
      )}
    </div>
  );
}
