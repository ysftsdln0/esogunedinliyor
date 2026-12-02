import Link from "next/link";

export default function CardNotFound() {
  return (
    <section
      aria-label="Kart bulunamadı"
      className="grain relative isolate overflow-hidden rounded-3xl bg-night p-8 text-center text-salmon ring-1 ring-cream/10"
    >
      <p className="text-sm font-medium text-salmon/85">
        404 · Kayıt bulunamadı
      </p>
      <h1 className="headline-x mt-2 text-[clamp(2rem,8vw,3.4rem)] leading-[1.04]!">
        Bu kart bulunamadı
      </h1>
      <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-cream/85">
        Bağlantı eksik kopyalanmış olabilir veya bu anahtara ait bir gönderim
        yok. Henüz katılmadıysan Wrapped’ını hemen ekleyebilirsin.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/yukle"
          className="inline-flex h-12 items-center justify-center rounded-full bg-salmon px-6 text-sm font-semibold text-night transition-colors hover:bg-salmon/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
        >
          Wrapped’ını yükle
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
