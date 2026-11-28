import type { Transition, Variants } from "motion/react";

/** Tüm geçişlerde tek eğri. */
export const EASE = [0.22, 1, 0.36, 1] as const;

export const TRANSITION_FAST: Transition = { duration: 0.18, ease: EASE };
export const TRANSITION_ENTER: Transition = { duration: 0.42, ease: EASE };

/** Çocuklarını sırayla oynatan kapsayıcı. */
export function stagger(delayChildren = 0.08, staggerChildren = 0.045): Variants {
  return {
    hidden: {},
    show: { transition: { delayChildren, staggerChildren } },
  };
}

export const rise: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: TRANSITION_ENTER },
};

export const slideIn: Variants = {
  hidden: { opacity: 0, x: 16 },
  show: { opacity: 1, x: 0, transition: { duration: 0.36, ease: EASE } },
};

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.95 },
  show: { opacity: 1, scale: 1, transition: { duration: 0.44, ease: EASE } },
};

/** Maskelenmiş satırın aşağıdan kayarak gelmesi. */
export const lineUp: Variants = {
  hidden: { y: "105%" },
  show: { y: "0%", transition: { duration: 0.48, ease: EASE } },
};

export const fade: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.36, ease: EASE } },
};
