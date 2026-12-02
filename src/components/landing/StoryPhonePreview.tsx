"use client";

import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from "react";
import { EqualizerBars } from "@/components/story/StoryDecor";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { SITE } from "@/config/site";
import "./story-phone-preview.css";

const loadStoryStage = () =>
  import("@/components/story/StoryStage").then((mod) => ({
    default: mod.StoryStage,
  }));

function StoryPhoneLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="absolute inset-0 flex flex-col items-center justify-center gap-[5cqw] bg-night px-[7cqw] text-center text-salmon"
    >
      <EqualizerBars
        count={5}
        colors={["#ff7a52", "#35ec86", "#2fcaf5", "#5c6cff", "#f5a69a"]}
        className="h-[14cqw] gap-[2cqw]!"
        barClassName="w-[3.2cqw] rounded-[1cqw]"
      />
      <p className="headline-x text-[8cqw]">Hazırlanıyor</p>
    </div>
  );
}

const LazyStoryStage = lazy(loadStoryStage);

function useElementInView(
  ref: RefObject<Element | null>,
  { once = false, threshold = 0 }: { once?: boolean; threshold?: number },
): boolean {
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (visible) {
          setInView(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setInView(false);
        }
      },
      { threshold },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, once, threshold]);

  return inView;
}

export function StoryPhonePreview() {
  const scene = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const redraw = useRef<(() => void) | null>(null);
  const enteredViewport = useElementInView(scene, { once: true, threshold: 0.05 });
  const inView = useElementInView(screen, { threshold: 0.25 });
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

  // Telefon bölümü ekrana yaklaşınca hikâye oynatıcısını boş zamanda önceden indir.
  useEffect(() => {
    if (!enteredViewport) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const prefetch = () => {
      void loadStoryStage().catch(() => {
        // Etkileşim anında dynamic import tekrar dener.
      });
    };
    if (win.requestIdleCallback) {
      const id = win.requestIdleCallback(prefetch, { timeout: 500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(prefetch, 150);
    return () => window.clearTimeout(id);
  }, [enteredViewport]);

  useEffect(() => {
    redraw.current?.();
  }, [started]);

  function setPlaying(playing: boolean) {
    screen.current?.focus({ preventScroll: true });
    setStarted(playing);
  }

  function warmStoryStage() {
    void loadStoryStage().catch(() => {
      // Tıklamada dynamic import yükler.
    });
  }

  return (
    <section
      id="kampus-hikayesi"
      aria-labelledby="story-preview-title"
      className="story-phone-section grain relative isolate overflow-hidden bg-[radial-gradient(110%_70%_at_70%_100%,#3b3492_0%,#27225c_50%,#16133a_100%)] text-lilac"
    >
      <div className="story-phone-layout">
        <div className="scroll-reveal-left relative z-10 flex flex-col items-center text-center md:items-start md:text-left">
          <p className="mb-3 text-base font-normal">Etkileşimli önizleme</p>

          <h2
            id="story-preview-title"
            className="headline-x text-[clamp(2.2rem,5.6vw,4.8rem)] leading-[1.02]!"
          >
            Kampüsün <br className="hidden md:block" />
            hikâyesi
          </h2>
          <p className="mt-4 hidden max-w-xs text-base font-normal leading-relaxed text-lilac/85 md:block">
            ESOGÜ’nün müzik yılını telefonun ekranından izle: dokun, basılı tut, kartlar arasında atla.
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
                <Suspense fallback={<StoryPhoneLoading />}>
                  <LazyStoryStage active={inView} onClose={() => setPlaying(false)} />
                </Suspense>
              ) : (
                <div className="story-phone-idle grain relative isolate flex h-full flex-col items-center justify-end gap-[6cqw] overflow-hidden bg-night px-[7cqw] text-center text-salmon">
                  <Iridescence
                    variant="wave"
                    className="absolute -left-[30cqw] -top-[30cqw] -z-10 h-[120cqw] w-[160cqw]"
                  />

                  <span className="text-[clamp(10px,3.6cqw,13px)] font-medium text-salmon/85">
                    {SITE.name} {SITE.year}
                  </span>

                  <p className="headline-x text-[clamp(1.4rem,10cqw,2.6rem)] leading-[1.02]!">
                    ESOGÜ<br />
                    ne dinliyor?
                  </p>

                  <span
                    aria-hidden="true"
                    className="story-phone-cta mb-[8cqw] inline-flex min-h-11 items-center gap-2 rounded-full bg-salmon px-[6.5cqw] py-2.5 text-[clamp(12px,4.4cqw,16px)] font-semibold text-night"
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
                onPointerEnter={warmStoryStage}
                onFocus={warmStoryStage}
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
