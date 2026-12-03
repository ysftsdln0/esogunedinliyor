import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { cachedCatalog, type CatalogLookupCache } from "./catalog-cache";
import type { Db } from "./db";
import { foldName, normalizeName } from "./normalize";
import { artists, tracks } from "./schema";
import type { CatalogArtist, CatalogLookup, CatalogTrack, MusicCatalog, TrackSearch } from "./spotify";

/** Yerel katalogda aynı kayıt sayılmak için trigram benzerliği (spec: ≥ 0.85). */
export const LOCAL_MATCH_THRESHOLD = 0.85;
/** Spotify sonucunun kabulü için girilen adla en düşük benzerlik. */
export const CATALOG_ACCEPT_THRESHOLD = 0.6;

type ReadDb = Pick<Db, "select" | "transaction">;
type WriteDb = Pick<Db, "select" | "insert" | "transaction">;

function trigrams(value: string): Set<string> {
  const grams = new Set<string>();
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const padded = `  ${word} `;
    for (let index = 0; index + 3 <= padded.length; index += 1) grams.add(padded.slice(index, index + 3));
  }
  return grams;
}

/** pg_trgm `similarity()` ile aynı tanım: ortak trigram / toplam farklı trigram. */
export function trigramSimilarity(a: string, b: string): number {
  const left = trigrams(a);
  const right = trigrams(b);
  if (left.size === 0 && right.size === 0) return 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared += 1;
  return shared / (left.size + right.size - shared);
}

function nameScore(column: typeof artists.nameNorm | typeof tracks.titleNorm, norm: string) {
  return sql<number>`similarity(${column}, ${norm})`.mapWith(Number);
}

const SET_LOCAL_THRESHOLD = sql.raw(`SET LOCAL pg_trgm.similarity_threshold = ${LOCAL_MATCH_THRESHOLD}`);

export async function findLocalArtist(db: ReadDb, norm: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.execute(SET_LOCAL_THRESHOLD);
    const score = nameScore(artists.nameNorm, norm);
    const [row] = await tx.select({ id: artists.id })
      .from(artists)
      .where(sql`${artists.nameNorm} % ${norm}`)
      .orderBy(sql`${score} desc, ${artists.spotifyId} is null, ${artists.id}`)
      .limit(1);
    if (row) return row.id;
    const [exact] = await tx.select({ id: artists.id }).from(artists).where(eq(artists.nameNorm, norm)).limit(1);
    return exact?.id ?? null;
  });
}

/**
 * Aynı sanatçının yerel şarkısı: trigram ≥ eşik olanlar arasında, sayı
 * belirteçleri (`sameTitleNumbers`) aynı olan en benzeri; yoksa boşluklar
 * atılınca aynı olan (`sameSpacelessTitle`: rakamları yine aynı olmalı). Yalnızca sayısı farklı
 * başlıklar (`Bölüm 1` ↔ `Bölüm 2`, `Hikaye II` ↔ `Hikaye III`) benzerlik eşiği
 * aşsa da ayrı şarkıdır; aynı satıra düşerlerse istatistik ve kapak karışır.
 */
export async function findLocalTrack(db: ReadDb, artistId: string, titleNorm: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.execute(SET_LOCAL_THRESHOLD);
    const score = nameScore(tracks.titleNorm, titleNorm);
    // Eşik üstündeki aday sayısı sanatçı başına küçüktür; sayı kontrolü SQL'de yapılamadığı için hepsi okunur.
    const candidates = await tx.select({ id: tracks.id, titleNorm: tracks.titleNorm })
      .from(tracks)
      .where(and(eq(tracks.artistId, artistId), sql`${tracks.titleNorm} % ${titleNorm}`))
      .orderBy(sql`${score} desc, ${tracks.id}`);
    const row = candidates.find((candidate) => sameTitleNumbers(candidate.titleNorm, titleNorm));
    if (row) return row.id;
    // Trigram eşiği boşluk ve sayı yazımı farkını kaçırabilir (`bolum1` ↔ `bolum 1` ≈ 0.83,
    // `gece 03` ↔ `gece 3`): boşluksuz, baştaki sıfırları atılmış eşitlik de aynı şarkıdır.
    const storedKey = sql`regexp_replace(replace(${tracks.titleNorm}, ' ', ''), ${LEADING_ZEROS_SQL}, '\\1\\2', 'g')`;
    const spaceless = await tx.select({ id: tracks.id, titleNorm: tracks.titleNorm })
      .from(tracks)
      .where(and(eq(tracks.artistId, artistId), sql`${storedKey} = ${spacelessKey(titleNorm)}`))
      .orderBy(sql`${tracks.titleNorm} <> ${titleNorm}, ${tracks.id}`);
    return spaceless.find((candidate) => sameSpacelessTitle(candidate.titleNorm, titleNorm))?.id ?? null;
  });
}

