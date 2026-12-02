import "server-only";

import { unstable_rethrow } from "next/navigation";
import { logError, type LogCode } from "./log";

/**
 * Sunucu bileşenlerinde veritabanı okumaları için koruma.
 *
 * Drizzle/Postgres hataları mesajlarında SQL ve bağlı parametreleri (token özeti,
 * IP anahtarı vb.) taşır; yakalanmadan Next'e ulaşırlarsa sunucu günlüğüne olduğu
 * gibi yazılırlar. Buradaki yardımcılar hatayı yalnızca `logError` koduyla günlüğe
 * yazar ve ayrıntısız bir sonuç döndürür. Next'in kendi kontrol akışı hataları
 * (`redirect`, `notFound`, istek zamanı API'lerinin ön işleme kesintileri)
 * `unstable_rethrow` ile olduğu gibi yeniden fırlatılır.
 */

export type GuardedRead<T> = { ok: true; value: T } | { ok: false };

/** Ayrıntı taşımayan okuma hatası; mesajı kullanıcıya gösterilebilir Türkçe metindir. */
export class DataUnavailableError extends Error {
  constructor() {
    super("Veriye şu an ulaşılamıyor.");
    this.name = "DataUnavailableError";
  }
}

/** Okuma başarısızsa `{ ok: false }` döner; sayfa kendi Türkçe hata durumunu gösterir. */
export async function guardedRead<T>(code: LogCode, read: () => Promise<T>): Promise<GuardedRead<T>> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    unstable_rethrow(error);
    logError(code, error);
    return { ok: false };
  }
}

/** Okuma başarısızsa ayrıntısız `DataUnavailableError` fırlatır (ör. server action'lar). */
export async function readOrThrow<T>(code: LogCode, read: () => Promise<T>): Promise<T> {
  const result = await guardedRead(code, read);
  if (!result.ok) throw new DataUnavailableError();
  return result.value;
}
