import { randomBytes } from "node:crypto";
import { and, count, eq, lte, min, sql } from "drizzle-orm";
import { REVEAL_AT } from "../src/config/site";
import type { Db } from "../src/server/db";
import { artists, submissions, submissionArtists, submissionTracks, tracks } from "../src/server/schema";
import { readRevealedCampusStats } from "../src/server/stats";
import { lockSubmissions } from "../src/server/submit-lock";
import {
  balancePlan, type Catalog, CLONE_PREFIX, cloneId, cloneTemplates, compareViews, createRng, expandPlan, formatComparison,
  minutesPercentShift, modelCampus, planClones, type RankedItem, type RankingView, refinePlan, type SourceSubmission,
  type ViewDiff,
} from "./seed-clone-plan";

const BATCH_SIZE = 250;
const CLONE_PATTERN = `${CLONE_PREFIX}%`;
const isClone = sql`${submissions.id}::text like ${CLONE_PATTERN}`;
const isNotClone = sql`${submissions.id}::text not like ${CLONE_PATTERN}`;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface CloneOptions {
  count: number;
  seed: number;
  /** `false`: her denemede geri alınır (kuru çalıştırma). */
  commit: boolean;
  maxAttempts: number;
  /** Orantılılık dengesinin adım bütçesi (deneme başına; 0 = dengeleme yok). */
  maxBalanceSteps?: number;
  /** Fark güdümlü yerel aramanın adım bütçesi (deneme başına). */
  maxRefineSteps?: number;
  /** Test için sabit "şimdi"; verilmezse `new Date()`. */
  now?: Date;
  log?: (line: string) => void;
}

export interface CloneReport {
  committed: boolean;
  seed: number;
  attempt: number;
  inserted: number;
  eligibleSources: number;
  realParticipants: number;
  before: RankingView;
  after: RankingView;
  diffs: ViewDiff[];
  simulatorDiffs: ViewDiff[];
  refineSteps: number;
  /** Bir gerçek gönderimin en çok kopyalandığı sayı. */
  maxCopies: number;
  minutesShift: { max: number; mean: number };
}

/** Transaction'ı geri almak için fırlatılır; sonucu dışarı taşır. */
class Rollback<T> extends Error {
  constructor(readonly result: T) {
    super("rollback");
  }
}

async function chunks<T>(rows: readonly T[], insert: (batch: T[]) => PromiseLike<unknown>) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) await insert(rows.slice(i, i + BATCH_SIZE));
}

function statsTime(now: Date): Date {
  return new Date(Math.max(now.getTime(), Date.parse(REVEAL_AT)));
}

interface RealData {
  rows: SourceSubmission[];
  catalog: Catalog;
  earliest: Date;
}

async function readRealData(tx: Tx, now: Date): Promise<RealData> {
  const realWhere = and(eq(submissions.flagged, false), lte(submissions.createdAt, now), isNotClone);
  const [submissionRows, artistRows, trackRows, [{ earliest }]] = await Promise.all([
    tx.select({
      id: submissions.id, facultyId: submissions.facultyId, departmentId: submissions.departmentId,
      classYear: submissions.classYear, minutes: submissions.minutes, topGenre: submissions.topGenre,
    }).from(submissions).where(realWhere).orderBy(submissions.id),
    tx.select({
      submissionId: submissionArtists.submissionId, rank: submissionArtists.rank, id: artists.id, name: artists.name,
    }).from(submissionArtists)
      .innerJoin(submissions, eq(submissions.id, submissionArtists.submissionId))
      .innerJoin(artists, eq(artists.id, submissionArtists.artistId))
      .where(realWhere)
      .orderBy(submissionArtists.submissionId, submissionArtists.rank),
    tx.select({
      submissionId: submissionTracks.submissionId, rank: submissionTracks.rank, id: tracks.id, title: tracks.title,
      artistId: artists.id, artistName: artists.name,
    }).from(submissionTracks)
      .innerJoin(submissions, eq(submissions.id, submissionTracks.submissionId))
      .innerJoin(tracks, eq(tracks.id, submissionTracks.trackId))
      .innerJoin(artists, eq(artists.id, tracks.artistId))
      .where(realWhere)
      .orderBy(submissionTracks.submissionId, submissionTracks.rank),
    tx.select({ earliest: min(submissions.createdAt) }).from(submissions).where(realWhere),
  ]);

  const artistNames = new Map<string, string>();
  const trackInfo = new Map<string, { title: string; artistId: string }>();
  const artistLists = new Map<string, RankedItem[]>();
  const trackLists = new Map<string, RankedItem[]>();
  for (const { submissionId, rank, id, name } of artistRows) {
    artistNames.set(id, name);
    const list = artistLists.get(submissionId) ?? [];
    list.push({ rank, id });
    artistLists.set(submissionId, list);
  }
  for (const { submissionId, rank, id, title, artistId, artistName } of trackRows) {
    artistNames.set(artistId, artistName);
    trackInfo.set(id, { title, artistId });
    const list = trackLists.get(submissionId) ?? [];
    list.push({ rank, id });
    trackLists.set(submissionId, list);
  }
  return {
    rows: submissionRows.map((row) => ({
      ...row, artists: artistLists.get(row.id) ?? [], tracks: trackLists.get(row.id) ?? [],
    })),
    catalog: { artists: artistNames, tracks: trackInfo },
    earliest: earliest ?? now,
  };
}

