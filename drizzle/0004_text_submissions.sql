-- Screenshots no longer reach the server: drop server-side drafts and image fingerprints.
DROP TABLE "drafts" CASCADE;--> statement-breakpoint
DROP TABLE "image_hashes" CASCADE;--> statement-breakpoint
-- Existing rows were read by the old server pipeline: entry_method = 'ocr', ocr_corrections = 0.
ALTER TABLE "submissions" ADD COLUMN "entry_method" text DEFAULT 'ocr' NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ALTER COLUMN "entry_method" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "ocr_corrections" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- The fingerprint is an HMAC keyed by APP_SECRET over JS-normalized names, so SQL cannot
-- compute it for existing rows; they stay NULL, which the unique constraint ignores.
ALTER TABLE "submissions" ADD COLUMN "content_hash" bytea;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_content_hash_unique" UNIQUE("content_hash");--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_entry_method_values" CHECK ("submissions"."entry_method" in ('ocr', 'manual'));--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_ocr_corrections_range" CHECK ("submissions"."ocr_corrections" between 0 and 20);--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_manual_without_corrections" CHECK ("submissions"."entry_method" = 'ocr' or "submissions"."ocr_corrections" = 0);--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_content_hash_length" CHECK ("submissions"."content_hash" is null or octet_length("submissions"."content_hash") = 32);
