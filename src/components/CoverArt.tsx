import { useId } from "react";

type DuotonePair = {
  /** Ana zemin rengi (koyu veya canlı blok). */
  bg: string;
  /** Ön plan grafik rengi (yüksek kontrastlı). */
  fg: string;
  /** İkincil vurgu / desen rengi. */
  accent: string;
  /** Gerçek görsel duotone eşlemesinde koyu uç (#RRGGBB). */
  dark: [number, number, number];
  /** Gerçek görsel duotone eşlemesinde açık uç (#RRGGBB). */
  light: [number, number, number];
};

const PALETTES: readonly DuotonePair[] = [
  {
    bg: "#3d2bff",
    fg: "#c6f432",
    accent: "#0b0b0b",
    dark: [0.043, 0.043, 0.043],
    light: [0.776, 0.957, 0.196],
  },
  {
    bg: "#0b0b0b",
    fg: "#ff4fb6",
    accent: "#f4f1ea",
    dark: [0.043, 0.043, 0.043],
    light: [1, 0.31, 0.714],
  },
  {
    bg: "#ff7a1a",
    fg: "#0b0b0b",
    accent: "#f4f1ea",
    dark: [0.043, 0.043, 0.043],
    light: [1, 0.478, 0.102],
  },
  {
    bg: "#ff4fb6",
    fg: "#0b0b0b",
    accent: "#c6f432",
    dark: [0.043, 0.043, 0.043],
    light: [1, 0.31, 0.714],
  },
  {
    bg: "#0b0b0b",
    fg: "#c6f432",
    accent: "#3d2bff",
    dark: [0.043, 0.043, 0.043],
    light: [0.776, 0.957, 0.196],
  },
  {
    bg: "#3d2bff",
    fg: "#ff4fb6",
    accent: "#f4f1ea",
    dark: [0.239, 0.169, 1],
    light: [1, 0.31, 0.714],
  },
  {
    bg: "#c6f432",
    fg: "#3d2bff",
    accent: "#0b0b0b",
    dark: [0.239, 0.169, 1],
    light: [0.776, 0.957, 0.196],
  },
  {
    bg: "#0b0b0b",
    fg: "#ff7a1a",
    accent: "#f4f1ea",
    dark: [0.043, 0.043, 0.043],
    light: [1, 0.478, 0.102],
  },
  {
    bg: "#f4f1ea",
    fg: "#3d2bff",
    accent: "#0b0b0b",
    dark: [0.239, 0.169, 1],
    light: [0.957, 0.945, 0.918],
  },
  {
    bg: "#ff4fb6",
    fg: "#3d2bff",
    accent: "#f4f1ea",
    dark: [0.239, 0.169, 1],
    light: [1, 0.31, 0.714],
  },
];

