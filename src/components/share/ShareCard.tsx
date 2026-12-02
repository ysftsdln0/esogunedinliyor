import type { Ref } from "react";
import { CoverArt } from "@/components/CoverArt";
import { SITE } from "@/config/site";
import { resolveFacultyShortName } from "@/lib/faculties";
import { fitSize } from "@/lib/fit";
import {
  describeShare,
  formatNumber,
  formatRank,
  formatYears,
  minutesToYears,
} from "@/lib/format";
import { SHARE_IMAGE_SIZE } from "@/components/share/share-client";
import type { CampusStats, PersonalStats } from "@/lib/types";

type ShareCardProps = {
  campus: CampusStats;
  personal: PersonalStats | null;
  ref?: Ref<HTMLDivElement>;
};

/**
 * Story paylaşımı için 1080×1920 kart. Ekranda görünmez; yalnızca
 * PNG'ye çevrilmek için çizilir, bu yüzden tüm ölçüler pikseldir.
 */
export function ShareCard({ campus, personal, ref }: ShareCardProps) {
  const isDemo = campus.source === "demo" || personal?.source === "demo";
  return (
    <div
      ref={ref}
      style={SHARE_IMAGE_SIZE}
      className="relative isolate flex flex-col overflow-hidden font-sans"
    >
      {personal ? (
        <PersonalShare campus={campus} personal={personal} isDemo={isDemo} />
      ) : (
        <CampusShare campus={campus} isDemo={isDemo} />
      )}
    </div>
  );
}

function Header({ isDemo, year }: { isDemo: boolean; year: number }) {
  return (
    <div className="flex items-center justify-between">
      <span className="headline text-[54px] uppercase">
        ESOGÜ Wrapped {year}
      </span>
      {isDemo && (
        <span className="text-[28px] font-medium opacity-75">Örnek veri</span>
      )}
    </div>
  );
}

function Footer() {
  return (
    <div className="mt-auto flex items-end justify-between border-t-[2px] border-current/15 pt-[36px]">
      <span className="headline-wide text-[52px] lowercase">{SITE.handle}</span>
      <span className="text-[26px] font-normal opacity-75">
        {SITE.disclaimer}
      </span>
    </div>
  );
}