/** Harfler arasına gömülü olmayan rakam dizisi (`yalnizlik2` ✓, `sikintili1sey` ✗). */
const DIGIT_RUN = /(?<![\p{L}\p{N}])\p{N}+|\p{N}+(?![\p{L}\p{N}])/gu;
/**
 * Binlik ayraçlı sayı: `normalizeName` `10,000` ve `100.000`'i `10 000` /
 * `100 000` yapar; 1–3 haneden sonra tek boşlukla ayrılmış 3'er hanelik gruplar
 * tek sayı sayılır (`1 000` gibi boşlukla yazılmış binlikler de).
 */
const THOUSANDS_GROUPS = /(?<!\p{N})\p{N}{1,3}(?: \p{N}{3})+(?!\p{N})/gu;
/**
 * Bağımsız sözcük olarak Roma rakamı: yalnızca `i`/`v`/`x` harflerinden oluşan,
 * en az iki harfli geçerli sayılar (II–XXXIX). Tek harfli `I`/`V`/`X` (İngilizce
 * `I`, `V for…`, `A x B`) ve `L`/`C`/`D`/`M` içerenler (`mi`, `di`, `li`, `mix`
 * gibi sözcükler de geçerli Roma rakamıdır) bilerek dışarıda.
 */
const ROMAN_NUMERAL = /^(?=[ivx]{2,}$)x{0,3}(?:ix|iv|v?i{0,3})$/u;
const ROMAN_VALUES: Readonly<Partial<Record<string, number>>> = { i: 1, v: 5, x: 10 };

function romanValue(word: string): number {
  let total = 0;
  for (let index = 0; index < word.length; index += 1) {
    const value = ROMAN_VALUES[word.charAt(index)] ?? 0;
    const next = ROMAN_VALUES[word.charAt(index + 1)] ?? 0;
    total += value < next ? -value : value;
  }
  return total;
}

/** Rakam dizisinin baştaki sıfırları (tek `0` kalır); yerel SQL eşdeğeri `LEADING_ZEROS_SQL`. */
const LEADING_ZEROS = /(?<![0-9])0+(?=[0-9])/g;
const LEADING_ZEROS_SQL = sql.raw(`'(^|[^0-9])0+([0-9])'`);
/**
 * `LEADING_ZEROS`, ama tek boşlukla bir sayıdan sonra gelen dizide değil: binlik
 * gruplar birleştirildikten sonra öyle bir dizi ondalık kısımdır (`1.05` →
 * `1 05`) ve sıfırı değeri değiştirir (`1.05` ≠ `1.5`).
 */
const LEADING_ZEROS_OUTSIDE_FRACTION = /(?<![0-9]|[0-9] )0+(?=[0-9])/g;

/**
 * Sayıları tek yazıma indirger: binlik ayraçlar (`10 000` → `10000`) ve baştaki
 * sıfırlar (`03` → `3`) atılır; ondalık kısmın sıfırları kalır (`1 05`).
 */
function canonicalNumbers(norm: string): string {
  return norm.replace(THOUSANDS_GROUPS, (match) => match.replaceAll(" ", "")).replace(LEADING_ZEROS_OUTSIDE_FRACTION, "");
}

