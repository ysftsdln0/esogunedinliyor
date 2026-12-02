import "server-only";

/**
 * Süreç içi, süreli ve boyutu sınırlı LRU. Süresi dolan kayıt okunurken atılır;
 * `maxEntries` aşılınca en az yakın zamanda kullanılan atılır. Veritabanına yazmaz.
 */
export class ExpiringLru<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>();

  constructor(private readonly options: { ttlMs: number; maxEntries: number; now?: () => number }) {
    if (!(options.ttlMs > 0) || !Number.isInteger(options.maxEntries) || options.maxEntries < 1) {
      throw new RangeError("invalid LRU options");
    }
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (entry.expiresAt <= this.now()) return undefined;
    // Son kullanılan sona gelsin (Map ekleme sırası en eskiyi başta tutar).
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + this.options.ttlMs });
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.options.maxEntries) break;
      this.entries.delete(oldest);
    }
  }
}

/**
 * Bekletmeyen semafor: boş yuva varsa bırakma fonksiyonu, yoksa hemen `null` döner.
 * Bırakma fonksiyonu birden çok kez çağrılsa da yalnızca bir yuva boşaltır.
 */
export class TrySemaphore {
  private active = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError("capacity must be a positive integer");
  }

  get activeCount(): number {
    return this.active;
  }

  tryAcquire(): (() => void) | null {
    if (this.active >= this.capacity) return null;
    this.active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
    };
  }
}
