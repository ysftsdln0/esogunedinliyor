"use client";

import { motion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { CountUp } from "@/components/story/CountUp";
import {
  EqualizerBars,
  SoundRings,
  Sparkle,
  Starburst,
  WaveRibbon,
} from "@/components/story/StoryDecor";
import {
  EASE,
  lineUp,
  rise,
  SPRING_BOUNCE,
  SPRING_POP,
  stagger,
} from "@/components/story/motion";
import { SITE } from "@/config/site";
import { formatNumber, formatYears } from "@/lib/format";

type HeroStageProps = {
  demoBadge: ReactNode;
  coverWall: ReactNode;
};

/** Açılış animasyonu ve hareketli kenar grafikleriyle ana sayfa hero sahnesi. */
export function HeroStage({ demoBadge, coverWall }: HeroStageProps) {
  return (
    <MotionConfig reducedMotion="user">
      <section className="relative isolate flex min-h-dvh flex-col justify-between gap-8 overflow-hidden bg-lime px-6 py-6 sm:px-10 sm:py-8">
        {/* Kenarlardaki canlı Spotify Wrapped hareketli grafikler */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          {/* Sağ üstte dönen pembe güneş patlaması */}
          <motion.div
            initial={{ scale: 0.4, opacity: 0, rotate: -45 }}
            animate={{ scale: 1, opacity: 1, rotate: 0 }}
            transition={{ ...SPRING_POP, delay: 0.08 }}
            className="absolute -right-24 -top-24 size-72 sm:-right-28 sm:-top-28 sm:size-96 lg:size-[28rem]"
          >
            <Starburst
              points={14}
              innerRatio={0.62}
              color="#ff4fb6"
              holeColor="#c6f432"
              className="size-full opacity-90"
            />
          </motion.div>

          {/* Sol altta mavi ses dalgası halkaları */}
          <SoundRings
            color="#3d2bff"
            className="absolute -bottom-24 -left-24 size-72 opacity-35 sm:size-96"
          />

          {/* Sol üstte dönen turuncu mini yıldız */}
          <motion.div
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ ...SPRING_BOUNCE, delay: 0.3 }}
            className="absolute -left-10 top-28 hidden size-28 md:block"
          >
            <Starburst
              points={10}
              innerRatio={0.5}
              color="#ff7a1a"
              reverse
              className="size-full"
            />
          </motion.div>

          {/* Sağ alt kenarda hareketli dalgalı şerit */}
          <WaveRibbon
            color="#3d2bff"
            className="absolute bottom-14 -right-6 hidden h-8 w-56 -rotate-6 opacity-80 lg:block"
          />

          {/* Kenarlarda parıldayan keskin geometrik yıldızlar */}
          <Sparkle
            color="#0b0b0b"
            delay="0ms"
            className="absolute left-[46%] top-20 hidden size-6 lg:block"
          />
          <Sparkle
            color="#ff7a1a"
            delay="500ms"
            className="absolute bottom-24 left-[38%] hidden size-7 md:block"
          />
          <Sparkle
            color="#3d2bff"
            delay="900ms"
            className="absolute right-[12%] bottom-24 hidden size-5 sm:block"
          />
        </div>

        <motion.header
          initial={{ opacity: 0, y: -14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: EASE }}
          className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4"
        >
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
            <span className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-paper px-3.5 py-1.5 shadow-[3px_3px_0_#0b0b0b]">
              <EqualizerBars
                count={4}
                colors={["#3d2bff", "#ff4fb6", "#ff7a1a", "#0b0b0b"]}
                className="h-3.5"
                barClassName="w-[3px] rounded-full"
              />
              <span className="headline-wide text-base lowercase text-ink">
                {SITE.handle}
              </span>
            </span>
            {demoBadge}
          </div>

          <span className="inline-flex shrink-0 items-center gap-2 rounded-full border-2 border-ink bg-ink px-3.5 py-1.5 text-xs font-semibold tracking-wide text-lime uppercase tabular-nums shadow-[3px_3px_0_#3d2bff] sm:text-sm">
            <Starburst points={8} innerRatio={0.46} color="#ff4fb6" className="size-3.5" />
            Wrapped {SITE.year}
          </span>
        </motion.header>

        <div className="mx-auto my-auto grid w-full max-w-6xl items-center gap-10 py-4 lg:grid-cols-[1.15fr_0.85fr] lg:gap-12">
          <motion.div
            variants={stagger(0.05, 0.08)}
            initial="hidden"
            animate="show"
            className="flex flex-col items-start"
          >
            <motion.div
              variants={rise}
              className="mb-4 inline-flex items-center gap-2 rounded-full border-2 border-ink bg-pink px-3.5 py-1 text-xs font-bold uppercase tracking-wide text-ink shadow-[3px_3px_0_#0b0b0b] sm:text-sm"
            >
              <span className="size-2 rounded-full bg-ink animate-ping" aria-hidden="true" />
              Kampüsün müzik yılı · 8 canlı kart
            </motion.div>

            <h1 className="headline text-[clamp(3.75rem,12vw,9.5rem)] leading-[0.94]! uppercase">
              <span className="-mb-[0.04em] -mt-[0.14em] block overflow-hidden pb-[0.06em] pt-[0.2em]">
                <motion.span variants={lineUp} className="block">
                  ESOGÜ
                </motion.span>
              </span>
              <span className="-mb-[0.04em] -mt-[0.14em] block overflow-hidden pb-[0.06em] pt-[0.2em]">
                <motion.span variants={lineUp} className="block text-blue">
                  ne
                </motion.span>
              </span>
              <span className="relative -mt-[0.12em] block overflow-hidden pb-[0.18em] pt-[0.2em]">
                <motion.span variants={lineUp} className="relative inline-block">
                  dinliyor?
                  <motion.span
                    aria-hidden="true"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    transition={{ delay: 0.42, duration: 0.55, ease: EASE }}
                    className="absolute -bottom-[0.12em] left-0 right-0 h-[0.11em] origin-left rounded-full bg-pink"
                  />
                </motion.span>
              </span>
            </h1>

            <motion.p
              variants={rise}
              className="mt-6 max-w-md text-base font-medium leading-relaxed text-ink/85 sm:text-lg"
            >
              Eskişehir Osmangazi’nin müzik yılı tek hikâyede: kampüsün bir
              numaralı sanatçısı, en çok dönen şarkılar, fakülteler arası
              kapışma ve kimsenin bilmediği niş köşe.
            </motion.p>

            <motion.div
              variants={rise}
              className="mt-8 flex flex-wrap items-center gap-4"
            >
              <motion.a
                href="#kampus-hikayesi"
                whileHover={{ y: -2, scale: 1.02 }}
                whileTap={{ y: 1, scale: 0.97 }}
                transition={SPRING_BOUNCE}
                className="group inline-flex h-13 items-center gap-3 rounded-xl border-2 border-ink bg-ink px-6 text-base font-semibold text-lime shadow-[5px_5px_0_#ff4fb6] transition-shadow duration-150 hover:shadow-[7px_7px_0_#3d2bff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <EqualizerBars
                  count={3}
                  colors={["#c6f432", "#ff4fb6", "#ff7a1a"]}
                  className="h-3.5"
                  barClassName="w-[3px] rounded-full"
                />
                Hikâyeyi gör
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
              </motion.a>

              <span
                aria-disabled="true"
                className="inline-flex h-13 items-center gap-2.5 rounded-xl border-2 border-ink/30 bg-paper/55 px-4 text-sm font-medium text-ink/80 backdrop-blur-[2px]"
              >
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full bg-orange animate-pulse"
                />
                Yükleme yakında açılıyor
              </span>
            </motion.div>
          </motion.div>

          <div className="w-full">{coverWall}</div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.45, duration: 0.4, ease: EASE }}
          className="mx-auto hidden w-full max-w-6xl border-t-2 border-ink/15 pt-4 text-xs font-medium text-ink/75 sm:flex sm:items-center sm:justify-between"
        >
          <span>Eskişehir Osmangazi Üniversitesi · {SITE.year}</span>
          <span>{SITE.disclaimer}</span>
        </motion.div>
      </section>
    </MotionConfig>
  );
}

