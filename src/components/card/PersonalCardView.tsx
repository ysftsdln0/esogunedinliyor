"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ShareButton } from "@/components/share/ShareButton";
import { SummaryPoster } from "@/components/wrapped/SummaryPoster";
import type { CampusStats, PersonalStats } from "@/lib/types";

type PersonalCardViewProps = {
  personal: PersonalStats;
  campus: CampusStats;
  cardPath: string;
  showOpenCardPageLink?: boolean;
};

export function PersonalCardView({
  personal,
  campus,
  cardPath,
  showOpenCardPageLink = false,
}: PersonalCardViewProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const campusPending = personal.campusPending === true;

  async function handleCopyLink() {
    const fullUrl =
      typeof window !== "undefined"
        ? new URL(cardPath, window.location.origin).toString()
        : cardPath;
    setCopyError(false);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
      } else {
        const input = document.createElement("textarea");
        input.value = fullUrl;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        document.body.removeChild(input);
      }
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopyError(true);
    }
  }

  return (
    <div className="space-y-6">
      {campusPending && (
        <div
          role="status"
          className="grain relative isolate flex flex-col gap-3 overflow-hidden rounded-2xl bg-indigo px-5 py-4 text-lilac sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="headline-x text-sm">
              Kampüs hikâyesi 12 Aralık 20:00&apos;de açılıyor
            </p>
            <p className="mt-1 text-sm text-lilac/85">
              Kartını şimdiden paylaşabilirsin. Yüzdelikler ve kampüs sırası
              açılış anında güncellenecek.
            </p>
          </div>
          <Link
            href="/hikaye"
            className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-lilac px-5 text-sm font-semibold text-indigo-deep transition-colors hover:bg-lilac/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lilac"
          >
            Hikâyeye git
          </Link>
        </div>
      )}

      <section aria-label="Kişisel ESOGÜ Wrapped kartın" className="flex flex-col items-center">
        <div className="aspect-[9/16] w-full max-w-[26rem] overflow-hidden rounded-3xl shadow-[0_24px_60px_rgb(0_0_0/45%)]">
          <SummaryPoster kind="personal" campus={campus} personal={personal} chrome="poster" />
        </div>

        <div className="mt-5 flex w-full max-w-[26rem] flex-wrap items-start gap-3">
          <ShareButton
            campus={campus}
            personal={personal}
            size="default"
            className="flex-1"
          />
          {showOpenCardPageLink && (
            <Link
              href={cardPath}
              className="inline-flex min-h-12 items-center justify-center rounded-full border border-salmon/70 px-5 text-sm font-semibold text-salmon transition-colors hover:bg-salmon/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
            >
              Kart sayfana git
            </Link>
          )}
          <Link
            href="/hikaye"
            className="inline-flex min-h-12 items-center justify-center rounded-full border border-cream/35 px-5 text-sm font-semibold text-cream transition-colors hover:bg-cream/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
          >
            Kampüs hikâyesi
          </Link>
        </div>
      </section>

      <section
        aria-label="Kartının kalıcı bağlantısı"
        className="mx-auto w-full max-w-[26rem] rounded-2xl bg-night p-5 text-cream ring-1 ring-cream/10"
      >
        <p className="headline-x text-sm text-salmon">Kartının linki</p>
        <p className="mt-1 text-sm text-cream/80">
          Başka bir cihazdan da kartına dönmek için bu bağlantıyı sakla.
        </p>
        <div className="mt-3 flex flex-col gap-2">
          <input
            type="text"
            readOnly
            aria-label="Kişisel kart bağlantısı"
            value={cardPath}
            onFocus={(event) => event.currentTarget.select()}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-cream/20 bg-night-deep px-3.5 py-2.5 font-mono text-xs text-cream sm:text-sm"
          />
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-cream px-5 text-sm font-semibold text-night transition-colors hover:bg-cream/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
          >
            {copied ? "Kopyalandı" : "Linki kopyala"}
          </button>
        </div>
        {copyError && (
          <p role="alert" className="mt-2 text-xs font-medium text-salmon">
            Kopyalanamadı; bağlantıyı yukarıdaki alandan seçip kopyalayabilirsin.
          </p>
        )}
      </section>
    </div>
  );
}
