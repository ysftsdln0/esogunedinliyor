import Link from "next/link";

export default function CardNotFound() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-8 sm:px-8 sm:py-12">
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
    </main>
  );
}