/**
 * Boşluk ve sayı yazımı farkı gözetmeyen karşılaştırma anahtarı: boşluklar
 * atılır (`10 000` → `10000`), sonra baştaki sıfırlar (`gece03` → `gece3`).
 * Sıra `findLocalTrack`'teki SQL ifadesiyle aynı olmalı.
 */
function spacelessKey(norm: string): string {
  return norm.replaceAll(" ", "").replace(LEADING_ZEROS, "");
}

/** Başlıktaki tek sayı belirteci: kanonik değeri, Roma rakamından mı geldiği ve başlıktaki yeri. */
interface NumberToken {
  value: string;
  roman: boolean;
  index: number;
}

/**
 * Normalize başlığın sayı belirteçleri, başlıktaki sırasıyla: rakam dizileri
 * binlik ayraçsız (`10 000` → `10000`) ve baştaki sıfırlar atılmış (`03` → `3`)
 * hâlde; bağımsız Roma rakamları (`ROMAN_NUMERAL`) değerine çevrilir (`ii` → `2`).
 * Sıra korunur: `bolum ii 3` → `["2", "3"]`, `bolum iii 2` → `["3", "2"]` (farklı).
 * `yalnizlik 2` → `["2"]`, `yalnizlik2` → `["2"]`; `sikintili1sey` → `[]` (sözcüğün parçası).
 */
function numberTokens(norm: string): NumberToken[] {
  const grouped = canonicalNumbers(norm);
  const digits = [...grouped.matchAll(DIGIT_RUN)].map((match) => ({ value: match[0], roman: false, index: match.index }));
  const romans = [...grouped.matchAll(/\S+/gu)].filter((match) => ROMAN_NUMERAL.test(match[0]))
    .map((match) => ({ value: String(romanValue(match[0])), roman: true, index: match.index }));
  return [...digits, ...romans].sort((a, b) => a.index - b.index);
}

const tokenValues = (tokens: readonly NumberToken[]) => tokens.map(({ value }) => value).join(" ");

/**
 * İki normalize başlığın sayı belirteçleri (`numberTokens`) aynı mı. Yerel
 * katalog eşleşmesi ve Spotify adayı kabulü ortak kullanır: `Yalnızlık 1` ↔
 * `Yalnızlık 2` ve `Hikaye II` ↔ `Hikaye III` farklı; `10,000 Hours` ↔
 * `10000 Hours`, `Gece 03` ↔ `Gece 3` ve `Hikaye II` ↔ `Hikaye 2` aynı.
 */
export function sameTitleNumbers(a: string, b: string): boolean {
  return tokenValues(numberTokens(a)) === tokenValues(numberTokens(b));
}

/**
 * Boşluksuz anahtarları (`spacelessKey`) aynı iki başlık aynı şarkı mı. Rakam
 * belirteçleri yine aynı olmalı (`gece 1 05` ↔ `gece 10 5` farklı). Roma rakamı
 * yalnızca bağımsız sözcükken sayılır; anahtarlar aynıyken bir tarafta hiç Roma
 * rakamı yoksa aynı harfler orada sözcüğe yapışıktır (`uzun hikayeii` ↔ `uzun
 * hikaye ii`) ve eşleşmeyi engellemez. İki tarafta da varsa aynı olmalı.
 */
export function sameSpacelessTitle(a: string, b: string): boolean {
  if (spacelessKey(a) !== spacelessKey(b)) return false;
  const left = numberTokens(a);
  const right = numberTokens(b);
  const digits = (tokens: readonly NumberToken[]) => tokenValues(tokens.filter(({ roman }) => !roman));
  const romans = (tokens: readonly NumberToken[]) => tokenValues(tokens.filter(({ roman }) => roman));
  if (digits(left) !== digits(right)) return false;
  return romans(left) === romans(right) || romans(left) === "" || romans(right) === "";
}

export interface ArtistPlan {
  name: string;
  norm: string;
  /** Yerelde bulunmadıysa Spotify sonucu; yerelde bulunduysa `null` (arama yapılmadı). */
  lookup: CatalogLookup<CatalogArtist> | null;
}

