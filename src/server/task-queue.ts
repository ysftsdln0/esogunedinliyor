import "server-only";

export interface KeyedTaskQueueOptions {
  /** Aynı anda çalışan en fazla iş. */
  concurrency: number;
  /** Sırada (henüz başlamamış) bekleyebilecek en fazla iş; dolunca yeni iş reddedilir. */
  maxPending: number;
}

interface PendingJob {
  start: () => void;
}

/**
 * Süreç içi, sınırlı ve anahtarla tekilleştiren iş kuyruğu.
 *
 * - En fazla `concurrency` iş aynı anda çalışır; geri kalanlar FIFO sırada bekler.
 * - Aynı anahtarla bekleyen veya çalışan bir iş varsa yeni iş başlatılmaz; çağıran
 *   aynı sonucu paylaşır.
 * - Sıra `maxPending`'e ulaştıysa yeni anahtar kabul edilmez (`null` döner); zaten
 *   kabul edilmiş işler hiç düşürülmez, böylece sonucunu bekleyen çağıranlar takılmaz.
 *
 * `task` fırlatırsa dönen söz reddedilir ve yuva yine boşaltılır.
 */
export class KeyedTaskQueue<T> {
  private active = 0;
  private readonly pending: PendingJob[] = [];
  private readonly inFlight = new Map<string, Promise<T>>();

  constructor(private readonly options: KeyedTaskQueueOptions) {
    if (!Number.isInteger(options.concurrency) || options.concurrency < 1) {
      throw new RangeError("concurrency must be a positive integer");
    }
    if (!(options.maxPending >= 0)) throw new RangeError("maxPending must be non-negative");
  }

  /** Çalışan iş sayısı. */
  get activeCount(): number {
    return this.active;
  }

  /** Sırada bekleyen (başlamamış) iş sayısı. */
  get pendingCount(): number {
    return this.pending.length;
  }

  /**
   * `key` için işi sıraya koyar. Aynı anahtar zaten sıradaysa veya çalışıyorsa onun
   * sözünü döner; sıra doluysa `null` döner ve `task` hiç çağrılmaz.
   */
  run(key: string, task: () => Promise<T>): Promise<T> | null {
    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const canStartNow = this.active < this.options.concurrency && this.pending.length === 0;
    if (!canStartNow && this.pending.length >= this.options.maxPending) return null;

    const promise = new Promise<T>((resolve, reject) => {
      const start = () => {
        this.active += 1;
        let work: Promise<T>;
        try {
          work = task();
        } catch (error) {
          work = Promise.reject(error);
        }
        // Yuva, söz çözülmeden önce boşaltılır: sonucu gören çağıran aynı anahtarı
        // yeniden sıraya koyabilir.
        const finish = () => {
          this.active -= 1;
          this.inFlight.delete(key);
          this.pending.shift()?.start();
        };
        work.then((value) => { finish(); resolve(value); }, (error: unknown) => { finish(); reject(error); });
      };
      if (canStartNow) start();
      else this.pending.push({ start });
    });
    this.inFlight.set(key, promise);
    return promise;
  }
}
