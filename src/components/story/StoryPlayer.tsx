"use client";

import {
  AnimatePresence,
  MotionConfig,
  motion,
  useMotionValue,
  useReducedMotion,
  type MotionValue,
  type Variants,
} from "motion/react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { DemoBadge } from "@/components/DemoBadge";
import { EASE_IN_OUT } from "@/components/story/motion";
import { STORY_CARD_DURATION_MS } from "@/config/site";

export type StoryTone = "dark" | "light";

export interface StoryApi {
  restart: () => void;
}

export interface StoryCardDef {
  id: string;
  /** Ekran okuyucular için kart başlığı. */
  label: string;
  /** "dark": koyu zemin, açık yazı. "light": açık zemin, koyu yazı. */
  tone: StoryTone;
  /** Son kart gibi kendiliğinden geçmemesi gereken kartlar için `false`. */
  autoAdvance?: boolean;
  render: (api: StoryApi) => ReactNode;
}

type StoryPlayerProps = {
  cards: StoryCardDef[];
  isDemo: boolean;
  active?: boolean;
  onClose?: () => void;
};

const HOLD_DELAY_MS = 220;
const PREV_ZONE = 0.3;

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
    scale: 1.06,
  }),
  center: {
    clipPath: "inset(0% 0% 0% 0%)",
    scale: 1,
    transition: { duration: 0.6, ease: EASE_IN_OUT },
  },
  exit: {
    scale: 0.92,
    opacity: 0.5,
    transition: { duration: 0.6, ease: EASE_IN_OUT },
  },
};

const reducedCardVariants: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1, transition: { duration: 0.25 } },
  exit: { opacity: 0, transition: { duration: 0.25 } },
};

export function StoryPlayer({ cards, isDemo, active = true, onClose }: StoryPlayerProps) {
  const [position, setPosition] = useState({ index: 0, direction: 1, nonce: 0 });
  const [held, setHeld] = useState(false);
  const [manualPause, setManualPause] = useState(false);
  const hidden = useSyncExternalStore(subscribeVisibility, getHidden, getServerHidden);
  const progress = useMotionValue(0);
  const reduceMotion = useReducedMotion();

  const holdTimer = useRef<number | null>(null);
  const heldRef = useRef(false);
  const player = useRef<HTMLDivElement>(null);

  const { index, direction, nonce } = position;
  const card = cards[index];
  const embedded = Boolean(onClose);
  const paused = !active || held || manualPause || hidden;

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

  if (!card) return null;

  const chromeColor = card.tone === "dark" ? "text-paper" : "text-ink";

  return (
    <MotionConfig reducedMotion="user">
      <div
        ref={player}
        tabIndex={embedded ? -1 : undefined}
        className="absolute inset-0"
      >
        <div
          className={`absolute inset-x-0 top-0 touch-manipulation select-none [-webkit-touch-callout:none] ${embedded ? "bottom-11" : "bottom-0"}`}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={cancelHold}
          onPointerLeave={cancelHold}
          onContextMenu={(event) => event.preventDefault()}
          role="region"
          aria-roledescription="hikâye"
          aria-label="ESOGÜ kampüs hikâyesi"
        >
          <AnimatePresence initial={false} custom={direction}>
            <motion.div
              key={card.id}
              custom={direction}
              variants={reduceMotion ? reducedCardVariants : cardVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="absolute inset-0 will-change-transform"
            >
              {card.render({ restart })}
            </motion.div>
          </AnimatePresence>

          <div
            className={`pointer-events-none absolute inset-x-0 top-0 z-20 px-[3cqw] pt-[calc(var(--story-safe-top,0px)+max(3cqw,env(safe-area-inset-top)))] transition-colors duration-500 ${chromeColor}`}
          >
            <ProgressBars count={cards.length} index={index} progress={progress} />
            <div className="mt-[2.2cqw] flex items-center justify-between gap-[1.5cqw]">
              <div className="flex min-w-0 items-center gap-[1.8cqw]">
                <span className="headline shrink-0 whitespace-nowrap text-[3.8cqw] uppercase">
                  ESOGÜ Wrapped
                </span>
                {isDemo && (
                  <DemoBadge
                    size="stage"
                    compact={embedded}
                    tone={card.tone === "dark" ? "light" : "dark"}
                  />
                )}
              </div>
              {!embedded && (
                <div className="flex shrink-0 items-center gap-[1.5cqw]">
                  {paused && !hidden && (
                    <span className="whitespace-nowrap rounded-full bg-current/15 px-[1.8cqw] py-[0.5cqw] text-[clamp(8.5px,2.5cqw,11px)] font-bold uppercase tracking-wider">
                      Durdu
                    </span>
                  )}
                  <Link
                    href="/"
                    data-story-interactive
                    aria-label="Hikâyeden çık"
                    className="pointer-events-auto grid size-[7.5cqw] max-h-10 max-w-10 shrink-0 place-items-center rounded-full text-[5cqw] leading-none transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
                  >
                    <svg viewBox="0 0 24 24" className="size-[60%]" aria-hidden="true">
                      <path
                        d="M5 5l14 14M19 5L5 19"
                        stroke="currentColor"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                      />
                    </svg>
                  </Link>
                </div>
              )}
            </div>
          </div>

          <p className="sr-only" aria-live="polite">
            {`${index + 1} / ${cards.length}: ${card.label}`}
          </p>
        </div>
        {onClose && (
          <div role="group" aria-label="Hikâye kontrolleri" className="absolute inset-x-0 bottom-0 z-30 flex h-11 justify-center bg-ink text-paper">
            <PlayerControl label="Önceki kart" onClick={prev} disabled={index === 0} path="m15 5-7 7 7 7" />
            <PlayerControl
              label={manualPause ? "Oynatmaya devam et" : "Hikâyeyi duraklat"}
              onClick={togglePause}
              path={manualPause ? "m9 5 10 7-10 7V5Z" : "M9 5v14m6-14v14"}
            />
            <PlayerControl label="Sonraki kart" onClick={next} disabled={index === cards.length - 1} path="m9 5 7 7-7 7" />
            <PlayerControl label="Hikâyeyi kapat" onClick={onClose} path="m6 6 12 12M18 6 6 18" />
          </div>
        )}
      </div>
    </MotionConfig>
  );
}

function PlayerControl({
  label,
  onClick,
  disabled,
  path,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  path: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="grid h-11 flex-1 place-items-center pb-1.5 transition-colors hover:bg-paper/15 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lime disabled:opacity-35"
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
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
            <motion.div
              className="h-full w-full origin-left bg-current"
              style={{ scaleX: progress }}
            />
          )}
        </div>
      ))}
    </div>
  );
}
