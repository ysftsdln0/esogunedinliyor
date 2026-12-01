"use client";

import { animate, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, type CSSProperties } from "react";
import { EASE } from "@/components/story/motion";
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
};

/** Sıfırdan hedef sayıya sayan rakam. Görünür olunca başlar; azaltılmış harekette direkt sonucu gösterir. */
export function CountUp({
  value,
  duration = 1.6,
  delay = 0.2,
  format = formatNumber,
  className,
  style,
}: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.1 });
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (reduceMotion) {
      node.textContent = format(value);
      return;
    }
    if (!inView) return;
    const controls = animate(0, value, {
      duration,
      delay,
      ease: EASE,
      onUpdate: (latest) => {
        node.textContent = format(Math.round(latest));
      },
    });
    return () => controls.stop();
  }, [value, duration, delay, format, reduceMotion, inView]);

  return (
    <span
      className={`tabular-nums ${className ?? ""}`}
      style={style}
      aria-label={format(value)}
    >
      <span ref={ref} aria-hidden="true">
        {format(reduceMotion ? value : 0)}
      </span>
    </span>
  );
}
