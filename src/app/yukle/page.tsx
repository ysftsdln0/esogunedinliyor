import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EqualizerBars, Sparkle, Starburst } from "@/components/story/StoryDecor";
import { UploadFlow } from "@/components/upload/UploadFlow";
import { SITE } from "@/config/site";
import { getFaculties, getOwnCardPath, getUploadStatus } from "@/server/card";
import { guardedRead } from "@/server/safe-read";

export const metadata: Metadata = {
  title: "Wrapped’ını Yükle",
  description: `${SITE.name} ${SITE.year} için Spotify Wrapped bilgilerini ekle, kişisel kartını hemen al. Ekran görüntülerin cihazından çıkmaz.`,
};

async function UploadContent() {
  const [statusRead, facultiesRead, ownCardPathRead] = await Promise.all([
    guardedRead("server_misconfigured", () => getUploadStatus()),
    guardedRead("upload_page_read_failed", () => getFaculties()),
    guardedRead("card_read_failed", () => getOwnCardPath()),
  ]);

  if (!statusRead.ok) {
    return (
      <section
        role="alert"
        aria-label="Yükleme kullanılamıyor"
        className="rounded-3xl border-2 border-ink bg-paper p-8 text-center text-ink shadow-[6px_6px_0_#0b0b0b]"
      >
        <h1 className="headline text-[clamp(2.2rem,8vw,3.75rem)] uppercase">
          Yükleme şu an kullanılamıyor
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-ink/80">
          Sunucu yapılandırmasında bir sorun var. Lütfen daha sonra tekrar dene.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink bg-ink px-6 text-sm font-bold text-lime shadow-[4px_4px_0_#ff4fb6]"
        >
          Ana sayfaya dön
        </Link>
      </section>
    );
  }
  const status = statusRead.value;
  // Fakülteler okunamazsa form "Fakülte listesi yüklenemedi" uyarısını gösterir.
  const faculties = facultiesRead.ok ? facultiesRead.value : [];
  const ownCardPath = ownCardPathRead.ok ? ownCardPathRead.value : null;

  if (!status.open) {
    return (
      <section
        aria-label="Yükleme kapalı"
        className="rounded-3xl border-2 border-ink bg-paper p-8 text-center text-ink shadow-[6px_6px_0_#0b0b0b]"
      >
        <p className="text-xs font-bold uppercase tracking-wider text-orange">
          {SITE.name} {SITE.year}
        </p>
        <h1 className="headline mt-2 text-[clamp(2.4rem,9vw,4.25rem)] uppercase">
          Yükleme henüz açılmadı
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-ink/80">
          Spotify Wrapped haftasında yükleme açıldığında Wrapped bilgilerini
          buradan ekleyebileceksin.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink bg-ink px-6 text-sm font-bold text-lime shadow-[4px_4px_0_#ff4fb6]"
          >
            Ana sayfaya dön
          </Link>
          <Link
            href="/kvkk"
            className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink bg-paper px-6 text-sm font-semibold text-ink hover:bg-ink/5"
          >
            KVKK Aydınlatma Metni
          </Link>
        </div>
      </section>
    );
  }

  return (
    <UploadFlow
      status={status}
      faculties={faculties}
      ownCardPath={ownCardPath}
    />
  );
}

function UploadFallback() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="grid grid-cols-3 gap-3">
        <div className="h-12 rounded-xl bg-ink/12" />
        <div className="h-12 rounded-xl bg-ink/12" />
        <div className="h-12 rounded-xl bg-ink/12" />
      </div>
      <div className="h-96 rounded-3xl bg-ink/12" />
    </div>
  );
}

export default function UploadPage() {
  return (
    <main className="relative isolate min-h-dvh overflow-x-clip bg-lime text-ink">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
      >
        <Starburst
          points={14}
          innerRatio={0.62}
          color="#ff4fb6"
          holeColor="#c6f432"
          className="absolute -right-24 -top-24 size-72 opacity-80 sm:size-96"
        />
        <Sparkle
          color="#3d2bff"
          delay="180ms"
          className="absolute left-8 top-28 hidden size-6 md:block"
        />
        <Sparkle
          color="#ff7a1a"
          delay="560ms"
          className="absolute bottom-16 right-10 hidden size-7 md:block"
        />
      </div>

      <header className="px-5 pt-5 sm:px-8 sm:pt-7">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-paper px-3.5 py-1.5 shadow-[3px_3px_0_#0b0b0b] transition-transform hover:-translate-y-0.5"
          >
            <EqualizerBars
              count={4}
              colors={["#3d2bff", "#ff4fb6", "#ff7a1a", "#0b0b0b"]}
              className="h-3.5"
              barClassName="w-[3px] rounded-full"
            />
            <span className="headline-wide text-sm lowercase text-ink sm:text-base">
              {SITE.handle}
            </span>
          </Link>

          <Link
            href="/kvkk"
            className="rounded-full border-2 border-ink bg-paper/80 px-3.5 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-paper"
          >
            KVKK
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-5 py-8 sm:px-8 sm:py-10">
        <Suspense fallback={<UploadFallback />}>
          <UploadContent />
        </Suspense>

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink/15 pt-5 text-xs font-medium text-ink/75">
          <span>{SITE.disclaimer}</span>
          <Link href="/" className="font-bold text-ink underline underline-offset-4">
            Ana sayfa
          </Link>
        </footer>
      </div>
    </main>
  );
}