function PersonalShare({
  campus,
  personal,
  isDemo,
}: {
  campus: CampusStats;
  personal: PersonalStats;
  isDemo: boolean;
}) {
  const facultyShortName = resolveFacultyShortName(personal.facultyId, campus.faculties);
  const rank = personal.topArtist.campusRank;
  const comparisonAvailable = personal.comparisonAvailable !== false;
  const campusPending = personal.campusPending === true;
  const topGenreLabel = personal.topGenre.trim() || "—";

  return (
    <div className="relative isolate flex h-full flex-col bg-lime p-[80px] text-ink">
      <Header isDemo={isDemo} year={campus.year} />

      <div className="mt-[56px] flex items-center gap-[48px]">
        <CoverArt
          name={personal.topArtist.name}
          imageUrl={personal.topArtist.imageUrl}
          className="size-[304px] shrink-0 rounded-[24px]"
        />
        <div className="min-w-0 flex-1">
          <p className="text-[36px] font-medium text-ink/70">Sen ve ESOGÜ</p>
          {comparisonAvailable ? (
            <p className="headline mt-[12px] text-[104px] uppercase leading-[0.98]! tabular-nums">
              Top %{personal.listenerTopPercent} dinleyici
            </p>
          ) : (
            <p className="headline mt-[12px] text-[68px] uppercase leading-[1.02]!">
              Yeterli katılım olunca hesaplanacak
            </p>
          )}
          <p className="mt-[20px] text-[38px] font-medium leading-snug text-ink/85">
            {campusPending ? (
              "Kampüs sırası açılışta belli olacak"
            ) : rank === null ? (
              "Senin #1’in kampüs listesinde yok"
            ) : (
              <>
                Senin #1’in → kampüsün{" "}
                <span className="underline decoration-ink/40 underline-offset-4 tabular-nums">
                  {formatRank(rank)}
                </span>
              </>
            )}
          </p>
        </div>
      </div>

      <div className="mt-[52px] flex flex-1 flex-col rounded-[36px] bg-ink p-[56px] text-paper">
        <div className="grid flex-1 grid-cols-2 gap-[48px]">
          <div className="flex min-w-0 flex-col">
            <p className="mb-[28px] shrink-0 text-[36px] font-medium text-lime">
              Top sanatçılar
            </p>
            <ol className="flex flex-1 flex-col justify-between">
              {personal.topArtists.slice(0, 5).map((artist, i) => (
                <li
                  key={`${artist.name}-${i}`}
                  className="flex flex-1 items-center gap-[22px] border-b-[2px] border-paper/10 py-[12px] last:border-b-0"
                >
                  <span className="w-[34px] shrink-0 text-[36px] font-medium text-paper/55 tabular-nums">
                    {i + 1}
                  </span>
                  <CoverArt
                    name={artist.name}
                    imageUrl={artist.imageUrl}
                    className="size-[84px] shrink-0 rounded-[12px]"
                  />
                  <span className="min-w-0 flex-1 truncate text-[38px] font-medium text-paper">
                    {artist.name}
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <div className="flex min-w-0 flex-col">
            <p className="mb-[28px] shrink-0 text-[36px] font-medium text-lime">
              Top şarkılar
            </p>
            {personal.topTracks.length > 0 ? (
              <ol className="flex flex-1 flex-col justify-between">
                {personal.topTracks.slice(0, 5).map((track, i) => (
                  <li
                    key={`${track.title}-${i}`}
                    className="flex flex-1 items-center gap-[22px] border-b-[2px] border-paper/10 py-[12px] last:border-b-0"
                  >
                    <span className="w-[34px] shrink-0 text-[36px] font-medium text-paper/55 tabular-nums">
                      {i + 1}
                    </span>
                    <CoverArt
                      name={track.title}
                      imageUrl={track.imageUrl}
                      className="size-[84px] shrink-0 rounded-[12px]"
                    />
                    <span className="min-w-0 flex-1 truncate text-[38px] font-medium text-paper">
                      {track.title}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[34px] text-paper/55">Şarkı eklenmedi</p>
            )}
          </div>
        </div>

        <div className="mt-[44px] shrink-0 border-t-[2px] border-paper/15 pt-[40px]">
          <div className="grid grid-cols-2 items-end gap-[48px]">
            <div>
              <p className="text-[32px] font-normal text-paper/65">
                Dinleme dakikası
              </p>
              <p className="headline mt-[12px] text-[100px] text-lime tabular-nums">
                {formatNumber(personal.minutes)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[32px] font-normal text-paper/65">Top tür</p>
              <p
                className="headline mt-[12px] pb-[6px] pt-[12px] leading-[0.94]! uppercase text-paper"
                style={{ fontSize: fitSize(topGenreLabel, 68, 920, "px") }}
              >
                {topGenreLabel}
              </p>
            </div>
          </div>

          <div className="mt-[32px] flex items-center justify-between gap-[24px] border-t-[2px] border-paper/10 pt-[28px] text-[32px] font-normal text-paper/70 tabular-nums">
            <span>{facultyShortName}</span>
            <span>
              {comparisonAvailable
                ? `Üst %${personal.tasteDistinctTopPercent} farklı zevk`
                : "Yeterli katılım olunca hesaplanacak"}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-[52px]">
        <Footer />
      </div>
    </div>
  );
}

function CampusShare({
  campus,
  isDemo,
}: {
  campus: CampusStats;
  isDemo: boolean;
}) {
  const [top, ...rest] = campus.topArtists;
  const years = minutesToYears(campus.totalMinutes);

  return (
    <div className="relative isolate flex h-full flex-col bg-blue p-[80px] text-paper">
      <Header isDemo={isDemo} year={campus.year} />

      {top && (
        <div className="mt-[64px] flex items-center gap-[48px]">
          <CoverArt
            name={top.name}
            imageUrl={top.imageUrl}
            className="size-[320px] shrink-0 rounded-[24px]"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[36px] font-medium text-lime">
              Kampüsün bir numarası
            </p>
            <p
              className="headline mt-[16px] uppercase text-paper"
              style={{ fontSize: fitSize(top.name, 140, 1100, "px") }}
            >
              {top.name}
            </p>
            <p className="mt-[20px] text-[36px] font-normal leading-snug text-paper/85">
              {describeShare(top.topListShare)} onu top 5’ine koydu
            </p>
          </div>
        </div>
      )}

      <div className="mt-[64px] flex flex-1 flex-col justify-between rounded-[36px] bg-ink p-[56px] text-paper">
        {campus.topArtists.length > 0 ? (
          <div>
            <p className="mb-[32px] text-[34px] font-medium text-lime">
              Kampüsün ilk 5 sanatçısı
            </p>
            <ol className="flex flex-col gap-[24px]">
              {[...(top ? [top] : []), ...rest.slice(0, 4)].map((artist) => (
                <li
                  key={artist.rank}
                  className="flex items-center gap-[28px] border-b-[2px] border-paper/12 pb-[22px] last:border-b-0 last:pb-0"
                >
                  <span className="headline w-[56px] text-[64px] text-lime tabular-nums">
                    {artist.rank}
                  </span>
                  <CoverArt
                    name={artist.name}
                    imageUrl={artist.imageUrl}
                    className="size-[84px] shrink-0 rounded-[12px]"
                  />
                  <span className="headline min-w-0 flex-1 truncate pb-[6px] pt-[12px] text-[64px] leading-[0.94]! uppercase">
                    {artist.name}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <div className="flex flex-1 flex-col justify-center">
            <p className="text-[34px] font-medium text-lime">
              Açılış bekleniyor
            </p>
            <p className="headline mt-[24px] text-[84px] leading-[1.02]! uppercase text-paper">
              Kampüs listesi 12 Aralık 20:00&apos;de açılıyor
            </p>
            <p className="mt-[28px] text-[36px] font-normal leading-snug text-paper/75">
              Wrapped&apos;ını yükleyerek kampüs özetinde yerini alabilirsin.
            </p>
          </div>
        )}

        <div className="mt-[48px] grid grid-cols-2 gap-[48px] border-t-[2px] border-paper/15 pt-[44px]">
          <div>
            <p className="text-[32px] font-normal text-paper/65">Katılımcı</p>
            <p className="headline mt-[12px] text-[96px] text-lime tabular-nums">
              {formatNumber(campus.participants)}
            </p>
          </div>
          <div>
            <p className="text-[32px] font-normal text-paper/65">
              Toplam müzik
            </p>
            <p className="headline mt-[12px] text-[96px] text-paper tabular-nums">
              {campus.totalMinutes > 0 ? `${formatYears(years)} yıl` : "Açılışta"}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-[56px]">
        <Footer />
      </div>
    </div>
  );
}
