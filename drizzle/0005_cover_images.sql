-- Covers are downloaded by the server from i.scdn.co and served from /kapak/<id>; browsers never contact Spotify.
ALTER TYPE "public"."event_type" ADD VALUE 'cover_fetch_fail';--> statement-breakpoint
CREATE TABLE "cover_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"ref_id" uuid NOT NULL,
	"content_type" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"sha256" "bytea" NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cover_images_kind_ref_unique" UNIQUE("kind","ref_id"),
	CONSTRAINT "cover_images_kind_values" CHECK ("cover_images"."kind" in ('artist', 'track')),
	CONSTRAINT "cover_images_content_type_values" CHECK ("cover_images"."content_type" in ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "cover_images_bytes_size" CHECK (octet_length("cover_images"."bytes") between 1 and 1048576),
	CONSTRAINT "cover_images_sha256_length" CHECK (octet_length("cover_images"."sha256") = 32)
);
