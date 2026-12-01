import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const faculties = pgTable("faculties", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  shortName: text("short_name").notNull(),
});

export const artists = pgTable("artists", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  nameNorm: text("name_norm").notNull(),
  spotifyId: text("spotify_id").unique(),
  imageUrl: text("image_url"),
}, (table) => [
  index("artists_name_norm_trgm_idx").using("gin", table.nameNorm.op("gin_trgm_ops")),
]);

export const tracks = pgTable("tracks", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  titleNorm: text("title_norm").notNull(),
  artistId: uuid("artist_id").notNull().references(() => artists.id),
  spotifyId: text("spotify_id").unique(),
  imageUrl: text("image_url"),
}, (table) => [
  index("tracks_title_norm_trgm_idx").using("gin", table.titleNorm.op("gin_trgm_ops")),
]);

export const submissions = pgTable("submissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: bytea("token_hash").notNull().unique(),
  facultyId: text("faculty_id").notNull().references(() => faculties.id),
  classYear: text("class_year"),
  minutes: integer("minutes").notNull(),
  topGenre: text("top_genre"),
  flagged: boolean("flagged").notNull().default(false),
  createdAt: createdAt(),
}, (table) => [
  check("submissions_minutes_range", sql`${table.minutes} between 0 and 525600`),
  check("submissions_token_hash_length", sql`octet_length(${table.tokenHash}) = 32`),
  index("submissions_created_at_idx").on(table.createdAt),
  index("submissions_faculty_id_idx").on(table.facultyId),
]);

export const submissionArtists = pgTable("submission_artists", {
  submissionId: uuid("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
  rank: integer("rank").notNull(),
  artistId: uuid("artist_id").notNull().references(() => artists.id),
}, (table) => [
  primaryKey({ columns: [table.submissionId, table.rank] }),
  check("submission_artists_rank_range", sql`${table.rank} between 1 and 5`),
]);

export const submissionTracks = pgTable("submission_tracks", {
  submissionId: uuid("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
  rank: integer("rank").notNull(),
  trackId: uuid("track_id").notNull().references(() => tracks.id),
}, (table) => [
  primaryKey({ columns: [table.submissionId, table.rank] }),
  check("submission_tracks_rank_range", sql`${table.rank} between 1 and 5`),
]);

export const imageHashes = pgTable("image_hashes", {
  hash: bigint("hash", { mode: "bigint" }).primaryKey(),
  submissionId: uuid("submission_id").references(() => submissions.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (table) => [
  index("image_hashes_submission_id_idx").on(table.submissionId),
]);

export const drafts = pgTable("drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  payload: jsonb("payload").$type<JsonValue>().notNull(),
  hashes: bigint("hashes", { mode: "bigint" }).array().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
  index("drafts_expires_at_idx").on(table.expiresAt),
]);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").notNull(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
}, (table) => [
  primaryKey({ columns: [table.key, table.windowStart] }),
]);

export const eventTypes = [
  "parse_ok", "parse_fail", "duplicate_rejected", "rate_limited",
  "turnstile_fail", "submit_ok", "spotify_miss", "flagged", "server_misconfigured",
] as const;
export const eventType = pgEnum("event_type", eventTypes);

export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  type: eventType("type").notNull(),
  createdAt: createdAt(),
  meta: jsonb("meta").$type<Record<string, JsonValue>>().notNull().default({}),
}, (table) => [
  index("events_type_created_at_idx").on(table.type, table.createdAt),
]);
