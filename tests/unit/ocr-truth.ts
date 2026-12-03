import type { FieldConfidence, OcrDraft } from "@/lib/ocr";

/**
 * Gerçek görüntü derlemi için katı karşılaştırma. Beklentiler görüntüden harfi harfine alınmıştır;
 * bulanık eşleşme yoktur (`===`). `truncated` anahtarı alan değil, üst veridir.
 *
 * - exact kipi: eksik anahtar boş/null demektir; fazladan öğe hatadır.
 * - safety kipi (kolaj): üretilen her değer aynı sıradaki beklentiye eşit olmalıdır; boş bırakmak
 *   serbesttir, fazladan değer hatadır.
 * - Her iki kipte: yanlış değer asla yüksek güvenli olamaz.
 */
export interface TruthTrack {
  title: string;
  artist: string | null;
  truncated?: boolean;
}

export interface TruthEntry {
  file: string;
  card: string;
  mode?: "exact" | "safety";
  topArtists?: string[];
  topTracks?: TruthTrack[];
  minutes?: number | null;
  topGenre?: string | null;
}

export type FieldOutcome = "exact" | "wrong" | "empty" | "extra";

export interface FieldResult {
  file: string;
  field: string;
  expected: string | null;
  got: string | null;
  confidence: FieldConfidence | null;
  outcome: FieldOutcome;
}

export interface SetSummary {
  fields: number;
  exact: number;
  high: number;
  low: number;
  empty: number;
  wrongHigh: number;
  wrongLow: number;
  extras: number;
  /** exact kipindeki alanlar ve tam eşleşenler */
  exactModeFields: number;
  exactModeHits: number;
  results: FieldResult[];
}

function push(
  out: FieldResult[],
  file: string,
  field: string,
  expected: string | null,
  got: string | null,
  confidence: FieldConfidence | null,
): void {
  const hasGot = got !== null && got.length > 0;
  let outcome: FieldOutcome;
  if (expected === null) outcome = hasGot ? "extra" : "exact";
  else if (!hasGot) outcome = "empty";
  else outcome = got === expected ? "exact" : "wrong";
  out.push({ file, field, expected, got: hasGot ? got : null, confidence: hasGot ? confidence : null, outcome });
}

/** Bir görselin taslağını beklentiyle alan alan karşılaştırır */
export function compareEntry(entry: TruthEntry, draft: OcrDraft): FieldResult[] {
  const out: FieldResult[] = [];
  const artists = entry.topArtists ?? [];
  const tracks = entry.topTracks ?? [];
  const n = Math.max(artists.length, draft.topArtists.length);
  for (let i = 0; i < n; i += 1) {
    const got = draft.topArtists[i];
    push(out, entry.file, `artist#${i + 1}`, artists[i] ?? null, got?.value ?? null, got?.confidence ?? null);
  }
  const m = Math.max(tracks.length, draft.topTracks.length);
  for (let i = 0; i < m; i += 1) {
    const exp = tracks[i];
    const got = draft.topTracks[i];
    push(out, entry.file, `title#${i + 1}`, exp?.title ?? null, got?.title ?? null, got?.confidence ?? null);
    push(out, entry.file, `trackArtist#${i + 1}`, exp?.artist ?? null, got?.artist ?? null, got?.confidence ?? null);
  }
  const expMinutes = entry.minutes ?? null;
  push(
    out,
    entry.file,
    "minutes",
    expMinutes === null ? null : String(expMinutes),
    draft.minutes ? String(draft.minutes.value) : null,
    draft.minutes?.confidence ?? null,
  );
  push(out, entry.file, "genre", entry.topGenre ?? null, draft.topGenre?.value ?? null, draft.topGenre?.confidence ?? null);
  return out;
}

export function summarize(entries: readonly TruthEntry[], results: readonly FieldResult[][]): SetSummary {
  const summary: SetSummary = {
    fields: 0,
    exact: 0,
    high: 0,
    low: 0,
    empty: 0,
    wrongHigh: 0,
    wrongLow: 0,
    extras: 0,
    exactModeFields: 0,
    exactModeHits: 0,
    results: results.flat(),
  };
  entries.forEach((entry, idx) => {
    const exactMode = (entry.mode ?? "exact") === "exact";
    for (const r of results[idx]) {
      if (r.expected !== null) {
        summary.fields += 1;
        if (exactMode) summary.exactModeFields += 1;
        if (r.outcome === "exact") {
          summary.exact += 1;
          if (exactMode) summary.exactModeHits += 1;
        }
      }
      if (r.got !== null) {
        if (r.confidence === "high") summary.high += 1;
        else summary.low += 1;
      } else if (r.expected !== null) {
        summary.empty += 1;
      }
      if (r.outcome === "wrong" || r.outcome === "extra") {
        if (r.outcome === "extra") summary.extras += 1;
        if (r.confidence === "high") summary.wrongHigh += 1;
        else summary.wrongLow += 1;
      }
    }
  });
  return summary;
}

export function formatSummary(name: string, s: SetSummary): string {
  const lines = [
    `[${name}] exact ${s.exact}/${s.fields} (exact-mode ${s.exactModeHits}/${s.exactModeFields}) | HIGH ${s.high} LOW ${s.low} empty ${s.empty} | wrongHIGH ${s.wrongHigh} wrongLOW ${s.wrongLow} extras ${s.extras}`,
  ];
  for (const r of s.results) {
    if (r.outcome === "exact" && r.expected !== null && r.confidence === "high") continue;
    if (r.outcome === "exact" && r.expected === null) continue;
    lines.push(
      `  ${r.outcome.padEnd(5)} ${(r.confidence ?? "-").padEnd(4)} ${r.file} ${r.field}: got=${JSON.stringify(r.got)} expected=${JSON.stringify(r.expected)}`,
    );
  }
  return lines.join("\n");
}
