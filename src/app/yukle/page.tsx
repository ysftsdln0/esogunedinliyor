import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BrandWordmark } from "@/components/brand/BrandWordmark";
import { EqualizerBars } from "@/components/story/StoryDecor";
import * as ui from "@/components/upload/ui";
import { UploadFlow } from "@/components/upload/UploadFlow";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { SITE } from "@/config/site";
import { getFaculties, getOwnCardPath, getUploadStatus } from "@/server/card";
import { ConfigError } from "@/server/config";
import { getWrappedImageReader } from "@/server/gemini";
import { reportMisconfiguration } from "@/server/request-guard";
import { guardedRead } from "@/server/safe-read";

export const metadata: Metadata = {
  title: "Wrapped’ını Yükle",
  description: `${SITE.name} ${SITE.year} için Spotify Wrapped, YouTube Music Recap ya da Apple Music Replay bilgilerini ekle, kişisel kartını hemen al.`,
};

/**
 * Görsel okuma yapılandırılmış mı? Değilse 2. adım "görsel okuma şu an kullanılamıyor"
 * durumunu gösterir; elle giriş yoktur.
 * Yapılandırma hatası günlüğe ve olaya yazılır, okuma kapalı sayılır.
 */
async function isImageReadEnabled(): Promise<boolean> {
  try {
    return getWrappedImageReader() !== null;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    await reportMisconfiguration(error);
    return false;
  }
}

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
        className={`${ui.panel} text-center`}
      >
        <h1 className={ui.stepHeading}>
          Yükleme şu an kullanılamıyor
        </h1>
        <p className={`${ui.lead} mx-auto max-w-md`}>
          Sunucu yapılandırmasında bir sorun var. Lütfen daha sonra tekrar dene.
        </p>
        <Link
          href="/"
          className={ui.primaryButton}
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
        className={`${ui.panel} text-center`}
      >
        <div>
        <p className={ui.eyebrow}>
          {SITE.name} {SITE.year}
        </p>
        <h1 className={ui.stepHeading}>
          {status.ended ? "Yüklemeler kapandı" : "Yükleme henüz açılmadı"}
        </h1>
        <p className={`${ui.lead} mx-auto max-w-md`}>
          {status.ended
            ? "Katılan herkese teşekkürler. Kampüsün sonuçlarını hikâyede izleyebilirsin."
            : "Yükleme açıldığında Spotify Wrapped, YouTube Music Recap ya da Apple Music Replay bilgilerini buradan ekleyebileceksin."}
        </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {status.ended ? (
            <Link href="/hikaye" className={ui.primaryButton}>
              Hikâyeyi izle
            </Link>
          ) : (
            <Link href="/" className={ui.primaryButton}>
              Ana sayfaya dön
            </Link>
          )}
          {ownCardPath && (
            <Link href={ownCardPath} className={ui.secondaryButton}>
              Kartını gör
            </Link>
          )}
          <Link
            href="/kvkk"
            className={ui.secondaryButton}
          >
            KVKK Aydınlatma Metni
          </Link>
        </div>
      </section>
    );
  }

  const imageReadEnabled = await isImageReadEnabled();

  return (
    <UploadFlow
      faculties={faculties}
      ownCardPath={ownCardPath}
      imageReadEnabled={imageReadEnabled}
    />
  );
}

function UploadFallback() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="grid grid-cols-3 gap-3">
        <div className="h-12 rounded-2xl bg-cream/8" />
        <div className="h-12 rounded-2xl bg-cream/8" />
        <div className="h-12 rounded-2xl bg-cream/8" />
      </div>
      <div className="h-96 rounded-[28px] bg-cream/8" />
    </div>
  );
}

export default function UploadPage() {
  return (
    <main className="grain relative isolate min-h-dvh overflow-x-clip bg-night text-cream [color-scheme:dark]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[34rem] overflow-hidden"
      >
        <Iridescence
          variant="arc"
          className="absolute -left-[55%] -top-[30%] h-[80%] w-[210%] opacity-70 sm:-left-[15%] sm:-top-[55%] sm:h-full sm:w-[130%]"
        />
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-b from-transparent to-night" />
      </div>

      <header className="px-5 pt-5 sm:px-8 sm:pt-7">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-night/70 px-3.5 py-1.5 text-cream ring-1 ring-cream/15 backdrop-blur-sm transition-colors hover:bg-night focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
          >
            <EqualizerBars
              count={4}
              colors={["#f5a69a", "#aea8f8", "#a8e8bf", "#f4abdb"]}
              className="h-3.5"
              barClassName="w-[3px] rounded-full"
            />
            <BrandWordmark
              className="text-sm sm:text-base"
              handleClassName="headline-x"
            />
          </Link>

          <Link
            href="/kvkk"
            className="inline-flex min-h-11 items-center rounded-full bg-night/70 px-3.5 py-1.5 text-xs font-semibold text-cream ring-1 ring-cream/25 backdrop-blur-sm transition-colors hover:bg-night focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
          >
            KVKK
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-5 py-8 sm:px-8 sm:py-10">
        <Suspense fallback={<UploadFallback />}>
          <UploadContent />
        </Suspense>

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-cream/12 pt-5 text-xs font-medium text-cream/75">
          <span>{SITE.disclaimer}</span>
          <Link href="/" className={`${ui.textLink} touch-target relative`}>
            Ana sayfa
          </Link>
        </footer>
      </div>
    </main>
  );
}
