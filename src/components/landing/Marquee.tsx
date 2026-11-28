import { Fragment } from "react";

/** Sonsuz kayan slogan şeridi; iki kopya yan yana kayar. */
export function Marquee({ items }: { items: readonly string[] }) {
  const row = (
    <div className="flex shrink-0 items-center gap-8 pr-8">
      {items.map((item) => (
        <Fragment key={item}>
          <span className="headline whitespace-nowrap text-5xl uppercase sm:text-6xl">
            {item}
          </span>
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 bg-pink"
          />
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
