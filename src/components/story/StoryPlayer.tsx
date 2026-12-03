"use client";

import {
  AnimatePresence,
  LazyMotion,
  MotionConfig,
  useMotionValue,
  useReducedMotion,
  type MotionValue,
  type Variants,
} from "motion/react";
import * as m from "motion/react-m";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { EqualizerBars } from "@/components/story/StoryDecor";
import { EASE, SPRING_SNAPPY } from "@/components/story/motion";
import { STORY_CARD_DURATION_MS } from "@/config/site";

export type StoryTone = "dark" | "light";
export type StoryAccent = "night" | "indigo" | "moss" | "plum" | "wine" | "deep";

export interface StoryApi {
  restart: () => void;
}

export interface StoryCardDef {
  id: string;
  /** Ekran okuyucular için kart başlığı. */
  label: string;
  /** "dark": koyu zemin, açık yazı. "light": açık zemin, koyu yazı. */
  tone: StoryTone;
  /** Masaüstü sahne çevresi için kartın ana paleti. */
  accent?: StoryAccent;
  /** Son kart gibi kendiliğinden geçmemesi gereken kartlar için `false`. */
  autoAdvance?: boolean;
  /** Alt kısımda etkileşimli düğmeler içeren kartlar (gömülü dokunma katmanını kısaltır). */
  hasFooterActions?: boolean;
  render: (api: StoryApi) => ReactNode;
}

type StoryPlayerProps = {
  cards: StoryCardDef[];
  isDemo: boolean;
  active?: boolean;
  onClose?: () => void;
  onCardChange?: (card: StoryCardDef, index: number) => void;
};

const HOLD_DELAY_MS = 220;
const PREV_ZONE = 0.3;

const loadMotionFeatures = () =>
  import("@/components/story/motion-features").then((mod) => mod.default);

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}
const getHidden = () => document.hidden;
const getServerHidden = () => false;

function isInteractive(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-story-interactive]") !== null;
}

const cardVariants: Variants = {
  enter: (direction: number) => ({
    clipPath: direction > 0 ? "inset(0% 0% 0% 100%)" : "inset(0% 100% 0% 0%)",
    scale: 1.05,
    rotate: direction > 0 ? 1.2 : -1.2,
  }),
  center: {
    clipPath: "inset(0% 0% 0% 0%)",
    scale: 1,
    rotate: 0,
    transition: {
      clipPath: { duration: 0.42, ease: EASE },
      scale: SPRING_SNAPPY,
      rotate: SPRING_SNAPPY,
    },
  },
  exit: (direction: number) => ({
    scale: 0.93,
    rotate: direction > 0 ? -1.4 : 1.4,
    opacity: 0.55,
    transition: { duration: 0.38, ease: EASE },
  }),
};

const reducedCardVariants: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1, transition: { duration: 0.2, ease: EASE } },
  exit: { opacity: 0, transition: { duration: 0.2, ease: EASE } },
};

