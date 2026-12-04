/**
 * Adım 2 yönergesi: önerilen yol tek özet kartıdır. Özet kartının nasıl çekileceği
 * numaralı kısa adımlarla anlatılır; ayrı kartlar ikincil seçenek olarak katlanır.
 * Spotify'ın düğme adları uydurulmaz, yalnızca yer ve hareket tarif edilir.
 * YouTube Music Recap ve Apple Music Replay kullananlara kısa, genel bir not düşülür;
 * o uygulamaların düğme adları da uydurulmaz.
 */

const SUMMARY_STEPS = [
  {
    title: "Spotify’da Wrapped’ını aç",
    detail: "Wrapped 2026 hikâyeni başlat.",
  },
  {
    title: "Özet kartına kadar ilerle",
    detail:
      "Wrapped sayfasında biraz aşağı kaydır ya da hikâyeyi sonuna kadar ilerlet; özet kartı en sondadır.",
  },
  {
    title: "Kart tam ekrandayken ekran görüntüsü al",
    detail: "iPhone: yan tuş + sesi aç. Android: güç + sesi kıs.",
  },
  {
    title: "Görüntüyü buraya yükle",
    detail: "Aşağıdan “Ekran görüntüsü seç”e dokun.",
  },
] as const;

/** İstatistiklerin hesaplandığı dört bilgi; biri eksikse kampüs sıralamalarına katkı eksik kalır. */
const REQUIRED_FIELDS = ["Top 5 sanatçı", "Top 5 şarkı", "Dinleme dakikası", "Top tür"] as const;

/** Ayrı kartlar: özet kartı yoksa bunlar birlikte de olur. */
const SEPARATE_CARDS = [
  { title: "Top 5 sanatçı", surface: "bg-indigo text-lilac" },
  { title: "Top 5 şarkı", surface: "bg-moss text-mint" },
  { title: "Dinleme dakikası", surface: "bg-plum text-orchid" },
] as const;

/**
 * Özet kartının kaba çizimi: üstte büyük görsel, altta iki sütunda Top 5 sanatçı ve
 * şarkı, en altta dakika ve top tür. Gerçek kartın düzenini tanımaya yeter.
 */
