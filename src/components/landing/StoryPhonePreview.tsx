"use client";

import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { EqualizerBars } from "@/components/story/StoryDecor";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { SITE } from "@/config/site";
import "./story-phone-preview.css";

const loadStoryStage = () =>
  import("@/components/story/StoryStage").then((mod) => ({
    default: mod.StoryStage,
  }));

const loadStoryAttract = () =>
  import("@/components/story/StoryAttract").then((mod) => ({
    default: mod.StoryAttract,
  }));

const LazyStoryStage = lazy(loadStoryStage);
const LazyStoryAttract = lazy(loadStoryAttract);

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

/**
 * Sayfa `load` olayından sonra ilk boş anda `true` olur. Ağır parçalar (three.js,
 * hikâye kartları) ilk boyamayla ve LCP metniyle bant genişliği yarışmasın diye
 * buna bağlanır.
 */
function useIdleAfterLoad(): boolean {
  const [idle, setIdle] = useState(false);

  useEffect(() => {
    const win = window as IdleWindow;
    let idleId: number | undefined;
    let timeoutId: number | undefined;
    const markIdle = () => setIdle(true);
    const schedule = () => {
      if (win.requestIdleCallback) idleId = win.requestIdleCallback(markIdle, { timeout: 2000 });
      else timeoutId = window.setTimeout(markIdle, 200);
    };

    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });

    return () => {
      window.removeEventListener("load", schedule);
      if (idleId !== undefined) win.cancelIdleCallback?.(idleId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, []);

  return idle;
}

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

type HeroStoryContextValue = {
  /** Gerçek hikâye telefonda oynuyor mu? */
  started: boolean;
  /** Her başlatmada artar; hikâyeyi baştan kurmak için anahtar. */
  run: number;
  start: () => void;
  stop: () => void;
  phone: RefObject<HTMLDivElement | null>;
};

const HeroStoryContext = createContext<HeroStoryContextValue | null>(null);

function useHeroStory(): HeroStoryContextValue {
  const value = useContext(HeroStoryContext);
  if (!value) throw new Error("HeroStoryProvider eksik.");
  return value;
}

/** Hero metnindeki düğme ile telefonun aynı hikâye durumunu paylaşmasını sağlar. */
export function HeroStoryProvider({ children }: { children: ReactNode }) {
  const phone = useRef<HTMLDivElement>(null);
  const [state, setState] = useState({ started: false, run: 0 });

  const start = useCallback(() => {
    setState((current) => ({ started: true, run: current.run + 1 }));
  }, []);
  const stop = useCallback(() => {
    setState((current) => ({ ...current, started: false }));
  }, []);

  const value = useMemo(
    () => ({ ...state, start, stop, phone }),
    [state, start, stop],
  );

  return <HeroStoryContext.Provider value={value}>{children}</HeroStoryContext.Provider>;
}

function warmStoryStage() {
  void loadStoryStage().catch(() => {
    // Tıklamada dynamic import yeniden dener.
  });
}

/** "Hikâyeyi gör": hikâyeyi telefonun içinde baştan başlatır. */
export function StartStoryButton({ className = "" }: { className?: string }) {
  const { start, phone } = useHeroStory();

  function onClick() {
    start();
    const node = phone.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      node.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
    }
  }

  return (
    <button
      type="button"
      onClick={onClick}
      onPointerEnter={warmStoryStage}
      onFocus={warmStoryStage}
      className={className}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className="shrink-0">
        <path d="M4 2.5v11L13 8z" />
      </svg>
      Hikâyeyi gör
    </button>
  );
}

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

/**
 * Hafif poster: JS ve görsel dosyası olmadan ilk boyamada görünen ekran.
 * Vitrin kartları yüklenince üstüne biner.
 */
function StoryPhonePoster() {
  return (
    <div className="story-phone-idle grain absolute inset-0 isolate flex flex-col items-center overflow-hidden bg-night px-[7cqw] text-center text-salmon">
      <Iridescence
        variant="wave"
        className="absolute -left-[30cqw] -top-[30cqw] -z-10 h-[120cqw] w-[160cqw]"
      />
      <span className="mt-[58cqw] text-[clamp(10px,3.6cqw,13px)] font-medium text-cream/85">
        {SITE.name} {SITE.year}
      </span>
      <p className="headline-x mt-[3cqw] text-[9.5cqw] leading-[1.02]!">
        Kampüsün<br />
        hikâyesi
      </p>
    </div>
  );
}

