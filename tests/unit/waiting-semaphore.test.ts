import { describe, expect, it } from "vitest";
import { WaitingSemaphore } from "@/server/bounded";

describe("WaitingSemaphore", () => {
  it("grants up to capacity immediately and hands a released slot to the next waiter", async () => {
    const semaphore = new WaitingSemaphore(1, 1);
    const first = await semaphore.acquire(1_000);
    expect(first).toBeTypeOf("function");
    const second = semaphore.acquire(1_000);
    expect(semaphore.waitingCount).toBe(1);
    first?.();
    const granted = await second;
    expect(granted).toBeTypeOf("function");
    expect(semaphore.activeCount).toBe(1);
    granted?.();
    granted?.(); // ikinci bırakma etkisiz
    expect(semaphore.activeCount).toBe(0);
  });

  it("rejects when the waiting queue is full", async () => {
    const semaphore = new WaitingSemaphore(1, 0);
    await semaphore.acquire(1_000);
    expect(await semaphore.acquire(1_000)).toBeNull();
  });

  it("gives up after the maximum wait and leaves the queue", async () => {
    const semaphore = new WaitingSemaphore(1, 2);
    await semaphore.acquire(1_000);
    expect(await semaphore.acquire(5)).toBeNull();
    expect(semaphore.waitingCount).toBe(0);
  });

  it("gives up when the caller aborts", async () => {
    const semaphore = new WaitingSemaphore(1, 2);
    await semaphore.acquire(1_000);
    const controller = new AbortController();
    const pending = semaphore.acquire(10_000, controller.signal);
    controller.abort();
    expect(await pending).toBeNull();
    expect(semaphore.waitingCount).toBe(0);
    const aborted = new AbortController();
    aborted.abort();
    expect(await new WaitingSemaphore(1, 1).acquire(1_000, aborted.signal)).toBeNull();
  });

  it("validates its limits", () => {
    expect(() => new WaitingSemaphore(0, 1)).toThrow(RangeError);
    expect(() => new WaitingSemaphore(1, -1)).toThrow(RangeError);
  });
});
