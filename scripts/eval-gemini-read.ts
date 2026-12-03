/**
 * Gemini görsel okumasının değerlendirmesi (`npm run read:eval`).
 *
 * Gerçek okuyucuyu (`createGeminiReader`) ve temizlemeyi (`sanitizeWrappedRead`) veritabanı ve
 * hız sınırı olmadan çalıştırır; sonucu beklentiyle alan alan karşılaştırır.
 *
 * Girdiler:
 * - `tests/fixtures/ocr/*.png` + `expected.json` (uydurma adlı kartlar; satır stres görselleri atlanır)
 * - `--dir <klasör>` (birden çok verilebilir): `truth.json` dizisi `{ file, lang, card, ... }`
 *
 * Kurallar:
 * - Yolunda `friends` parçası olan her şey açıkça verilse bile atlanır: özel üçüncü kişi verisidir
 *   ve Google'a asla gönderilmez.
 * - Beklenti dosyaları yalnızca okunur, asla yazılmaz.
 * - `GEMINI_API_KEY` yalnızca ortamdan okunur; yoksa açıklama yazılıp 0 ile çıkılır.
 * - Kilitli-YANLIŞ ya da fazladan değer (ağır sonuç) varsa çıkış kodu 1.
 *
 * Seçenekler: `--model <ad>` (varsayılan `GEMINI_MODEL` ya da `gemini-3.5-flash-lite`),
 * `--fallback-model <ad>` (varsayılan `GEMINI_FALLBACK_MODEL` ya da `gemini-3.6-flash`; boş
 * değer yedeği kapatır), `--dir <klasör>`, `--no-fixtures` (yalnızca `--dir` klasörleri).
 * Sonuçlar yanıtı gerçekten veren modele göre ayrı raporlanır.
 */
import { readFileSync, realpathSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { normalizeName } from "../src/lib/normalize";
import type { ReadPage } from "../src/lib/wrapped-read/types";
import { DEFAULT_GEMINI_FALLBACK_MODEL, DEFAULT_GEMINI_MODEL } from "../src/server/config";
import { createGeminiReader, ImageReaderError } from "../src/server/gemini";
import { sanitizeWrappedRead } from "../src/server/wrapped-read-sanitize";

const FIXTURES_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const MODEL_PATTERN = /^[a-z0-9][a-z0-9.-]{0,63}$/;
/** Sunucudaki okuma bütçesiyle aynı (`IMAGE_READ_DEADLINE_MS`). */
const PER_IMAGE_TIMEOUT_MS = 30_000;

interface Truth {
  topArtists: string[];
  topTracks: { title: string; artist: string | null }[];
  minutes: number | null;
  topGenre: string | null;
}

interface EvalCase {
  label: string;
  path: string;
  truth: Truth;
}

type FieldName = "artists" | "trackTitles" | "trackArtists" | "minutes" | "genre";
const FIELDS: FieldName[] = ["artists", "trackTitles", "trackArtists", "minutes", "genre"];

interface FieldStats {
  expected: number;
  lockedCorrect: number;
  lockedWrong: number;
  unread: number;
  extra: number;
  exact: number;
}

function emptyStats(): FieldStats {
  return { expected: 0, lockedCorrect: 0, lockedWrong: 0, unread: 0, extra: 0, exact: 0 };
}

/** Yolun herhangi bir parçası `friends` mi? (Gerçek yol da denetlenir: sembolik bağ hilesi olmasın.) */
function isPrivatePath(path: string): boolean {
  const parts = (value: string) => value.split(/[\\/]+/).map((part) => part.toLocaleLowerCase("tr"));
  if (parts(resolve(path)).includes("friends")) return true;
  try {
    return parts(realpathSync(path)).includes("friends");
  } catch {
    return false;
  }
}

function mimeFor(path: string): string | null {
  const ext = extname(path).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  return null;
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asTracks(value: unknown): Truth["topTracks"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const { title, artist } = item as { title?: unknown; artist?: unknown };
    return typeof title === "string" ? [{ title, artist: typeof artist === "string" ? artist : null }] : [];
  });
}

function truthOf(entry: Record<string, unknown>): Truth {
  return {
    topArtists: asStringList(entry.topArtists),
    topTracks: asTracks(entry.topTracks),
    minutes: typeof entry.minutes === "number" ? entry.minutes : null,
    topGenre: typeof entry.topGenre === "string" ? entry.topGenre : null,
  };
}

/** Satır/ızgara stres görselleri (`layout`, `rows`, `grids`, `blocks`) Wrapped kartı değildir. */
function isCardFixture(entry: Record<string, unknown>): boolean {
  return typeof entry.file === "string" && !("layout" in entry) && !("rows" in entry) && !("blocks" in entry);
}

