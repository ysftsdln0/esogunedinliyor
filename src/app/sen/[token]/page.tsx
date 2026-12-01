import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PersonalCardView } from "@/components/card/PersonalCardView";
import { EqualizerBars } from "@/components/story/StoryDecor";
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
        className="rounded-3xl border-2 border-ink bg-paper p-8 text-center text-ink shadow-[6px_6px_0_#0b0b0b]"
      >
        <p className="text-xs font-bold uppercase tracking-wider text-orange">
          Geçici bir sorun var
        </p>
        <h1 className="headline mt-2 text-[clamp(2.4rem,9vw,4rem)] uppercase">
          Kartın şu an yüklenemedi
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-ink/80">
          Kartın kayıtlı; yalnızca şu an ona ulaşamıyoruz. Birkaç dakika sonra
          bu sayfayı yenile.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href={`/sen/${token}`}
            className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink bg-lime px-6 text-sm font-bold text-ink shadow-[4px_4px_0_#0b0b0b] transition-transform hover:-translate-y-0.5"
          >
            Tekrar dene
          </Link>
          <Link
            href="/"
            className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink bg-ink px-6 text-sm font-semibold text-paper transition-colors hover:bg-ink/90"
          >
            Ana sayfaya dön
          </Link>
        </div>
      </section>
    );
  }

  const personal = card.value;
  if (!personal) {
    return (
      <section
        aria-label="Kart bulunamadı"
        className="rounded-3xl border-2 border-ink bg-paper p-8 text-center text-ink shadow-[6px_6px_0_#0b0b0b]"
      >
        <p className="text-xs font-bold uppercase tracking-wider text-orange">
          404 · Kayıt bulunamadı
        </p>
        <h1 className="headline mt-2 text-[clamp(2.4rem,9vw,4rem)] uppercase">
          Bu kart bulunamadı
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-ink/80">
          Bağlantı eksik kopyalanmış olabilir veya bu anahtara ait bir gönderim
          yok. Henüz katılmadıysan Wrapped ekran görüntülerini hemen
          yükleyebilirsin.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/yukle"
            className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink bg-lime px-6 text-sm font-bold text-ink shadow-[4px_4px_0_#0b0b0b] transition-transform hover:-translate-y-0.5"
          >
            Wrapped’ını yükle
          </Link>
          <Link
            href="/"
            className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink bg-ink px-6 text-sm font-semibold text-paper transition-colors hover:bg-ink/90"
          >
            Ana sayfaya dön
          </Link>
        </div>
      </section>
    );
  }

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
    <div className="space-y-4" aria-hidden="true">
      <div className="h-20 rounded-2xl bg-paper/10" />
      <div className="h-[520px] rounded-3xl bg-paper/10" />
    </div>
  );
}

export default function PersonalTokenPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <main className="min-h-dvh bg-ink text-paper">
      <header className="border-b-2 border-paper/15 bg-ink px-5 py-4 sm:px-8">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-lime px-3.5 py-1.5 text-ink shadow-[3px_3px_0_#ff4fb6] transition-transform hover:-translate-y-0.5"
          >
            <EqualizerBars
              count={3}
              colors={["#3d2bff", "#ff4fb6", "#0b0b0b"]}
              className="h-3"
              barClassName="w-[2.5px] rounded-full"
            />
            <span className="headline-wide text-sm lowercase text-ink">
              {SITE.handle}
            </span>
          </Link>

          <Link
            href="/hikaye"
            className="rounded-lg border border-paper/25 px-3.5 py-1.5 text-xs font-semibold text-paper/90 transition-colors hover:bg-paper/10 sm:text-sm"
          >
            Kampüs hikâyesi
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-2xl px-5 py-8 sm:px-8 sm:py-12">
        <Suspense fallback={<TokenCardFallback />}>
          <TokenCardLoader params={params} />
        </Suspense>

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-paper/15 pt-5 text-xs text-paper/65">
          <span>{SITE.disclaimer}</span>
          <Link href="/kvkk" className="underline underline-offset-4 hover:text-paper">
            KVKK Aydınlatma Metni
          </Link>
        </footer>
      </div>
    </main>
  );
}
