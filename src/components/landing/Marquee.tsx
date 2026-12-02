import { Fragment } from "react";
import { Starburst } from "@/components/story/StoryDecor";

const SECONDARY_ITEMS = [
  "TOP 10 SANATÇI",
  "TOP 10 ŞARKI",
  "FAKÜLTE KAPIŞMASI",
  "NİŞ KÖŞE",
  "SEN VE ESOGÜ",
] as const;

const DOT_COLORS = ["#ff4fb6", "#ff7a1a", "#3d2bff", "#c6f432"] as const;

/** Çift şeritli, ters yönlere akan enerjik Wrapped slogan bandı. */
export function Marquee({ items }: { items: readonly string[] }) {
  const primaryRow = (
    <div className="flex shrink-0 items-center gap-7 pr-7">
      {items.map((item, i) => (
        <Fragment key={item}>
          <span className="headline whitespace-nowrap text-5xl uppercase sm:text-6xl">
            {item}
          </span>
          <Starburst
            points={10}
            innerRatio={0.48}
            color={DOT_COLORS[i % DOT_COLORS.length]}
            reverse={i % 2 === 1}
            className="size-7 shrink-0 sm:size-8"
          />
        </Fragment>
      ))}
    </div>
  );

  const secondaryRow = (
    <div className="flex shrink-0 items-center gap-6 pr-6">
      {SECONDARY_ITEMS.map((item) => (
        <Fragment key={item}>
          <span className="headline-wide whitespace-nowrap text-sm tracking-wider uppercase sm:text-base">
            {item}
          </span>
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rotate-45 bg-ink"
          />
        </Fragment>
      ))}
    </div>
  );

  return (
    <div aria-hidden="true" className="overflow-hidden border-y-2 border-ink">
      <div className="relative flex overflow-hidden bg-ink py-4 text-lime">
        <div className="flex w-max animate-marquee">
          {primaryRow}
          {primaryRow}
        </div>
      </div>
      <div className="relative flex overflow-hidden border-t-2 border-ink bg-pink py-2.5 text-ink">
        <div className="flex w-max animate-marquee-reverse">
          {secondaryRow}
          {secondaryRow}
          {secondaryRow}
          {secondaryRow}
        </div>
      </div>
    </div>
  );
}
