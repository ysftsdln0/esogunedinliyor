import { TradingCard } from "@/components/wrapped/TradingCard";
import { formatNumber, formatShare } from "@/lib/format";
import type { RankedArtist } from "@/lib/types";

type CoverWallProps = {
  artists: RankedArtist[];
};

/** Yelpaze dizilimi: ortadaki #1 öne çıkar, iki yanındakiler eğik ve geride. */
const FAN = [
  { order: "order-2", tilt: -2, className: "z-20 w-[46%]" },
  { order: "order-1", tilt: -9, className: "z-10 -mr-[9%] mt-[14%] w-[38%]" },
  { order: "order-3", tilt: 8, className: "z-10 -ml-[9%] mt-[14%] w-[38%]" },
] as const;

/**
 * Hero'nun sağında kampüsün ilk üç sanatçısını Wrapped koleksiyon kartları
 * olarak yelpaze halinde gösterir.
 */
export function CoverWall({ artists }: CoverWallProps) {
  const top = artists.slice(0, 3);
  if (top.length === 0) return null;

  return (
    <ol
      className="mx-auto flex w-full max-w-[460px] items-start justify-center lg:mr-0"
      aria-label="Kampüsün en çok dinlenen sanatçıları"
    >
      {top.map((artist, i) => {
        const slot = FAN[i];
        return (
          <li
            key={artist.rank}
            style={{ animationDelay: `${120 + i * 70}ms`, rotate: `${slot.tilt}deg` }}
            className={`animate-cover-in ${slot.order} ${slot.className}`}
          >
            <TradingCard
              rank={artist.rank}
              name={artist.name}
              imageUrl={artist.imageUrl}
              alt={`${artist.name} kapak görseli`}
              rankLabel={`${artist.rank}. sanatçı`}
              serial={formatNumber(artist.listeners)}
              stats={[
                { label: "Top listede", value: formatShare(artist.topListShare) },
                { label: "Bir numarası", value: `${formatNumber(artist.firstPlaceCount)} kişi` },
              ]}
            />
          </li>
        );
      })}
    </ol>
  );
}

export function CoverWallFallback() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto flex w-full max-w-[460px] items-start justify-center lg:mr-0"
    >
      <div className="order-1 -mr-[9%] mt-[14%] aspect-[3/4] w-[38%] -rotate-9 rounded-[16px] bg-cream/8" />
      <div className="order-2 z-10 aspect-[3/4] w-[46%] -rotate-2 rounded-[16px] bg-cream/10" />
      <div className="order-3 -ml-[9%] mt-[14%] aspect-[3/4] w-[38%] rotate-8 rounded-[16px] bg-cream/8" />
    </div>
  );
}
