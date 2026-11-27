import type { Ref } from "react";
import { Blob as BlobShape, Burst, Rings, Sparkle } from "@/components/shapes";
import { SITE } from "@/config/site";
import { fitSize } from "@/lib/fit";
import {
  describeShare,
  formatNumber,
  formatRank,
  formatShare,
  formatYears,
  minutesToYears,
} from "@/lib/format";
import { SHARE_IMAGE_SIZE } from "@/lib/share";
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
      <span className="headline text-[58px] uppercase">
        ESOGÜ Wrapped {year}
      </span>
      {isDemo && (
        <span className="rounded-full border-[3px] border-current px-6 py-2 text-[28px] font-bold uppercase tracking-[0.14em]">
          Örnek veri
        </span>
      )}
    </div>
  );
}

function Footer() {
  return (
    <div className="mt-auto flex items-end justify-between">
      <div>
        <p className="headline-wide text-[60px] lowercase">{SITE.handle}</p>
        <p className="mt-2 text-[28px] font-medium opacity-75">
          {SITE.disclaimer}
        </p>
      </div>
      <Sparkle className="size-[120px]" />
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
  const faculty = campus.faculties.find((f) => f.id === personal.facultyId);
  const rank = personal.topArtist.campusRank;
  return (
    <div className="relative isolate flex h-full flex-col bg-lime p-[88px] text-ink">
      <Burst
        color="#ff4fb6"
        className="absolute -right-[120px] top-[260px] -z-10 size-[520px]"
      />
      <Rings
        color="#0b0b0b"
        className="absolute -right-[60px] top-[320px] -z-10 size-[400px] opacity-30"
      />
      <Header isDemo={isDemo} year={campus.year} />

      <p className="mt-[120px] text-[44px] font-bold uppercase tracking-[0.16em]">
        Sen ve ESOGÜ
      </p>
      <p className="headline mt-6 text-[160px] uppercase">Top</p>
      <p className="headline text-[420px] leading-[0.78]">
        {formatShare(personal.listenerTopPercent / 100)}
      </p>
      <p className="headline text-[160px] uppercase">dinleyici</p>

      <div className="mt-[64px] rounded-[44px] bg-ink p-[56px] text-paper">
        <p className="text-[38px] font-bold uppercase tracking-[0.12em] text-lime">
          Senin #1’in
        </p>
        <p
          className="headline mt-3 uppercase"
          style={{ fontSize: fitSize(personal.topArtist.name, 130, 1300, "px") }}
        >
          {personal.topArtist.name}
        </p>
        <p className="mt-4 text-[50px] font-semibold">
          {rank === null ? (
            "→ kampüs listesinde yok. Öncüsün."
          ) : (
            <>
              → kampüsün{" "}
              <span className="headline text-[86px] text-lime">
                {formatRank(rank)}
              </span>
            </>
          )}
        </p>
      </div>

      <div className="mt-[32px] grid grid-cols-2 gap-[32px]">
        <div className="rounded-[44px] bg-pink p-[48px]">
          <p className="text-[34px] font-bold uppercase tracking-[0.1em]">
            Zevk farklılığı
          </p>
          <p className="headline mt-3 text-[110px] uppercase">
            Üst {formatShare(personal.tasteDistinctTopPercent / 100)}
          </p>
        </div>
        <div className="rounded-[44px] bg-blue p-[48px] text-paper">
          <p className="text-[34px] font-bold uppercase tracking-[0.1em]">
            Fakülte
          </p>
          <p
            className="headline mt-3 uppercase"
            style={{ fontSize: fitSize(faculty?.shortName ?? "—", 110, 900, "px") }}
          >
            {faculty?.shortName ?? "—"}
          </p>
        </div>
      </div>

      <Footer />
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
    <div className="relative isolate flex h-full flex-col bg-blue p-[88px] text-paper">
      <BlobShape
        color="#ff4fb6"
        className="absolute -left-[180px] top-[360px] -z-10 size-[760px]"
      />
      <Burst
        color="#ff7a1a"
        className="absolute -right-[90px] top-[180px] -z-10 size-[320px]"
      />
      <Header isDemo={isDemo} year={campus.year} />

      <p className="mt-[150px] text-[48px] font-bold uppercase tracking-[0.14em] text-lime">
        ESOGÜ’nün bu yılki
      </p>
      <p className="headline text-[300px] uppercase leading-[0.8]">#1’i</p>
      {top && (
        <>
          <p
            className="headline mt-6 uppercase text-lime"
            style={{ fontSize: fitSize(top.name, 240, 1800, "px") }}
          >
            {top.name}
          </p>
          <p className="mt-6 max-w-[820px] text-[46px] font-semibold leading-tight">
            {describeShare(top.topListShare)} onu top 5’ine koydu.
          </p>
        </>
      )}

      <ol className="mt-[72px] flex flex-col gap-4 border-t-[4px] border-paper pt-8">
        {rest.slice(0, 4).map((artist) => (
          <li key={artist.rank} className="flex items-baseline gap-8">
            <span className="headline w-[90px] text-[80px] text-lime">
              {artist.rank}
            </span>
            <span className="headline text-[80px] uppercase">{artist.name}</span>
          </li>
        ))}
      </ol>

      <div className="mt-[56px] flex gap-[32px]">
        <div className="rounded-[44px] bg-lime px-[44px] py-[36px] text-ink">
          <p className="headline text-[96px]">{formatNumber(campus.participants)}</p>
          <p className="text-[32px] font-bold uppercase tracking-[0.1em]">
            ESOGÜ’lü
          </p>
        </div>
        <div className="rounded-[44px] bg-ink px-[44px] py-[36px]">
          <p className="headline text-[96px] text-pink">{formatYears(years)} yıl</p>
          <p className="text-[32px] font-bold uppercase tracking-[0.1em]">
            müzik
          </p>
        </div>
      </div>

      <Footer />
    </div>
  );
}
