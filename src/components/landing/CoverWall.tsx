import type { CSSProperties } from "react";
import { CoverArt } from "@/components/CoverArt";
import {
  EqualizerBars,
  Sparkle,
  VinylDisc,
} from "@/components/story/StoryDecor";
import type { RankedArtist } from "@/lib/types";

type CoverWallProps = {
  artists: RankedArtist[];
};

const TILE_TILTS = [-2.6, 2.2, -1.8, 2.5, -2.1] as const;
const TILE_ACCENTS = [
  "#ff4fb6",
  "#3d2bff",
  "#ff7a1a",
  "#0b0b0b",
  "#3d2bff",
] as const;

/**
 * Açılış ekranının sağ yarısında kampüsün en çok dinlenen sanatçılarını
 * canlı, plaklı ve zıplayarak açılan poster ızgarası olarak gösterir.
 */
export function CoverWall({ artists }: CoverWallProps) {
  const tiles = artists.slice(0, 6);
  if (tiles.length === 0) return null;
  const [first, ...rest] = tiles;

  return (
    <div
      className="relative grid w-full max-w-[490px] grid-cols-3 gap-3.5 lg:ml-auto"
      aria-label="Kampüsün en çok dinlenen sanatçıları"
    >
      {/* Köşe parıltısı */}
      <Sparkle
        color="#3d2bff"
        delay="180ms"
        className="absolute -right-5 -top-6 z-20 size-7 sm:size-8"
      />
      <Sparkle
        color="#ff4fb6"
        delay="620ms"
        className="absolute -bottom-5 -left-5 z-20 size-6"
      />

      {/* #1 Sanatçı — arkasından dönerek çıkan vinil plakla */}
      <div
        style={{ animationDelay: "100ms" }}
        className="col-span-2 row-span-2 animate-cover-in"
      >
        <div className="group relative size-full -rotate-[1.2deg] transition-[transform,rotate,scale] duration-200 ease-out hover:rotate-0 hover:scale-[1.03]">
          {/* Plak arkadan taşar */}
          <div className="pointer-events-none absolute -right-[14%] -top-[10%] z-0 aspect-square w-[44%] animate-vinyl-in">
            <VinylDisc labelColor="#ff4fb6" accentColor="#c6f432" className="size-full" />
          </div>

          <div className="relative z-10 size-full overflow-hidden rounded-2xl border-2 border-ink bg-ink shadow-[6px_6px_0_#0b0b0b] transition-shadow duration-200 group-hover:shadow-[9px_9px_0_#3d2bff]">
            <CoverArt
              name={first.name}
              imageUrl={first.imageUrl}
              alt={`${first.name} kapak görseli`}
              className="size-full transition-transform duration-300 group-hover:scale-[1.04]"
            />

            <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border-2 border-ink bg-pink px-2.5 py-1 text-[11px] font-bold uppercase tracking-tight text-ink shadow-[2px_2px_0_#0b0b0b]">
              <EqualizerBars count={3} className="h-2.5" barClassName="w-[2.5px] rounded-full" />
              Kampüs #1
            </span>

            <div className="absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-2 border-t-2 border-ink bg-ink px-4 py-3 text-paper">
              <span className="headline truncate text-2xl uppercase text-lime sm:text-3xl">
                {first.name}
              </span>
              <span className="shrink-0 text-xs font-semibold text-pink tabular-nums">
                #1
              </span>
            </div>
          </div>
        </div>
      </div>

      {rest.map((artist, i) => {
        const tilt = TILE_TILTS[i % TILE_TILTS.length];
        const shadowColor = TILE_ACCENTS[i % TILE_ACCENTS.length];
        return (
          <div
            key={artist.rank}
            style={{ animationDelay: `${160 + i * 55}ms` }}
            className="animate-cover-in hover:z-20"
          >
            <div
              style={{ "--tile-tilt": `${tilt}deg` } as CSSProperties}
              className="group relative size-full rotate-(--tile-tilt) transition-[transform,rotate,scale] duration-200 ease-out hover:rotate-0 hover:scale-[1.07]"
            >
              <div
                style={{
                  animationDelay: `${i * 420}ms`,
                  boxShadow: `4px 4px 0 ${shadowColor}`,
                }}
                className="relative size-full animate-float-slow overflow-hidden rounded-xl border-2 border-ink bg-ink"
              >
                <CoverArt
                  name={artist.name}
                  imageUrl={artist.imageUrl}
                  alt={`${artist.name} kapak görseli`}
                  className="size-full transition-transform duration-300 group-hover:scale-105"
                />
                <span className="absolute bottom-2 left-2 rounded-md border border-ink/80 bg-ink/90 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-lime tabular-nums">
                  #{artist.rank}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CoverWallFallback() {
  return (
    <div
      aria-hidden="true"
      className="grid w-full max-w-[490px] grid-cols-3 gap-3.5 lg:ml-auto"
    >
      <div className="col-span-2 row-span-2 aspect-square rounded-2xl bg-ink/12" />
      <div className="aspect-square rounded-xl bg-ink/12" />
      <div className="aspect-square rounded-xl bg-ink/12" />
      <div className="aspect-square rounded-xl bg-ink/12" />
      <div className="aspect-square rounded-xl bg-ink/12" />
      <div className="aspect-square rounded-xl bg-ink/12" />
    </div>
  );
}