/** Deterministik FNV-1a karma; aynı ad her yerde aynı görseli üretir. */
function hashName(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Sanatçı/şarkı adından tek harf (son anlamlı token tercih edilir; ör. "Sanatçı A" → "A"). */
function extractInitial(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  const candidate = parts.length > 1 && parts[parts.length - 1].length <= 2
    ? parts[parts.length - 1]
    : parts[0];
  return Array.from(candidate)[0]?.toLocaleUpperCase("tr-TR") ?? "";
}

/** Halftone nokta gridini önceden hesaplar (deterministik koordinat + yarıçap). */
function halftoneDots(fx: number, fy: number, step: number, maxR: number) {
  const dots: Array<{ cx: number; cy: number; r: number }> = [];
  for (let y = step / 2; y < 100; y += step) {
    for (let x = step / 2; x < 100; x += step) {
      const dist = Math.hypot(x - fx, y - fy);
      const t = Math.max(0, 1 - dist / 95);
      const r = Math.round((0.8 + t * t * maxR) * 100) / 100;
      if (r >= 1.1) dots.push({ cx: x, cy: y, r });
    }
  }
  return dots;
}

function Motif({
  pattern,
  variant,
  palette,
  clipId,
}: {
  pattern: number;
  variant: number;
  palette: DuotonePair;
  clipId: string;
}) {
  const flip = variant % 2 === 1;
  const rot = (variant % 4) * 90;

  switch (pattern) {
    case 0: {
      // Ekran baskısı halftone odak noktası + cesur kesişen yay
      const fx = flip ? 28 : 72;
      const fy = variant > 1 ? 30 : 68;
      const dots = halftoneDots(fx, fy, 10, 4.1);
      return (
        <g>
          <rect width="100" height="100" fill={palette.bg} />
          <circle cx={fx} cy={fy} r="36" fill={palette.accent} opacity="0.22" />
          {dots.map((d, i) => (
            <circle key={i} cx={d.cx} cy={d.cy} r={d.r} fill={palette.fg} />
          ))}
          <circle cx={flip ? 78 : 22} cy={variant > 1 ? 78 : 22} r="22" fill={palette.fg} />
          <circle cx={flip ? 78 : 22} cy={variant > 1 ? 78 : 22} r="9" fill={palette.bg} />
        </g>
      );
    }
    case 1: {
      // Kesilmiş plak / eş merkezli kalın halkalar
      return (
        <g transform={`rotate(${rot} 50 50)`}>
          <rect width="100" height="100" fill={palette.bg} />
          <circle cx="50" cy="50" r="44" fill={palette.fg} />
          <circle cx="50" cy="50" r="32" fill={palette.bg} />
          <circle cx="50" cy="50" r="22" fill={palette.fg} />
          <circle cx="50" cy="50" r="10" fill={palette.accent} />
          <rect x="0" y="0" width="50" height="50" fill={palette.bg} opacity="0.72" />
          <path d="M50 0 A50 50 0 0 1 100 50 L50 50 Z" fill={palette.accent} opacity="0.25" />
          <circle cx="50" cy="50" r="5" fill={palette.fg} />
        </g>
      );
    }
    case 2: {
      // Bauhaus bölünmüş bloklar ve çeyrek daireler
      return (
        <g transform={`rotate(${rot} 50 50)`}>
          <rect width="100" height="100" fill={palette.bg} />
          <rect x="0" y="0" width="50" height="50" fill={palette.fg} />
          <path d="M50 0 A50 50 0 0 1 100 50 L50 50 Z" fill={palette.accent} opacity="0.88" />
          <path d="M0 50 A50 50 0 0 0 50 100 L50 50 Z" fill={palette.fg} />
          <circle cx="75" cy="75" r="18" fill={palette.fg} />
          <circle cx="25" cy="25" r="14" fill={palette.bg} />
        </g>
      );
    }
    case 3: {
      // Çapraz ses dalgası şeritleri + dairesel pencere
      return (
        <g>
          <defs>
            <clipPath id={clipId}>
              <circle cx="50" cy="50" r="36" />
            </clipPath>
          </defs>
          <rect width="100" height="100" fill={palette.bg} />
          {[-20, 0, 20, 40, 60, 80, 100].map((offset) => (
            <rect
              key={offset}
              x={offset}
              y="-30"
              width="9"
              height="160"
              fill={palette.fg}
              opacity="0.24"
              transform={`rotate(${flip ? -32 : 32} 50 50)`}
            />
          ))}
          <circle cx="50" cy="50" r="36" fill={palette.fg} />
          <g clipPath={`url(#${clipId})`}>
            {[16, 30, 44, 58, 72, 86].map((y, idx) => (
              <rect
                key={y}
                x="10"
                y={y}
                width="80"
                height={idx % 2 === 0 ? 7 : 4}
                fill={palette.bg}
              />
            ))}
          </g>
          <circle cx={flip ? 24 : 76} cy="24" r="9" fill={palette.accent} />
        </g>
      );
    }
    case 4: {
      // Optik dama tahtası + büyük çapa dairesi
      const cells: Array<{ x: number; y: number }> = [];
      for (let row = 0; row < 5; row += 1) {
        for (let col = 0; col < 5; col += 1) {
          if ((row + col) % 2 === 0) {
            cells.push({ x: col * 20, y: row * 20 });
          }
        }
      }
      return (
        <g>
          <rect width="100" height="100" fill={palette.bg} />
          {cells.map((c, i) => (
            <rect key={i} x={c.x} y={c.y} width="20" height="20" fill={palette.fg} />
          ))}
          <circle cx={flip ? 34 : 66} cy={variant > 1 ? 34 : 66} r="28" fill={palette.accent} />
          <circle cx={flip ? 34 : 66} cy={variant > 1 ? 34 : 66} r="13" fill={palette.fg} />
        </g>
      );
    }
    case 5: {
      // Köşeden yayılan güneş ışınları (risograph poster)
      const ox = flip ? 100 : 0;
      const oy = variant > 1 ? 0 : 100;
      const wedges = [0, 1, 2, 3, 4, 5].map((i) => {
        const a1 = ((i * 15) * Math.PI) / 180;
        const a2 = ((i * 15 + 7.5) * Math.PI) / 180;
        const sx = flip ? -1 : 1;
        const sy = variant > 1 ? 1 : -1;
        const x1 = ox + sx * 150 * Math.cos(a1);
        const y1 = oy + sy * 150 * Math.sin(a1);
        const x2 = ox + sx * 150 * Math.cos(a2);
        const y2 = oy + sy * 150 * Math.sin(a2);
        return `M${ox} ${oy} L${x1.toFixed(1)} ${y1.toFixed(1)} L${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
      });
      return (
        <g>
          <rect width="100" height="100" fill={palette.bg} />
          {wedges.map((d, i) => (
            <path key={i} d={d} fill={palette.fg} />
          ))}
          <circle cx={ox} cy={oy} r="34" fill={palette.accent} />
          <circle cx={ox} cy={oy} r="18" fill={palette.bg} />
        </g>
      );
    }
    case 6: {
      // Katmanlı kemerler / kademeli ritim
      return (
        <g transform={`rotate(${flip ? 180 : 0} 50 50)`}>
          <rect width="100" height="100" fill={palette.bg} />
          <path d="M6 100 V50 A44 44 0 0 1 94 50 V100 Z" fill={palette.fg} />
          <path d="M22 100 V54 A28 28 0 0 1 78 54 V100 Z" fill={palette.bg} />
          <path d="M36 100 V60 A14 14 0 0 1 64 60 V100 Z" fill={palette.accent} />
          <rect x="0" y="0" width="100" height="14" fill={palette.fg} opacity="0.22" />
        </g>
      );
    }
    default: {
      // Çapraz elmas katmanı + halftone köşe dokusu
      const dots = halftoneDots(flip ? 15 : 85, 15, 11, 3.2);
      return (
        <g>
          <rect width="100" height="100" fill={palette.bg} />
          {dots.map((d, i) => (
            <circle key={i} cx={d.cx} cy={d.cy} r={d.r} fill={palette.fg} opacity="0.45" />
          ))}
          <polygon points="50,8 92,50 50,92 8,50" fill={palette.fg} />
          <polygon points="50,24 76,50 50,76 24,50" fill={palette.bg} />
          <polygon points="50,36 64,50 50,64 36,50" fill={palette.accent} />
        </g>
      );
    }
  }
}

export type CoverArtProps = {
  /** Sanatçı veya şarkı adı; deterministik palet ve kompozisyon üretir. */
  name: string;
  /** Gerçek katalog görseli varsa duotone filtreyle gösterilir. */
  imageUrl?: string;
  /** Büyük kapaklarda isteğe bağlı kırpılmış baş harf katmanı. */
  showInitial?: boolean;
  /** True ise kare en-boy oranı yerine kapsayıcısını tamamen doldurur. */
  fill?: boolean;
  /** Erişilebilirlik metni; dekoratif kullanımda boş bırakılabilir. */
  alt?: string;
  className?: string;
};

/**
 * Her sanatçı ve şarkının tüm kartlarda aynı duotone kare kapakla görünmesini
 * sağlayan görsel bileşen. Gerçek görsel yokken deterministik poster SVG çizer.
 */
export function CoverArt({
  name,
  imageUrl,
  showInitial = false,
  fill = false,
  alt,
  className = "",
}: CoverArtProps) {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const hash = hashName(name);
  const palette = PALETTES[hash % PALETTES.length];
  const pattern = (hash >>> 4) % 8;
  const variant = (hash >>> 8) % 4;
  const initial = showInitial ? extractInitial(name) : "";
  const shapeClass = fill ? "size-full" : "aspect-square";

  if (imageUrl) {
    const [dr, dg, db] = palette.dark;
    const [lr, lg, lb] = palette.light;
    // Luminance → duotone: dark + lum * (light - dark)
    const rScale = lr - dr;
    const gScale = lg - dg;
    const bScale = lb - db;
    const matrix = [
      `${(0.2126 * rScale).toFixed(4)} ${(0.7152 * rScale).toFixed(4)} ${(0.0722 * rScale).toFixed(4)} 0 ${dr.toFixed(4)}`,
      `${(0.2126 * gScale).toFixed(4)} ${(0.7152 * gScale).toFixed(4)} ${(0.0722 * gScale).toFixed(4)} 0 ${dg.toFixed(4)}`,
      `${(0.2126 * bScale).toFixed(4)} ${(0.7152 * bScale).toFixed(4)} ${(0.0722 * bScale).toFixed(4)} 0 ${db.toFixed(4)}`,
      "0 0 0 1 0",
    ].join(" ");
    const filterId = `duotone-${safeId}`;

    return (
      <div
        className={`relative overflow-hidden bg-ink ${shapeClass} ${className}`}
        style={{ backgroundColor: palette.bg }}
      >
        <svg className="pointer-events-none absolute size-0" aria-hidden="true">
          <defs>
            <filter id={filterId} colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values={matrix} />
            </filter>
          </defs>
        </svg>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl}
          alt={alt ?? ""}
          crossOrigin="anonymous"
          className="size-full object-cover"
          style={{ filter: `url(#${filterId})` }}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden ${shapeClass} ${className}`}
      style={{ backgroundColor: palette.bg }}
      role={alt ? "img" : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="xMidYMid slice"
        className="block size-full"
        aria-hidden="true"
      >
        <Motif
          pattern={pattern}
          variant={variant}
          palette={palette}
          clipId={`clip-${safeId}`}
        />
        {initial && (
          <text
            x="92"
            y="92"
            textAnchor="end"
            fill={palette.accent}
            opacity="0.92"
            style={{
              fontFamily: "var(--font-display), 'Arial Narrow', sans-serif",
              fontWeight: 900,
              fontSize: "44px",
              letterSpacing: "-0.02em",
            }}
          >
            {initial}
          </text>
        )}
      </svg>
    </div>
  );
}