function fixtureCases(): EvalCase[] {
  const expected = JSON.parse(readFileSync(join(FIXTURES_DIR, "expected.json"), "utf8")) as Record<string, unknown>;
  const cases: EvalCase[] = [];
  for (const [key, value] of Object.entries(expected)) {
    const entries = Array.isArray(value) ? value : [value];
    for (const raw of entries) {
      if (typeof raw !== "object" || raw === null) continue;
      const entry = raw as Record<string, unknown>;
      if (!isCardFixture(entry)) continue;
      cases.push({ label: `fixtures/${key}/${String(entry.file)}`, path: join(FIXTURES_DIR, String(entry.file)), truth: truthOf(entry) });
    }
  }
  return cases;
}

function dirCases(dir: string): EvalCase[] {
  const base = resolve(dir);
  const truth = JSON.parse(readFileSync(join(base, "truth.json"), "utf8")) as unknown;
  if (!Array.isArray(truth)) throw new Error(`${dir}/truth.json bir dizi olmalı.`);
  return truth.flatMap((raw) => {
    if (typeof raw !== "object" || raw === null) return [];
    const entry = raw as Record<string, unknown>;
    if (typeof entry.file !== "string" || entry.file.includes("/") || entry.file.includes(sep)) return [];
    return [{ label: `${dir}/${entry.file}`, path: join(base, entry.file), truth: truthOf(entry) }];
  });
}

interface Args {
  model: string | null;
  /** `undefined`: ortamdan ya da varsayılan; `""`: yedek kapalı. */
  fallbackModel: string | undefined;
  dirs: string[];
  fixtures: boolean;
}

function parseArgs(argv: string[]): Args {
  const dirs: string[] = [];
  let model: string | null = null;
  let fallbackModel: string | undefined;
  let fixtures = true;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--model") model = argv[++i] ?? null;
    else if (arg === "--fallback-model") fallbackModel = (argv[++i] ?? "").trim();
    else if (arg === "--dir") {
      const dir = argv[++i];
      if (dir) dirs.push(dir);
    } else if (arg === "--no-fixtures") fixtures = false;
    else throw new Error(`Bilinmeyen seçenek: ${arg}`);
  }
  return { model, fallbackModel, dirs, fixtures };
}

/** Bir değeri (okunan / beklenen) karşılaştırıp istatistiğe işler. */
function score(stats: FieldStats, truth: string | number | null, read: string | number | null, byKey: boolean, notes: string[], label: string): void {
  const hasTruth = truth !== null && truth !== "";
  const hasRead = read !== null && read !== "";
  if (hasTruth) stats.expected += 1;
  if (!hasTruth && !hasRead) return;
  if (!hasTruth) {
    stats.extra += 1;
    notes.push(`FAZLADAN ${label}: ${JSON.stringify(read)}`);
    return;
  }
  if (!hasRead) {
    stats.unread += 1;
    return;
  }
  const same = byKey ? normalizeName(String(read)) === normalizeName(String(truth)) : read === truth;
  if (same) {
    stats.lockedCorrect += 1;
    if (read === truth) stats.exact += 1;
  } else {
    stats.lockedWrong += 1;
    notes.push(`YANLIŞ ${label}: beklenen ${JSON.stringify(truth)}, okunan ${JSON.stringify(read)}`);
  }
}

function compare(truth: Truth, page: ReadPage, totals: Record<FieldName, FieldStats>): string[] {
  const notes: string[] = [];
  const artistLength = Math.max(truth.topArtists.length, page.topArtists.length);
  for (let i = 0; i < artistLength; i += 1) {
    score(totals.artists, truth.topArtists[i] ?? null, page.topArtists[i] ?? null, true, notes, `sanatçı #${i + 1}`);
  }
  const trackLength = Math.max(truth.topTracks.length, page.topTracks.length);
  for (let i = 0; i < trackLength; i += 1) {
    score(totals.trackTitles, truth.topTracks[i]?.title ?? null, page.topTracks[i]?.title ?? null, true, notes, `şarkı #${i + 1}`);
    score(totals.trackArtists, truth.topTracks[i]?.artist ?? null, page.topTracks[i]?.artist ?? null, true, notes, `şarkı sanatçısı #${i + 1}`);
  }
  score(totals.minutes, truth.minutes, page.minutes, false, notes, "dakika");
  // Tür birebir karşılaştırılır (boşluklar katlanmış hâliyle).
  score(totals.genre, truth.topGenre?.replace(/\s+/g, " ").trim() ?? null, page.topGenre, false, notes, "tür");
  return notes;
}