export function StoryPlayer({
  cards,
  isDemo,
  active = true,
  onClose,
  onCardChange,
}: StoryPlayerProps) {
  const [position, setPosition] = useState({ index: 0, direction: 1, nonce: 0 });
  const [held, setHeld] = useState(false);
  const [manualPause, setManualPause] = useState(false);
  const hidden = useSyncExternalStore(subscribeVisibility, getHidden, getServerHidden);
  const progress = useMotionValue(0);
  const reduceMotion = useReducedMotion();

  const holdTimer = useRef<number | null>(null);
  const heldRef = useRef(false);
  const suppressTapClickRef = useRef(false);
  const player = useRef<HTMLDivElement>(null);

  const { index, direction, nonce } = position;
  const card = cards[index];
  const embedded = Boolean(onClose);
  const paused = !active || held || manualPause || hidden;

  useEffect(() => {
    if (card) onCardChange?.(card, index);
  }, [card, index, onCardChange]);

  const goTo = useCallback(
    (next: number) => {
      const target = Math.min(Math.max(next, 0), cards.length - 1);
      progress.set(0);
      setPosition((current) => ({
        index: target,
        direction: target >= current.index ? 1 : -1,
        nonce: current.nonce + 1,
      }));
    },
    [cards.length, progress],
  );

  const next = useCallback(() => {
    if (index < cards.length - 1) goTo(index + 1);
  }, [cards.length, goTo, index]);

  const prev = useCallback(() => goTo(index - 1), [goTo, index]);
  const restart = useCallback(() => {
    setManualPause(false);
    goTo(0);
  }, [goTo]);
  const togglePause = useCallback(() => setManualPause((value) => !value), []);

  // Kart zamanlayıcısı: ilerleme çubuğunu doldurur, bitince sonraki karta geçer.
  useEffect(() => {
    if (paused || cards.length === 0) return;
    const autoAdvance = cards[index]?.autoAdvance !== false;
    const isLast = index === cards.length - 1;
    const from = progress.get();
    const startedAt = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const value = Math.min(1, from + (now - startedAt) / STORY_CARD_DURATION_MS);
      progress.set(value);
      if (value < 1) {
        frame = requestAnimationFrame(tick);
      } else if (autoAdvance && !isLast) {
        goTo(index + 1);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [cards, goTo, index, nonce, paused, progress]);

  // Masaüstü klavye kısayolları.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (embedded && (!active || !(target instanceof Node) || !player.current?.contains(target))) {
        return;
      }
      const onControl =
        target instanceof HTMLElement && target.closest("button, a, input, textarea") !== null;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        next();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        prev();
      } else if (event.key === " " && !onControl) {
        event.preventDefault();
        togglePause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, embedded, next, prev, togglePause]);

  useEffect(() => {
    const focused = document.activeElement;
    if (embedded && focused !== document.body && focused?.contains(player.current)) {
      player.current?.focus({ preventScroll: true });
    }
  }, [embedded]);

  useEffect(
    () => () => {
      if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
    },
    [],
  );

  const clearHoldTimer = () => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isInteractive(event.target) || event.button !== 0) return;
    clearHoldTimer();
    heldRef.current = false;
    holdTimer.current = window.setTimeout(() => {
      heldRef.current = true;
      setHeld(true);
    }, HOLD_DELAY_MS);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isInteractive(event.target) || event.button !== 0) return;
    clearHoldTimer();
    if (heldRef.current) {
      heldRef.current = false;
      setHeld(false);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX - rect.left < rect.width * PREV_ZONE) prev();
    else next();
  };

  const cancelHold = () => {
    clearHoldTimer();
    if (heldRef.current) {
      heldRef.current = false;
      setHeld(false);
    }
  };

  const onTapZonePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events in tests may not have an active pointerId.
    }
    clearHoldTimer();
    heldRef.current = false;
    suppressTapClickRef.current = false;
    holdTimer.current = window.setTimeout(() => {
      heldRef.current = true;
      suppressTapClickRef.current = true;
      setHeld(true);
    }, HOLD_DELAY_MS);
  };

  const onTapZonePointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    clearHoldTimer();
    if (heldRef.current) {
      heldRef.current = false;
      setHeld(false);
    }
  };

  const cancelTapZoneHold = () => {
    clearHoldTimer();
    if (heldRef.current) {
      heldRef.current = false;
      setHeld(false);
    }
  };

  const handleTapZoneClick = (
    event: ReactMouseEvent<HTMLButtonElement>,
    action: () => void,
  ) => {
    if (suppressTapClickRef.current) {
      suppressTapClickRef.current = false;
      if (event.detail !== 0) return;
    }
    action();
    if (event.detail !== 0) {
      player.current?.focus({ preventScroll: true });
    }
  };

  if (!card) return null;

  const chromeColor = card.tone === "dark" ? "text-paper" : "text-ink";

  return (
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">
      <div
        ref={player}
        tabIndex={embedded ? -1 : undefined}
        data-story-tone={card.tone}
        className="absolute inset-0"
      >
        <div
          className="absolute inset-0 touch-manipulation select-none [-webkit-touch-callout:none]"
          onPointerDown={embedded ? undefined : onPointerDown}
          onPointerUp={embedded ? undefined : onPointerUp}
          onPointerCancel={embedded ? undefined : cancelHold}
          onPointerLeave={embedded ? undefined : cancelHold}
          onContextMenu={(event) => event.preventDefault()}
          role="region"
          aria-roledescription="hikâye"
          aria-label="ESOGÜ kampüs hikâyesi"
        >
          <AnimatePresence initial={false} custom={direction}>
            <m.div
              key={card.id}
              custom={direction}
              variants={reduceMotion ? reducedCardVariants : cardVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="absolute inset-0 will-change-transform"
            >
              {card.render({ restart })}
            </m.div>
          </AnimatePresence>

          {embedded && (
            <div
              className={`absolute inset-x-0 top-0 z-10 flex ${chromeColor} ${
                card.hasFooterActions
                  ? "bottom-[calc(22cqw+var(--story-safe-bottom,0px))]"
                  : "bottom-0"
              }`}
            >
              <button
                type="button"
                aria-label="Önceki kart"
                onPointerDown={onTapZonePointerDown}
                onPointerUp={onTapZonePointerUp}
                onPointerCancel={cancelTapZoneHold}
                onLostPointerCapture={cancelTapZoneHold}
                onClick={(event) => handleTapZoneClick(event, prev)}
                className="h-full w-[30%] cursor-pointer bg-transparent p-0 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-current"
              />
              <button
                type="button"
                aria-label="Sonraki kart"
                onPointerDown={onTapZonePointerDown}
                onPointerUp={onTapZonePointerUp}
                onPointerCancel={cancelTapZoneHold}
                onLostPointerCapture={cancelTapZoneHold}
                onClick={(event) => handleTapZoneClick(event, next)}
                className="h-full flex-1 cursor-pointer bg-transparent p-0 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-current"
              />
            </div>
          )}

          <div
            className={`pointer-events-none absolute inset-x-0 top-0 z-20 px-[4cqw] pt-[calc(var(--story-safe-top,0px)+max(2.8cqw,env(safe-area-inset-top)))] transition-colors duration-300 ${chromeColor}`}
          >
            <ProgressBars count={cards.length} index={index} progress={progress} />
            <div className="mt-[2cqw] flex items-center justify-between gap-[2cqw]">
              <div className="flex min-w-0 items-center gap-[1.8cqw]">
                <EqualizerBars
                  count={3}
                  paused={paused}
                  className="h-[3cqw] min-h-[10px] max-h-3.5 shrink-0"
                  barClassName="w-[0.75cqw] min-w-[2px] max-w-[3px] rounded-full"
                />
                <span className="shrink-0 whitespace-nowrap text-[clamp(10px,3.2cqw,13px)] font-semibold leading-none">
                  ESOGÜ Wrapped
                </span>
                {isDemo && <DemoBadge size="stage" compact={embedded} />}
              </div>
              <div className="flex shrink-0 items-center gap-[1.8cqw]">
                {paused && !hidden && (
                  <span
                    role="status"
                    className="inline-flex items-center gap-[1cqw] whitespace-nowrap text-[clamp(9px,2.8cqw,12px)] font-medium leading-none opacity-80"
                  >
                    <svg
                      viewBox="0 0 16 16"
                      className="size-[3cqw] min-h-[10px] min-w-[10px] max-h-3.5 max-w-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M5.5 3.5v9M10.5 3.5v9" />
                    </svg>
                    Durdu
                  </span>
                )}
                {onClose ? (
                  <button
                    type="button"
                    onClick={onClose}
                    data-story-interactive
                    aria-label="Hikâyeyi kapat"
                    className="touch-target pointer-events-auto relative grid size-[7.5cqw] min-h-6 min-w-6 max-h-9 max-w-9 shrink-0 place-items-center rounded-lg leading-none transition-colors duration-150 hover:bg-current/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="size-[55%]"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                ) : (
                  <Link
                    href="/"
                    data-story-interactive
                    aria-label="Hikâyeden çık"
                    className="touch-target pointer-events-auto relative grid size-[7.5cqw] max-h-9 max-w-9 shrink-0 place-items-center rounded-lg leading-none transition-colors duration-150 hover:bg-current/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="size-[55%]"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </Link>
                )}
              </div>
            </div>
          </div>

          <p className="sr-only" aria-live="polite">
            {`${index + 1} / ${cards.length}: ${card.label}`}
          </p>
        </div>
      </div>
      </MotionConfig>
    </LazyMotion>
  );
}

function ProgressBars({
  count,
  index,
  progress,
}: {
  count: number;
  index: number;
  progress: MotionValue<number>;
}) {
  return (
    <div className="flex gap-[1cqw]" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="h-[0.8cqw] max-h-1 min-h-[3px] flex-1 overflow-hidden rounded-full bg-current/25">
          {i < index && <div className="h-full w-full bg-current" />}
          {i === index && (
            <m.div
              className="h-full w-full origin-left bg-current"
              style={{ scaleX: progress }}
            />
          )}
        </div>
      ))}
    </div>
  );
}
