CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TYPE "public"."event_type" AS ENUM('parse_ok', 'parse_fail', 'duplicate_rejected', 'rate_limited', 'turnstile_fail', 'submit_ok', 'spotify_miss', 'flagged');--> statement-breakpoint
CREATE TABLE "artists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_norm" text NOT NULL,
	"spotify_id" text,
	"image_url" text,
	CONSTRAINT "artists_spotify_id_unique" UNIQUE("spotify_id")
);
--> statement-breakpoint
CREATE TABLE "drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payload" jsonb NOT NULL,
	"hashes" bigint[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "event_type" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "faculties" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"short_name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "image_hashes" (
	"hash" bigint PRIMARY KEY NOT NULL,
	"submission_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "rate_limits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "submission_artists" (
	"submission_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	"artist_id" uuid NOT NULL,
	CONSTRAINT "submission_artists_submission_id_rank_pk" PRIMARY KEY("submission_id","rank"),
	CONSTRAINT "submission_artists_rank_range" CHECK ("submission_artists"."rank" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "submission_tracks" (
	"submission_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	"track_id" uuid NOT NULL,
	CONSTRAINT "submission_tracks_submission_id_rank_pk" PRIMARY KEY("submission_id","rank"),
	CONSTRAINT "submission_tracks_rank_range" CHECK ("submission_tracks"."rank" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"faculty_id" text NOT NULL,
	"class_year" text,
	"minutes" integer NOT NULL,
	"top_genre" text,
	"flagged" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submissions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "submissions_minutes_range" CHECK ("submissions"."minutes" between 0 and 525600),
	CONSTRAINT "submissions_token_hash_length" CHECK (octet_length("submissions"."token_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "tracks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"title_norm" text NOT NULL,
	"artist_id" uuid NOT NULL,
	"spotify_id" text,
	"image_url" text,
	CONSTRAINT "tracks_spotify_id_unique" UNIQUE("spotify_id")
);
--> statement-breakpoint
ALTER TABLE "image_hashes" ADD CONSTRAINT "image_hashes_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_artists" ADD CONSTRAINT "submission_artists_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_artists" ADD CONSTRAINT "submission_artists_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_tracks" ADD CONSTRAINT "submission_tracks_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_tracks" ADD CONSTRAINT "submission_tracks_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_faculty_id_faculties_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "public"."faculties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracks" ADD CONSTRAINT "tracks_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "artists_name_norm_trgm_idx" ON "artists" USING gin ("name_norm" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "events_type_created_at_idx" ON "events" USING btree ("type","created_at");--> statement-breakpoint
CREATE INDEX "submissions_created_at_idx" ON "submissions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "submissions_faculty_id_idx" ON "submissions" USING btree ("faculty_id");--> statement-breakpoint
CREATE INDEX "tracks_title_norm_trgm_idx" ON "tracks" USING gin ("title_norm" gin_trgm_ops);
--> statement-breakpoint
INSERT INTO "faculties" ("id", "name", "short_name") VALUES
  ('dis-hekimligi', 'Diş Hekimliği Fakültesi', 'Diş Hekimliği'),
  ('egitim', 'Eğitim Fakültesi', 'Eğitim'),
  ('fen', 'Fen Fakültesi', 'Fen'),
  ('hukuk', 'Hukuk Fakültesi', 'Hukuk'),
  ('iibf', 'İktisadi ve İdari Bilimler Fakültesi', 'İİBF'),
  ('ilahiyat', 'İlahiyat Fakültesi', 'İlahiyat'),
  ('insan-toplum-bilimleri', 'İnsan ve Toplum Bilimleri Fakültesi', 'İnsan ve Toplum'),
  ('muhendislik-mimarlik', 'Mühendislik Mimarlık Fakültesi', 'Mühendislik'),
  ('saglik-bilimleri', 'Sağlık Bilimleri Fakültesi', 'Sağlık Bilimleri'),
  ('sanat-tasarim', 'Sanat ve Tasarım Fakültesi', 'Sanat ve Tasarım'),
  ('tip', 'Tıp Fakültesi', 'Tıp'),
  ('turizm', 'Turizm Fakültesi', 'Turizm'),
  ('ziraat', 'Ziraat Fakültesi', 'Ziraat');
