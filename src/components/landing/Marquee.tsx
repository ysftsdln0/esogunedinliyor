import { Fragment } from "react";
import { Sparkle } from "@/components/shapes";

/** Sonsuz kayan slogan şeridi; iki kopya yan yana kayar. */
export function Marquee({ items }: { items: readonly string[] }) {
  const row = (
    <div className="flex shrink-0 items-center gap-6 pr-6">
      {items.map((item) => (
        <Fragment key={item}>
          <span className="headline whitespace-nowrap text-5xl uppercase sm:text-6xl">
            {item}
          </span>
          <Sparkle className="size-7 shrink-0 text-pink" />
        </Fragment>
      ))}
    </div>
  );

  return (
    <div className="relative flex overflow-hidden bg-ink py-4 text-lime" aria-hidden="true">
      <div className="flex w-max animate-marquee">
        {row}
        {row}
      </div>
    </div>
  );
}
