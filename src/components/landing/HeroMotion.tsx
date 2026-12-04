import type { ReactNode } from "react";
import { BrandWordmark } from "@/components/brand/BrandWordmark";
import {
  HeroStoryProvider,
  StartStoryButton,
  StoryPhonePreview,
} from "@/components/landing/StoryPhonePreview";
import { CountUp } from "@/components/story/CountUp";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { displayParticipants, SITE } from "@/config/site";
import { formatNumber, formatYears } from "@/lib/format";

type HeroStageProps = {
  demoBadge: ReactNode;
  uploadCta: ReactNode;
  /** Yükleme düğmesinin altındaki desteklenen servisler satırı. */
  uploadNote: ReactNode;
};

/**
 * Ana sayfa hero sahnesi: grenli koyu zemin, üstte holografik dalga, solda geniş
 * Archivo başlık, sağda (mobilde başlığın altında) hikâyeyi oynatan telefon.
 * Görsel dosyası yok; başlık JS beklemeden ilk boyamada görünür, telefonun CSS
 * posteri de öyle. three.js ve vitrin kartları sayfa yüklendikten sonra gelir.
 */
export function HeroStage({ demoBadge, uploadCta, uploadNote }: HeroStageProps) {
  return (
    <section className="grain relative isolate flex flex-col gap-6 overflow-hidden bg-night px-6 pb-12 pt-5 text-salmon sm:px-10 sm:pt-8 lg:min-h-dvh lg:justify-between lg:gap-6 lg:pb-8">
      <Iridescence
        variant="arc"
        drift
        className="absolute -left-[45%] -top-[14%] -z-10 h-[46%] w-[190%] sm:-left-[20%] sm:-top-[38%] sm:h-[92%] sm:w-[120%]"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 -z-10 h-28 bg-gradient-to-b from-night/60 to-transparent"
      />

      <header className="mx-auto flex w-full max-w-6xl animate-hero-header items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-cream">
          <BrandWordmark className="text-base" handleClassName="headline-x" />
          {demoBadge}
        </div>
        <span className="headline-x text-sm text-cream tabular-nums min-[360px]:whitespace-nowrap sm:text-base">
          Wrapped {SITE.year}
        </span>
      </header>

      <HeroStoryProvider>
        <div className="mx-auto grid w-full max-w-6xl items-center gap-7 lg:grid-cols-[1.3fr_0.7fr] lg:gap-10">
          <div className="flex flex-col items-start">
            <h1 className="headline-x text-[clamp(2.9rem,12.4vw,6.4rem)] leading-[0.98]! lg:text-[clamp(4rem,8.4vw,6.4rem)]">
              <span className="block animate-hero-line">ESOGÜ</span>
              <span style={{ animationDelay: "55ms" }} className="block animate-hero-line">
                ne dinliyor?
              </span>
            </h1>

            <p
              style={{ animationDelay: "120ms" }}
              className="mt-4 max-w-md animate-hero-rise text-[15px] font-normal leading-normal text-salmon/90 sm:mt-6 sm:text-lg sm:leading-relaxed"
            >
              Eskişehir Osmangazi’nin müzik yılı tek hikâyede: kampüsün bir
              numaralı sanatçısı, en çok dönen şarkılar, fakülteler arası
              kapışma ve kimsenin bilmediği niş köşe.
            </p>

            {/*
              Mobilde iki eşit sütun (dar ekranda alt alta): yükleme düğmesi akışla
              sonradan gelse de yuvası baştan aynı ölçüde, satır kaymaz ya da sarmaz.
            */}
            <div
              style={{ animationDelay: "170ms" }}
              className="mt-5 grid w-full animate-hero-rise grid-cols-1 gap-2.5 min-[390px]:grid-cols-2 sm:mt-8 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-3"
            >
              <StartStoryButton className="inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full bg-salmon px-4 text-[15px] font-semibold text-night transition-[background-color,transform] duration-150 ease-out hover:bg-[#f8b8ae] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon active:scale-[0.98] sm:h-13 sm:w-auto sm:px-7 sm:text-base" />

              {uploadCta}
            </div>

            <p
              style={{ animationDelay: "200ms" }}
              className="mt-3 max-w-md animate-hero-rise text-xs font-normal leading-normal text-salmon/75 sm:text-sm"
            >
              {uploadNote}
            </p>
          </div>

          <div style={{ animationDelay: "120ms" }} className="w-full animate-hero-rise">
            <StoryPhonePreview />
          </div>
        </div>
      </HeroStoryProvider>

      <div
        style={{ animationDelay: "240ms" }}
        className="mx-auto hidden w-full max-w-6xl animate-hero-rise pt-2 text-xs font-normal text-salmon/75 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:gap-4"
      >
        <span>Eskişehir Osmangazi Üniversitesi · {SITE.year}</span>
        <a
          href={SITE.creator.url}
          target="_blank"
          rel="noopener noreferrer"
          className="touch-target relative justify-self-center underline-offset-4 transition-colors hover:text-cream hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
        >
          Built by {SITE.creator.name}
        </a>
        <span className="justify-self-end text-right">{SITE.disclaimer}</span>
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
            <CountUp value={displayParticipants(participants)} duration={1.1} delay={0.1} skipIfVisibleOnMount />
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

/**
 * Katılım verisi akarken gösterilen iskelet. Gerçek panelle aynı satır yapısını ve
 * yazı boyutlarını kullanır; veri gelince altındaki bölümler ve alt bilgi kaymaz.
 */
export function ParticipationSkeleton() {
  const bar = "rounded-xl bg-salmon/10 text-transparent select-none";
  return (
    <div aria-hidden="true" data-testid="participation-skeleton" className="relative z-10">
      <p className="text-base font-normal">Canlı kampüs nabzı</p>
      <p className="headline-x mt-3 text-[clamp(4rem,17vw,9rem)] leading-none!">
        <span className={bar}>000</span>
      </p>
      <p className="headline-x mt-2 text-[clamp(1.6rem,5vw,2.6rem)]">
        <span className={bar}>ESOGÜ’lü katıldı</span>
      </p>
      <p className="mt-6 max-w-sm text-base font-normal leading-relaxed">
        <span className={bar}>
          Toplam dinleme süresi ve kampüs sıralaması açılışta açıklanacak.
        </span>
      </p>
    </div>
  );
}
