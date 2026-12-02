import { connection, type NextRequest } from "next/server";
import { getNow } from "@/server/config";
import { getDb } from "@/server/db";
import { previewCoverResponse } from "@/server/preview-covers";

/**
 * Kontrol ekranı önizlemesinin geçici kapağı (`cover_previews`). `/kapak/<id>` ile
 * aynı kurallar: kimlik doğrulama yok (herkese açık katalog görseli, kişisel veri
 * değil), salt okunur, yalnızca bizim rastgele `uuid`'imizle arar, URL parametresi
 * almaz ve hiçbir dış adrese bağlanmaz. Spotify kimliği veya adresi yanıtta yoktur.
 * Süresi dolan önbellek satırı 404 döner; tekrar istekler `If-None-Match` ile 304.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  await connection();
  const { id } = await context.params;
  return previewCoverResponse(getDb, id, request.headers.get("if-none-match"), getNow());
}