async function insertClones(tx: Tx, clones: readonly SourceSubmission[], earliest: Date, now: Date, rng: () => number) {
  const ids = new Set<string>();
  const span = Math.max(0, now.getTime() - earliest.getTime());
  const prepared = clones.map((clone) => {
    let id = cloneId(rng);
    while (ids.has(id)) id = cloneId(rng);
    ids.add(id);
    return {
      row: {
        id,
        tokenHash: randomBytes(32),
        facultyId: clone.facultyId,
        departmentId: clone.departmentId,
        classYear: clone.classYear,
        minutes: clone.minutes,
        topGenre: clone.topGenre,
        flagged: false,
        entryMethod: "ocr" as const,
        ocrCorrections: 0,
        contentHash: null,
        firstName: null,
        lastName: null,
        createdAt: new Date(earliest.getTime() + Math.floor(rng() * (span + 1))),
      },
      artists: clone.artists.map(({ rank, id: artistId }) => ({ submissionId: id, rank, artistId })),
      tracks: clone.tracks.map(({ rank, id: trackId }) => ({ submissionId: id, rank, trackId })),
    };
  });
  await chunks(prepared.map(({ row }) => row), (rows) => tx.insert(submissions).values(rows));
  await chunks(prepared.flatMap(({ artists: rows }) => rows), (rows) => tx.insert(submissionArtists).values(rows));
  await chunks(prepared.flatMap(({ tracks: rows }) => rows), (rows) => tx.insert(submissionTracks).values(rows));
}

async function attemptClone(db: Db, options: CloneOptions, seed: number, attempt: number): Promise<CloneReport> {
  const now = options.now ?? new Date();
  const at = statsTime(now);
  try {
    return await db.transaction(async (tx) => {
      // Canlı gönderimlerle sıralanır: önce/sonra okumaları arasında gerçek satır eklenmez.
      await lockSubmissions(tx);
      const [{ existing }] = await tx.select({ existing: count() }).from(submissions).where(isClone);
      if (existing > 0) {
        throw new Error(`Veritabanında zaten ${existing} klon gönderim var; önce --undo --commit çalıştırın.`);
      }

      const before = await readRevealedCampusStats(tx, at);
      const real = await readRealData(tx, now);
      const model = modelCampus(real.rows, real.catalog);
      const simulatorDiffs = compareViews(before, model.view, 0);
      const templates = cloneTemplates(real.rows, model);
      if (templates.length === 0) throw new Error("Klonlanabilecek gerçek gönderim yok (yayımlanan fakülte/bölüm bulunamadı).");

      const rng = createRng(seed);
      const plan = planClones(templates, options.count, rng);
      balancePlan(plan, real.rows, model, rng, options.maxBalanceSteps ?? 200_000);
      const refined = refinePlan(plan, real.rows, real.catalog, model.view, rng, options.maxRefineSteps ?? 3000);
      const clones = expandPlan(refined.plan);
      await insertClones(tx, clones, real.earliest, now, rng);

      const after = await readRevealedCampusStats(tx, at);
      const report: CloneReport = {
        committed: options.commit,
        seed,
        attempt,
        inserted: clones.length,
        eligibleSources: templates.length,
        realParticipants: real.rows.length,
        before,
        after,
        diffs: compareViews(before, after),
        simulatorDiffs,
        refineSteps: refined.steps,
        maxCopies: Math.max(...refined.plan.counts),
        minutesShift: minutesPercentShift(real.rows.map(({ minutes }) => minutes), clones.map(({ minutes }) => minutes)),
      };
      if (report.diffs.length > 0 || !options.commit) throw new Rollback({ ...report, committed: false });
      return report;
    }, { isolationLevel: "repeatable read" });
  } catch (error) {
    if (error instanceof Rollback) return (error as Rollback<CloneReport>).result;
    throw error;
  }
}

