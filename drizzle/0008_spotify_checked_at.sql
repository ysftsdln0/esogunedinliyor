-- Spotify re-match bookkeeping for `npm run covers:backfill`. Rows written while the Spotify keys
-- were missing have NULL spotify_id/image_url; the backfill searches them once and stamps
-- spotify_checked_at on a definitive result (found, not found, or spotify_id already taken) so
-- later runs do not search the same name again. Existing rows stay NULL and are searched once.
ALTER TABLE "artists" ADD COLUMN "spotify_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "spotify_checked_at" timestamp with time zone;