export interface TrackPlan {
  title: string;
  titleNorm: string;
  artist: ArtistPlan;
  lookup: CatalogLookup<CatalogTrack> | null;
}

export interface CanonicalPlan {
  artists: ArtistPlan[];
  tracks: TrackPlan[];
  /**
   * Spotify'a gerçekten giden arama sayısı (şarkıda yedek serbest metin araması
   * dahil; önbellekten dönenler hariç).
   */
  lookups: number;
  misses: { kind: "artist" | "track"; reason: "not_found" | "unavailable" | "mismatch" }[];
}

export function acceptArtist(norm: string, lookup: CatalogLookup<CatalogArtist>): CatalogLookup<CatalogArtist> {
  if (lookup.status !== "found") return lookup;
  return trigramSimilarity(norm, normalizeName(lookup.item.name)) >= CATALOG_ACCEPT_THRESHOLD ? lookup : { status: "not_found" };
}

/** Kullanıcının girdiği şarkı satırı: ham ve normalize başlık, ham sanatçı metni ve normalize hâli. */
export interface TrackQuery {
  /** Ham başlık (sondaki `...`/`…` normalize edilince kaybolur; kısaltma kuralı için gerekir). */
  title: string;
  titleNorm: string;
  /** Ham sanatçı metni (ayraçlar normalize edilince kaybolur; künye parçaları için gerekir). */
  artist: string;
  artistNorm: string;
}

/**
 * Boşluğa duyarsız yakınlık: trigram benzerliği ile boşluklar atılmış hâllerin
 * benzerliğinden büyüğü (`Aşkizi` ↔ `Aşk İzi`, `LilZey` ↔ `Lil Zey`).
 */
function close(a: string, b: string): number {
  return Math.max(trigramSimilarity(a, b), trigramSimilarity(a.replaceAll(" ", ""), b.replaceAll(" ", "")));
}

const similar = (a: string, b: string) => close(a, b) >= CATALOG_ACCEPT_THRESHOLD;

/**
 * Spotify adının çekirdeği: boşluklarla çevrili ilk tireden (`-`, `–`, `—`)
 * öncesi, sondaki parantez/köşeli parantez grupları atılarak. Yalnızca Spotify
 * tarafına uygulanır: kullanıcının metni Spotify adının kısaltılmış hâli olabilir
 * (`muamma` ↔ `muamma - ulubatlı`), tersi değil.
 */
export function baseTrackTitle(title: string): string {
  const dash = title.search(/\s[-–—]\s/u);
  let base = dash === -1 ? title : title.slice(0, dash);
  for (;;) {
    const stripped = base.replace(/\s*(?:\([^()]*\)|\[[^[\]]*\])\s*$/u, "");
    if (stripped === base) return base.trim();
    base = stripped;
  }
}

/** Künye satırının sanatçıları: `,` `&` `;` `×` veya boşluklarla çevrili `x`/`X` ile ayrılır, normalize, boşlar atılır. */
export function artistPartsNorm(artist: string): string[] {
  return artist.split(/[,&;×]|\s[xX]\s/u).map(normalizeName).filter((part) => part !== "");
}

const TRAILING_ELLIPSIS = /\s*(?:\.{3,}|…)\s*$/u;

/** Başlık sonunda üç (veya daha çok) nokta ya da `…` ile kısaltılmış mı. */
export function hasTrailingEllipsis(title: string): boolean {
  return TRAILING_ELLIPSIS.test(title);
}

/** Sondaki kısaltma işaretini (`...`, `…`) atar; Spotify'a bu hâli gider. */
export function stripTrailingEllipsis(title: string): string {
  return title.replace(TRAILING_ELLIPSIS, "").trim();
}

/** Kısaltılmış başlığın önek kuralı için en az uzunluk (boşluksuz karakter). */
const MIN_ELLIPSIS_PREFIX = 6;