/** Geri sayım panelini kaydırmayla canlandıran kapsayıcı. */
export function CountdownPanel({
  revealLabel,
  countdown,
}: {
  revealLabel: string;
  countdown: ReactNode;
}) {
  return (
    <MotionConfig reducedMotion="user">
      <div className="relative isolate overflow-hidden bg-blue px-6 py-12 text-paper sm:px-10 sm:py-16">
        <Starburst
          points={14}
          innerRatio={0.62}
          color="#c6f432"
          reverse
          className="absolute -right-20 -top-20 -z-10 size-56 opacity-20"
        />
        <Sparkle
          color="#ff4fb6"
          delay="300ms"
          className="absolute bottom-8 right-10 -z-10 size-8 opacity-90"
        />

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={SPRING_POP}
        >
          <span className="inline-flex items-center gap-2 rounded-full border border-paper/25 bg-ink/35 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-lime">
            <span className="size-1.5 rounded-full bg-lime animate-pulse" aria-hidden="true" />
            Geri sayım
          </span>
          <h2 className="headline mt-4 text-[clamp(3rem,11vw,5.5rem)] uppercase">
            Açılışa kalan
          </h2>
          <div className="mt-8 max-w-xl">{countdown}</div>
          <p className="mt-6 text-base font-normal text-paper/85">
            Kampüs hikâyesi {revealLabel} itibarıyla herkese açılıyor
          </p>
        </motion.div>
      </div>
    </MotionConfig>
  );
}

/** Katılım paneli — ekrana girince sayaç sıfırdan akarak sayar. */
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
    <MotionConfig reducedMotion="user">
      <motion.div
        initial={{ opacity: 0, y: 24 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={SPRING_POP}
        className="relative z-10"
      >
        <span className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-lime px-3 py-1 text-xs font-bold uppercase tracking-wide text-ink shadow-[2px_2px_0_#0b0b0b]">
          <EqualizerBars count={3} className="h-2.5" barClassName="w-[2.5px] rounded-full" />
          Canlı kampüs nabzı
        </span>

        {participants > 0 ? (
          <>
            <p className="headline mt-4 text-[clamp(4.5rem,20vw,10.5rem)] tabular-nums">
              <CountUp value={participants} duration={1.1} delay={0.1} />
            </p>
            <p className="headline mt-2 text-[clamp(2rem,7vw,3.5rem)] uppercase">
              ESOGÜ’lü katıldı
            </p>
            <p className="mt-6 max-w-sm text-base font-medium leading-relaxed text-ink/90">
              Toplam {formatNumber(totalMinutes)} dakika. Arka arkaya çalsan{" "}
              <span className="rounded bg-ink px-1.5 py-0.5 font-semibold text-lime">
                {formatYears(years)} yıl
              </span>{" "}
              sürerdi.
            </p>
          </>
        ) : (
          <>
            <p className="headline mt-4 text-[clamp(3.25rem,14vw,6.5rem)] uppercase">
              İlk sen ol
            </p>
            <p className="mt-6 max-w-sm text-base font-medium leading-relaxed text-ink/90">
              Henüz katılım yok. Yükleme açıldığında sayaç burada dönmeye
              başlayacak.
            </p>
          </>
        )}
      </motion.div>
    </MotionConfig>
  );
}
