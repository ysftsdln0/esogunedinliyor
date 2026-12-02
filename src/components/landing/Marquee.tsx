import { Fragment } from "react";

const SECONDARY_ITEMS = [
  "Top 10 sanatçı",
  "Top 10 şarkı",
  "Fakülte kapışması",
  "Bölüm kapışması",
  "Niş köşe",
  "Sen ve ESOGÜ",
] as const;

/** İki şeritli, ters yönlere akan Wrapped slogan bandı. */
export function Marquee({ items }: { items: readonly string[] }) {
  const primaryRow = (
    <div className="flex shrink-0 items-center gap-10 pr-10">
      {items.map((item) => (
        <Fragment key={item}>
          <span className="headline-x whitespace-nowrap text-4xl sm:text-5xl">{item}</span>
          <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-night/80" />
        </Fragment>
      ))}
    </div>
  );

  const secondaryRow = (
    <div className="flex shrink-0 items-center gap-8 pr-8">
      {SECONDARY_ITEMS.map((item) => (
        <Fragment key={item}>
          <span className="whitespace-nowrap text-base font-semibold sm:text-lg">{item}</span>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-lilac/70" />
        </Fragment>
      ))}
    </div>
  );

  return (
    <div aria-hidden="true" className="overflow-hidden">
      <div className="relative flex overflow-hidden bg-salmon py-5 text-night">
        <div className="flex w-max animate-marquee">
          {primaryRow}
          {primaryRow}
        </div>
      </div>
      <div className="relative flex overflow-hidden bg-indigo-deep py-3 text-lilac">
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
