import "server-only";

import type { Db } from "./db";
import { logError } from "./log";
import { events, type eventTypes } from "./schema";

/** Yazılabilen olay türleri; `parse_ok`/`parse_fail`/`turnstile_fail` yalnızca eski satırlarda kalır. */
export type EventType = Exclude<(typeof eventTypes)[number], "parse_ok" | "parse_fail" | "turnstile_fail">;
/** Olay ayrıntısı. Asla IP, token, parola veya kullanıcı içeriği yazılmaz. */
export type EventMeta = Record<string, string | number | boolean | null>;

type EventDb = Pick<Db, "insert">;

/**
 * Hat sağlığı için olay yazar. Olay kaydı başarısız olsa bile kullanıcı akışı
 * durmaz; hata sunucu günlüğüne yalnızca kod ve hata sınıfıyla yazılır.
 */
export async function recordEvent(db: EventDb, type: EventType, meta: EventMeta = {}, createdAt?: Date): Promise<void> {
  try {
    await db.insert(events).values({ type, meta, ...(createdAt ? { createdAt } : {}) });
  } catch (error) {
    logError("event_write_failed", error);
  }
}
