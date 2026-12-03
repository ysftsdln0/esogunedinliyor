import { createHash } from "node:crypto";
import { en, Faker } from "@faker-js/faker";
import { asc, sql } from "drizzle-orm";
import { REVEAL_AT } from "../src/config/site";
import { isOtherDepartment } from "../src/lib/departments";
import type { Db } from "../src/server/db";
import { normalizeName } from "../src/server/normalize";
import {
  artists, departments, events, faculties, submissions, submissionArtists, submissionTracks, tracks,
} from "../src/server/schema";

interface SeedOptions {
  count: number;
  seed: number;
  reset?: boolean;
}

export interface SeedGuardOptions {
  nodeEnv: string | undefined;
  databaseUrl: string | undefined;
  allowProduction?: boolean;
  allowRemote?: boolean;
}

const LOCAL_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** Üretim ortamında veya uzak veritabanında yanlışlıkla sentetik veri üretimini engeller. */
export function assertSafeSeedTarget(options: SeedGuardOptions): string {
  if (options.nodeEnv === "production" && !options.allowProduction) {
    throw new Error("NODE_ENV=production iken sentetik veri üretimi reddedildi (--allow-production gerekir).");
  }
  if (!options.databaseUrl) {
    throw new Error("DATABASE_URL tanımlı değil.");
  }
  let parsed: URL;
  try {
    parsed = new URL(options.databaseUrl);
  } catch {
    throw new Error("DATABASE_URL geçerli bir bağlantı adresi değil.");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOCAL_DATABASE_HOSTS.has(host) && !options.allowRemote) {
    throw new Error(
      `Uzak veritabanı hostu (${host || "boş"}) için sentetik veri üretimi reddedildi (--allow-remote gerekir).`,
    );
  }
  return options.databaseUrl;
}

const ARTIST_COUNT = 400;
const TRACK_COUNT = 1500;
const BATCH_SIZE = 250;
const RARE_ARTISTS = 12;
const FIXTURE_PREFIX = "9cd712ea-42ab-4";
const DAY = 24 * 60 * 60 * 1000;
const FIRST_DATE = Date.parse(REVEAL_AT) - 17 * DAY;

const SMALL_FACULTIES = ["ilahiyat", "sanat-tasarim"];
const FACULTY_WEIGHTS: Record<string, number> = {
  "muhendislik-mimarlik": 26,
  tip: 13,
  iibf: 12,
  egitim: 10,
  "saglik-bilimleri": 8,
  "insan-toplum-bilimleri": 8,
  fen: 6,
  ziraat: 4,
  turizm: 4,
  hukuk: 4,
  "dis-hekimligi": 3,
};

/** Kalabalık bölümler; listede olmayan bölümler 4, "Diğer bölüm" satırları 1 ağırlık alır. */
const DEPARTMENT_WEIGHTS: Record<string, number> = {
  "bilgisayar-muhendisligi": 9,
  "makine-muhendisligi": 7,
  "elektrik-elektronik-muhendisligi": 7,
  "endustri-muhendisligi": 6,
  isletme: 7,
  psikoloji: 6,
  hemsirelik: 6,
};

/**
 * Bölüm, fakültesinin bölümleri arasından gönderim anahtarının özetiyle seçilir;
 * faker dizisini tüketmez, böylece mevcut tohumların diğer alanları değişmez.
 */
function pickDepartment(key: string, options: readonly { value: string; weight: number }[]): string {
  const total = options.reduce((sum, option) => sum + option.weight, 0);
  const roll = (createHash("sha256").update(`department:${key}`).digest().readUInt32BE(0) / 2 ** 32) * total;
  let cumulative = 0;
  for (const option of options) {
    cumulative += option.weight;
    if (roll < cumulative) return option.value;
  }
  return options[options.length - 1].value;
}

const YEARS = [
  { value: "hazirlik", weight: 6 },
  { value: "1", weight: 27 },
  { value: "2", weight: 22 },
  { value: "3", weight: 19 },
  { value: "4", weight: 17 },
  { value: "yuksek-lisans", weight: 4 },
  { value: "doktora", weight: 1 },
  { value: null, weight: 4 },
];

