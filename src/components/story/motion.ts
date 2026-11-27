import type { Transition, Variants } from "motion/react";

export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;
export const EASE_IN_OUT = [0.76, 0, 0.24, 1] as const;

const spring: Transition = { type: "spring", stiffness: 260, damping: 24 };

/** Çocuklarını sırayla oynatan kapsayıcı. */
export function stagger(delayChildren = 0.15, staggerChildren = 0.08): Variants {
  return {
    hidden: {},
    show: { transition: { delayChildren, staggerChildren } },
  };
}

export const rise: Variants = {
  hidden: { opacity: 0, y: 48 },
  show: { opacity: 1, y: 0, transition: spring },
};

export const slideIn: Variants = {
  hidden: { opacity: 0, x: 72 },
  show: { opacity: 1, x: 0, transition: spring },
};

export const pop: Variants = {
  hidden: { opacity: 0, scale: 0.2, rotate: -14 },
  show: {
    opacity: 1,
    scale: 1,
    rotate: 0,
    transition: { type: "spring", stiffness: 340, damping: 18 },
  },
};

/** Maskelenmiş satırın aşağıdan kayarak gelmesi. */
export const lineUp: Variants = {
  hidden: { y: "110%" },
  show: { y: "0%", transition: { duration: 0.75, ease: EASE_OUT_EXPO } },
};

export const fade: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.5 } },
};
