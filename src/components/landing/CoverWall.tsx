import { CoverArt } from "@/components/CoverArt";
import type { RankedArtist } from "@/lib/types";

type CoverWallProps = {
  artists: RankedArtist[];
};

/**
 * Açılış ekranının sağ yarısında kampüsün en çok dinlenen sanatçılarını
 * poster ızgarası olarak gösteren görsel duvar.
 */
export function CoverWall({ artists }: CoverWallProps) {
  const tiles = artists.slice(0, 6);
  if (tiles.length === 0) return null;
  const [first, ...rest] = tiles;

  return (
    <div
      className="grid w-full max-w-[480px] grid-cols-3 gap-3 lg:ml-auto"
      aria-label="Kampüsün en çok dinlenen sanatçıları"
    >
      <div className="relative col-span-2 row-span-2 overflow-hidden rounded-xl bg-ink">
        <CoverArt
          name={first.name}
          imageUrl={first.imageUrl}
          alt={`${first.name} kapak görseli`}
          className="size-full"
        />
        <div className="absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-2 bg-ink px-4 py-3 text-paper">
          <span className="headline truncate text-2xl uppercase text-lime sm:text-3xl">
            {first.name}
          </span>
          <span className="shrink-0 text-xs font-medium text-paper/75 tabular-nums">
            #1
          </span>
        </div>
      </div>

      {rest.map((artist) => (
        <div
          key={artist.rank}
          className="relative overflow-hidden rounded-lg bg-ink"
        >
          <CoverArt
            name={artist.name}
            imageUrl={artist.imageUrl}
            alt={`${artist.name} kapak görseli`}
            className="size-full"
          />
          <span className="absolute bottom-2 left-2 rounded bg-ink/85 px-1.5 py-0.5 text-[11px] font-medium leading-none text-paper tabular-nums">
            #{artist.rank}
          </span>
        </div>
      ))}
    </div>
  );
}

export function CoverWallFallback() {
  return (
    <div
      aria-hidden="true"
      className="grid w-full max-w-[480px] grid-cols-3 gap-3 lg:ml-auto"
    >
      <div className="col-span-2 row-span-2 aspect-square rounded-xl bg-ink/12" />
      <div className="aspect-square rounded-lg bg-ink/12" />
      <div className="aspect-square rounded-lg bg-ink/12" />
      <div className="aspect-square rounded-lg bg-ink/12" />
      <div className="aspect-square rounded-lg bg-ink/12" />
      <div className="aspect-square rounded-lg bg-ink/12" />
    </div>
  );
}