function SummaryCardSketch() {
  const row = "h-[3px] rounded-full bg-salmon/55";
  return (
    <div
      aria-hidden="true"
      className="grain relative isolate flex aspect-[9/16] w-full flex-col overflow-hidden rounded-xl bg-night p-1.5 ring-1 ring-salmon/40"
    >
      <div className="h-[44%] rounded-md bg-[linear-gradient(135deg,#ff7a52_0%,#c7303f_45%,#5c6cff_100%)] opacity-80" />
      <div className="mt-1.5 grid flex-1 grid-cols-2 gap-1.5">
        {[0, 1].map((column) => (
          <div key={column} className="space-y-[3px]">
            <div className="h-1 w-3/4 rounded-full bg-cream/70" />
            {[0, 1, 2, 3, 4].map((line) => (
              <div key={line} className={row} style={{ width: `${88 - line * 9}%` }} />
            ))}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <div className="h-2 rounded-sm bg-cream/70" />
        <div className="h-2 rounded-sm bg-cream/45" />
      </div>
    </div>
  );
}

function WarningIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-5 shrink-0">
      <path
        d="M10 3.2L2.5 16.5h15L10 3.2z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M10 8v4M10 14.3h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4 shrink-0">
      <path
        d="M4.5 10.5l3.5 3.5 7.5-8"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function WrappedCardExamples() {
  return (
    <section
      aria-labelledby="wrapped-card-guide-title"
      data-testid="wrapped-card-guide"
      className="space-y-4 rounded-2xl bg-night-deep/70 p-4 ring-1 ring-cream/12 sm:p-5"
    >
      <div className="space-y-1.5">
        <span className="inline-flex rounded-full bg-salmon px-2.5 py-0.5 text-[11px] font-bold text-night">
          Önerilen
        </span>
        <h2
          id="wrapped-card-guide-title"
          className="headline-x text-lg leading-tight text-salmon sm:text-xl"
        >
          Sadece özet kartını eklemen yeterli
        </h2>
        <p className="text-xs leading-relaxed text-cream/80 sm:text-sm">
          Wrapped’ın sonundaki özet kartında Top 5 sanatçı, Top 5 şarkı, dinleme
          dakikası ve top tür tek görselde yer alır.
        </p>
      </div>

      <div
        role="note"
        data-testid="wrapped-required-fields"
        className="rounded-xl bg-warn px-4 py-3.5 text-night sm:px-5 sm:py-4"
      >
        <p className="flex items-center gap-2 text-base font-bold leading-tight sm:text-lg">
          <WarningIcon />
          Bu 4 bilgi eksiksiz olmalı
        </p>
        <ul className="mt-3 grid grid-cols-1 gap-1.5 text-sm font-semibold sm:grid-cols-2">
          {REQUIRED_FIELDS.map((field) => (
            <li
              key={field}
              className="flex min-w-0 items-center gap-2 rounded-lg bg-night/10 px-2.5 py-1.5"
            >
              <CheckIcon />
              {field}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-night/80 sm:text-sm">
          Kampüs istatistikleri bu dördünden hesaplanır; biri eksik gelirse
          sıralamalara katkın eksik kalır. Spotify özet kartında dördü de vardır.
          Ayrı kart yüklüyorsan hepsini birlikte seç.
        </p>
      </div>

      <div className="grid gap-4 min-[360px]:grid-cols-[4.75rem_minmax(0,1fr)] sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-5">
        <div className="hidden min-[360px]:block">
          <SummaryCardSketch />
        </div>

        <ol className="space-y-3" aria-label="Özet kartının ekran görüntüsü nasıl alınır">
          {SUMMARY_STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-3">
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-full bg-lilac text-xs font-bold text-night tabular-nums"
              >
                {index + 1}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-snug text-cream">
                  <span className="sr-only">{index + 1}. </span>
                  {step.title}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-cream/75">
                  {step.detail}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div
        role="note"
        data-testid="other-services-note"
        className="rounded-xl bg-cream/5 px-3.5 py-3 ring-1 ring-cream/12"
      >
        <p className="text-sm font-semibold text-cream">
          YouTube Music ya da Apple Music mi kullanıyorsun?
        </p>
        <p className="mt-1 text-xs leading-relaxed text-cream/80">
          YouTube Music Recap ya da Apple Music Replay özetini aç; en çok
          dinlediğin sanatçıların, şarkıların ve dinleme dakikanın göründüğü
          özet kartının ekran görüntüsünü yükle. Özette tür yoksa top tür boş
          kalır; yine de gönderebilirsin. Sanatçılar ve dinleme dakikası
          zorunlu: ikisi tek kartta yoksa ilgili kartları birlikte seç.
        </p>
      </div>

      <details className="group rounded-xl ring-1 ring-cream/12">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-sm font-semibold text-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon [&::-webkit-details-marker]:hidden">
          <span>Özet kartı yok mu? Ayrı kartlar da olur</span>
          <span
            aria-hidden="true"
            className="text-cream/70 transition-transform group-open:rotate-180"
          >
            ▾
          </span>
        </summary>
        <div className="space-y-3 px-3.5 pb-3.5">
          <p className="text-xs leading-relaxed text-cream/80">
            Top 5 sanatçı, Top 5 şarkı, dinleme dakikası ve top türün göründüğü
            kartların hepsini birlikte seç (en fazla 5 görsel); biri eksik kalırsa
            istatistiğe eksik katılırsın.
          </p>
          <ul className="grid grid-cols-3 gap-2">
            {SEPARATE_CARDS.map((card) => (
              <li
                key={card.title}
                className={`grain relative isolate rounded-lg px-2 py-2.5 text-center text-[11px] font-semibold leading-tight ring-1 ring-cream/10 ${card.surface}`}
              >
                {card.title}
              </li>
            ))}
          </ul>
        </div>
      </details>
    </section>
  );
}
