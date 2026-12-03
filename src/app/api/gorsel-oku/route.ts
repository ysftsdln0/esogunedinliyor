import type { NextRequest } from "next/server";
import {
  MAX_READ_IMAGE_BYTES, actionError, type ImageReadErrorCode, type ImageReadResult,
} from "@/lib/upload-contract";
import { ConfigError, getNow } from "@/server/config";
import { getDb } from "@/server/db";
import { getWrappedImageReader, type WrappedImageReaderBundle } from "@/server/gemini";
import { isReadImageType, readWrappedImageCore } from "@/server/image-read";
import { logError } from "@/server/log";
import { guardRequest, reportMisconfiguration } from "@/server/request-guard";

const STATUS_BY_CODE: Record<ImageReadErrorCode, number> = {
  origin_rejected: 403,
  server_misconfigured: 503,
  upload_closed: 503,
  read_unavailable: 503,
  rate_limited: 429,
  invalid_image: 400,
  read_failed: 502,
  read_busy: 503,
};

function reply(body: ImageReadResult, status?: number): Response {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (!body.ok && body.error.retryAfterSeconds !== undefined) {
    headers["Retry-After"] = String(body.error.retryAfterSeconds);
  }
  return Response.json(body, { status: status ?? (body.ok ? 200 : STATUS_BY_CODE[body.error.code]), headers });
}

class BodyTooLarge extends Error {}

/**
 * Gövdeyi en fazla `limit` bayt okur; sınır aşılınca okumayı keser. Görsel yalnızca
 * bellekte tutulur ve bu istek bitince bırakılır.
 */
async function readBodyWithLimit(request: NextRequest, limit: number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Tek Wrapped ekran görüntüsünü okur (bkz. `readWrappedImageCore`). Gövde ham
 * görsel baytlarıdır; tarayıcı önce küçültüp JPEG'e çevirir (EXIF atılır).
 *
 * Kimlik doğrulama yok (yükleme formu herkese açık); bunun yerine Server Action'larla
 * aynı Origin ve IP kontrolü (`guardRequest`), sıkı `Content-Type` (çapraz siteden
 * basit form gönderimi olamaz), okumadan önce ve okurken bayt sınırı, sihirli bayt
 * denetimi, IP başına ani yük ve saatlik sınır, günlük site bütçesi ve süreç
 * eşzamanlılık sınırı. Görsel diske, veritabanına veya günlüğe yazılmaz. İstemci
 * bağlantıyı kapatırsa (`request.signal`) Gemini çağrısı da iptal edilir.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const guard = await guardRequest(request.headers);
  if (!guard.ok) return reply(actionError(guard.code));

  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!isReadImageType(contentType)) return reply(actionError("invalid_image"), 415);
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_READ_IMAGE_BYTES) {
    return reply(actionError("invalid_image"), 413);
  }

  let bytes: Uint8Array;
  try {
    bytes = await readBodyWithLimit(request, MAX_READ_IMAGE_BYTES);
  } catch (error) {
    // Gövde yarıda kesildi (istemci vazgeçti ya da bağlantı koptu).
    return reply(actionError("invalid_image"), error instanceof BodyTooLarge ? 413 : 400);
  }

  let reader: WrappedImageReaderBundle | null;
  try {
    reader = getWrappedImageReader();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    await reportMisconfiguration(error);
    return reply(actionError("server_misconfigured"));
  }

  try {
    return reply(await readWrappedImageCore(
      { db: getDb(), now: getNow(), ip: guard.ip, reader },
      { bytes, mimeType: contentType, signal: request.signal },
    ));
  } catch (error) {
    // Veritabanı ya da yapılandırma hatası; öğrenci "okuma kullanılamıyor" görür, sonra yeniden dener.
    logError("image_read_failed", error);
    return reply(actionError("read_unavailable"));
  }
}
