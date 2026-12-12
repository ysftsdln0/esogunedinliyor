/**
 * `seed:clone` için saf (veritabanısız) yardımcılar: gerçek gönderimlerden klon planı,
 * yayımlanan sonucun bellekte benzetimi ve önce/sonra karşılaştırması.
 *
 * Benzetim `src/server/stats.ts` hesabının sıralamayla ilgili kısmını aynı kurallarla
 * (`compareRank`, `departmentVisibility`, `selectNicheArtists`, tür grupları) yeniden
 * kurar. Yalnızca adayları ucuzca elemek içindir; asıl kapı veritabanında
 * `readRevealedCampusStats` ile önce/sonra karşılaştırmasıdır.
 */
import { SITE } from "../src/config/site";
import { genreCanonicalKey } from "../src/lib/normalize";
import {
  compareRank, departmentVisibility, GENRE_MINIMUM, meetsGroupThreshold, ORG_GROUP_MINIMUM, selectNicheArtists, TOP_LIMIT,
  topPercent, type DepartmentVisibility,
} from "../src/server/stats-math";

/** Klon satırlarının kimlik öneki (`seed-fake-data` FIXTURE_PREFIX'inden farklı). */
export const CLONE_PREFIX = "c1013e00-5eed-4";
/** Pay (topListShare, tür payı) farkı için varsayılan tolerans. */
export const SHARE_TOLERANCE = 0.03;
/** Bu sayıda veya daha az gerçek dinleyicisi olan sanatçı/şarkı klonlara kopyalanmaz. */
export const MAX_PRIVATE_LISTENERS = 2;
const OTHER_GENRE = "Diğer";

export interface RankedItem {
  rank: number;
  id: string;
}

/** Klonlanabilecek (veya benzetimde sayılan) bir gönderim. */
export interface SourceSubmission {
  id: string;
  facultyId: string;
  departmentId: string | null;
  classYear: string | null;
  minutes: number;
  topGenre: string | null;
  artists: readonly RankedItem[];
  tracks: readonly RankedItem[];
}

export interface Catalog {
  artists: ReadonlyMap<string, string>;
  tracks: ReadonlyMap<string, { title: string; artistId: string }>;
}

/** `CampusStats`'ın sıralama kapısının baktığı alt kümesi; `CampusStats` buna atanabilir. */
export interface RankingView {
  participants: number;
  totalMinutes: number;
  avgMinutes: number;
  topArtists: readonly { name: string; listeners: number; topListShare: number; firstPlaceCount: number }[];
  topTracks: readonly { title: string; artist: string; listeners: number; topListShare: number }[];
  genres: readonly { name: string; share: number }[];
  faculties: readonly { id: string; avgMinutes: number; topArtist: string }[];
  departments: readonly { id: string; avgMinutes: number; topArtist: string }[];
  nicheArtists: readonly { name: string; listeners: number }[];
}

/** Belirlenimci 32 bit sözde rastgele üreteç (mulberry32); `[0, 1)` döndürür. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomInt(rng: () => number, maxExclusive: number): number {
  return Math.floor(rng() * maxExclusive);
}

/** `CLONE_PREFIX` ile başlayan, geçerli biçimli bir UUID. */
export function cloneId(rng: () => number): string {
  const hex = Array.from({ length: 18 }, () => randomInt(rng, 16).toString(16)).join("");
  return `${CLONE_PREFIX}${hex.slice(0, 3)}-a${hex.slice(3, 6)}-${hex.slice(6, 18)}`;
}

export function isCloneId(id: string): boolean {
  return id.startsWith(CLONE_PREFIX);
}

function cleanGenre(value: string | null): string | null {
  if (value === null) return null;
  // SQL tarafı: btrim(regexp_replace(..., '[[:space:]]+', ' ')), ardından NFKC + boşluk sadeleştirme.
  const name = value.replace(/\s+/g, " ").trim().normalize("NFKC").replace(/\s+/g, " ").trim();
  return name.length > 0 ? name : null;
}

