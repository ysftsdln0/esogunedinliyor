/** Hikâye kartlarıyla aynı zemin/vurgu çiftleri: hangi Wrapped kartının çekileceğini gösterir. */
const EXAMPLE_CARDS = [
  {
    title: "Özet kartı",
    subtitle: "En iyisi: tek görselde her şey",
    surface: "bg-night text-salmon",
    rows: ["Top 5 Sanatçı", "Top 5 Şarkı", "Dakika · Top tür"],
  },
  {
    title: "Top 5 sanatçı",
    subtitle: "1’den 5’e sanatçılar",
    surface: "bg-indigo text-lilac",
    rows: ["1. Sanatçı", "2. Sanatçı", "3–5. Sanatçılar"],
  },
  {
    title: "Top 5 şarkı",
    subtitle: "En çok dinlediklerin",
    surface: "bg-moss text-mint",
    rows: ["1. Şarkı", "2. Şarkı", "3–5. Şarkılar"],
  },
  {
    title: "Dinleme dakikası",
    subtitle: "Yıllık toplam dakika",
    surface: "bg-plum text-orchid",
    rows: ["34.500 dk", "Yıllık toplam", "2026 Wrapped"],
  },
] as const;

export function WrappedCardExamples() {
  return (
    <div className="rounded-2xl bg-night-deep/70 p-4 ring-1 ring-cream/12 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm font-semibold text-cream">
          Hangi ekran görüntüleri gerekiyor?
        </p>
        <span className="text-xs text-cream/75">
          Tek özet kartı veya ayrı kartlar (1–5 görsel)
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {EXAMPLE_CARDS.map((card) => (
          <div
            key={card.title}
            className={`grain relative isolate flex flex-col overflow-hidden rounded-xl p-3 ring-1 ring-cream/10 ${card.surface}`}
          >
            <p className="headline-x text-[13px] leading-tight">{card.title}</p>
            <div className="mt-2 flex flex-1 flex-col justify-between gap-2">
              <ul className="space-y-1 text-[11px] font-medium opacity-90">
                {card.rows.map((row) => (
                  <li key={row} className="truncate">
                    · {row}
                  </li>
                ))}
              </ul>
              <p className="text-[11px] leading-snug text-cream/80">
                {card.subtitle}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
