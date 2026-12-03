import { after, type NextRequest } from "next/server";
import type { CoverPreviewResult } from "@/lib/upload-contract";
import { getNow } from "@/server/config";
import { previewCoversCore } from "@/server/cover-preview";
import { getCoverFetcher } from "@/server/covers";
import { getDb } from "@/server/db";
import { logError } from "@/server/log";
import { guardRequest } from "@/server/request-guard";
import { getMusicCatalog } from "@/server/spotify";

/** Gövde yalnızca en fazla 5 sanatçı + 5 şarkı adıdır (~2 KB); fazlası okunmaz. */
const MAX_BODY_BYTES = 8_192;

function reply(body: CoverPreviewResult, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const NO_COVERS: CoverPreviewResult = { artists: [], tracks: [] };

/**
 * Kontrol ekranının kapak önizlemesi (bkz. `previewCoversCore`). Server Action
 * değil: Next action'ları istemcide tek tek sıraya koyar, düzenleme sırasında
 * giden önizlemeler gönderimi ve ALTCHA meydan okumasını bekletmesin diye ayrı yol.
 *
 * Kimlik doğrulama yok (yükleme formu herkese açık); bunun yerine Server Action'larla
 * aynı Origin ve IP kontrolü (`guardRequest`), JSON zorunluluğu (çapraz siteden
 * basit form gönderimi olamaz), gövde sınırı, IP (IPv6'da /64) başına dakikalık ani
 * yük sınırı ve saatlik ad bütçesi (`cover_preview`), süreç başına eşzamanlılık
 * sınırı. Önizleme katalog satırı yaratmaz (bkz. `previewCoversCore`). İstemciden
 * adres alınmaz; sunucu yalnızca Spotify araması ve izin listesindeki `i.scdn.co`
 * adreslerine bağlanır. Yanıt yalnızca aynı origin `/kapak/<id>` veya
 * `/kapak/onizleme/<id>` yolları ya da `null` içerir.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const guard = await guardRequest(request.headers);
  if (!guard.ok) return reply(NO_COVERS, 403);
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") return reply(NO_COVERS, 415);
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return reply(NO_COVERS, 413);

  let input: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return reply(NO_COVERS, 413);
    input = JSON.parse(text);
  } catch {
    return reply(NO_COVERS, 400);
  }

  try {
    return reply(await previewCoversCore({
      db: getDb(),
      now: getNow(),
      ip: guard.ip,
      catalog: getMusicCatalog(),
      covers: getCoverFetcher(),
      // Bütçede bitmeyen kapak indirmeleri yanıttan sonra tamamlanır.
      waitUntil: (work) => after(() => work),
    }, input));
  } catch (error) {
    // `getDb` / yapılandırma hatası; istemci desenli kapakla devam eder.
    logError("cover_preview_failed", error);
    return reply(NO_COVERS, 503);
  }
}