function countListeners(rows: readonly SourceSubmission[], pick: (row: SourceSubmission) => readonly RankedItem[]) {
  const counts = new Map<string, { id: string; listeners: number; firstPlaceCount: number }>();
  for (const row of rows) {
    const seen = new Set<string>();
    for (const { id, rank } of pick(row)) {
      let entry = counts.get(id);
      if (!entry) {
        entry = { id, listeners: 0, firstPlaceCount: 0 };
        counts.set(id, entry);
      }
      if (!seen.has(id)) entry.listeners += 1;
      seen.add(id);
      if (rank === 1) entry.firstPlaceCount += 1;
    }
  }
  return counts;
}

interface GenreSummary {
  shares: { name: string; share: number }[];
  publishedKeys: Set<string>;
  otherPublished: boolean;
}

function summarizeGenres(rows: readonly SourceSubmission[]): GenreSummary {
  const groups = new Map<string, { participants: number; spellings: Map<string, number> }>();
  let total = 0;
  for (const row of rows) {
    const name = cleanGenre(row.topGenre);
    if (name === null) continue;
    total += 1;
    const key = genreCanonicalKey(name);
    let group = groups.get(key);
    if (!group) {
      group = { participants: 0, spellings: new Map() };
      groups.set(key, group);
    }
    group.participants += 1;
    group.spellings.set(name, (group.spellings.get(name) ?? 0) + 1);
  }
  const empty = { shares: [], publishedKeys: new Set<string>(), otherPublished: false };
  if (!meetsGroupThreshold(total, GENRE_MINIMUM)) return empty;

  const otherKey = genreCanonicalKey(OTHER_GENRE);
  const published: { name: string; participants: number }[] = [];
  const publishedKeys = new Set<string>();
  let otherParticipants = 0;
  for (const [key, { participants, spellings }] of groups) {
    if (key === otherKey || !meetsGroupThreshold(participants)) {
      otherParticipants += participants;
      continue;
    }
    let bestName = "";
    let bestCount = -1;
    for (const [spelling, count] of spellings) {
      if (count > bestCount || (count === bestCount && spelling < bestName)) {
        bestName = spelling;
        bestCount = count;
      }
    }
    published.push({ name: bestName, participants });
    publishedKeys.add(key);
  }
  const otherPublished = meetsGroupThreshold(otherParticipants);
  if (otherPublished) published.push({ name: OTHER_GENRE, participants: otherParticipants });
  const publishedTotal = published.reduce((sum, row) => sum + row.participants, 0);
  return {
    shares: published
      .map(({ name, participants }) => ({ name, share: participants / publishedTotal }))
      .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name, "tr")),
    publishedKeys,
    otherPublished,
  };
}

function leaderNames(
  rows: readonly SourceSubmission[],
  groupOf: (row: SourceSubmission) => string | null,
  catalog: Catalog,
): Map<string, string> {
  const byGroup = new Map<string, SourceSubmission[]>();
  for (const row of rows) {
    const group = groupOf(row);
    if (group === null) continue;
    const list = byGroup.get(group) ?? [];
    list.push(row);
    byGroup.set(group, list);
  }
  const leaders = new Map<string, string>();
  for (const [group, list] of byGroup) {
    const [leader] = [...countListeners(list, ({ artists }) => artists).values()].sort(compareRank);
    leaders.set(group, leader ? catalog.artists.get(leader.id) ?? "" : "");
  }
  return leaders;
}

function averageMinutes(rows: readonly SourceSubmission[]): number {
  return Math.round(rows.reduce((sum, { minutes }) => sum + minutes, 0) / rows.length);
}

function groupBy(rows: readonly SourceSubmission[], key: (row: SourceSubmission) => string | null) {
  const groups = new Map<string, SourceSubmission[]>();
  for (const row of rows) {
    const value = key(row);
    if (value === null) continue;
    const list = groups.get(value) ?? [];
    list.push(row);
    groups.set(value, list);
  }
  return groups;
}

/** Türün yayımlanan kovası: yayımlanan grubun anahtarı, "Diğer" anahtarı veya `NULL`. */
function genreBucket(topGenre: string | null, genres: GenreSummary): string | null {
  const name = cleanGenre(topGenre);
  if (name === null) return null;
  const key = genreCanonicalKey(name);
  if (genres.publishedKeys.has(key)) return key;
  return genres.otherPublished ? genreCanonicalKey(OTHER_GENRE) : null;
}