/** Ham başlık `...`/`…` ile bitiyorsa: işaretsiz hâli (normalize) yeterince uzun ve Spotify adının başı mı. */
function ellipsisPrefixMatches(rawTitle: string, spotifyTitleNorm: string): boolean {
  if (!hasTrailingEllipsis(rawTitle)) return false;
  const prefix = normalizeName(stripTrailingEllipsis(rawTitle));
  if (prefix.replaceAll(" ", "").length < MIN_ELLIPSIS_PREFIX || !spotifyTitleNorm.startsWith(prefix)) return false;
  return !cutsNumber(prefix, spotifyTitleNorm.slice(prefix.length));
}

/**
 * Önek bir sayının ortasında mı bitiyor: `şarkı 1…` ↔ `şarkı 12` ve
 * `senfoni no ii…` ↔ `senfoni no iii` aynı şarkı değil. Rakamda kesilen sayı
 * veya Spotify'daki ya da önekteki sözcüğü Roma rakamı (`ROMAN_NUMERAL`) olan
 * bir sözcük kesilmesi sayılır.
 */
function cutsNumber(prefix: string, rest: string): boolean {
  if (/\p{N}$/u.test(prefix) && /^\p{N}/u.test(rest)) return true;
  if (!/[\p{L}\p{N}]$/u.test(prefix) || !/^[\p{L}\p{N}]/u.test(rest)) return false;
  const head = prefix.slice(prefix.lastIndexOf(" ") + 1);
  const tail = rest.split(" ", 1)[0] ?? "";
  return ROMAN_NUMERAL.test(head) || ROMAN_NUMERAL.test(head + tail);
}

/**
 * Şarkının başka bir sürümünü belirten anahtar sözcükler (normalize hâlde, tam
 * sözcük veya öbek olarak aranır). Spotify adında geçip kullanıcının başlığında
 * geçmiyorsa aday elenir: kapak ve ad remix/hızlandırılmış sürümden gelmesin.
 * Aynı satırdaki sözcükler eş anlamlıdır (`speed up` yazan `Sped Up`'ı kabul eder).
 * Canlı/akustik/remaster bilerek yok: bunlar çoğu zaman şarkının tek kaydıdır.
 */
export const TRACK_VARIANT_KEYWORDS: readonly (readonly string[])[] = [
  ["remix", "remixed", "rmx"],
  ["sped up", "spedup", "speed up", "speedup", "hizlandirilmis"],
  ["slowed", "yavaslatilmis"],
  ["reverb"],
  ["nightcore"],
  ["karaoke"],
  ["instrumental", "enstrumantal"],
];

/**
 * Sürüm sözcüklerinin arandığı metin: başlığın tamamı `foldName` ile katlanır.
 * `normalizeName` `(feat. …)`/`feat. …` sonrasını attığından `Song (feat. X) - Remix`
 * veya `Song feat. X Remix` onunla katlansaydı `remix` kaybolurdu.
 */
function variantText(title: string): string {
  return ` ${foldName(title)} `;
}

/** Spotify adı, kullanıcının başlığında olmayan bir sürüm sözcüğü (ya da eş anlamlısı) içeriyor mu. */
function isUntypedVariant(userTitle: string, spotifyTitle: string): boolean {
  const user = variantText(userTitle);
  const spotify = variantText(spotifyTitle);
  const has = (text: string, keyword: string) => text.includes(` ${keyword} `);
  return TRACK_VARIANT_KEYWORDS.some((group) =>
    group.some((keyword) => has(spotify, keyword)) && !group.some((keyword) => has(user, keyword)));
}

/**
 * Kabul edilen adayın sırası; küçük olan daha iyi. Önce başlık, sonra sanatçı
 * karşılaştırılır, eşitlikte Spotify'ın sırası korunur.
 *
 * `titleTier` (u = kullanıcının normalize başlığı; 0–1 karşılaştırmaları boşluksuz ve
 * sayı yazımı farkı gözetmeden, `spacelessKey`):
 * - 0: Spotify adının tamamı (normalize) u ile aynı;
 * - 1: Spotify adının çekirdeği (`baseTrackTitle`) u ile aynı;
 * - 2: tamamı u'ya yakın (`close` ≥ eşik);
 * - 3: çekirdeği u'ya yakın;
 * - 4: yalnızca kısaltma (`...`/`…`) önek kuralı tutuyor.
 * 0–3'te karşılaştırılan ad ile u'nun sayı belirteçleri (`numberTokens`) aynı olmalı;
 * 0–1'de sözcüğe yapışık Roma rakamı engel değildir (`sameSpacelessTitle`).
 *
 * `artistTier`:
 * - 0: kullanıcı tarafındaki bir sanatçı Spotify'ın birincil sanatçısına veya
 *   künye satırının tamamına yakın;
 * - 1: yalnızca künyedeki birincil olmayan bir sanatçıya yakın.
 */
