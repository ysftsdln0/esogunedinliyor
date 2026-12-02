import type { Transition, Variants } from "motion/react";

/** Akıcı Wrapped eğrisi. */
export const EASE = [0.22, 1, 0.36, 1] as const;

export const TRANSITION_FAST: Transition = { duration: 0.18, ease: EASE };
export const TRANSITION_ENTER: Transition = { duration: 0.42, ease: EASE };

/** Canlı, enerjik Wrapped yay fizikleri. */
export const SPRING_POP: Transition = {
  type: "spring",
  stiffness: 340,
  damping: 22,
  mass: 0.85,
};

export const SPRING_BOUNCE: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 18,
  mass: 0.8,
};

export const SPRING_SNAPPY: Transition = {
  type: "spring",
  stiffness: 460,
  damping: 26,
};

/** Çocuklarını sırayla oynatan kapsayıcı. */
export function stagger(delayChildren = 0.08, staggerChildren = 0.05): Variants {
  return {
    hidden: {},
    show: { transition: { delayChildren, staggerChildren } },
  };
}

export const rise: Variants = {
  hidden: { opacity: 0, y: 18 },
  show: { opacity: 1, y: 0, transition: SPRING_POP },
};

export const slideIn: Variants = {
  hidden: { opacity: 0, x: 24 },
  show: { opacity: 1, x: 0, transition: SPRING_SNAPPY },
};

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.88, y: 10 },
  show: { opacity: 1, scale: 1, y: 0, transition: SPRING_POP },
};

/** Vurucu başlık / hero kart girişi. */
export const slamIn: Variants = {
  hidden: { opacity: 0, scale: 0.82, y: 24, rotate: -2.5 },
  show: { opacity: 1, scale: 1, y: 0, rotate: 0, transition: SPRING_BOUNCE },
};

/** Çıkartma / rozet için neşeli zıplayan giriş. */
export const popBounce: Variants = {
  hidden: { opacity: 0, scale: 0.6, rotate: -10 },
  show: { opacity: 1, scale: 1, rotate: 0, transition: SPRING_BOUNCE },
};

/** Damga gibi oturan rozet (#1, Top % vb.). */
export const stampIn: Variants = {
  hidden: { opacity: 0, scale: 1.55, rotate: -16 },
  show: { opacity: 1, scale: 1, rotate: -4, transition: SPRING_BOUNCE },
};

/** Kapağın arkasından dönerek çıkan plak. */
export const vinylSlide: Variants = {
  hidden: { opacity: 0, x: "-42%", rotate: -90 },
  show: {
    opacity: 1,
    x: "0%",
    rotate: 0,
    transition: { duration: 0.72, delay: 0.22, ease: EASE },
  },
};

/** Maskelenmiş satırın aşağıdan enerjik kayarak gelmesi. */
export const lineUp: Variants = {
  hidden: { y: "110%", rotate: 1.5 },
  show: { y: "0%", rotate: 0, transition: { duration: 0.5, ease: EASE } },
};

export const fade: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.34, ease: EASE } },
};

/** Koleksiyon kartının masaya fırlatılır gibi dönerek oturması (`custom` = son eğim). */
export const dealIn: Variants = {
  hidden: (tilt: number = 0) => ({ opacity: 0, y: 46, rotate: tilt - 9, scale: 0.9 }),
  show: (tilt: number = 0) => ({
    opacity: 1,
    y: 0,
    rotate: tilt,
    scale: 1,
    transition: SPRING_POP,
  }),
};

/** Kademeli listede satırın soldan kayarak yerine oturması. */
export const stepIn: Variants = {
  hidden: { opacity: 0, x: -28 },
  show: { opacity: 1, x: 0, transition: SPRING_SNAPPY },
};
