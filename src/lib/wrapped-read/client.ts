import {
  ERROR_MESSAGES,
  IMAGE_READ_PATH,
  type ImageReadErrorCode,
  type ImageReadResult,
} from "@/lib/upload-contract";
import type { ReadPage, RecognizedCardKind } from "./types";

/**
 * Tek görsel okumasının istemci tarafı süre sınırı: sunucu sırasında en fazla 15 sn
 * bekleme + 30 sn okuma bütçesi.
 */
export const READ_REQUEST_TIMEOUT_MS = 45_000;

const ERROR_CODES: ReadonlySet<string> = new Set<ImageReadErrorCode>([
  "upload_closed", "origin_rejected", "server_misconfigured", "rate_limited",
  "invalid_image", "read_unavailable", "read_failed",
]);
const CARD_KINDS: ReadonlySet<string> = new Set<RecognizedCardKind>([
  "top_artists", "top_tracks", "minutes", "top_genre", "summary",
]);

function readFailed(): ImageReadResult {
  return { ok: false, error: { code: "read_failed", message: ERROR_MESSAGES.read_failed } };
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && (error as { name: unknown }).name === "AbortError";
}

function abortError(): Error {
  if (typeof DOMException === "function") return new DOMException("Aborted", "AbortError");
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

/**
 * Çağıranın sinyalini süre sınırıyla birleştirir. `AbortSignal.any` /
 * `AbortSignal.timeout` iOS Safari 17.4 öncesinde yoktur; burada elle kurulur.
 */
export function combineWithTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; timedOut: () => boolean; dispose: () => void } {
  const controller = new AbortController();
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => expired,
    dispose: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Sunucu yanıtının şekli doğru mu? Değil ise okuma başarısız sayılır. */
function parsePage(value: unknown): ReadPage | null {
  if (typeof value !== "object" || value === null) return null;
  const page = value as Record<string, unknown>;
  if (typeof page.isWrapped !== "boolean") return null;
  if (!isStringArray(page.cardKinds) || !page.cardKinds.every((kind) => CARD_KINDS.has(kind))) return null;
  if (page.year !== null && typeof page.year !== "number") return null;
  if (!isStringArray(page.topArtists)) return null;
  if (!Array.isArray(page.topTracks)) return null;
  const tracks: ReadPage["topTracks"] = [];
  for (const raw of page.topTracks as unknown[]) {
    if (typeof raw !== "object" || raw === null) return null;
    const track = raw as Record<string, unknown>;
    if (typeof track.title !== "string") return null;
    if (track.artist !== null && typeof track.artist !== "string") return null;
    tracks.push({ title: track.title, artist: track.artist });
  }
  if (page.minutes !== null && typeof page.minutes !== "number") return null;
  if (page.topGenre !== null && typeof page.topGenre !== "string") return null;
  return {
    isWrapped: page.isWrapped,
    cardKinds: page.cardKinds as RecognizedCardKind[],
    year: page.year,
    topArtists: page.topArtists,
    topTracks: tracks,
    minutes: page.minutes,
    topGenre: page.topGenre,
  };
}

/** Gövdeyi `ImageReadResult` olarak doğrular; tanınmayan hata kodu `read_failed` olur. */
export function parseImageReadBody(body: unknown): ImageReadResult {
  if (typeof body !== "object" || body === null || !("ok" in body)) return readFailed();
  const result = body as { ok: unknown; data?: unknown; error?: unknown };
  if (result.ok === true) {
    const data = result.data as { page?: unknown } | undefined;
    const page = parsePage(data?.page);
    return page ? { ok: true, data: { page } } : readFailed();
  }
  if (result.ok !== false || typeof result.error !== "object" || result.error === null) return readFailed();
  const error = result.error as { code?: unknown; retryAfterSeconds?: unknown };
  if (typeof error.code !== "string" || !ERROR_CODES.has(error.code)) return readFailed();
  const code = error.code as ImageReadErrorCode;
  const retryAfterSeconds = typeof error.retryAfterSeconds === "number" && Number.isFinite(error.retryAfterSeconds)
    ? Math.max(1, Math.ceil(error.retryAfterSeconds))
    : undefined;
  return {
    ok: false,
    error: { code, message: ERROR_MESSAGES[code], ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}) },
  };
}

/**
 * Hazırlanmış JPEG'i aynı origin okuma yoluna gönderir. Ağ hatası, zaman aşımı ya
 * da çözülemeyen gövde `read_failed` döner; çağıran iptal ederse `AbortError`
 * fırlatılır. HTTP durumundan bağımsız olarak JSON gövde okunur.
 */
export async function readWrappedImage(
  blob: Blob,
  signal?: AbortSignal,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ImageReadResult> {
  if (signal?.aborted) throw abortError();
  const fetchImpl = options.fetchImpl ?? fetch;
  const combined = combineWithTimeout(signal, options.timeoutMs ?? READ_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(IMAGE_READ_PATH, {
      method: "POST",
      headers: { "Content-Type": "image/jpeg" },
      body: blob,
      credentials: "same-origin",
      cache: "no-store",
      signal: combined.signal,
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      if (signal?.aborted || (isAbortError(error) && !combined.timedOut())) throw abortError();
      return readFailed();
    }
    return parseImageReadBody(body);
  } catch (error) {
    // Yalnızca çağıranın iptali yeniden fırlatılır; zaman aşımı ve ağ hatası `read_failed`.
    if (signal?.aborted) throw abortError();
    if (isAbortError(error) && !combined.timedOut()) throw abortError();
    return readFailed();
  } finally {
    combined.dispose();
  }
}
