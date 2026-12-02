import type { CSSProperties } from "react";
import { CoverArt } from "@/components/CoverArt";
import { fitSize } from "@/lib/fit";

/** Şeritteki holografik geçişler; sıraya göre döner. */
const HOLO_THEMES = [
  { a: "#f6d76a", b: "#a9d4f5", c: "#b2aef7", d: "#a3dc74" },
  { a: "#f3c96b", b: "#9fc9f7", c: "#c0b6f6", d: "#93d47a" },
  { a: "#a99cf7", b: "#b9c4f4", c: "#e6d48a", d: "#f2c46d" },
  { a: "#9a8cf5", b: "#c6b8f2", c: "#f0d98c", d: "#f4bd6a" },
  { a: "#a6d3f6", b: "#b8b0f4", c: "#e9d58c", d: "#f3c06c" },
] as const;

export type TradingCardStat = { label: string; value: string };

type TradingCardProps = {
  rank: number;
  name: string;
  imageUrl?: string;
  /** Şeritte dikey yazılan sıra etiketi (ör. "1. sanatçı"). */
  rankLabel: string;
  stats: readonly [TradingCardStat, TradingCardStat];
  /** Şeridin altındaki küçük seri numarası. */
  serial?: string;
  alt?: string;
  className?: string;
};

/**
 * Wrapped 2026 tarzı koleksiyon kartı. İçerideki tüm ölçüler kartın kendi
 * genişliğine göre (`cqw`) verilir; kart hangi boyutta çizilirse çizilsin
 * oranlar korunur.
 */
export function TradingCard({
  rank,
  name,
  imageUrl,
  rankLabel,
  stats,
  serial,
  alt,
  className = "",
}: TradingCardProps) {
  const holo = HOLO_THEMES[(rank - 1) % HOLO_THEMES.length];

  return (
    <div className={`relative aspect-[3/4] ${className}`}>
      <div className="absolute inset-0 [container-type:inline-size]">
        {/* Kart gövdesi */}
        <div className="grain sparkle-dust absolute bottom-0 left-0 right-[12cqw] top-[5cqw] isolate overflow-hidden rounded-[9cqw_6cqw_6cqw_6cqw] bg-[#121212] shadow-[0_3cqw_8cqw_rgb(0_0_0/45%)] [--grain-opacity:0.22]">
          <div className="absolute left-[9cqw] top-[8cqw] aspect-square w-[60cqw] rounded-full bg-[conic-gradient(from_210deg,#f4f4f4,#8d8d93,#e9e9ee,#6c6c72,#f4f4f4)] p-[1.4cqw] shadow-[0_1.5cqw_4cqw_rgb(0_0_0/55%)]">
            <CoverArt
              name={name}
              imageUrl={imageUrl}
              alt={alt}
              fill
              className="rounded-full"
            />
          </div>

          <div className="absolute inset-x-[7cqw] bottom-[6cqw]">
            <p
              className="headline truncate pb-[0.06em] pt-[0.16em] leading-[0.95]! text-cream"
              style={{ fontSize: fitSize(name, 15, 150, "cqw") }}
            >
              {name}
            </p>
            <div className="mt-[2.4cqw] h-[0.6cqw] bg-cream/80" />
            <dl className="mt-[2.6cqw] grid grid-cols-[1fr_1.35fr] gap-[3cqw]">
              {stats.map((stat) => (
                <div key={stat.label} className="min-w-0">
                  <dt className="headline-x truncate text-[3.3cqw] leading-tight text-cream/85">
                    {stat.label}
                  </dt>
                  <dd className="headline mt-[0.8cqw] truncate text-[8.4cqw] leading-none text-cream tabular-nums">
                    {stat.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        {/* Holografik dikey şerit */}
        <div
          className="holo-strip absolute bottom-[5cqw] right-0 top-0 flex w-[17cqw] flex-col items-center justify-between overflow-hidden rounded-[4cqw] py-[4cqw] text-[#141414] shadow-[inset_0_0_0_0.5cqw_rgb(255_255_255/35%)]"
          style={
            {
              "--holo-a": holo.a,
              "--holo-b": holo.b,
              "--holo-c": holo.c,
              "--holo-d": holo.d,
            } as CSSProperties
          }
        >
          <span className="headline-x whitespace-nowrap text-[6.6cqw] leading-none italic [writing-mode:vertical-rl]">
            ESOGÜ 2026
          </span>
          <span className="whitespace-nowrap text-[3.4cqw] font-semibold leading-none [writing-mode:vertical-rl]">
            {rankLabel}
          </span>
          {serial && (
            <span className="whitespace-nowrap text-[3cqw] font-medium leading-none tabular-nums [writing-mode:vertical-rl]">
              {serial}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
