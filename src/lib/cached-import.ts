/**
 * Bir kez yüklenen modül (ör. dinamik `import()`): ilk çağrının sözü paylaşılır.
 * Yükleme reddedilirse söz unutulur; sonraki çağrı yeniden dener. (Reddedilen sözü
 * tutmak sonraki bütün denemeleri de bozardı: ör. yayından sonra eski parça 404 verdi
 * ya da bağlantı bir an koptu.)
 */
export function cachedLoader<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = null;
      throw error;
    });
    return pending;
  };
}

/**
 * Önden yükleme: sonucu beklenmez, hata sessizce yutulur. Modülü asıl kullanan kendi
 * çağrısında yeniden dener ve hatayı ekranda gösterir.
 */
export function preload(load: () => Promise<unknown>): void {
  void (async () => load())().catch(() => undefined);
}
