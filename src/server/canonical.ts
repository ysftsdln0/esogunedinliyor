import "server-only";

import { and, eq, sql } from "drizzle-orm";
import type { Db } from "./db";
import { normalizeName } from "./normalize";
import { artists, tracks } from "./schema";
import type { CatalogArtist, CatalogLookup, CatalogTrack, MusicCatalog } from "./spotify";

/** Yerel katalogda aynı kayıt sayılmak için trigram benzerliği (spec: ≥ 0.85). */
export const LOCAL_MATCH_THRESHOLD = 0.85;
/** Spotify'ın döndürdüğü ilk sonucun kabulü için girilen adla en düşük benzerlik. */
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

export async function findLocalTrack(db: ReadDb, artistId: string, titleNorm: string): Promise<string | null> {
  return db.transaction(async (tx) => {
    await tx.execute(SET_LOCAL_THRESHOLD);
    const score = nameScore(tracks.titleNorm, titleNorm);
    const [row] = await tx.select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.artistId, artistId), sql`${tracks.titleNorm} % ${titleNorm}`))
      .orderBy(sql`${score} desc, ${tracks.id}`)
      .limit(1);
    if (row) return row.id;
    const [exact] = await tx.select({ id: tracks.id })
      .from(tracks)
      .where(and(eq(tracks.artistId, artistId), eq(tracks.titleNorm, titleNorm)))
      .orderBy(tracks.id)
      .limit(1);
    return exact?.id ?? null;
  });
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
  /** Spotify'a yapılan arama sayısı. */
  lookups: number;
  misses: { kind: "artist" | "track"; reason: "not_found" | "unavailable" | "mismatch" }[];
}

export function acceptArtist(norm: string, lookup: CatalogLookup<CatalogArtist>): CatalogLookup<CatalogArtist> {
  if (lookup.status !== "found") return lookup;
  return trigramSimilarity(norm, normalizeName(lookup.item.name)) >= CATALOG_ACCEPT_THRESHOLD ? lookup : { status: "not_found" };
}

/**
 * Şarkı adı ve Spotify'daki birincil sanatçı, kullanıcının girdiğiyle yeterince
 * benzer değilse sonuç (spotify_id, kapak) kullanılmaz.
 */
export function acceptTrack(
  titleNorm: string,
  artistNorm: string,
  lookup: CatalogLookup<CatalogTrack>,
): CatalogLookup<CatalogTrack> {
  if (lookup.status !== "found") return lookup;
  const { title, primaryArtist } = lookup.item;
  const titleMatches = trigramSimilarity(titleNorm, normalizeName(title)) >= CATALOG_ACCEPT_THRESHOLD;
  const artistMatches = primaryArtist !== null
    && trigramSimilarity(artistNorm, normalizeName(primaryArtist)) >= CATALOG_ACCEPT_THRESHOLD;
  return titleMatches && artistMatches ? lookup : { status: "not_found" };
}

/**
 * Transaction dışında, Spotify'a yalnızca yerelde eşleşmeyen adlar için gider.
 * Böylece ağ beklemesi sırasında veritabanı kilidi tutulmaz.
 */
export async function planCanonical(
  db: ReadDb,
  catalog: MusicCatalog,
  input: { topArtists: readonly string[]; topTracks: readonly { title: string; artist: string }[] },
): Promise<CanonicalPlan> {
  const misses: CanonicalPlan["misses"] = [];
  let lookups = 0;
  const artistPlans = new Map<string, Promise<ArtistPlan>>();

  const planArtist = (name: string): Promise<ArtistPlan> => {
    const norm = normalizeName(name);
    const existing = artistPlans.get(norm);
    if (existing) return existing;
    const plan = (async () => {
      const localId = await findLocalArtist(db, norm);
      if (localId) return { name, norm, lookup: null };
      lookups += 1;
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
      lookups += 1;
      const raw = await catalog.searchTrack(title, artist);
      const lookup = acceptTrack(titleNorm, artistPlan.norm, raw);
      if (lookup.status !== "found") {
        misses.push({ kind: "track", reason: raw.status === "found" ? "mismatch" : lookup.status });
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
