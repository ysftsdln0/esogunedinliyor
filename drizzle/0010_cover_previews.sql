-- Kontrol ekranı kapak önizlemesinin geçici önbelleği. Önizleme artık artists/tracks satırı yaratmaz;
-- yerelde olmayan, Spotify'da bulunan kaydın kapağı (kind, spotify_id) anahtarıyla burada 24 saat tutulur
-- ve /kapak/onizleme/<id> ile sunulur. Süresi dolan satırlar saatlik saklama işinde silinir.
CREATE TABLE "cover_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"spotify_id" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"sha256" "bytea" NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cover_previews_kind_spotify_id_unique" UNIQUE("kind","spotify_id"),
	CONSTRAINT "cover_previews_kind_values" CHECK ("cover_previews"."kind" in ('artist', 'track')),
	CONSTRAINT "cover_previews_content_type_values" CHECK ("cover_previews"."content_type" in ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "cover_previews_bytes_size" CHECK (octet_length("cover_previews"."bytes") between 1 and 1048576),
	CONSTRAINT "cover_previews_sha256_length" CHECK (octet_length("cover_previews"."sha256") = 32),
	CONSTRAINT "cover_previews_spotify_id_length" CHECK (char_length("cover_previews"."spotify_id") between 1 and 64)
);
--> statement-breakpoint
CREATE INDEX "cover_previews_expires_at_idx" ON "cover_previews" USING btree ("expires_at");