export interface CampusModel {
  view: RankingView;
  artistListeners: ReadonlyMap<string, number>;
  trackListeners: ReadonlyMap<string, number>;
  facultyParticipants: ReadonlyMap<string, number>;
  departmentVisibility: ReadonlyMap<string, DepartmentVisibility>;
  /** Tamamlayıcı gizlemeyle saklanan bölümü olan fakülteler. */
  complementaryFaculties: ReadonlySet<string>;
  genres: GenreSummary;
}

/**
 * Yayımlanan kampüs sonucunun bellekte benzetimi. `rows` sayılan (işaretsiz, tarihi
 * gelmiş) tüm gönderimlerdir. `faculty -> department` eşleşmesi satırlardan okunur.
 */
export function modelCampus(rows: readonly SourceSubmission[], catalog: Catalog): CampusModel {
  const participants = rows.length;
  const totalMinutes = rows.reduce((sum, { minutes }) => sum + minutes, 0);
  const artistCounts = countListeners(rows, ({ artists }) => artists);
  const trackCounts = countListeners(rows, ({ tracks }) => tracks);
  const byFaculty = groupBy(rows, ({ facultyId }) => facultyId);
  const byDepartment = groupBy(rows, ({ departmentId }) => departmentId);
  const facultyParticipants = new Map([...byFaculty].map(([id, list]) => [id, list.length]));
  const facultyOfDepartment = new Map<string, string>();
  for (const { departmentId, facultyId } of rows) {
    if (departmentId !== null) facultyOfDepartment.set(departmentId, facultyId);
  }
  const visibility = departmentVisibility(
    [...byDepartment].map(([id, list]) => ({ id, facultyId: facultyOfDepartment.get(id) ?? "", participants: list.length })),
    facultyParticipants,
    ORG_GROUP_MINIMUM,
  );
  const complementaryFaculties = new Set<string>();
  for (const [id, status] of visibility) {
    const facultyId = facultyOfDepartment.get(id);
    if (status === "complementary" && facultyId) complementaryFaculties.add(facultyId);
  }
  const genres = summarizeGenres(rows);
  const artistListeners = new Map([...artistCounts].map(([id, { listeners }]) => [id, listeners]));
  const trackListeners = new Map([...trackCounts].map(([id, { listeners }]) => [id, listeners]));
  const model = {
    artistListeners, trackListeners, facultyParticipants, departmentVisibility: visibility, complementaryFaculties, genres,
  };
  if (!meetsGroupThreshold(participants)) {
    return {
      ...model,
      view: {
        participants, totalMinutes: 0, avgMinutes: 0, topArtists: [], topTracks: [], genres: [],
        faculties: [], departments: [], nicheArtists: [],
      },
    };
  }

  const publishedFaculties = [...byFaculty].filter(([, list]) => meetsGroupThreshold(list.length, ORG_GROUP_MINIMUM));
  const facultyLeaders = leaderNames(
    rows.filter(({ facultyId }) => meetsGroupThreshold(facultyParticipants.get(facultyId) ?? 0, ORG_GROUP_MINIMUM)),
    ({ facultyId }) => facultyId,
    catalog,
  );
  const publishedDepartments = [...byDepartment].filter(([id]) => visibility.get(id) === "visible");
  const departmentLeaders = leaderNames(
    rows.filter(({ departmentId }) => departmentId !== null && visibility.get(departmentId) === "visible"),
    ({ departmentId }) => departmentId,
    catalog,
  );
  const byAvg = (a: { id: string; avgMinutes: number }, b: { id: string; avgMinutes: number }) =>
    b.avgMinutes - a.avgMinutes || a.id.localeCompare(b.id);
  const artistRows = [...artistCounts.values()].map((entry) => ({
    ...entry, name: catalog.artists.get(entry.id) ?? "", imageUrl: null,
  }));

  return {
    ...model,
    view: {
      participants,
      totalMinutes,
      avgMinutes: Math.round(totalMinutes / participants),
      topArtists: [...artistRows].sort(compareRank).slice(0, TOP_LIMIT).map(({ name, listeners, firstPlaceCount }) => ({
        name, listeners, firstPlaceCount, topListShare: listeners / participants,
      })),
      topTracks: [...trackCounts.values()].sort(compareRank).slice(0, TOP_LIMIT).map(({ id, listeners }) => {
        const track = catalog.tracks.get(id);
        return {
          title: track?.title ?? "",
          artist: track ? catalog.artists.get(track.artistId) ?? "" : "",
          listeners,
          topListShare: listeners / participants,
        };
      }),
      genres: genres.shares,
      faculties: publishedFaculties
        .map(([id, list]) => ({ id, avgMinutes: averageMinutes(list), topArtist: facultyLeaders.get(id) ?? "" }))
        .sort(byAvg),
      departments: publishedDepartments
        .map(([id, list]) => ({ id, avgMinutes: averageMinutes(list), topArtist: departmentLeaders.get(id) ?? "" }))
        .sort(byAvg),
      nicheArtists: selectNicheArtists(artistRows, String(SITE.year))
        .map(({ name, listeners }) => ({ name, listeners })),
    },
  };
}

