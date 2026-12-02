import { describe, expect, it } from "vitest";
import { KeyedTaskQueue } from "../../src/server/task-queue";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("KeyedTaskQueue", () => {
  it("never runs more than `concurrency` tasks under 50 parallel callers", async () => {
    const queue = new KeyedTaskQueue<number>({ concurrency: 4, maxPending: 500 });
    let active = 0;
    let peak = 0;
    const results = await Promise.all(Array.from({ length: 50 }, (_, index) => queue.run(`k${index}`, async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1 + (index % 3)));
      active -= 1;
      return index;
    })));
    expect(results).toEqual(Array.from({ length: 50 }, (_, index) => index));
    expect(peak).toBe(4);
    expect(queue.activeCount).toBe(0);
    expect(queue.pendingCount).toBe(0);
  });

  it("shares one run between callers of the same key while it is pending or running", async () => {
    const queue = new KeyedTaskQueue<string>({ concurrency: 1, maxPending: 10 });
    const blocker = deferred<string>();
    const first = queue.run("blocker", () => blocker.promise);
    let calls = 0;
    const task = async () => { calls += 1; return "done"; };
    const queuedA = queue.run("same", task);
    const queuedB = queue.run("same", task);
    expect(queuedB).toBe(queuedA);
    expect(queue.pendingCount).toBe(1);

    blocker.resolve("ok");
    expect(await first).toBe("ok");
    expect(await queuedA).toBe("done");
    expect(calls).toBe(1);

    // Bittikten sonra aynı anahtar yeniden çalışabilir.
    expect(await queue.run("same", task)).toBe("done");
    expect(calls).toBe(2);
  });

  it("rejects new keys when the pending queue is full but keeps accepted work", async () => {
    const queue = new KeyedTaskQueue<number>({ concurrency: 1, maxPending: 2 });
    const blocker = deferred<number>();
    const running = queue.run("a", () => blocker.promise);
    const queued = [queue.run("b", async () => 2), queue.run("c", async () => 3)];
    let called = false;
    expect(queue.run("d", async () => { called = true; return 4; })).toBeNull();
    // Sıradaki bir anahtar yine paylaşılır; sıra doluluğu onu etkilemez.
    expect(queue.run("b", async () => 99)).toBe(queued[0]);

    blocker.resolve(1);
    expect(await Promise.all([running, ...queued])).toEqual([1, 2, 3]);
    expect(called).toBe(false);
    expect(await queue.run("d", async () => 4)).toBe(4);
  });

  it("frees the slot when a task throws or rejects", async () => {
    const queue = new KeyedTaskQueue<number>({ concurrency: 1, maxPending: 5 });
    const failing = queue.run("sync-throw", () => { throw new Error("boom"); });
    const rejecting = queue.run("reject", () => Promise.reject(new Error("nope")));
    const after = queue.run("after", async () => 7);
    await expect(failing).rejects.toThrow("boom");
    await expect(rejecting).rejects.toThrow("nope");
    expect(await after).toBe(7);
    await tick();
    expect(queue.activeCount).toBe(0);
  });

  it("validates its options", () => {
    expect(() => new KeyedTaskQueue({ concurrency: 0, maxPending: 1 })).toThrow(RangeError);
    expect(() => new KeyedTaskQueue({ concurrency: 1, maxPending: -1 })).toThrow(RangeError);
  });
});
