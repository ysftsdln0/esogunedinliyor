"use client";

import { motion } from "motion/react";
import type { CSSProperties, ReactNode } from "react";
import { lineUp } from "@/components/story/motion";

type MaskLineProps = {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
};

/**
 * Bir başlık satırını maskeyle aşağıdan çıkarır. Dar satır aralığında
 * Türkçe büyük harf noktaları (İ, Ü, Ö) kırpılmasın diye maske em cinsinden
 * pay bırakır.
 */
export function MaskLine({ children, className = "", style }: MaskLineProps) {
  return (
    <span
      className={`-mb-[0.04em] -mt-[0.14em] block shrink-0 overflow-hidden pb-[0.06em] pt-[0.2em] leading-[0.98]! ${className}`}
      style={style}
    >
      <motion.span className="block" variants={lineUp}>
        {children}
      </motion.span>
    </span>
  );
}

export function Eyebrow({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <motion.p
      variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }}
      className={`text-[3.6cqw] font-bold uppercase tracking-[0.16em] ${className}`}
    >
      {children}
    </motion.p>
  );
}

/** Tüm kartların ortak tam ekran zemini. */
export function CardShell({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`absolute inset-0 isolate overflow-hidden px-[6cqw] pb-[calc(6.5cqw+var(--story-safe-bottom,0px))] pt-[calc(18.5cqw+var(--story-safe-top,0px))] ${className}`}
    >
      {children}
    </div>
  );
}