/**
 * Hero'daki telefon. Önce CSS poster çizilir; sayfa yüklenip boşta kalınca
 * three.js gövdesi ve sessiz vitrin modu gelir. Telefona ya da "Hikâyeyi gör"e
 * dokununca gerçek hikâye telefonun içinde baştan başlar.
 */
export function StoryPhonePreview() {
  const { started, run, start, stop, phone } = useHeroStory();
  const scene = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const redraw = useRef<(() => void) | null>(null);
  const idle = useIdleAfterLoad();
  const nearViewport = useElementInView(scene, { once: true, threshold: 0 });
  const inView = useElementInView(screen, { threshold: 0.25 });
  const ready = idle && nearViewport;

  useEffect(() => {
    const surface = canvas.current;
    const chassis = frame.current;
    const container = scene.current;
    if (!ready || !surface || !chassis || !container) return;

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
      // Yükleme ya da GPU başlatma başarısız olabilir; CSS gövde zaten görünür.
    });

    return () => {
      cancelled = true;
      redraw.current = null;
      dispose?.();
    };
  }, [ready]);

  // Hikâye oynatıcısını boş zamanda önceden indir.
  useEffect(() => {
    if (ready) warmStoryStage();
  }, [ready]);

  // Eğik duruştan düze geçişte 3B gövde CSS dönüşümünü kare kare izler.
  useEffect(() => {
    const chassis = frame.current;
    if (!chassis) return;
    let loop = 0;
    const follow = () => {
      redraw.current?.();
      loop = requestAnimationFrame(follow);
    };
    const begin = (event: TransitionEvent) => {
      if (event.target !== chassis || event.propertyName !== "transform") return;
      cancelAnimationFrame(loop);
      loop = requestAnimationFrame(follow);
    };
    const end = (event: TransitionEvent) => {
      if (event.target !== chassis || event.propertyName !== "transform") return;
      cancelAnimationFrame(loop);
      loop = 0;
      redraw.current?.();
    };
    chassis.addEventListener("transitionrun", begin);
    chassis.addEventListener("transitionend", end);
    chassis.addEventListener("transitioncancel", end);
    return () => {
      cancelAnimationFrame(loop);
      chassis.removeEventListener("transitionrun", begin);
      chassis.removeEventListener("transitionend", end);
      chassis.removeEventListener("transitioncancel", end);
    };
  }, []);

  useEffect(() => {
    redraw.current?.();
    // Başlat/kapat sonrası odak, kaldırılan düğmeyle birlikte kaybolmasın.
    if (run > 0) screen.current?.focus({ preventScroll: true });
  }, [started, run]);

  return (
    <div ref={phone} className="story-phone-scene-wrap">
      <div ref={scene} className="story-phone-scene">
        <canvas ref={canvas} className="story-phone-model" aria-hidden="true" />
        <div
          ref={frame}
          role="group"
          aria-label="Hikâye telefonu"
          className="story-phone-frame"
          data-playing={started}
        >
          <div ref={screen} tabIndex={-1} className="story-phone-screen">
            <div className="story-phone-island" aria-hidden="true" />
            {started ? (
              <Suspense fallback={<StoryPhoneLoading />}>
                <LazyStoryStage key={run} active={inView} onClose={stop} />
              </Suspense>
            ) : (
              <>
                <StoryPhonePoster />
                {ready && (
                  <Suspense fallback={null}>
                    <LazyStoryAttract playing={inView} />
                  </Suspense>
                )}
                <span aria-hidden="true" className="story-phone-cta">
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
                  Dokun, başlat
                </span>
              </>
            )}
            <div className="story-phone-home-bar" aria-hidden="true" />
          </div>
          {!started && (
            <button
              type="button"
              onClick={start}
              onPointerEnter={warmStoryStage}
              onFocus={warmStoryStage}
              aria-label="Hikâyeyi oynat"
              className="story-phone-play-hit"
            />
          )}
        </div>
      </div>
    </div>
  );
}
