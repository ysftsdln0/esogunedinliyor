-- Cloudflare Turnstile is replaced by self-hosted ALTCHA. 'turnstile_fail' stays in the enum (removing
-- a Postgres enum value is unsafe); old rows expire with the 30-day event retention.
ALTER TYPE "public"."event_type" ADD VALUE 'bot_check_fail';--> statement-breakpoint
CREATE TABLE "bot_check_replays" (
	"signature_hash" "bytea" PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "bot_check_replays_signature_hash_length" CHECK (octet_length("bot_check_replays"."signature_hash") = 32)
);
--> statement-breakpoint
CREATE INDEX "bot_check_replays_expires_at_idx" ON "bot_check_replays" USING btree ("expires_at");--> statement-breakpoint
-- The failed-verification bucket is renamed turnstile -> bot_check; old 1-hour counters are dropped.
DELETE FROM "rate_limits" WHERE "key" LIKE 'turnstile:%';
