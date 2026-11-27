"use client";

import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { formatNumber } from "@/lib/format";
import { EASE_OUT_EXPO } from "@/components/story/motion";

type CountUpProps = {
  value: number;
  /** Saniye. */
  duration?: number;
  /** Saniye. */
  delay?: number;
  format?: (value: number) => string;
  className?: string;
};

/** Sıfırdan hedef sayıya sayan rakam. Azaltılmış hareket tercihinde direkt sonucu gösterir. */
export function CountUp({
  value,
  duration = 1.6,
  delay = 0.2,
  format = formatNumber,
  className,
}: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (reduceMotion) {
      node.textContent = format(value);
      return;
    }
    const controls = animate(0, value, {
      duration,
      delay,
      ease: EASE_OUT_EXPO,
      onUpdate: (latest) => {
        node.textContent = format(Math.round(latest));
      },
    });
    return () => controls.stop();
  }, [value, duration, delay, format, reduceMotion]);

  return (
    <span className={`tabular-nums ${className ?? ""}`} aria-label={format(value)}>
      <span ref={ref} aria-hidden="true">
        {format(reduceMotion ? value : 0)}
      </span>
    </span>
  );
}
