import "server-only";

import type { Db } from "./db";
import { events, type eventTypes } from "./schema";

export type EventType = (typeof eventTypes)[number];
/** Olay ayrıntısı. Asla IP, token, parola veya kullanıcı içeriği yazılmaz. */
export type EventMeta = Record<string, string | number | boolean | null>;

type EventDb = Pick<Db, "insert">;

/**
 * Hat sağlığı için olay yazar. Olay kaydı başarısız olsa bile kullanıcı akışı
 * durmaz; hata sunucu günlüğüne (gizli bilgi olmadan) yazılır.
 */
export async function recordEvent(db: EventDb, type: EventType, meta: EventMeta = {}, createdAt?: Date): Promise<void> {
  try {
    await db.insert(events).values({ type, meta, ...(createdAt ? { createdAt } : {}) });
  } catch (error) {
    console.error(`[events] ${type} olayı yazılamadı:`, error instanceof Error ? error.message : "bilinmeyen hata");
  }
}
