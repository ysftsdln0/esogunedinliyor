"use client";

import {
  AnimatePresence,
  LazyMotion,
  MotionConfig,
  useReducedMotion,
} from "motion/react";
import * as m from "motion/react-m";
import { useMemo, useState, type CSSProperties } from "react";
import { EqualizerBars } from "@/components/story/StoryDecor";
import { buildStoryCards } from "@/components/story/StoryStage";
import { useStoryData } from "@/hooks/useStoryData";

/** Vitrin modunda her kartın ekranda kalma süresi. */
const ATTRACT_CARD_MS = 4200;
/** Vitrinde dönen en fazla kart (kişisel kart ve son kart hariç). */
const ATTRACT_CARD_LIMIT = 4;

const loadMotionFeatures = () =>
  import("@/components/story/motion-features").then((mod) => mod.default);

const noop = () => {};

type StoryAttractProps = {
  /** Telefon ekranda ve sekme görünürken `true`; değilse vitrin durur. */
  playing: boolean;
};

/**
 * Ana sayfa telefonunun sessiz vitrin modu: hikâyenin ilk kartlarını sırayla,
 * etkileşimsiz oynatır. Kart süresini ilerleme çubuğunun CSS animasyonu belirler;
 * ekran dışındayken animasyon duraklatılır, JS zamanlayıcısı yoktur. Hareketi
 * azalt tercihinde yalnızca ilk kart durağan gösterilir.
 */
export function StoryAttract({ playing }: StoryAttractProps) {
  const { state } = useStoryData();
  const reduceMotion = useReducedMotion() ?? false;
  const [cycle, setCycle] = useState(0);

  const cards = useMemo(() => {
    if (state.status !== "ready" || state.campus.participants === 0) return [];
    return buildStoryCards(state.campus, state.personal)
      .filter((card) => card.autoAdvance !== false)
      .slice(0, ATTRACT_CARD_LIMIT);
  }, [state]);

  if (cards.length === 0) return null;

  const index = reduceMotion ? 0 : cycle % cards.length;
  const card = cards[index];
  const running = playing && !reduceMotion;
  const progressStyle: CSSProperties = {
    animationDuration: `${ATTRACT_CARD_MS}ms`,
    animationPlayState: running ? "running" : "paused",
  };

  return (
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">
        <m.div
          aria-hidden="true"
          inert
          data-testid="story-attract"
          data-card={card.id}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.45 }}
          className="story-attract absolute inset-0"
        >
          <AnimatePresence initial={false}>
            <m.div
              key={cycle}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5 }}
              className="story-attract-card absolute inset-0"
            >
              {card.render({ restart: noop })}
            </m.div>
          </AnimatePresence>

          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 px-[4cqw] pt-[calc(var(--story-safe-top,0px)+2.8cqw)] text-paper">
            <div className="flex gap-[1cqw]">
              {cards.map((item, i) => (
                <div
                  key={item.id}
                  data-testid="story-attract-segment"
                  className="h-[0.8cqw] max-h-1 min-h-[3px] flex-1 overflow-hidden rounded-full bg-current/25"
                >
                  {i < index && <div className="h-full w-full bg-current" />}
                  {i === index && (
                    <div
                      key={cycle}
                      style={progressStyle}
                      onAnimationEnd={() => setCycle((value) => value + 1)}
                      className="story-attract-progress h-full w-full origin-left bg-current"
                    />
                  )}
                </div>
              ))}
            </div>
            <div className="mt-[1cqw] flex h-(--story-header-row) items-center gap-[1.8cqw]">
              <EqualizerBars
                count={3}
                paused={!running}
                className="h-[3cqw] min-h-[10px] max-h-3.5 shrink-0"
                barClassName="w-[0.75cqw] min-w-[2px] max-w-[3px] rounded-full"
              />
              <span className="whitespace-nowrap text-[clamp(10px,3.2cqw,13px)] font-semibold leading-none">
                ESOGÜ Wrapped
              </span>
            </div>
          </div>
        </m.div>
      </MotionConfig>
    </LazyMotion>
  );
}
