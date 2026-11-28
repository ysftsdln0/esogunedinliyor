"use client";

import { useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { StoryStage } from "@/components/story/StoryExperience";
import { SITE } from "@/config/site";
import "./story-phone-preview.css";

export function StoryPhonePreview() {
  const scene = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const redraw = useRef<(() => void) | null>(null);
  const enteredViewport = useInView(scene, { once: true, amount: 0.05 });
  const inView = useInView(screen, { amount: 0.25 });
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const surface = canvas.current;
    const chassis = frame.current;
    const container = scene.current;
    if (!enteredViewport || !surface || !chassis || !container) return;

    let cancelled = false;
    let dispose: (() => void) | undefined;
    void import("./render-phone-model").then(({ mountPhoneModel }) => {
      if (cancelled) return;
      const model = mountPhoneModel(surface, chassis, container);
      if (model) {
        redraw.current = model.update;
        dispose = model.dispose;
      }
    }).catch(() => {
      // Loading or GPU initialization can fail. The CSS frame is already visible.
    });

    return () => {
      cancelled = true;
      redraw.current = null;
      dispose?.();
    };
  }, [enteredViewport]);

  useEffect(() => {
    redraw.current?.();
  }, [started]);

  function setPlaying(playing: boolean) {
    screen.current?.focus({ preventScroll: true });
    setStarted(playing);
  }

  return (
    <section
      id="kampus-hikayesi"
      aria-labelledby="story-preview-title"
      className="story-phone-section border-b border-ink/10 bg-paper text-ink"
    >
      <div className="story-phone-layout">
        <div>
          <h2
            id="story-preview-title"
            className="headline text-[clamp(2rem,6.5vw,6.5rem)] leading-[1]! uppercase"
          >
            Kampüsün <br className="hidden md:block" />hikâyesi
          </h2>
          <p className="mt-4 hidden max-w-xs text-base font-normal text-ink/75 md:block">
            ESOGÜ’nün müzik yılını telefonun ekranından izle
          </p>
        </div>

        <div ref={scene} className="story-phone-scene">
          <canvas ref={canvas} className="story-phone-model" aria-hidden="true" />
          <div
            ref={frame}
            role="group"
            aria-label="Hikâye telefonu"
            className="story-phone-frame"
            data-playing={started}
          >
            <div
              ref={screen}
              tabIndex={-1}
              className="story-phone-screen"
            >
              <div className="story-phone-island" aria-hidden="true" />
              {started ? (
                <StoryStage active={inView} onClose={() => setPlaying(false)} />
              ) : (
                <div className="story-phone-idle flex h-full flex-col items-center justify-center gap-[6cqw] bg-blue px-[7cqw] text-center text-paper">
                  <span className="text-[clamp(11px,4cqw,14px)] font-medium text-paper/80">
                    {SITE.name} {SITE.year}
                  </span>
                  <p className="headline text-[clamp(1.75rem,14cqw,3.5rem)] leading-none! uppercase">
                    ESOGÜ<br />ne dinliyor?
                  </p>
                  <span
                    aria-hidden="true"
                    className="story-phone-cta inline-flex min-h-11 items-center gap-2 rounded-[2.6cqw] bg-lime px-[5.5cqw] py-2 text-[clamp(12px,4.4cqw,16px)] font-medium text-ink"
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 16 16"
                      fill="currentColor"
                      aria-hidden="true"
                      className="story-phone-cta-icon shrink-0"
                    >
                      <path d="M4 2.5v11L13 8z" />
                    </svg>
                    Hikâyeyi oynat
                  </span>
                </div>
              )}
              <div className="story-phone-home-bar" aria-hidden="true" />
            </div>
            {!started && (
              <button
                type="button"
                onClick={() => setPlaying(true)}
                aria-label="Hikâyeyi oynat"
                className="story-phone-play-hit"
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
