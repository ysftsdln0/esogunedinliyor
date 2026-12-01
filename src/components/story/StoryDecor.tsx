"use client";

import { motion, useReducedMotion } from "motion/react";
import { SPRING_BOUNCE } from "@/components/story/motion";

/** Çok uçlu keskin vektör yıldız patlaması (Spotify Wrapped poster motifi). */
export function Starburst({
  points = 12,
  innerRatio = 0.56,
  color = "currentColor",
  holeColor,
  reverse = false,
  className = "",
}: {
  points?: number;
  innerRatio?: number;
  color?: string;
  holeColor?: string;
  reverse?: boolean;
  className?: string;
}) {
  const coords: string[] = [];
  const total = points * 2;
  for (let i = 0; i < total; i += 1) {
    const angle = (i * Math.PI) / points - Math.PI / 2;
    const r = i % 2 === 0 ? 48 : 48 * innerRatio;
    const x = (50 + r * Math.cos(angle)).toFixed(2);
    const y = (50 + r * Math.sin(angle)).toFixed(2);
    coords.push(`${x},${y}`);
  }

  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      className={`pointer-events-none select-none ${reverse ? "animate-spin-reverse" : "animate-spin-slow"} ${className}`}
    >
      <polygon points={coords.join(" ")} fill={color} />
      {holeColor && <circle cx="50" cy="50" r="14" fill={holeColor} />}
    </svg>
  );
}

/** 4 uçlu keskin geometrik parıltı. */
export function Sparkle({
  color = "currentColor",
  delay = "0ms",
  className = "",
}: {
  color?: string;
  delay?: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      style={{ animationDelay: delay }}
      className={`pointer-events-none select-none animate-twinkle ${className}`}
    >
      <path
        d="M16 1 C17.5 11.5 20.5 14.5 31 16 C20.5 17.5 17.5 20.5 16 31 C14.5 20.5 11.5 17.5 1 16 C11.5 14.5 14.5 11.5 16 1 Z"
        fill={color}
      />
    </svg>
  );
}

const DEFAULT_EQ_DELAYS = ["0ms", "150ms", "70ms", "230ms", "110ms"] as const;

/** Ritimli dans eden ekolayzır çubukları. */
export function EqualizerBars({
  count = 4,
  colors,
  paused = false,
  className = "",
  barClassName = "w-[3px] rounded-full",
}: {
  count?: number;
  colors?: readonly string[];
  paused?: boolean;
  className?: string;
  barClassName?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-end gap-[2.5px] ${className}`}
    >
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          style={{
            animationDelay: DEFAULT_EQ_DELAYS[i % DEFAULT_EQ_DELAYS.length],
            animationPlayState: paused ? "paused" : "running",
            backgroundColor: colors ? colors[i % colors.length] : "currentColor",
          }}
          className={`h-full origin-bottom animate-eq ${barClassName}`}
        />
      ))}
    </span>
  );
}

/** Dışa yayılan eş merkezli ses dalgası halkaları. */
export function SoundRings({
  color = "currentColor",
  className = "",
}: {
  color?: string;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none relative select-none ${className}`}
    >
      {[0, 1, 2].map((ring) => (
        <span
          key={ring}
          style={{
            borderColor: color,
            animationDelay: `${ring * 1.1}s`,
          }}
          className="absolute inset-0 rounded-full border-2 animate-pulse-ring"
        />
      ))}
    </div>
  );
}

/** Kapak arkasından çıkıp dönen vinil plak. */
export function VinylDisc({
  labelColor = "#ff4fb6",
  accentColor = "#c6f432",
  className = "",
}: {
  labelColor?: string;
  accentColor?: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      aria-hidden="true"
      className={`pointer-events-none select-none animate-spin-vinyl ${className}`}
    >
      <circle cx="50" cy="50" r="49" fill="#0b0b0b" />
      <circle cx="50" cy="50" r="43" fill="none" stroke="#f4f1ea" strokeOpacity="0.16" strokeWidth="1" />
      <circle cx="50" cy="50" r="36" fill="none" stroke="#f4f1ea" strokeOpacity="0.12" strokeWidth="1" />
      <circle cx="50" cy="50" r="29" fill="none" stroke="#f4f1ea" strokeOpacity="0.18" strokeWidth="1" />
      {/* Plak parıltı yayı */}
      <path
        d="M50 8 A42 42 0 0 1 86 29"
        fill="none"
        stroke={accentColor}
        strokeOpacity="0.45"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M50 92 A42 42 0 0 1 14 71"
        fill="none"
        stroke={accentColor}
        strokeOpacity="0.3"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="50" cy="50" r="19" fill={labelColor} />
      <circle cx="50" cy="50" r="13" fill="none" stroke="#0b0b0b" strokeOpacity="0.28" strokeWidth="1.5" />
      <circle cx="50" cy="50" r="4.5" fill="#0b0b0b" />
    </svg>
  );
}