export interface TrackMatchRank {
  titleTier: 0 | 1 | 2 | 3 | 4;
  artistTier: 0 | 1;
}


function titleTier(query: TrackQuery, title: string): TrackMatchRank["titleTier"] | null {
  const user = query.titleNorm;
  const full = normalizeName(title);
  const core = normalizeName(baseTrackTitle(title));
  // Yalnızca sayısı farklı adlar (`Yalnızlık 1` ↔ `Yalnızlık 2`) yakın sayılsa da aynı şarkı değildir.
  if (sameSpacelessTitle(user, full)) return 0;
  if (sameSpacelessTitle(user, core)) return 1;
  if (similar(user, full) && sameTitleNumbers(user, full)) return 2;
  if (similar(user, core) && sameTitleNumbers(user, core)) return 3;
  if (ellipsisPrefixMatches(query.title, full)) return 4;
  return null;
}

function artistTier(query: TrackQuery, primaryArtist: string, credited: readonly string[]): TrackMatchRank["artistTier"] | null {
  const userArtists = [...new Set([normalizeName(query.artist), ...artistPartsNorm(query.artist)])]
    .filter((name) => name !== "");
  const matchesAny = (names: string[]) => names.filter((name) => name !== "")
    .some((spotify) => userArtists.some((user) => similar(user, spotify)));
  if (matchesAny([normalizeName(primaryArtist), normalizeName(credited.join(", "))])) return 0;
  if (matchesAny(credited.map(normalizeName))) return 1;
  return null;
}

/**
 * Şarkı adı ve Spotify'daki sanatçılar, kullanıcının girdiğiyle yeterince
 * yakın değilse aday (spotify_id, kapak) kullanılmaz (`null`); kabul edilirse
 * adaylar arasında seçim için sırası (`TrackMatchRank`) döner. Her karşılaştırma
 * boşluğa duyarsızdır (`close`).
 *
 * Başlık: Spotify adının tamamı veya çekirdeği (`baseTrackTitle`) yakın olmalı
 * ve sayıları aynı olmalı (`Yalnızlık 1` ↔ `Yalnızlık 2` elenir).
 * Kullanıcının başlığı `...`/`…` ile bitiyorsa ayrıca: işaretsiz hâli (normalize,
 * boşluksuz en az 6 karakter) Spotify adının (normalize) başı olmalı. Spotify
 * adında kullanıcının yazmadığı bir sürüm sözcüğü (`TRACK_VARIANT_KEYWORDS`:
 * remix, sped up, karaoke…) varsa aday elenir.
 *
 * Sanatçı: Spotify'da en az bir sanatçı olmalı ve kullanıcı tarafından biri
 * (girilen metnin tamamı veya künyedeki herhangi bir sanatçı) Spotify tarafından
 * birine (Wrapped'ın yazdığı gibi `A, B, C` künyesi veya künyedeki herhangi bir
 * sanatçı) yakın olmalı. Birincil olmayan, künyede adı geçen sanatçı da kabul
 * edilir: kullanıcılar gerçek verilerde yalnızca ikinci sanatçıyı yazabiliyor.
 */
export function trackMatchRank(query: TrackQuery, item: CatalogTrack): TrackMatchRank | null {
  const { title, primaryArtist, artists: credited } = item;
  if (primaryArtist === null || credited.length === 0) return null;
  if (isUntypedVariant(query.title, title)) return null;

  const titleRank = titleTier(query, title);
  if (titleRank === null) return null;
  const artistRank = artistTier(query, primaryArtist, credited);
  if (artistRank === null) return null;
  return { titleTier: titleRank, artistTier: artistRank };
}

