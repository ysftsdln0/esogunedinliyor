import { hasAnyValue } from "./merge";
import type { ReadPage } from "./types";

/**
 * Okuma önbelleği kuralları (görsel kimliği → başarılı okuma sayfası). Önbellek aynı
 * görsel için ikinci kez ücretli Gemini çağrısı yapılmasını önler; ama değer taşımayan
 * sayfayı tutmak "Tekrar dene"yi işe yaramaz kılardı (aynı boş sayfa yeniden
 * birleşirdi). Bu yüzden:
 * - Yalnız değer taşıyan Wrapped sayfası önbelleğe girer (`isReadablePage`).
 * - `nothing_read` ile biten (hiçbir görselde değer okunmayan) okumanın bütün
 *   görselleri önbellekten atılır (`evictReadRun`). Bu savunma amaçlıdır: sunucu
 *   temizlemesi anahtarı boş değeri boşalttığı için böyle bir okumada önbellekte
 *   sayfa kalmaz.
 * - Görseller değer okuyup birleştirmede çelişkiyle hepsi boşaldıysa sayfalar
 *   okunabilirdir ve önbellekte kalır: yeniden denemek aynı sonucu verirdi; öğrenci
 *   yanlış görseli kaldırıp yeniden okutur (bkz. `runImageRead`).
 * - 3. adıma geçen okumanın sayfaları önbellekte kalır; sonradan kart eklemek diğer
 *   görselleri yeniden okutmaz.
 */
export type ReadCache = Map<string, ReadPage>;

/** Sayfa Wrapped kartı mı ve en az bir değer taşıyor mu? */
export function isReadablePage(page: ReadPage): boolean {
  return page.isWrapped && hasAnyValue(page);
}

/** Okunan sayfayı önbelleğe yazar; boş sayfa yazılmaz (sonraki okumada görsel yeniden gönderilir). */
export function cacheReadPage(cache: ReadCache, imageId: string, page: ReadPage): void {
  if (isReadablePage(page)) cache.set(imageId, page);
  else cache.delete(imageId);
}

/** Hiçbir değer okunamayan (`nothing_read`) okumanın tüm görsellerini önbellekten atar. */
export function evictReadRun(cache: ReadCache, imageIds: Iterable<string>): void {
  for (const id of imageIds) cache.delete(id);
}
