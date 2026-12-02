import { useId } from "react";

/**
 * İnce film girişimini taklit eden renk kuşakları: dıştan içe kırmızı hale,
 * turuncu, yeşil, camgöbeği, mavi ve beyazımsı çekirdek. Hepsi aynı eğri
 * üzerinde farklı kalınlıkta çizilip bulanıklaştırılır.
 */
const BANDS = [
  { color: "#c7303f", width: 1, opacity: 0.85 },
  { color: "#ff7a52", width: 0.8, opacity: 0.9 },
  { color: "#35ec86", width: 0.6, opacity: 0.95 },
  { color: "#2fcaf5", width: 0.43, opacity: 1 },
  { color: "#5c6cff", width: 0.27, opacity: 1 },
  { color: "#e4ecff", width: 0.1, opacity: 0.95 },
] as const;

type Ribbon = { d: string; width: number; opacity?: number };

const VARIANTS: Record<
  "wave" | "swirl" | "arc",
  { viewBox: string; ribbons: Ribbon[]; blur: number }
> = {
  /** Üst köşeden giren tek dalgalı şerit ("Top şarkılar" kartı). */
  wave: {
    viewBox: "0 0 400 300",
    blur: 7,
    ribbons: [
      {
        d: "M-60 250 C 10 170, 40 260, 110 170 S 190 120, 220 150 S 300 60, 330 40 S 420 -10, 470 -30",
        width: 124,
      },
      {
        d: "M210 330 C 260 250, 300 300, 350 220 S 420 170, 470 120",
        width: 80,
        opacity: 0.55,
      },
    ],
  },
  /** Alanın tamamını kaplayan iç içe dalgalar (özet kartı üst yarısı). */
  swirl: {
    viewBox: "0 0 400 400",
    blur: 8,
    ribbons: [
      { d: "M-60 60 C 40 -10, 90 90, 170 40 S 300 -20, 470 50", width: 120 },
      { d: "M-60 220 C 30 140, 120 260, 200 180 S 330 120, 470 190", width: 140 },
      { d: "M-60 380 C 50 300, 140 420, 230 340 S 360 300, 470 360", width: 130 },
    ],
  },
  /** Geniş, yumuşak kemer (masaüstü sahne fonu ve hero). */
  arc: {
    viewBox: "0 0 600 300",
    blur: 9,
    ribbons: [
      {
        d: "M-80 300 C 20 150, 140 230, 230 140 S 380 30, 460 70 S 600 20, 700 -40",
        width: 170,
      },
    ],
  },
};

/** Kutunun kenarlarında sıfıra inen elips maske; SVG sınırı hiçbir zaman sert kesilmez. */
const EDGE_FADE = "radial-gradient(50% 50% at 50% 50%, #000 58%, transparent 100%)";

type IridescenceProps = {
  variant?: keyof typeof VARIANTS;
  className?: string;
  /** Yavaş, yalnızca transform ile çalışan sürüklenme (hareket azaltılmışsa durur). */
  drift?: boolean;
};

/**
 * Wrapped 2026'nın holografik gökkuşağı dalgası. Görsel dosyası yok: satır
 * içi SVG gradyan + tek bulanıklık filtresi, böylece LCP'ye ağ isteği eklemez.
 */
export function Iridescence({ variant = "wave", className = "", drift = false }: IridescenceProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const config = VARIANTS[variant];
  const filterId = `iri-blur-${id}`;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
      style={{ maskImage: EDGE_FADE, WebkitMaskImage: EDGE_FADE }}
    >
      <svg
        viewBox={config.viewBox}
        preserveAspectRatio="xMidYMid slice"
        className={`block size-full ${drift ? "motion-safe:animate-iridescent-drift" : ""}`}
      >
        <defs>
          <filter id={filterId} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={config.blur} />
          </filter>
        </defs>
        <g filter={`url(#${filterId})`} fill="none" strokeLinecap="round">
          {config.ribbons.map((ribbon, r) => (
            <g key={r} opacity={ribbon.opacity ?? 1}>
              {BANDS.map((band) => (
                <path
                  key={band.color}
                  d={ribbon.d}
                  stroke={band.color}
                  strokeOpacity={band.opacity}
                  strokeWidth={ribbon.width * band.width}
                />
              ))}
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}