export function describeReport(report: CloneReport): string {
  const lines = [
    `Deneme ${report.attempt} (tohum ${report.seed}): ${report.inserted} klon, ${report.eligibleSources}`
      + ` klonlanabilir kaynak / ${report.realParticipants} gerçek gönderim, kaynak başına en çok`
      + ` ${report.maxCopies} kopya, yerel arama ${report.refineSteps} adım.`,
    formatComparison(report.before, report.after),
    "",
    `Bilgi: gerçek kullanıcıların dakika "ilk %" kayması en fazla ${report.minutesShift.max} puan,`
      + ` ortalama ${report.minutesShift.mean.toFixed(2)} puan.`,
  ];
  if (report.simulatorDiffs.length > 0) {
    lines.push(`Uyarı: bellek benzetimi başlangıçta veritabanından ${report.simulatorDiffs.length} noktada ayrışıyor`
      + ` (kapı yine veritabanı sonucuna bakar): ${report.simulatorDiffs.slice(0, 5).map(formatDiff).join("; ")}`);
  }
  if (report.diffs.length > 0) {
    lines.push("Yayımlanan sonuç değişti, geri alındı:", ...report.diffs.map((diff) => `  - ${formatDiff(diff)}`));
  } else {
    lines.push(report.committed ? "Kapı geçti, klonlar kaydedildi (COMMIT)." : "Kapı geçti; kuru çalıştırma, geri alındı (ROLLBACK).");
  }
  return lines.join("\n");
}

function formatDiff({ section, message }: ViewDiff): string {
  return `${section}: ${message}`;
}

/**
 * Klon üretimi. Her deneme tek transaction'dır: önce/sonra kampüs sonucu aynı
 * transaction'da okunur; sıralama değişirse veya pay toleransı aşılırsa geri alınır ve
 * sonraki tohum denenir. Kapıyı geçen ilk deneme `commit` ise kaydedilir, değilse geri alınır.
 */
export async function cloneSubmissions(db: Db, options: CloneOptions): Promise<CloneReport> {
  const log = options.log ?? console.log;
  let last: CloneReport | null = null;
  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    const seed = (options.seed + attempt - 1) >>> 0;
    const report = await attemptClone(db, options, seed, attempt);
    last = report;
    if (report.diffs.length === 0) {
      log(describeReport(report));
      return report;
    }
    log(`Deneme ${attempt} (tohum ${seed}) reddedildi: ${report.diffs.map(formatDiff).join("; ")}`);
  }
  if (last) log(describeReport(last));
  throw new Error(`${options.maxAttempts} denemede yayımlanan sonucu koruyan bir klon kümesi bulunamadı; hiçbir şey yazılmadı.`);
}

export interface UndoReport {
  committed: boolean;
  deleted: number;
  participantsBefore: number;
  participantsAfter: number;
}

/** `CLONE_PREFIX` kimlikli tüm gönderimleri siler (sanatçı/şarkı sıraları cascade ile gider). */
export async function undoClones(db: Db, { commit }: { commit: boolean }): Promise<UndoReport> {
  try {
    return await db.transaction(async (tx) => {
      await lockSubmissions(tx);
      const participants = async () => {
        const [{ value }] = await tx.select({ value: count() }).from(submissions).where(eq(submissions.flagged, false));
        return value;
      };
      const participantsBefore = await participants();
      const deleted = await tx.delete(submissions).where(isClone).returning({ id: submissions.id });
      const report = { committed: commit, deleted: deleted.length, participantsBefore, participantsAfter: await participants() };
      if (!commit) throw new Rollback(report);
      return report;
    });
  } catch (error) {
    if (error instanceof Rollback) return (error as Rollback<UndoReport>).result;
    throw error;
  }
}
