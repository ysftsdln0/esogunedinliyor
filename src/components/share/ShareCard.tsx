import type { Ref } from "react";
import { SHARE_IMAGE_SIZE } from "@/components/share/share-client";
import { SummaryPoster } from "@/components/wrapped/SummaryPoster";
import type { CampusStats, PersonalStats } from "@/lib/types";

type ShareCardProps = {
  campus: CampusStats;
  personal: PersonalStats | null;
  ref?: Ref<HTMLDivElement>;
};

/**
 * Story paylaşımı için 1080×1920 kart. Ekranda görünmez; yalnızca PNG'ye
 * çevrilmek için çizilir. Düzen hikâyenin son kartıyla aynı özet afişidir;
 * ölçüler afiş genişliğine göre ölçeklenir.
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
        <SummaryPoster kind="personal" campus={campus} personal={personal} chrome="poster" />
      ) : (
        <SummaryPoster kind="campus" campus={campus} chrome="poster" />
      )}
      {isDemo && (
        <span className="absolute right-[48px] top-[40px] rounded-full bg-night/70 px-[20px] py-[8px] text-[26px] font-medium text-cream">
          Örnek veri
        </span>
      )}
    </div>
  );
}
