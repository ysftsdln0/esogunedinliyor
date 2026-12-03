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

/**
 * Bekleten, sınırlı semafor: en fazla `capacity` iş aynı anda çalışır, en fazla
 * `maxWaiting` iş sırada bekler. Sıra doluysa ya da `maxWaitMs` içinde yuva
 * boşalmazsa (veya sinyal iptal edilirse) `acquire` `null` döner. Bırakma
 * fonksiyonu birden çok kez çağrılsa da yalnızca bir yuva boşaltır.
 */
export class WaitingSemaphore {
  private active = 0;
  private readonly waiting: { grant: () => void }[] = [];

  constructor(readonly capacity: number, readonly maxWaiting: number) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError("capacity must be a positive integer");
    if (!Number.isInteger(maxWaiting) || maxWaiting < 0) throw new RangeError("maxWaiting must be a non-negative integer");
  }

  get activeCount(): number {
    return this.active;
  }

  get waitingCount(): number {
    return this.waiting.length;
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next) next.grant();
      else this.active -= 1;
    };
  }

  acquire(maxWaitMs: number, signal?: AbortSignal): Promise<(() => void) | null> {
    if (signal?.aborted) return Promise.resolve(null);
    if (this.active < this.capacity && this.waiting.length === 0) {
      this.active += 1;
      return Promise.resolve(this.releaser());
    }
    if (this.waiting.length >= this.maxWaiting) return Promise.resolve(null);
    return new Promise((resolve) => {
      const entry = {
        // Yuva, bırakan işten doğrudan devralınır (`active` değişmez).
        grant: () => {
          cleanup();
          resolve(this.releaser());
        },
      };
      const giveUp = () => {
        const index = this.waiting.indexOf(entry);
        if (index >= 0) this.waiting.splice(index, 1);
        cleanup();
        resolve(null);
      };
      const timer = setTimeout(giveUp, maxWaitMs);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", giveUp);
      };
      signal?.addEventListener("abort", giveUp, { once: true });
      this.waiting.push(entry);
    });
  }
}