/** Kayan dalgalı grafik şerit (Wrapped kenar motifi). */
export function WaveRibbon({
  color = "currentColor",
  className = "",
}: {
  color?: string;
  className?: string;
}) {
  const path =
    "M0 14 Q15 2 30 14 T60 14 T90 14 T120 14 T150 14 T180 14 T210 14 T240 14";
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none overflow-hidden select-none ${className}`}
    >
      <div className="flex w-[200%] animate-wave-slide">
        {[0, 1].map((copy) => (
          <svg
            key={copy}
            viewBox="0 0 240 28"
            preserveAspectRatio="none"
            className="h-full w-1/2 shrink-0"
          >
            <path
              d={path}
              fill="none"
              stroke={color}
              strokeWidth="4.5"
              strokeLinecap="round"
            />
          </svg>
        ))}
      </div>
    </div>
  );
}

type ConfettiPiece = {
  id: number;
  left: string;
  delay: number;
  duration: number;
  driftX: number;
  endY: number;
  rotate: number;
  color: string;
  shape: "rect" | "pill" | "circle" | "star";
  size: number;
};

const CONFETTI_PALETTE = [
  "#ff4fb6",
  "#3d2bff",
  "#ff7a1a",
  "#c6f432",
  "#0b0b0b",
  "#f4f1ea",
] as const;

const CONFETTI_SHAPES: readonly ConfettiPiece["shape"][] = [
  "rect",
  "pill",
  "circle",
  "star",
];

/** Deterministik (hydration-güvenli) kutlama konfetisi. */
const CONFETTI_PIECES: readonly ConfettiPiece[] = Array.from({ length: 24 }, (_, i) => {
  const spread = ((i * 37) % 92) + 4;
  const dir = i % 2 === 0 ? 1 : -1;
  return {
    id: i,
    left: `${spread}%`,
    delay: (i % 7) * 0.06,
    duration: 1.7 + (i % 5) * 0.28,
    driftX: dir * (16 + (i % 4) * 14),
    endY: 160 + (i % 6) * 42,
    rotate: dir * (140 + (i % 5) * 75),
    color: CONFETTI_PALETTE[i % CONFETTI_PALETTE.length],
    shape: CONFETTI_SHAPES[i % CONFETTI_SHAPES.length],
    size: 7 + (i % 4) * 2.5,
  };
});

/** Keskin geometrik Spotify Wrapped konfeti patlaması (kutlama kartları için). */
export function ConfettiBurst({
  palette,
  count = 20,
  className = "",
}: {
  palette?: readonly string[];
  count?: number;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  if (reduceMotion) return null;

  const pieces = CONFETTI_PIECES.slice(0, count);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-[55%] overflow-hidden select-none ${className}`}
    >
      {pieces.map((p, idx) => {
        const fill = palette ? palette[idx % palette.length] : p.color;
        return (
          <motion.span
            key={p.id}
            style={{
              left: p.left,
              top: "-14px",
              position: "absolute",
            }}
            initial={{ y: 0, x: 0, rotate: 0, scale: 0.4, opacity: 0 }}
            animate={{
              y: [0, p.endY * 0.45, p.endY],
              x: [0, p.driftX * 0.6, p.driftX],
              rotate: [0, p.rotate * 0.5, p.rotate],
              scale: [0.4, 1.15, 0.9],
              opacity: [0, 1, 1, 0],
            }}
            transition={{
              delay: 0.1 + p.delay,
              duration: p.duration,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            {p.shape === "star" ? (
              <svg width={p.size + 4} height={p.size + 4} viewBox="0 0 16 16">
                <path
                  d="M8 0 L9.6 6.4 L16 8 L9.6 9.6 L8 16 L6.4 9.6 L0 8 L6.4 6.4 Z"
                  fill={fill}
                />
              </svg>
            ) : (
              <span
                style={{
                  display: "block",
                  width: p.shape === "pill" ? p.size * 1.8 : p.size,
                  height: p.shape === "pill" ? p.size * 0.62 : p.size,
                  borderRadius:
                    p.shape === "circle" || p.shape === "pill" ? "9999px" : "2px",
                  backgroundColor: fill,
                }}
              />
            )}
          </motion.span>
        );
      })}
    </div>
  );
}

/** Kart veya bölüm kenarlarında neşeli zıplayan rozet. */
export function FloatingBadge({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.7, rotate: -8 }}
      animate={{ opacity: 1, scale: 1, rotate: -3 }}
      transition={{ ...SPRING_BOUNCE, delay: 0.25 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
