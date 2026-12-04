import type { CSSProperties, ReactNode } from "react";
import { CoverArt } from "@/components/CoverArt";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { displayParticipants, SITE } from "@/config/site";
import { resolveFacultyShortName } from "@/lib/faculties";
import { fitSize } from "@/lib/fit";
import { formatNumber, formatRank, formatYears, minutesToYears } from "@/lib/format";
import type { CampusStats, PersonalStats } from "@/lib/types";

/**
 * Wrapped 2026 özet afişi: üst yarıda holografik girdap üzerinde büyük kare
 * kapak, alt yarıda numaralı iki sütun ve iki büyük istatistik.
 *
 * Tüm ölçüler afişin kendi genişliğine göre (`cqw`) verilir; aynı bileşen
 * hikâyenin son kartında, 1080×1920 paylaşım görselinde ve /sen sayfasında
 * birebir aynı oranla çizilir.
 */

type Layout = {
  /** "story": üstte hikâye çubukları için boşluk; "poster": marka alt bilgisi. */
  chrome: "story" | "poster";
  /** Alt kısım (hikâyede paylaş/baştan izle düğmeleri). Verilmezse marka alt bilgisi. */
  footer?: ReactNode;
  /** Bloklar sırayla belirsin mi (yalnızca hikâye kartında). */
  animated?: boolean;
  className?: string;
};

type SummaryPosterProps = Layout &
  (
    | { kind: "personal"; campus: CampusStats; personal: PersonalStats }
    | { kind: "anonymous"; year: number }
    | { kind: "campus"; campus: CampusStats }
  );

type ListItem = { key: string; label: string };

function enter(animated: boolean | undefined, step: number): {
  className: string;
  style?: CSSProperties;
} {
  if (!animated) return { className: "" };
  return {
    className: "animate-hero-rise",
    style: { animationDelay: `${120 + step * 70}ms` },
  };
}

/** 4cqw'de bir sütun satırına sığan yaklaşık "karakter × cqw" bütçesi. */
const LABEL_BUDGET = 58;
const LABEL_MIN = 3;
/** Afişin sabit oranı taşmasın diye sütun başına en fazla iki satır kırılabilir. */
const MAX_WRAPPED_ROWS = 2;

/**
 * Sütun etiketleri: kısa isimler 4cqw; uzunlar tek satıra sığacak kadar (en az
 * 3cqw) küçülür. Yine sığmayanlar üç nokta yerine iki satıra kırılır; bu hak
 * sütunda ilk iki uzun isimle sınırlıdır, sonrakiler tek satırda kesilir.
 */
function listLabelStyles(labels: string[]): { fontSize: string; wrap: boolean }[] {
  let wrapped = 0;
  return labels.map((label) => {
    const length = Math.max(Array.from(label).length, 1);
    const fit = LABEL_BUDGET / length;
    const size = Math.min(4, Math.max(LABEL_MIN, fit));
    const needsWrap = fit < LABEL_MIN;
    const wrap = needsWrap && wrapped < MAX_WRAPPED_ROWS;
    if (wrap) wrapped += 1;
    return { fontSize: `${Math.round(size * 100) / 100}cqw`, wrap };
  });
}