/**
 * Kaynak gönderimden klon şablonu; klonlanamıyorsa `null`.
 * - Fakülte yayımlanmış olmalı (eşik altı fakülte klonla eşiği geçmesin).
 * - Bölüm `visible` veya `complementary` ise aynen kopyalanır: klonlar bu bölümleri orantılı
 *   büyütür, fakültenin artık grubu (bölümsüz + "Diğer bölüm" + eşik altı) değişmez.
 * - Artık gruptaki gönderim (bölüm `NULL`, "Diğer bölüm" veya eşik altı bölüm), fakültede
 *   tamamlayıcı gizleme yoksa bölümü `NULL` yapılarak klonlanır: eşik altı bölüm büyüyüp
 *   yayımlanmaz, ama fakülte ortalaması kaynak dağılımıyla aynı kalır. Tamamlayıcı gizleme
 *   olan fakültede artık grup klonlanmaz (artık büyüyüp gizli bölümü açığa çıkarmasın).
 * - En fazla `MAX_PRIVATE_LISTENERS` gerçek dinleyicili sanatçı/şarkılar atılır (niş köşe ve
 *   gizli satırlar aynen kalır); sıra numaraları korunur, böylece bir numara sayıları orantılı büyür.
 * - Tür yayımlanan bir gruptaysa aynen kopyalanır; değilse "Diğer" yayımlanıyorsa "Diğer",
 *   yayımlanmıyorsa `NULL` olur (gizli bir tür eşiği geçmesin, "Diğer" payı orantılı kalsın).
 */
export function cloneTemplate(source: SourceSubmission, model: CampusModel): SourceSubmission | null {
  if (!meetsGroupThreshold(model.facultyParticipants.get(source.facultyId) ?? 0, ORG_GROUP_MINIMUM)) return null;
  const status = source.departmentId === null ? null : model.departmentVisibility.get(source.departmentId);
  const keepsDepartment = status === "visible" || status === "complementary";
  if (!keepsDepartment && model.complementaryFaculties.has(source.facultyId)) return null;
  const bucket = genreBucket(source.topGenre, model.genres);
  let topGenre: string | null = null;
  if (bucket !== null) topGenre = model.genres.publishedKeys.has(bucket) ? source.topGenre : OTHER_GENRE;
  return {
    ...source,
    departmentId: keepsDepartment ? source.departmentId : null,
    topGenre,
    artists: source.artists.filter(({ id }) => (model.artistListeners.get(id) ?? 0) > MAX_PRIVATE_LISTENERS),
    tracks: source.tracks.filter(({ id }) => (model.trackListeners.get(id) ?? 0) > MAX_PRIVATE_LISTENERS),
  };
}

export function cloneTemplates(sources: readonly SourceSubmission[], model: CampusModel): SourceSubmission[] {
  return sources.flatMap((source) => cloneTemplate(source, model) ?? []);
}

/** En büyük kalan yöntemiyle `total`'ı ağırlıklara orantılı tam sayılara böler. */
export function apportion(weights: ReadonlyMap<string, number>, total: number): Map<string, number> {
  const sum = [...weights.values()].reduce((a, b) => a + b, 0);
  const result = new Map<string, number>();
  if (sum === 0) return result;
  const remainders: { key: string; fraction: number }[] = [];
  let assigned = 0;
  for (const [key, weight] of weights) {
    const exact = (total * weight) / sum;
    const whole = Math.floor(exact);
    result.set(key, whole);
    assigned += whole;
    remainders.push({ key, fraction: exact - whole });
  }
  remainders.sort((a, b) => b.fraction - a.fraction || a.key.localeCompare(b.key));
  for (let i = 0; i < total - assigned; i += 1) {
    const { key } = remainders[i % remainders.length];
    result.set(key, (result.get(key) ?? 0) + 1);
  }
  return result;
}

