import { connection, type NextRequest } from "next/server";
import { coverResponse } from "@/server/covers";
import { getDb } from "@/server/db";

/**
 * Sunucunun sakladığı kapak görseli (`cover_images`). Tarayıcı kapakları yalnızca
 * buradan, aynı origin'den alır; Spotify'a hiç bağlanmaz.
 *
 * Kimlik doğrulama yok: kapaklar sayfalardaki gibi herkese açık, salt okunur
 * içeriktir ve kişiye ait veri içermez. Arama yalnızca bizim rastgele `uuid`'imizle
 * yapılır; URL parametresi alınmaz ve bu yol hiçbir dış adrese bağlanmaz (SSRF
 * yüzeyi yok). Bir kimlik tahmin edilse bile yalnızca zaten herkese açık bir
 * sanatçı/şarkı kapağı görünür. Yanıt en fazla 1 MiB'tır, bir yıl `immutable`
 * önbelleklenir ve tekrar istekler `If-None-Match` ile 304 döner.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  await connection();
  const { id } = await context.params;
  return coverResponse(getDb, id, request.headers.get("if-none-match"));
}