function RankedColumn({
  title,
  items,
  placeholder,
}: {
  title: string;
  items: ListItem[] | null;
  placeholder?: string;
}) {
  const labelStyles = listLabelStyles((items ?? []).slice(0, 5).map((item) => item.label));
  return (
    <div className="min-w-0">
      <p className="text-[3.6cqw] font-normal leading-none">{title}</p>
      {items === null ? (
        <ol aria-hidden="true" className="mt-[2.6cqw] flex flex-col gap-[2.2cqw]">
          {[1, 2, 3, 4, 5].map((n) => (
            <li key={n} className="flex items-center gap-[2cqw]">
              <span className="w-[3cqw] text-[4.2cqw] font-bold leading-none tabular-nums opacity-55">
                {n}
              </span>
              <span
                className="h-[2.6cqw] rounded-full bg-current opacity-20"
                style={{ width: `${68 - n * 7}%` }}
              />
            </li>
          ))}
        </ol>
      ) : items.length === 0 ? (
        <p className="mt-[2.6cqw] text-[3.8cqw] font-normal opacity-70">{placeholder}</p>
      ) : (
        <ol className="mt-[2.2cqw] flex flex-col gap-[0.8cqw]">
          {items.slice(0, 5).map((item, i) => (
            <li key={item.key} className="flex min-w-0 items-baseline gap-[2cqw]">
              <span className="w-[3cqw] shrink-0 text-[4cqw] font-bold leading-[1.2] tabular-nums">
                {i + 1}
              </span>
              <span
                className={`min-w-0 font-bold leading-[1.2] ${
                  labelStyles[i].wrap ? "line-clamp-2 [overflow-wrap:anywhere]" : "truncate"
                }`}
                style={{ fontSize: labelStyles[i].fontSize }}
              >
                {item.label}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function BigStat({
  label,
  value,
  budget,
  muted = false,
}: {
  label: string;
  value: string;
  /** fitSize bütçesi (cqw × karakter). */
  budget: number;
  muted?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[3.6cqw] font-normal leading-none">{label}</p>
      <p
        className={`mt-[2.4cqw] truncate pb-[0.06em] font-bold leading-none tracking-[-0.03em] tabular-nums ${muted ? "opacity-40" : ""}`}
        style={{ fontSize: fitSize(value, 9, budget, "cqw") }}
      >
        {value}
      </p>
    </div>
  );
}

export function SummaryPoster(props: SummaryPosterProps) {
  const { chrome, footer, animated, className = "" } = props;

  let image: { name: string; imageUrl?: string; alt?: string } | null = null;
  let title: string;
  let subtitle: ReactNode;
  let left: { title: string; items: ListItem[] | null; placeholder?: string };
  let right: { title: string; items: ListItem[] | null; placeholder?: string };
  let stats: [
    { label: string; value: string; muted?: boolean },
    { label: string; value: string; muted?: boolean },
  ];
  let note: ReactNode = null;
  let kicker: string;

  if (props.kind === "personal") {
    const { campus, personal } = props;
    const rank = personal.topArtist.campusRank;
    const comparisonAvailable = personal.comparisonAvailable !== false;
    kicker = `Sen ve ESOGÜ · ${campus.year}`;
    image = {
      name: personal.topArtist.name || "ESOGÜ",
      imageUrl: personal.topArtist.imageUrl,
      alt: `${personal.topArtist.name} kapak görseli`,
    };
    title = comparisonAvailable
      ? `Top %${personal.listenerTopPercent} dinleyici`
      : "Yeterli katılım olunca hesaplanacak";
    subtitle =
      personal.campusPending === true ? (
        "Kampüs sırası açılışta belli olacak"
      ) : rank === null ? (
        "Senin #1’in kampüs listesinde yok"
      ) : (
        <>
          Senin #1’in → kampüsün <span className="font-bold tabular-nums">{formatRank(rank)}</span>
        </>
      );
    left = {
      title: "Top sanatçılar",
      items: personal.topArtists.map((a, i) => ({ key: `${a.name}-${i}`, label: a.name })),
    };
    right = {
      title: "Top şarkılar",
      items: personal.topTracks.map((t, i) => ({ key: `${t.title}-${i}`, label: t.title })),
      placeholder: "Şarkı eklenmedi",
    };
    stats = [
      { label: "Dinleme dakikası", value: formatNumber(personal.minutes) },
      { label: "Top tür", value: personal.topGenre.trim() || "—" },
    ];
    note = (
      <>
        <span className="min-w-0 truncate">
          {resolveFacultyShortName(personal.facultyId, campus.faculties)}
        </span>
        <span className="shrink-0">
          {comparisonAvailable
            ? `Üst %${personal.tasteDistinctTopPercent} farklı zevk`
            : "Yeterli katılım olunca hesaplanacak"}
        </span>
      </>
    );
  } else if (props.kind === "anonymous") {
    kicker = `Sen ve ESOGÜ · ${props.year}`;
    title = "Burada sen olacaksın";
    subtitle = "Wrapped’ını yükleyince burada sen olacaksın";
    left = { title: "Top sanatçılar", items: null };
    right = { title: "Top şarkılar", items: null };
    stats = [
      { label: "Dinleme dakikası", value: "——", muted: true },
      { label: "Top tür", value: "——", muted: true },
    ];
    note = <span>Yükleme yakında açılıyor</span>;
  } else {
    const { campus } = props;
    const [top] = campus.topArtists;
    const years = minutesToYears(campus.totalMinutes);
    kicker = `${SITE.name} ${campus.year}`;
    if (top) {
      image = { name: top.name, imageUrl: top.imageUrl, alt: `${top.name} kapak görseli` };
      title = "ESOGÜ ne dinliyor?";
      subtitle = `Kampüsün bir numarası: ${top.name}`;
    } else {
      title = "Açılış bekleniyor";
      subtitle = "Kampüs listesi 12 Aralık 20:00'de açılıyor";
    }
    left = {
      title: "Top sanatçılar",
      items: campus.topArtists.map((a) => ({ key: `a-${a.rank}`, label: a.name })),
      placeholder: "Açılışta",
    };
    right = {
      title: "Top şarkılar",
      items: campus.topTracks.map((t) => ({ key: `t-${t.rank}`, label: t.title })),
      placeholder: "Açılışta",
    };
    stats = [
      { label: "Katılımcı", value: formatNumber(displayParticipants(campus.participants)) },
      {
        label: "Toplam müzik",
        value: campus.totalMinutes > 0 ? `${formatYears(years)} yıl` : "Açılışta",
      },
    ];
    note = top ? null : (
      <span>Wrapped&apos;ını yükleyerek kampüs özetinde yerini alabilirsin.</span>
    );
  }

  const story = chrome === "story";

  return (
    <div
      className={`grain relative isolate flex size-full flex-col overflow-hidden bg-night text-salmon [container-type:inline-size] ${className}`}
    >
      {/*
        Üst yarı: holografik girdap + büyük kare görsel. Bilinçli olarak
        `isolate` değil: girdap ve geçiş katmanı afişin gren katmanının altında
        kalır, böylece alt kenarda grenli/grensiz dikişi oluşmaz.
      */}
      <div
        className={`relative flex shrink-0 items-end justify-center overflow-hidden ${
          story
            ? "h-[calc(74cqw+var(--story-safe-top,0px))] pb-[4cqw]"
            : "h-[78cqw] pb-[6cqw]"
        }`}
      >
        <Iridescence
          variant="swirl"
          className="absolute -inset-x-[40cqw] -top-[46cqw] -bottom-[34cqw] -z-10"
        />
        {/* Girdap alt kenarda koyu zemine yumuşakça erir. */}
        <div className="absolute inset-x-0 bottom-0 -z-10 h-[22cqw] bg-gradient-to-b from-transparent to-night" />
        {story && (
          <div className="absolute inset-x-0 top-0 -z-10 h-[24cqw] bg-gradient-to-b from-night/70 to-transparent" />
        )}

        <div
          style={enter(animated, 0).style}
          className={`relative aspect-square shadow-[0_3cqw_8cqw_rgb(0_0_0/45%)] ${
            story ? "w-[54cqw]" : "w-[58cqw]"
          } ${enter(animated, 0).className}`}
        >
          {image ? (
            <CoverArt name={image.name} imageUrl={image.imageUrl} alt={image.alt} fill />
          ) : (
            <div
              aria-hidden="true"
              className="grid size-full place-items-center border-[0.5cqw] border-dashed border-cream/50 bg-night/55"
            >
              <span className="headline-x text-[16cqw] text-cream/70">?</span>
            </div>
          )}
        </div>
      </div>

      {/* Alt yarı */}
      <div
        className={`flex min-h-0 flex-1 flex-col px-[7.5cqw] ${
          story ? "pb-[calc(5cqw+var(--story-safe-bottom,0px))]" : "pb-[6cqw]"
        }`}
      >
        <div style={enter(animated, 1).style} className={`shrink-0 ${enter(animated, 1).className}`}>
          <p className="text-[3.4cqw] font-normal leading-none opacity-80">{kicker}</p>
          <p
            className="headline-x mt-[1.8cqw] leading-[1.06]! tabular-nums"
            style={{ fontSize: fitSize(title, 7.2, 128, "cqw") }}
          >
            {title}
          </p>
          <p className="mt-[1.4cqw] line-clamp-2 text-[3.9cqw] font-normal leading-snug">
            {subtitle}
          </p>
        </div>

        <div className="flex min-h-0 flex-1 flex-col justify-evenly gap-[3cqw] py-[2.4cqw]">
          <div
            style={enter(animated, 2).style}
            className={`grid grid-cols-2 gap-[6cqw] ${enter(animated, 2).className}`}
          >
            <RankedColumn {...left} />
            <RankedColumn {...right} />
          </div>

          <div
            style={enter(animated, 3).style}
            className={`grid grid-cols-2 gap-[6cqw] ${enter(animated, 3).className}`}
          >
            <BigStat {...stats[0]} budget={58} />
            <BigStat {...stats[1]} budget={50} />
          </div>
        </div>

        {note && (
          <p
            style={enter(animated, 4).style}
            className={`flex shrink-0 items-center justify-between gap-[3cqw] border-t-[0.3cqw] border-salmon/25 pt-[2.4cqw] text-[3.3cqw] font-normal tabular-nums ${enter(animated, 4).className}`}
          >
            {note}
          </p>
        )}

        <div className="mt-[3.4cqw] shrink-0">
          {footer ?? (
            <div className="flex items-end justify-between gap-[3cqw]">
              <span className="headline-x text-[4.4cqw] leading-none">{SITE.handle}</span>
              <span className="max-w-[58%] text-right text-[2.9cqw] font-normal leading-[1.15] opacity-80">
                {SITE.disclaimer}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