/**
 * Klon planı: her şablonun kaç kez kopyalanacağı. Fakülte kotaları (fakültenin klon
 * sayısı) klonlanabilir gerçek sayısıyla orantılıdır ve arama boyunca değişmez.
 */
export interface ClonePlan {
  templates: readonly SourceSubmission[];
  counts: number[];
  /** Fakülte -> şablon indisleri. */
  groups: Map<string, number[]>;
  /** Bir şablonun en fazla kopya sayısı: aynı gönderimin aşırı tekrarlanmasını önler. */
  cap: number;
}

/**
 * Başlangıç planı: fakülte kotası en büyük kalan yöntemiyle dağıtılır; fakültedeki her şablon
 * `floor(kota / n)` kez kopyalanır, kalan kota şablonlardan tekrarsız rastgele seçilir.
 */
export function planClones(templates: readonly SourceSubmission[], count: number, rng: () => number): ClonePlan {
  const groups = new Map<string, number[]>();
  templates.forEach(({ facultyId }, index) => {
    const list = groups.get(facultyId) ?? [];
    list.push(index);
    groups.set(facultyId, list);
  });
  const sorted = new Map([...groups].sort(([a], [b]) => a.localeCompare(b)));
  const quotas = apportion(new Map([...sorted].map(([id, list]) => [id, list.length])), count);
  const counts = templates.map(() => 0);
  for (const [facultyId, list] of sorted) {
    const quota = quotas.get(facultyId) ?? 0;
    const copies = Math.floor(quota / list.length);
    const order = [...list];
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = randomInt(rng, i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.forEach((index, position) => {
      counts[index] = copies + (position < quota - copies * list.length ? 1 : 0);
    });
  }
  const cap = 2 * Math.max(1, Math.ceil(count / Math.max(1, templates.length)));
  return { templates, counts, groups: sorted, cap };
}

export function expandPlan(plan: ClonePlan): SourceSubmission[] {
  const clones: SourceSubmission[] = [];
  plan.templates.forEach((template, index) => {
    for (let c = 0; c < plan.counts[index]; c += 1) clones.push(template);
  });
  return clones;
}

/** Aynı fakültede `from` şablonundan bir kopyayı `to` şablonuna taşıyan rastgele hamle. */
function proposeMove(plan: ClonePlan, movable: readonly number[][], rng: () => number): { from: number; to: number } | null {
  if (movable.length === 0) return null;
  const group = movable[randomInt(rng, movable.length)];
  const from = group[randomInt(rng, group.length)];
  if (plan.counts[from] === 0) return null;
  let to = group[randomInt(rng, group.length - 1)];
  if (to === from) to = group[group.length - 1];
  if (plan.counts[to] >= plan.cap) return null;
  return { from, to };
}

const AVERAGE_SCALE = 3000;

/**
 * Orantılılık dengesi: klonların her sayaca (sanatçı/şarkı dinleyicisi, bir numara, tür kovası,
 * bölüm büyüklüğü) gerçek değerin `count / N` katı kadar eklemesini ve fakülte/bölüm
 * ortalamalarını kaydırmamasını hedefleyen hızlı, artımlı yerel arama. Klonlanamayan
 * kaynakların (eşik altı fakülte vb.) eksikliğini diğer şablonları ağırlıklandırarak telafi eder.
 * Sapmanın son değerini döndürür.
 */
export function balancePlan(
  plan: ClonePlan,
  base: readonly SourceSubmission[],
  model: CampusModel,
  rng: () => number,
  maxSteps: number,
): number {
  const growth = plan.counts.reduce((sum, value) => sum + value, 0) / Math.max(1, base.length);
  const keys = new Map<string, number>();
  const target: number[] = [];
  const weight: number[] = [];
  const quantity = (key: string, targetValue: number, w: number): number => {
    let index = keys.get(key);
    if (index === undefined) {
      index = target.length;
      keys.set(key, index);
      target.push(targetValue);
      weight.push(w);
    }
    return index;
  };

  const firstPlace = countListeners(base, ({ artists }) => artists);
  const genreBuckets = new Map<string, number>();
  for (const row of base) {
    const bucket = genreBucket(row.topGenre, model.genres);
    if (bucket !== null) genreBuckets.set(bucket, (genreBuckets.get(bucket) ?? 0) + 1);
  }
  const facultyAverage = new Map([...groupBy(base, ({ facultyId }) => facultyId)]
    .map(([id, list]) => [id, list.reduce((sum, { minutes }) => sum + minutes, 0) / list.length]));
  const departmentGroups = groupBy(base, ({ departmentId }) => departmentId);
  const departmentAverage = new Map([...departmentGroups]
    .map(([id, list]) => [id, list.reduce((sum, { minutes }) => sum + minutes, 0) / list.length]));

  const contributions = plan.templates.map((template) => {
    const entries: [number, number][] = [];
    for (const id of new Set(template.artists.map(({ id: artistId }) => artistId))) {
      entries.push([quantity(`a:${id}`, growth * (model.artistListeners.get(id) ?? 0), 1), 1]);
    }
    for (const { id, rank } of template.artists) {
      if (rank === 1) entries.push([quantity(`f:${id}`, growth * (firstPlace.get(id)?.firstPlaceCount ?? 0), 1), 1]);
    }
    for (const id of new Set(template.tracks.map(({ id: trackId }) => trackId))) {
      entries.push([quantity(`t:${id}`, growth * (model.trackListeners.get(id) ?? 0), 1), 1]);
    }
    const bucket = genreBucket(template.topGenre, model.genres);
    if (bucket !== null) entries.push([quantity(`g:${bucket}`, growth * (genreBuckets.get(bucket) ?? 0), 1), 1]);
    const facultyMean = facultyAverage.get(template.facultyId) ?? template.minutes;
    entries.push([quantity(`F:${template.facultyId}`, 0, 1), (template.minutes - facultyMean) / AVERAGE_SCALE]);
    if (template.departmentId !== null) {
      const id = template.departmentId;
      entries.push([quantity(`d:${id}`, growth * (departmentGroups.get(id)?.length ?? 0), 1), 1]);
      const departmentMean = departmentAverage.get(id) ?? template.minutes;
      entries.push([quantity(`D:${id}`, 0, 1), (template.minutes - departmentMean) / AVERAGE_SCALE]);
    }
    return entries;
  });

  const current = target.map(() => 0);
  contributions.forEach((entries, index) => {
    for (const [q, value] of entries) current[q] += value * plan.counts[index];
  });
  let deviation = current.reduce((sum, value, q) => sum + weight[q] * (value - target[q]) ** 2, 0);
  const movable = [...plan.groups.values()].filter((group) => group.length > 1);
  const delta = new Map<number, number>();
  for (let step = 0; step < maxSteps; step += 1) {
    const move = proposeMove(plan, movable, rng);
    if (!move) continue;
    delta.clear();
    for (const [q, value] of contributions[move.from]) delta.set(q, (delta.get(q) ?? 0) - value);
    for (const [q, value] of contributions[move.to]) delta.set(q, (delta.get(q) ?? 0) + value);
    let change = 0;
    for (const [q, d] of delta) {
      change += weight[q] * ((current[q] + d - target[q]) ** 2 - (current[q] - target[q]) ** 2);
    }
    if (change < 0) {
      for (const [q, d] of delta) current[q] += d;
      plan.counts[move.from] -= 1;
      plan.counts[move.to] += 1;
      deviation += change;
    }
  }
  return deviation;
}

export interface ViewDiff {
  section: string;
  message: string;
}

const firstPlaceOrder = (view: RankingView) => view.topArtists
  .map(({ name, firstPlaceCount }, index) => ({ name, firstPlaceCount, index }))
  .sort((a, b) => b.firstPlaceCount - a.firstPlaceCount || a.index - b.index)
  .map(({ name }) => name);

function compareSequence(section: string, before: readonly string[], after: readonly string[], diffs: ViewDiff[]) {
  const length = Math.max(before.length, after.length);
  for (let i = 0; i < length; i += 1) {
    if (before[i] !== after[i]) {
      diffs.push({ section, message: `#${i + 1}: ${before[i] ?? "—"} → ${after[i] ?? "—"}` });
    }
  }
}

function compareShares(
  section: string,
  before: readonly { key: string; share: number }[],
  after: readonly { key: string; share: number }[],
  tolerance: number,
  diffs: ViewDiff[],
) {
  const afterShares = new Map(after.map(({ key, share }) => [key, share]));
  for (const { key, share } of before) {
    const next = afterShares.get(key);
    if (next === undefined) continue;
    if (Math.abs(next - share) > tolerance) {
      diffs.push({ section, message: `${key}: ${share.toFixed(4)} → ${next.toFixed(4)} (tolerans ${tolerance})` });
    }
  }
}

/**
 * Yayımlanan sonucun değişip değişmediği. Boş liste = sıralamalar, kazananlar, niş köşe
 * aynı ve paylar tolerans içinde. Toplam/ortalama dakika ve katılımcı sayısı serbesttir.
 */
export function compareViews(before: RankingView, after: RankingView, tolerance = SHARE_TOLERANCE): ViewDiff[] {
  const diffs: ViewDiff[] = [];
  const trackKey = ({ title, artist }: { title: string; artist: string }) => `${title} — ${artist}`;
  compareSequence("Sanatçı top 10", before.topArtists.map(({ name }) => name), after.topArtists.map(({ name }) => name), diffs);
  compareSequence("Şarkı top 10", before.topTracks.map(trackKey), after.topTracks.map(trackKey), diffs);
  compareSequence("Bir numara sırası", firstPlaceOrder(before), firstPlaceOrder(after), diffs);
  compareSequence("Türler", before.genres.map(({ name }) => name), after.genres.map(({ name }) => name), diffs);
  compareSequence("Fakülte sırası", before.faculties.map(({ id }) => id), after.faculties.map(({ id }) => id), diffs);
  compareSequence(
    "Fakülte lideri",
    before.faculties.map(({ id, topArtist }) => `${id}: ${topArtist}`),
    after.faculties.map(({ id, topArtist }) => `${id}: ${topArtist}`),
    diffs,
  );
  compareSequence("Bölüm sırası", before.departments.map(({ id }) => id), after.departments.map(({ id }) => id), diffs);
  compareSequence(
    "Bölüm lideri",
    before.departments.map(({ id, topArtist }) => `${id}: ${topArtist}`),
    after.departments.map(({ id, topArtist }) => `${id}: ${topArtist}`),
    diffs,
  );
  compareSequence(
    "Niş köşe",
    before.nicheArtists.map(({ name, listeners }) => `${name} (${listeners})`),
    after.nicheArtists.map(({ name, listeners }) => `${name} (${listeners})`),
    diffs,
  );
  compareShares(
    "Sanatçı payı",
    before.topArtists.map(({ name, topListShare }) => ({ key: name, share: topListShare })),
    after.topArtists.map(({ name, topListShare }) => ({ key: name, share: topListShare })),
    tolerance, diffs,
  );
  compareShares(
    "Şarkı payı",
    before.topTracks.map((track) => ({ key: trackKey(track), share: track.topListShare })),
    after.topTracks.map((track) => ({ key: trackKey(track), share: track.topListShare })),
    tolerance, diffs,
  );
  compareShares(
    "Tür payı",
    before.genres.map(({ name, share }) => ({ key: name, share })),
    after.genres.map(({ name, share }) => ({ key: name, share })),
    tolerance, diffs,
  );
  return diffs;
}

/**
 * Fark güdümlü yerel arama: aynı fakültede bir kopyayı başka şablona taşır, benzetimdeki
 * yayımlanan sonuç farkı artmıyorsa kabul eder. Fakülte kotaları değişmez. Fark sıfıra
 * inince veya adım bütçesi bitince durur.
 */
export function refinePlan(
  plan: ClonePlan,
  base: readonly SourceSubmission[],
  catalog: Catalog,
  target: RankingView,
  rng: () => number,
  maxSteps: number,
  tolerance = SHARE_TOLERANCE,
): { plan: ClonePlan; diffs: ViewDiff[]; steps: number } {
  const evaluate = () => compareViews(target, modelCampus([...base, ...expandPlan(plan)], catalog).view, tolerance);
  let diffs = evaluate();
  const movable = [...plan.groups.values()].filter((group) => group.length > 1);
  let steps = 0;
  while (diffs.length > 0 && steps < maxSteps) {
    steps += 1;
    const move = proposeMove(plan, movable, rng);
    if (!move) continue;
    plan.counts[move.from] -= 1;
    plan.counts[move.to] += 1;
    const next = evaluate();
    if (next.length <= diffs.length) {
      diffs = next;
    } else {
      plan.counts[move.from] += 1;
      plan.counts[move.to] -= 1;
    }
  }
  return { plan, diffs, steps };
}

/** Gerçek kullanıcıların dakika "ilk %" değerinin klonlarla en fazla ve ortalama kayması. */
export function minutesPercentShift(real: readonly number[], clones: readonly number[]): { max: number; mean: number } {
  if (real.length === 0) return { max: 0, mean: 0 };
  const after = [...real, ...clones];
  let max = 0;
  let sum = 0;
  for (const minutes of real) {
    const shift = Math.abs(topPercent(after, minutes, "higher") - topPercent(real, minutes, "higher"));
    max = Math.max(max, shift);
    sum += shift;
  }
  return { max, mean: sum / real.length };
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

/** Önce/sonra tablosu; farklı satırlar `✗` ile işaretlenir. */
export function formatComparison(before: RankingView, after: RankingView, tolerance = SHARE_TOLERANCE): string {
  const lines: string[] = [];
  const mark = (same: boolean) => (same ? "  " : "✗ ");
  lines.push(`Katılımcı: ${before.participants} → ${after.participants}`);
  lines.push(`Toplam dakika: ${before.totalMinutes} → ${after.totalMinutes}`);
  lines.push(`Ortalama dakika: ${before.avgMinutes} → ${after.avgMinutes}`);
  lines.push("", "Sanatçı top 10 (dinleyici, pay, bir numara):");
  before.topArtists.forEach((artist, i) => {
    const next = after.topArtists[i];
    const same = next?.name === artist.name && Math.abs(next.topListShare - artist.topListShare) <= tolerance;
    lines.push(`${mark(same)}${i + 1}. ${artist.name} ${artist.listeners}/${pct(artist.topListShare)}/${artist.firstPlaceCount}`
      + ` → ${next ? `${next.name} ${next.listeners}/${pct(next.topListShare)}/${next.firstPlaceCount}` : "—"}`);
  });
  lines.push("", "Şarkı top 10 (dinleyici, pay):");
  before.topTracks.forEach((track, i) => {
    const next = after.topTracks[i];
    const same = next?.title === track.title && next.artist === track.artist
      && Math.abs(next.topListShare - track.topListShare) <= tolerance;
    lines.push(`${mark(same)}${i + 1}. ${track.title} — ${track.artist} ${track.listeners}/${pct(track.topListShare)}`
      + ` → ${next ? `${next.title} — ${next.artist} ${next.listeners}/${pct(next.topListShare)}` : "—"}`);
  });
  lines.push("", "Türler (pay):");
  before.genres.forEach((genre, i) => {
    const next = after.genres[i];
    const same = next?.name === genre.name && Math.abs(next.share - genre.share) <= tolerance;
    lines.push(`${mark(same)}${i + 1}. ${genre.name} ${pct(genre.share)} → ${next ? `${next.name} ${pct(next.share)}` : "—"}`);
  });
  for (const [title, rows, nextRows] of [
    ["Fakülteler", before.faculties, after.faculties],
    ["Bölümler", before.departments, after.departments],
  ] as const) {
    lines.push("", `${title} (ortalama dakika, lider sanatçı):`);
    rows.forEach((row, i) => {
      const next = nextRows[i];
      const same = next?.id === row.id && next.topArtist === row.topArtist;
      lines.push(`${mark(same)}${i + 1}. ${row.id} ${row.avgMinutes} ${row.topArtist}`
        + ` → ${next ? `${next.id} ${next.avgMinutes} ${next.topArtist}` : "—"}`);
    });
    if (nextRows.length > rows.length) lines.push(`✗ fazladan: ${nextRows.slice(rows.length).map(({ id }) => id).join(", ")}`);
  }
  lines.push("", "Niş köşe:");
  const nicheBefore = before.nicheArtists.map(({ name, listeners }) => `${name} (${listeners})`).join(", ");
  const nicheAfter = after.nicheArtists.map(({ name, listeners }) => `${name} (${listeners})`).join(", ");
  lines.push(`${mark(nicheBefore === nicheAfter)}${nicheBefore || "—"}`);
  if (nicheBefore !== nicheAfter) lines.push(`  → ${nicheAfter || "—"}`);
  return lines.join("\n");
}