const GENRES = [
  { value: "Türkçe rap", weight: 23 },
  { value: "Pop", weight: 18 },
  { value: "Alternatif / indie", weight: 13 },
  { value: "Rock", weight: 11 },
  { value: "Arabesk", weight: 6 },
  { value: "Elektronik", weight: 5 },
  { value: "Caz", weight: 4 },
  { value: null, weight: 20 },
];

const FAILED_EVENTS = ["duplicate_rejected", "rate_limited", "bot_check_fail"] as const;
type Event = typeof events.$inferInsert;

function fixtureId(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex");
  return `${FIXTURE_PREFIX}${hash.slice(0, 3)}-a${hash.slice(3, 6)}-${hash.slice(6, 18)}`;
}

function catalogName(kind: string, index: number): string {
  return `${kind} ${String(index + 1).padStart(3, "0")}`;
}

async function chunks<T>(rows: T[], insert: (batch: T[]) => PromiseLike<unknown>) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    await insert(rows.slice(i, i + BATCH_SIZE));
  }
}

export async function seedFakeData(db: Db, { count, seed, reset = false }: SeedOptions) {
  const faker = new Faker({ locale: [en], seed });

  return db.transaction(async (tx) => {
    // Serialize fixture runs so overlapping seed and reset commands have predictable results.
    await tx.execute(sql`select pg_advisory_xact_lock(1670287646)`);
    if (reset) {
      const pattern = `${FIXTURE_PREFIX}%`;
      await tx.delete(events).where(sql`${events.id}::text like ${pattern}`);
      await tx.delete(submissions).where(sql`${submissions.id}::text like ${pattern}`);
    }

    const facultyRows = await tx.select({ id: faculties.id }).from(faculties).orderBy(asc(faculties.id));
    const facultyWeights = facultyRows.filter(({ id }) => !SMALL_FACULTIES.includes(id))
      .map(({ id }) => ({ value: id, weight: FACULTY_WEIGHTS[id] ?? 2 }));
    const smallFacultyIds = facultyRows.map(({ id }) => id).filter((id) => SMALL_FACULTIES.includes(id));
    if (facultyWeights.length === 0 || smallFacultyIds.length !== SMALL_FACULTIES.length) {
      throw new Error("Fakülte kayıtları eksik. Önce npm run db:migrate çalıştırın.");
    }

    const departmentRows = await tx.select({ id: departments.id, facultyId: departments.facultyId })
      .from(departments).orderBy(asc(departments.id));
    const departmentsByFaculty = new Map<string, { value: string; weight: number }[]>();
    for (const { id, facultyId } of departmentRows) {
      const options = departmentsByFaculty.get(facultyId) ?? [];
      options.push({ value: id, weight: isOtherDepartment(id) ? 1 : DEPARTMENT_WEIGHTS[id] ?? 4 });
      departmentsByFaculty.set(facultyId, options);
    }
    if (facultyRows.some(({ id }) => !departmentsByFaculty.has(id))) {
      throw new Error("Bölüm kayıtları eksik. Önce npm run db:migrate çalıştırın.");
    }

    const artistCatalog = Array.from({ length: ARTIST_COUNT }, (_, index) => {
      const name = catalogName("Sanatçı", index);
      return { id: fixtureId(`artist:${index}`), name, nameNorm: normalizeName(name) };
    });
    const trackCatalog = Array.from({ length: TRACK_COUNT }, (_, index) => {
      const title = catalogName("Şarkı", index);
      return {
        id: fixtureId(`track:${index}`), title, titleNorm: normalizeName(title),
        artistId: artistCatalog[index % ARTIST_COUNT].id,
      };
    });
    await chunks(artistCatalog, (rows) => tx.insert(artists).values(rows).onConflictDoNothing({ target: artists.id }));
    await chunks(trackCatalog, (rows) => tx.insert(tracks).values(rows).onConflictDoNothing({ target: tracks.id }));

    const artistWeights = Array.from({ length: ARTIST_COUNT - RARE_ARTISTS }, (_, index) => ({
      value: index,
      weight: 1 / (index + 1) ** 1.05,
    }));

    function makeFixture(index: number) {
      const key = `${seed}:${index}`;
      const id = fixtureId(`submission:${key}`);
      const flagged = index % 100 < 3;
      const normal = faker.number.float({ min: Number.EPSILON, max: 1 });
      const angle = 2 * Math.PI * faker.number.float();
      const logNormal = Math.sqrt(-2 * Math.log(normal)) * Math.cos(angle);
      const minutes = flagged
        ? faker.number.int({ min: 300_001, max: 525_600 })
        : Math.min(300_000, Math.round(30_000 * Math.exp(0.65 * logNormal - 0.65 ** 2 / 2)));
      const smallFaculty = index >= 3 && index < 3 + RARE_ARTISTS;
      const facultyId = smallFaculty
        ? smallFacultyIds[(index - 3) % smallFacultyIds.length]
        : faker.helpers.weightedArrayElement(facultyWeights);
      const departmentId = pickDepartment(key, departmentsByFaculty.get(facultyId) ?? []);
      const createdAt = new Date(FIRST_DATE + faker.number.int({ min: 0, max: DAY * 5 }));
      // ~%70 görselden okuma (sunucuda Gemini), ~%30 elle giriş; okumada 0–3 düzeltilmiş alan.
      const entryMethod = index % 10 < 7 ? "ocr" as const : "manual" as const;
      const row = {
        id, minutes, facultyId, departmentId, createdAt, flagged, entryMethod,
        ocrCorrections: entryMethod === "ocr" ? index % 4 : 0,
        tokenHash: createHash("sha256").update(`wrapped-fixture:${id}`).digest(),
        topGenre: faker.helpers.weightedArrayElement(GENRES),
        classYear: faker.helpers.weightedArrayElement(YEARS),
      };

      const preferred = new Set<number>();
      while (preferred.size < (smallFaculty ? 4 : 5)) {
        preferred.add(faker.helpers.weightedArrayElement(artistWeights));
      }
      if (smallFaculty) preferred.add(ARTIST_COUNT - RARE_ARTISTS + index - 3);
      const artistIndices = [...preferred];
      const artistRanks = artistIndices.map((artistIndex, rank) => ({
        submissionId: id, rank: rank + 1, artistId: artistCatalog[artistIndex].id,
      }));
      const trackRanks = faker.helpers.shuffle(artistIndices).map((artistIndex, rank) => {
        const maxOffset = Math.floor((TRACK_COUNT - 1 - artistIndex) / ARTIST_COUNT);
        const trackIndex = artistIndex + ARTIST_COUNT * faker.number.int({ min: 0, max: maxOffset });
        return { submissionId: id, rank: rank + 1, trackId: trackCatalog[trackIndex].id };
      });

      const eventRows: Event[] = [];
      const logEvent = (type: Event["type"], offsetMs: number) => {
        eventRows.push({
          id: fixtureId(`event:${key}:${type}`),
          type,
          createdAt: new Date(createdAt.getTime() + offsetMs),
          meta: { synthetic: true },
        });
      };
      logEvent("submit_ok", 0);
      if (flagged) logEvent("flagged", 0);
      if (faker.number.float() < 0.09) logEvent("spotify_miss", -500);
      if (faker.number.float() < 0.1) logEvent(faker.helpers.arrayElement(FAILED_EVENTS), -DAY / 4);

      return { row, artistRanks, trackRanks, eventRows };
    }

    let inserted = 0;
    for (let offset = 0; offset < count; offset += BATCH_SIZE) {
      const batch = Array.from({ length: Math.min(count - offset, BATCH_SIZE) }, (_, i) => makeFixture(offset + i));
      const newRows = await tx.insert(submissions).values(batch.map(({ row }) => row))
        .onConflictDoNothing({ target: submissions.id }).returning({ id: submissions.id });
      const newIds = new Set(newRows.map(({ id }) => id));
      const added = batch.filter(({ row }) => newIds.has(row.id));
      inserted += added.length;
      await chunks(added.flatMap(({ artistRanks }) => artistRanks), (rows) => tx.insert(submissionArtists).values(rows));
      await chunks(added.flatMap(({ trackRanks }) => trackRanks), (rows) => tx.insert(submissionTracks).values(rows));
      await chunks(added.flatMap(({ eventRows }) => eventRows), (rows) => tx.insert(events).values(rows));
    }
    return { inserted };
  });
}
