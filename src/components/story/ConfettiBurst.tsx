import type { CSSProperties } from "react";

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

type ConfettiStyle = CSSProperties & {
  "--cx": string;
  "--cx-mid": string;
  "--cy": string;
  "--cy-mid": string;
  "--cr": string;
  "--cr-mid": string;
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
  const pieces = CONFETTI_PIECES.slice(0, count);

  return (
    <div
      aria-hidden="true"
      className={`confetti-burst pointer-events-none absolute inset-x-0 top-0 z-10 h-[55%] overflow-hidden select-none ${className}`}
    >
      {pieces.map((p, idx) => {
        const fill = palette ? palette[idx % palette.length] : p.color;
        const style: ConfettiStyle = {
          left: p.left,
          top: "-14px",
          position: "absolute",
          animationDelay: `${(0.1 + p.delay).toFixed(2)}s`,
          animationDuration: `${p.duration.toFixed(2)}s`,
          "--cx": `${p.driftX}px`,
          "--cx-mid": `${Math.round(p.driftX * 0.6)}px`,
          "--cy": `${p.endY}px`,
          "--cy-mid": `${Math.round(p.endY * 0.45)}px`,
          "--cr": `${p.rotate}deg`,
          "--cr-mid": `${Math.round(p.rotate * 0.5)}deg`,
        };
        return (
          <span key={p.id} style={style} className="confetti-piece">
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
          </span>
        );
      })}
    </div>
  );
}