/** Aday kabul ediliyor mu (`trackMatchRank` bir sıra veriyor mu). */
export function acceptTrack(query: TrackQuery, item: CatalogTrack): boolean {
  return trackMatchRank(query, item) !== null;
}

/** `a` adayı `b`'den önce mi gelir: önce başlık, sonra sanatçı sırası. */
function ranksBefore(a: TrackMatchRank, b: TrackMatchRank): boolean {
  return a.titleTier !== b.titleTier ? a.titleTier < b.titleTier : a.artistTier < b.artistTier;
}

/**
 * Tek arama sonucundaki kabul edilen adaylardan en iyi sıralısı; eşitlikte
 * Spotify'ın önce döndürdüğü. Kabul edilen yoksa `null`.
 */
function bestCatalogTrack(query: TrackQuery, items: readonly CatalogTrack[]): CatalogTrack | null {
  let best: { item: CatalogTrack; rank: TrackMatchRank } | null = null;
  for (const item of items) {
    const rank = trackMatchRank(query, item);
    if (rank !== null && (best === null || ranksBefore(rank, best.rank))) best = { item, rank };
  }
  return best?.item ?? null;
}

/** Tek Spotify şarkı araması; önizleme önbellekli, diğerleri doğrudan katalog kullanır. */
export type TrackSearcher = (search: TrackSearch) => Promise<CatalogLookup<CatalogTrack[]>>;

export interface TrackMatch {
  lookup: CatalogLookup<CatalogTrack>;
  /** Spotify en az bir aday döndürdü ama hiçbiri kabul edilmedi. */
  rejected: boolean;
}

/**
 * Gönderim, yeniden eşleştirme ve önizlemenin ortak Spotify şarkı araması:
 * 1) alan süzgeçli arama; `unavailable` ise geri dönülür (yedeğe geçilmez);
 * 2) kabul edilen adaylardan en iyi sıralısı seçilir (`bestCatalogTrack`); sıralama
 *    yalnızca seçer, aday elemez;
 * 3) yoksa serbest metin araması (`<ad> <sanatçı>`); `unavailable` ise geri
 *    dönülür, böylece yeniden eşleştirme satırı işaretlemez, önizleme önbelleğe almaz;
 * 4) yedek listede de en iyi sıralı aday, yoksa `not_found`.
 * Başlığın sonundaki `...`/`…` iki aramada da atılır.
 */
export async function findCatalogTrack(search: TrackSearcher, query: TrackQuery): Promise<TrackMatch> {
  const title = stripTrailingEllipsis(query.title);
  let rejected = false;
  for (const kind of ["fielded", "text"] as const) {
    const result = await search({ kind, title, artist: query.artist });
    if (result.status === "unavailable") return { lookup: result, rejected };
    if (result.status === "not_found") continue;
    const accepted = bestCatalogTrack(query, result.item);
    if (accepted) return { lookup: { status: "found", item: accepted }, rejected: false };
    rejected = true;
  }
  return { lookup: { status: "not_found" }, rejected };
}

/**
 * Transaction dışında, Spotify'a yalnızca yerelde eşleşmeyen adlar için gider.
 * Böylece ağ beklemesi sırasında veritabanı kilidi tutulmaz. `lookupCache`
 * verilirse aramalar önce o önbelleğe bakar (kontrol ekranı önizlemesiyle ortak);
 * `lookups` yalnızca `catalog`'a gerçekten giden aramaları sayar.
 */
