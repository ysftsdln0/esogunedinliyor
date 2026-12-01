"use client";

import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from "react";
import {
  EqualizerBars,
  SoundRings,
  Sparkle,
  Starburst,
  WaveRibbon,
} from "@/components/story/StoryDecor";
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
      className="absolute inset-0 flex flex-col items-center justify-center gap-[5cqw] bg-ink px-[7cqw] text-center text-paper"
    >
      <EqualizerBars
        count={5}
        colors={["#c6f432", "#ff4fb6", "#3d2bff", "#ff7a1a", "#c6f432"]}
        className="h-[14cqw] gap-[2cqw]!"
        barClassName="w-[3.2cqw] rounded-[1cqw]"
      />
      <p className="headline text-[11cqw] uppercase text-lime">Hazırlanıyor</p>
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
      className="story-phone-section relative isolate overflow-hidden border-t-2 border-ink bg-paper text-ink"
    >
      {/* Telefon bölümünün etrafındaki canlı Wrapped kenar grafikleri */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <Starburst
          points={14}
          innerRatio={0.62}
          color="#c6f432"
          className="absolute -left-24 -top-24 size-64 opacity-80 sm:size-80"
        />
        <Starburst
          points={10}
          innerRatio={0.5}
          color="#ff7a1a"
          reverse
          className="absolute -bottom-20 -right-20 size-56 opacity-75 sm:size-72"
        />
        <WaveRibbon
          color="#ff4fb6"
          className="absolute bottom-12 left-6 hidden h-7 w-48 rotate-3 opacity-85 md:block"
        />
        <Sparkle
          color="#3d2bff"
          delay="120ms"
          className="absolute left-[44%] top-14 hidden size-8 md:block"
        />
        <Sparkle
          color="#ff4fb6"
          delay="550ms"
          className="absolute right-[10%] top-16 size-6"
        />
        <Sparkle
          color="#0b0b0b"
          delay="820ms"
          className="absolute bottom-16 left-[42%] hidden size-5 md:block"
        />
      </div>

      <div className="story-phone-layout">
        <div className="scroll-reveal-left relative z-10 flex flex-col items-center text-center md:items-start md:text-left">
          <span className="mb-4 inline-flex items-center gap-2 rounded-full border-2 border-ink bg-lime px-3.5 py-1 text-xs font-bold uppercase tracking-wide text-ink shadow-[3px_3px_0_#0b0b0b]">
            <EqualizerBars
              count={4}
              colors={["#3d2bff", "#ff4fb6", "#ff7a1a", "#0b0b0b"]}
              className="h-3"
              barClassName="w-[2.5px] rounded-full"
            />
            Etkileşimli önizleme
          </span>

          <h2
            id="story-preview-title"
            className="headline text-[clamp(2.4rem,6.5vw,6.5rem)] leading-[0.98]! uppercase"
          >
            Kampüsün <br className="hidden md:block" />
            <span className="text-blue">hikâyesi</span>
          </h2>
          <p className="mt-4 hidden max-w-xs text-base font-medium leading-relaxed text-ink/80 md:block">
            ESOGÜ’nün müzik yılını telefonun ekranından izle — dokun, basılı tut, kartlar arasında atla.
          </p>

          <div className="mt-6 hidden flex-wrap gap-2 md:flex" aria-hidden="true">
            <span className="rounded-lg border-2 border-ink bg-pink px-3 py-1.5 text-xs font-bold uppercase text-ink shadow-[2px_2px_0_#0b0b0b]">
              8 renkli kart
            </span>
            <span className="rounded-lg border-2 border-ink bg-orange px-3 py-1.5 text-xs font-bold uppercase text-ink shadow-[2px_2px_0_#0b0b0b]">
              Paylaşım posteri
            </span>
          </div>
        </div>

        <div ref={scene} className="story-phone-scene">
          {/* Telefonun hemen arkasından yayılan canlı ses halkaları */}
          <div className="pointer-events-none absolute left-1/2 top-1/2 -z-10 size-[min(92vw,460px)] -translate-x-1/2 -translate-y-1/2 opacity-30">
            <SoundRings color="#3d2bff" className="size-full" />
          </div>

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
                <div className="story-phone-idle relative isolate flex h-full flex-col items-center justify-center gap-[5.5cqw] overflow-hidden bg-blue px-[7cqw] text-center text-paper">
                  {/* Ekran içi hareketli Wrapped açılış grafikleri */}
                  <Starburst
                    points={12}
                    innerRatio={0.55}
                    color="#ff4fb6"
                    className="absolute -right-[18cqw] -top-[10cqw] -z-10 size-[52cqw] opacity-85"
                  />
                  <Starburst
                    points={10}
                    innerRatio={0.5}
                    color="#ff7a1a"
                    reverse
                    className="absolute -bottom-[14cqw] -left-[16cqw] -z-10 size-[44cqw] opacity-90"
                  />
                  <Sparkle
                    color="#c6f432"
                    delay="0ms"
                    className="absolute left-[12cqw] top-[24cqw] size-[7cqw]"
                  />
                  <Sparkle
                    color="#f4f1ea"
                    delay="450ms"
                    className="absolute bottom-[22cqw] right-[12cqw] size-[6cqw]"
                  />

                  <EqualizerBars
                    count={5}
                    colors={["#c6f432", "#ff4fb6", "#ff7a1a", "#f4f1ea", "#c6f432"]}
                    className="h-[11cqw] gap-[1.8cqw]!"
                    barClassName="w-[2.4cqw] rounded-full"
                  />

                  <span className="rounded-full border border-paper/30 bg-ink/40 px-[3.5cqw] py-[1.2cqw] text-[clamp(10px,3.6cqw,13px)] font-semibold text-lime">
                    {SITE.name} {SITE.year}
                  </span>

                  <p className="headline text-[clamp(1.75rem,14.5cqw,3.6rem)] leading-[0.94]! uppercase drop-shadow-[0_3px_0_rgba(11,11,11,0.45)]">
                    ESOGÜ<br />
                    <span className="text-lime">ne dinliyor?</span>
                  </p>

                  <span
                    aria-hidden="true"
                    className="story-phone-cta inline-flex min-h-11 animate-cta-pulse items-center gap-2 rounded-[3cqw] border-2 border-ink bg-lime px-[5.8cqw] py-2.5 text-[clamp(12px,4.4cqw,16px)] font-bold text-ink shadow-[4px_4px_0_#0b0b0b]"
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
