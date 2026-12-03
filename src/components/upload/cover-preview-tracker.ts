/** Kapak bulunamadığında (veya istek başarısız olduğunda) yeniden denemeden önceki bekleme. */
export const COVER_PREVIEW_RETRY_DELAY_MS = 3_000;
/** Bir anahtar için en fazla deneme: ilk istek + bir yeniden deneme. */
export const COVER_PREVIEW_MAX_ATTEMPTS = 2;

/** Yalnızca kendi kapak yollarımız kabul edilir: `/kapak/<id>` veya `/kapak/onizleme/<id>`. */
const COVER_PATH = /^\/kapak\/(?:onizleme\/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function acceptCoverPath(value: unknown): string | null {
  return typeof value === "string" && COVER_PATH.test(value) ? value : null;
}

interface Failure {
  attempts: number;
  retryAt: number;
}

/**
 * Kontrol ekranı kapak önizlemesinin anahtar başına durumu (React'ten bağımsız).
 *
 * - Bulunan yol saklanır; o anahtar bir daha sorulmaz.
 * - `null` yanıt, başarısız (OK olmayan, hız sınırı) yanıt veya ağ hatası kalıcı
 *   sayılmaz: anahtar `COVER_PREVIEW_RETRY_DELAY_MS` sonra bir kez daha sorulur.
 *   İkinci denemede de yoksa o anahtardan vazgeçilir.
 * - Vazgeçilen anahtar, ad değişip listeden çıkınca unutulur (`forgetExcept`); aynı
 *   ad sonra yeniden yazılırsa yine sorulabilir.
 * - İptal (ekran kapandı) deneme sayılmaz.
 */
export class CoverPreviewTracker {
  private readonly found = new Map<string, string>();
  private readonly inFlight = new Set<string>();
  private readonly failures = new Map<string, Failure>();

  path(key: string): string | undefined {
    return this.found.get(key);
  }

  /** Şimdi istek gönderilebilir mi. */
  isRequestable(key: string, nowMs: number): boolean {
    if (this.found.has(key) || this.inFlight.has(key)) return false;
    const failure = this.failures.get(key);
    return !failure || (failure.attempts < COVER_PREVIEW_MAX_ATTEMPTS && failure.retryAt <= nowMs);
  }

  /** Verilen anahtarlardan yeniden denemesi bekleyenlerin en erken zamanı; yoksa `null`. */
  nextRetryAt(keys: Iterable<string>): number | null {
    let next: number | null = null;
    for (const key of keys) {
      if (this.found.has(key) || this.inFlight.has(key)) continue;
      const failure = this.failures.get(key);
      if (!failure || failure.attempts >= COVER_PREVIEW_MAX_ATTEMPTS) continue;
      next = next === null ? failure.retryAt : Math.min(next, failure.retryAt);
    }
    return next;
  }

  begin(keys: Iterable<string>): void {
    for (const key of keys) this.inFlight.add(key);
  }

  /** Yanıt geldi: yol varsa saklanır, yoksa başarısız deneme sayılır. */
  settle(key: string, path: string | null, nowMs: number): void {
    this.inFlight.delete(key);
    if (path) {
      this.found.set(key, path);
      this.failures.delete(key);
      return;
    }
    const attempts = (this.failures.get(key)?.attempts ?? 0) + 1;
    this.failures.set(key, { attempts, retryAt: nowMs + COVER_PREVIEW_RETRY_DELAY_MS });
  }

  /** İstek iptal edildi (deneme sayılmaz). */
  cancel(keys: Iterable<string>): void {
    for (const key of keys) this.inFlight.delete(key);
  }

  /** Listede artık olmayan anahtarların başarısızlık kaydını unutur. */
  forgetExcept(active: ReadonlySet<string>): void {
    for (const key of this.failures.keys()) if (!active.has(key)) this.failures.delete(key);
  }
}

/** Yanıt gövdesinden, isteğin sırasıyla eşlenmiş kabul edilebilir yollar (eksik öğe `null`). */
export function pathsFromResponse(body: unknown, field: "artists" | "tracks", count: number): (string | null)[] {
  const list: unknown = typeof body === "object" && body !== null ? Object.getOwnPropertyDescriptor(body, field)?.value : null;
  const values: unknown[] = Array.isArray(list) ? list : [];
  return Array.from({ length: count }, (_, index) => acceptCoverPath(values[index]));
}
