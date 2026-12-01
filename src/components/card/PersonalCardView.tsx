"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CoverArt } from "@/components/CoverArt";
import { ShareButton } from "@/components/share/ShareButton";
import { Sparkle, Starburst } from "@/components/story/StoryDecor";
import { resolveFacultyShortName } from "@/lib/faculties";
import { formatNumber, formatRank } from "@/lib/format";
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

  const facultyShortName = resolveFacultyShortName(personal.facultyId, campus.faculties);
  const rank = personal.topArtist.campusRank;
  const comparisonAvailable = personal.comparisonAvailable !== false;
  const campusPending = personal.campusPending === true;
  const topGenreLabel = personal.topGenre.trim() || "—";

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
          className="flex flex-col gap-1 rounded-2xl border-2 border-ink bg-blue px-5 py-4 text-paper shadow-[4px_4px_0_#0b0b0b] sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="headline-wide text-sm uppercase text-lime">
              Kampüs hikâyesi 12 Aralık 20:00&apos;de açılıyor
            </p>
            <p className="mt-1 text-sm text-paper/85">
              Kartını şimdiden paylaşabilirsin. Yüzdelikler ve kampüs sırası
              açılış anında güncellenecek.
            </p>
          </div>
          <Link
            href="/hikaye"
            className="mt-2 inline-flex shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-lime px-4 py-2 text-xs font-bold uppercase text-ink transition-transform hover:-translate-y-0.5 sm:mt-0"
          >
            Hikâyeye git
          </Link>
        </div>
      )}

      <section
        aria-label="Kişisel ESOGÜ Wrapped kartın"
        className="relative isolate overflow-hidden rounded-3xl border-2 border-ink bg-lime p-5 text-ink shadow-[6px_6px_0_#0b0b0b] sm:p-7"
      >
        <Starburst
          points={14}
          innerRatio={0.6}
          color="#ff4fb6"
          className="pointer-events-none absolute -right-16 -top-16 -z-10 size-52 opacity-45"
        />
        <Sparkle
          color="#3d2bff"
          delay="180ms"
          className="pointer-events-none absolute bottom-6 right-6 -z-10 size-6"
        />

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
          <CoverArt
            name={personal.topArtist.name || "ESOGÜ"}
            imageUrl={personal.topArtist.imageUrl}
            className="size-24 shrink-0 rounded-2xl border-2 border-ink shadow-[4px_4px_0_#0b0b0b] sm:size-28"
            alt={`${personal.topArtist.name} kapak görseli`}
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-wider text-ink/75">
              Sen ve ESOGÜ · {campus.year}
            </p>
            {comparisonAvailable ? (
              <h2 className="headline mt-1.5 text-[clamp(2rem,7vw,3.25rem)] uppercase tabular-nums">
                Top %{personal.listenerTopPercent} dinleyici
              </h2>
            ) : (
              <h2 className="headline mt-1.5 text-[clamp(1.6rem,5vw,2.4rem)] leading-[1.02]! uppercase">
                Yeterli katılım olunca hesaplanacak
              </h2>
            )}
            <p className="mt-2 text-sm font-semibold text-ink/90 sm:text-base">
              {campusPending ? (
                <>Kampüs sırası açılışta belli olacak</>
              ) : rank === null ? (
                <>Senin #1’in kampüs listesinde yok</>
              ) : (
                <>
                  Senin #1’in → kampüsün{" "}
                  <span className="rounded bg-ink px-2 py-0.5 font-semibold text-lime tabular-nums">
                    {formatRank(rank)}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="mt-6 rounded-2xl border-2 border-ink bg-ink p-5 text-paper shadow-[5px_5px_0_#3d2bff] sm:p-6">
          <div className="grid gap-6 sm:grid-cols-2">
            <div className="min-w-0">
              <p className="mb-3 text-xs font-bold uppercase tracking-wider text-lime">
                Top sanatçılar
              </p>
              <ol className="divide-y divide-paper/10">
                {personal.topArtists.slice(0, 5).map((artist, i) => (
                  <li
                    key={`${artist.name}-${i}`}
                    className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <span className="w-4 shrink-0 text-xs font-semibold text-paper/55 tabular-nums">
                      {i + 1}
                    </span>
                    <CoverArt
                      name={artist.name}
                      imageUrl={artist.imageUrl}
                      className="size-10 shrink-0 rounded-lg"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-paper">
                      {artist.name}
                    </span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="min-w-0">
              <p className="mb-3 text-xs font-bold uppercase tracking-wider text-pink">
                Top şarkılar
              </p>
              {personal.topTracks.length > 0 ? (
                <ol className="divide-y divide-paper/10">
                  {personal.topTracks.slice(0, 5).map((track, i) => (
                    <li
                      key={`${track.title}-${i}`}
                      className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
                    >
                      <span className="w-4 shrink-0 text-xs font-semibold text-paper/55 tabular-nums">
                        {i + 1}
                      </span>
                      <CoverArt
                        name={track.title}
                        imageUrl={track.imageUrl}
                        className="size-10 shrink-0 rounded-lg"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-paper">
                          {track.title}
                        </p>
                        <p className="truncate text-xs text-paper/60">
                          {track.artist}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-paper/60">Şarkı eklenmedi.</p>
              )}
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-4 border-t border-paper/15 pt-5">
            <div>
              <p className="text-xs text-paper/65">Dinleme dakikası</p>
              <p className="headline mt-1 text-3xl text-lime tabular-nums sm:text-4xl">
                {formatNumber(personal.minutes)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-xs text-paper/65">Top tür</p>
              <p className="headline mt-1 truncate text-2xl uppercase text-paper sm:text-3xl">
                {topGenreLabel}
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-paper/10 pt-3 text-xs text-paper/75">
            <span>{facultyShortName}</span>
            <span className="font-semibold text-lime">
              {comparisonAvailable
                ? `Üst %${personal.tasteDistinctTopPercent} farklı zevk`
                : "Yeterli katılım olunca hesaplanacak"}
            </span>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <ShareButton
            campus={campus}
            personal={personal}
            size="default"
            className="flex-1 sm:flex-none"
          />
          {showOpenCardPageLink && (
            <Link
              href={cardPath}
              className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink bg-paper px-5 text-sm font-semibold text-ink shadow-[4px_4px_0_#0b0b0b] transition-transform hover:-translate-y-0.5"
            >
              Kart sayfana git
            </Link>
          )}
          <Link
            href="/hikaye"
            className="inline-flex h-12 items-center justify-center rounded-xl border-2 border-ink/60 bg-paper/60 px-5 text-sm font-semibold text-ink transition-colors hover:bg-paper"
          >
            Kampüs hikâyesi
          </Link>
        </div>
      </section>

      <section
        aria-label="Kartının kalıcı bağlantısı"
        className="rounded-2xl border-2 border-ink bg-paper p-5 text-ink shadow-[4px_4px_0_#0b0b0b]"
      >
        <p className="text-xs font-bold uppercase tracking-wider text-blue">
          Kartının linki
        </p>
        <p className="mt-1 text-sm text-ink/80">
          Başka bir cihazdan da kartına dönmek için bu bağlantıyı sakla.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            readOnly
            aria-label="Kişisel kart bağlantısı"
            value={cardPath}
            onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 flex-1 rounded-xl border-2 border-ink/25 bg-ink/5 px-3.5 py-2.5 font-mono text-xs text-ink sm:text-sm"
          />
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl border-2 border-ink bg-ink px-5 text-sm font-semibold text-lime transition-colors hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {copied ? "Kopyalandı" : "Linki kopyala"}
          </button>
        </div>
        {copyError && (
          <p role="alert" className="mt-2 text-xs font-medium text-orange">
            Kopyalanamadı; bağlantıyı yukarıdaki alandan seçip kopyalayabilirsin.
          </p>
        )}
      </section>
    </div>
  );
}