export async function planCanonical(
  db: ReadDb,
  source: MusicCatalog,
  input: { topArtists: readonly string[]; topTracks: readonly { title: string; artist: string }[] },
  options: { lookupCache?: CatalogLookupCache } = {},
): Promise<CanonicalPlan> {
  const misses: CanonicalPlan["misses"] = [];
  let lookups = 0;
  // Sayaç önbelleğin altında: önbellekte veya uçuşta olan aramalar sayılmaz.
  const counted: MusicCatalog = {
    searchArtist: (name) => { lookups += 1; return source.searchArtist(name); },
    searchTracks: (search) => { lookups += 1; return source.searchTracks(search); },
    blockedUntil: () => source.blockedUntil(),
  };
  const catalog = options.lookupCache ? cachedCatalog(counted, options.lookupCache) : counted;
  const artistPlans = new Map<string, Promise<ArtistPlan>>();

  const planArtist = (name: string): Promise<ArtistPlan> => {
    const norm = normalizeName(name);
    const existing = artistPlans.get(norm);
    if (existing) return existing;
    const plan = (async () => {
      const localId = await findLocalArtist(db, norm);
      if (localId) return { name, norm, lookup: null };
      const raw = await catalog.searchArtist(name);
      const lookup = acceptArtist(norm, raw);
      if (lookup.status !== "found") {
        misses.push({ kind: "artist", reason: raw.status === "found" ? "mismatch" : lookup.status });
      }
      return { name, norm, lookup };
    })();
    artistPlans.set(norm, plan);
    return plan;
  };

  const [artistList, trackList] = await Promise.all([
    Promise.all(input.topArtists.map(planArtist)),
    Promise.all(input.topTracks.map(async ({ title, artist }) => {
      const artistPlan = await planArtist(artist);
      const titleNorm = normalizeName(title);
      if (!artistPlan.lookup) {
        const localArtist = await findLocalArtist(db, artistPlan.norm);
        if (localArtist && await findLocalTrack(db, localArtist, titleNorm)) {
          return { title, titleNorm, artist: artistPlan, lookup: null };
        }
      }
      const { lookup, rejected } = await findCatalogTrack((search) => catalog.searchTracks(search), { title, titleNorm, artist, artistNorm: artistPlan.norm });
      if (lookup.status !== "found") {
        // Yedek arama erişilemediyse aday reddedilmiş olsa da `unavailable`: sonuç kesin değil.
        const reason = lookup.status === "unavailable" ? "unavailable" : rejected ? "mismatch" : "not_found";
        misses.push({ kind: "track", reason });
      }
      return { title, titleNorm, artist: artistPlan, lookup };
    })),
  ]);
  return { artists: artistList, tracks: trackList, lookups, misses };
}

/** Transaction içinde (gönderim kilidi altında) sanatçıyı bulur veya ekler. */
export async function ensureArtist(db: WriteDb, plan: ArtistPlan): Promise<string> {
  const localId = await findLocalArtist(db, plan.norm);
  if (localId) return localId;

  if (plan.lookup?.status === "found") {
    const { spotifyId, name, imageUrl } = plan.lookup.item;
    const [bySpotify] = await db.select({ id: artists.id }).from(artists).where(eq(artists.spotifyId, spotifyId)).limit(1);
    if (bySpotify) return bySpotify.id;
    const [created] = await db.insert(artists)
      .values({ name, nameNorm: normalizeName(name) || plan.norm, spotifyId, imageUrl })
      .returning({ id: artists.id });
    return created.id;
  }

  const [created] = await db.insert(artists)
    .values({ name: plan.name.trim(), nameNorm: plan.norm })
    .returning({ id: artists.id });
  return created.id;
}

export async function ensureTrack(db: WriteDb, plan: TrackPlan, artistId: string): Promise<string> {
  const localId = await findLocalTrack(db, artistId, plan.titleNorm);
  if (localId) return localId;

  if (plan.lookup?.status === "found") {
    const { spotifyId, title, imageUrl } = plan.lookup.item;
    const [bySpotify] = await db.select({ id: tracks.id }).from(tracks).where(eq(tracks.spotifyId, spotifyId)).limit(1);
    if (bySpotify) return bySpotify.id;
    const [created] = await db.insert(tracks)
      .values({ title, titleNorm: normalizeName(title) || plan.titleNorm, artistId, spotifyId, imageUrl })
      .returning({ id: tracks.id });
    return created.id;
  }

  const [created] = await db.insert(tracks)
    .values({ title: plan.title.trim(), titleNorm: plan.titleNorm, artistId })
    .returning({ id: tracks.id });
  return created.id;
}
