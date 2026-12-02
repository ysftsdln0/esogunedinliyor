import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PersonalCardView } from "@/components/card/PersonalCardView";
import { SITE } from "@/config/site";
import { demoEmptyCampusStats } from "@/data/demo";
import { getCampusStats } from "@/lib/stats";
import { getCardByToken } from "@/server/card";
import { guardedRead } from "@/server/safe-read";

export const metadata: Metadata = {
  title: "Kişisel Kartın",
  description: `${SITE.name} ${SITE.year} kişisel müzik özeti kartı.`,
  robots: { index: false, follow: false },
};

async function TokenCardLoader({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const card = await guardedRead("card_read_failed", () => getCardByToken(token));

  if (!card.ok) {
    return (
      <section
        role="alert"
        aria-label="Kart yüklenemedi"
        className="grain relative isolate overflow-hidden rounded-3xl bg-night p-8 text-center text-salmon ring-1 ring-cream/10"
      >
        <p className="text-sm font-medium text-salmon/85">
          Geçici bir sorun var
        </p>
        <h1 className="headline-x mt-2 text-[clamp(2rem,8vw,3.4rem)] leading-[1.04]!">
          Kartın şu an yüklenemedi
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-cream/85">
          Kartın kayıtlı; yalnızca şu an ona ulaşamıyoruz. Birkaç dakika sonra
          bu sayfayı yenile.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href={`/sen/${token}`}
            className="inline-flex h-12 items-center justify-center rounded-full bg-salmon px-6 text-sm font-semibold text-night transition-colors hover:bg-salmon/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
          >
            Tekrar dene
          </Link>
          <Link
            href="/"
            className="inline-flex h-12 items-center justify-center rounded-full border border-cream/35 px-6 text-sm font-semibold text-cream transition-colors hover:bg-cream/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
          >
            Ana sayfaya dön
          </Link>
        </div>
      </section>
    );
  }

  const personal = card.value;
  if (!personal) notFound();

  const campus = await guardedRead("campus_stats_failed", () => getCampusStats());

  return (
    <PersonalCardView
      personal={personal}
      campus={campus.ok ? campus.value : demoEmptyCampusStats}
      cardPath={`/sen/${token}`}
    />
  );
}

function TokenCardFallback() {
  return (
    <div aria-hidden="true">
      <div className="mx-auto aspect-[9/16] w-full max-w-[26rem] rounded-3xl bg-cream/8" />
    </div>
  );
}

export default function PersonalTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense fallback={<TokenCardFallback />}>
      <TokenCardLoader params={params} />
    </Suspense>
  );
}