function rate(part: number, whole: number): string {
  return whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—";
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.log("GEMINI_API_KEY tanımlı değil; değerlendirme atlandı (hiçbir görsel gönderilmedi).");
    return 0;
  }
  const model = args.model ?? (process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL);
  if (!MODEL_PATTERN.test(model)) throw new Error("Model adı geçersiz karakter içeriyor.");
  const envFallback = process.env.GEMINI_FALLBACK_MODEL;
  const fallbackRaw = args.fallbackModel ?? (envFallback === undefined ? DEFAULT_GEMINI_FALLBACK_MODEL : envFallback.trim());
  if (fallbackRaw !== "" && !MODEL_PATTERN.test(fallbackRaw)) throw new Error("Yedek model adı geçersiz karakter içeriyor.");
  const fallbackModel = fallbackRaw === "" || fallbackRaw === model ? null : fallbackRaw;

  const cases: EvalCase[] = [];
  if (args.fixtures) cases.push(...fixtureCases());
  for (const dir of args.dirs) {
    if (isPrivatePath(dir)) {
      console.log(`ATLANDI (özel veri, asla gönderilmez): ${dir}`);
      continue;
    }
    cases.push(...dirCases(dir));
  }

  const reader = createGeminiReader({ apiKey, model, fallbackModel });
  const newTotals = () => Object.fromEntries(FIELDS.map((field) => [field, emptyStats()])) as Record<FieldName, FieldStats>;
  /** Yanıtı veren modele göre ayrı istatistik. */
  const totalsByModel = new Map<string, Record<FieldName, FieldStats>>();
  const answers = new Map<string, number>();
  let failures = 0;
  let skipped = 0;

  console.log(`Model: ${model} · yedek: ${fallbackModel ?? "yok"} · ${cases.length} görsel`);
  for (const testCase of cases) {
    if (isPrivatePath(testCase.path)) {
      skipped += 1;
      console.log(`ATLANDI (özel veri): ${testCase.label}`);
      continue;
    }
    const mimeType = mimeFor(testCase.path);
    if (!mimeType) {
      skipped += 1;
      console.log(`ATLANDI (desteklenmeyen tür): ${testCase.label}`);
      continue;
    }
    const bytes = new Uint8Array(readFileSync(testCase.path));
    const started = Date.now();
    try {
      const outcome = await reader.read({ bytes, mimeType }, AbortSignal.timeout(PER_IMAGE_TIMEOUT_MS), {
        deadlineAt: started + PER_IMAGE_TIMEOUT_MS,
      });
      const page = sanitizeWrappedRead(outcome.read);
      const totals = totalsByModel.get(outcome.model) ?? newTotals();
      totalsByModel.set(outcome.model, totals);
      answers.set(outcome.model, (answers.get(outcome.model) ?? 0) + 1);
      const notes = compare(testCase.truth, page, totals);
      console.log(`${notes.length === 0 ? "ok  " : "!!  "} ${testCase.label} (${outcome.model}${outcome.fallback ? ", yedek" : ""}, ${Date.now() - started} ms)`);
      for (const note of notes) console.log(`       ${note}`);
    } catch (error) {
      failures += 1;
      const reason = error instanceof ImageReaderError ? `${error.reason}${error.status ? ` (${error.status})` : ""}` : "unknown";
      console.log(`HATA ${testCase.label}: ${reason}`);
    }
  }

  let severe = 0;
  for (const [answeredBy, totals] of totalsByModel) {
    console.log(`\n[${answeredBy}] ${answers.get(answeredBy) ?? 0} görsel`);
    console.log("Alan            beklenen  kilitli-doğru  kilitli-YANLIŞ  okunamadı  fazladan  birebir");
    for (const field of FIELDS) {
      const s = totals[field];
      severe += s.lockedWrong + s.extra;
      console.log(
        `${field.padEnd(15)} ${String(s.expected).padStart(8)}  ${String(s.lockedCorrect).padStart(13)}  `
        + `${String(s.lockedWrong).padStart(14)}  ${String(s.unread).padStart(9)}  ${String(s.extra).padStart(8)}  `
        + `${rate(s.exact, s.lockedCorrect).padStart(7)}`,
      );
    }
    console.log(`Kapsam (kilitli-doğru / beklenen): ${rate(
      FIELDS.reduce((sum, f) => sum + totals[f].lockedCorrect, 0),
      FIELDS.reduce((sum, f) => sum + totals[f].expected, 0),
    )}`);
  }
  console.log(`\nOkuma hatası: ${failures} · atlanan: ${skipped}`);
  if (severe > 0) {
    console.log(`AĞIR: ${severe} kilitli-yanlış ya da fazladan değer.`);
    return 1;
  }
  return 0;
}

main().then((code) => {
  process.exitCode = code;
}, (error: unknown) => {
  console.error(error instanceof Error ? error.message : "Değerlendirme başarısız.");
  process.exitCode = 1;
});
