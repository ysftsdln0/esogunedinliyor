"use client";

import * as m from "motion/react-m";
import type { CSSProperties, ReactNode } from "react";
import { lineUp, rise } from "@/components/story/motion";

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
      <m.span className="block" variants={lineUp}>
        {children}
      </m.span>
    </span>
  );
}

/** Cümle düzeninde, normal aralıklı sakin bölüm etiketi. */
export function CardLead({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <m.p
      variants={rise}
      className={`text-[3.8cqw] font-medium leading-tight ${className}`}
    >
      {children}
    </m.p>
  );
}

/** Wrapped 2026 tarzı ortalanmış geniş başlık ("Top şarkılar" gibi). */
export function WrappedHeading({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className="block shrink-0 overflow-hidden pb-[0.08em] pt-[0.18em] -mb-[0.06em] -mt-[0.16em]">
      <m.span variants={lineUp} className={`headline-x block text-center leading-[1.02]! ${className}`}>
        {children}
      </m.span>
    </span>
  );
}

/** Tüm kartların ortak tam ekran zemini (grenli). */
export function CardShell({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`grain absolute inset-0 isolate overflow-hidden px-[6cqw] pb-[calc(5.5cqw+var(--story-safe-bottom,0px))] pt-[calc(15.5cqw+var(--story-safe-top,0px))] ${className}`}
    >
      {children}
    </div>
  );
}
