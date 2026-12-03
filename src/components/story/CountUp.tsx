"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { formatNumber } from "@/lib/format";

type CountUpProps = {
  value: number;
  /** Saniye. */
  duration?: number;
  /** Saniye. */
  delay?: number;
  format?: (value: number) => string;
  className?: string;
  style?: CSSProperties;
  /**
   * Bileşen takıldığında zaten ekrandaysa (ör. sayfa ortasında yenileme) sayım
   * oynamaz; sunucunun yazdığı son değer kalır. Sayfa içi paneller için: değer
   * görünürken sıfıra düşüp yeniden saymaz.
   */
  skipIfVisibleOnMount?: boolean;
};

/** Akıcı Wrapped eğrisine (0.22, 1, 0.36, 1) yakın easeOutExpo eğrisi. */
function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

/** Sıfırdan hedef sayıya sayan rakam. Görünür olunca başlar; azaltılmış harekette direkt sonucu gösterir. */
export function CountUp({
  value,
  duration = 1.6,
  delay = 0.2,
  format = formatNumber,
  className,
  style,
  skipIfVisibleOnMount = false,
}: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      node.textContent = format(value);
      return;
    }

    if (skipIfVisibleOnMount) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) {
        node.textContent = format(value);
        return;
      }
    }

    let frame = 0;
    let timer = 0;
    let started = false;

    const start = () => {
      if (started) return;
      started = true;
      node.textContent = format(0);
      const durationMs = Math.max(1, duration * 1000);
      const run = () => {
        const startedAt = performance.now();
        const tick = (now: number) => {
          const progress = Math.min(1, (now - startedAt) / durationMs);
          node.textContent = format(Math.round(value * easeOutQuint(progress)));
          if (progress < 1) {
            frame = requestAnimationFrame(tick);
          }
        };
        frame = requestAnimationFrame(tick);
      };

      if (delay > 0) {
        timer = window.setTimeout(run, delay * 1000);
      } else {
        run();
      }
    };

    if (typeof IntersectionObserver === "undefined") {
      start();
      return () => {
        window.clearTimeout(timer);
        cancelAnimationFrame(frame);
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          start();
        }
      },
      { threshold: 0.1 },
    );
    observer.observe(node);

    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [value, duration, delay, format, skipIfVisibleOnMount]);

  return (
    <span
      className={`tabular-nums ${className ?? ""}`}
      style={style}
      aria-label={format(value)}
    >
      <span ref={ref} aria-hidden="true">
        {format(value)}
      </span>
    </span>
  );
}
