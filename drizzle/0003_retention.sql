ALTER TABLE "image_hashes" DROP CONSTRAINT "image_hashes_submission_id_submissions_id_fk";
--> statement-breakpoint
ALTER TABLE "image_hashes" ADD CONSTRAINT "image_hashes_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "image_hashes_submission_id_idx" ON "image_hashes" USING btree ("submission_id");