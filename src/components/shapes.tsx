import type { SVGProps } from "react";

type ShapeProps = Omit<SVGProps<SVGSVGElement>, "viewBox"> & {
  color?: string;
};

function burstPath(points: number, inner: number, outer: number): string {
  const step = Math.PI / points;
  const coords: string[] = [];
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const a = i * step - Math.PI / 2;
    coords.push(`${(50 + r * Math.cos(a)).toFixed(2)},${(50 + r * Math.sin(a)).toFixed(2)}`);
  }
  return `M${coords.join("L")}Z`;
}

const BURST_12 = burstPath(12, 34, 50);
const BURST_8 = burstPath(8, 22, 50);

/** Çok köşeli yıldız patlaması. */
export function Burst({
  color = "currentColor",
  spikes = 12,
  ...props
}: ShapeProps & { spikes?: 8 | 12 }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" {...props}>
      <path d={spikes === 8 ? BURST_8 : BURST_12} fill={color} />
    </svg>
  );
}

/** Dört kollu, içbükey parıltı. */
export function Sparkle({ color = "currentColor", ...props }: ShapeProps) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" {...props}>
      <path
        d="M50 0C53 30 70 47 100 50C70 53 53 70 50 100C47 70 30 53 0 50C30 47 47 30 50 0Z"
        fill={color}
      />
    </svg>
  );
}

/** İç içe halkalar. */
export function Rings({
  color = "currentColor",
  count = 4,
  ...props
}: ShapeProps & { count?: number }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" {...props}>
      {Array.from({ length: count }, (_, i) => (
        <circle
          key={i}
          cx="50"
          cy="50"
          r={48 - i * (44 / count)}
          stroke={color}
          strokeWidth="2.2"
        />
      ))}
    </svg>
  );
}

/** Kalın dalgalı çizgi. */
export function Squiggle({ color = "currentColor", ...props }: ShapeProps) {
  return (
    <svg viewBox="0 0 200 40" aria-hidden="true" fill="none" {...props}>
      <path
        d="M4 20C20 4 36 4 52 20S84 36 100 20S132 4 148 20S180 36 196 20"
        stroke={color}
        strokeWidth="9"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Yarım daire kemer. */
export function Arch({ color = "currentColor", ...props }: ShapeProps) {
  return (
    <svg viewBox="0 0 100 50" aria-hidden="true" {...props}>
      <path d="M0 50A50 50 0 0 1 100 50Z" fill={color} />
    </svg>
  );
}

/** Organik, yuvarlak leke. */
export function Blob({ color = "currentColor", ...props }: ShapeProps) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" {...props}>
      <path
        d="M78 14C92 25 99 45 95 63C91 81 76 96 56 98C36 100 15 90 6 72C-3 54 2 30 17 17C32 4 64 3 78 14Z"
        fill={color}
      />
    </svg>
  );
}
