const EXAMPLE_CARDS = [
  {
    title: "Özet kartı",
    subtitle: "En iyisi: tek görselde her şey",
    accent: "bg-lime text-ink",
    rows: ["Top 5 Sanatçı", "Top 5 Şarkı", "Dakika · Top tür"],
  },
  {
    title: "Top 5 sanatçı",
    subtitle: "1’den 5’e sanatçılar",
    accent: "bg-pink text-ink",
    rows: ["1. Sanatçı", "2. Sanatçı", "3–5. Sanatçılar"],
  },
  {
    title: "Top 5 şarkı",
    subtitle: "En çok dinlediklerin",
    accent: "bg-blue text-paper",
    rows: ["1. Şarkı", "2. Şarkı", "3–5. Şarkılar"],
  },
  {
    title: "Dinleme dakikası",
    subtitle: "Yıllık toplam dakika",
    accent: "bg-ink text-lime",
    rows: ["34.500 dk", "Yıllık toplam", "2026 Wrapped"],
  },
] as const;

export function WrappedCardExamples() {
  return (
    <div className="rounded-2xl border-2 border-ink bg-paper p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-wider text-blue">
          Hangi ekran görüntüleri gerekiyor?
        </p>
        <span className="text-xs text-ink/70">
          Tek özet kartı veya ayrı kartlar (1–5 görsel)
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {EXAMPLE_CARDS.map((card) => (
          <div
            key={card.title}
            className="flex flex-col overflow-hidden rounded-xl border-2 border-ink bg-paper shadow-[3px_3px_0_#0b0b0b]"
          >
            <div className={`px-3 py-2 ${card.accent}`}>
              <p className="headline text-base uppercase">{card.title}</p>
            </div>
            <div className="flex flex-1 flex-col justify-between gap-2 p-3">
              <ul className="space-y-1 text-[11px] font-medium text-ink/75">
                {card.rows.map((row) => (
                  <li key={row} className="truncate">
                    · {row}
                  </li>
                ))}
              </ul>
              <p className="text-[11px] leading-snug text-ink/60">
                {card.subtitle}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
