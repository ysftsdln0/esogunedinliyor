import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOT_CHECK_OUTDATED_MESSAGE,
  settleBotCheckStart,
  startBotCheck,
  type BotCheckStart,
} from "@/components/upload/bot-check-start";
import { cachedLoader } from "@/lib/cached-import";
import type { BotChallenge, BotChallengeResult } from "@/lib/upload-contract";

/** Next istemcisinin, sunucu `x-nextjs-action-not-found: 1` döndürünce fırlattığı hata. */
const unrecognized = () => new UnrecognizedActionError('Server Action "abc" was not found on the server.');

describe("bot check start", () => {
  const challenge = { parameters: {}, signature: "ab" } as unknown as BotChallenge;
  const loaded: PromiseSettledResult<unknown> = { status: "fulfilled", value: undefined };
  const chunkFailed: PromiseSettledResult<unknown> = {
    status: "rejected",
    reason: Object.assign(new Error("Loading chunk 123 failed."), { name: "ChunkLoadError" }),
  };
  const ok: PromiseSettledResult<BotChallengeResult> = { status: "fulfilled", value: { ok: true, data: challenge } };
  const stale: PromiseSettledResult<BotChallengeResult> = { status: "rejected", reason: unrecognized() };

  it("prefers the stale-action error even when the module chunk also failed", () => {
    expect(settleBotCheckStart(chunkFailed, stale)).toEqual({ kind: "stale" });
    expect(settleBotCheckStart(loaded, stale)).toEqual({ kind: "stale" });
  });

  it("treats a failed module import as an outdated page", () => {
    expect(settleBotCheckStart(chunkFailed, ok)).toEqual({ kind: "outdated" });
    expect(settleBotCheckStart(chunkFailed, { status: "rejected", reason: new TypeError("Failed to fetch") }))
      .toEqual({ kind: "outdated" });
  });

  it("keeps retryable errors and the rate-limit text", () => {
    expect(settleBotCheckStart(loaded, { status: "rejected", reason: new TypeError("Failed to fetch") }))
      .toEqual({ kind: "error", message: null });
    expect(settleBotCheckStart(loaded, {
      status: "fulfilled",
      value: { ok: false, error: { code: "rate_limited", message: "Çok fazla deneme." } },
    })).toEqual({ kind: "error", message: "Çok fazla deneme." });
    expect(settleBotCheckStart(loaded, {
      status: "fulfilled",
      value: { ok: false, error: { code: "upload_closed", message: "Kapalı." } },
    })).toEqual({ kind: "error", message: null });
    expect(settleBotCheckStart(loaded, ok)).toEqual({ kind: "ready", challenge });
  });

  it("uses neutral reload text for an outdated module", () => {
    expect(BOT_CHECK_OUTDATED_MESSAGE).not.toContain("Site güncellendi");
    expect(BOT_CHECK_OUTDATED_MESSAGE).toContain("sayfayı yenile");
  });
});

describe("startBotCheck", () => {
  const challenge = { parameters: {}, signature: "ab" } as unknown as BotChallenge;
  const hang = <T>() => new Promise<T>(() => undefined);
  const loaded = () => Promise.resolve("altcha");
  const chunkFailed = () => Promise.reject(new Error("Loading chunk 123 failed."));
  const answered = () => Promise.resolve<BotChallengeResult>({ ok: true, data: challenge });
  const staleAction = () => Promise.reject(unrecognized());

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Sonucu zaman ilerletildikçe gözlenebilir yapar (`undefined`: hâlâ "hazırlanıyor"). */
  function observe(start: Promise<BotCheckStart>) {
    const seen: { outcome?: BotCheckStart } = {};
    void start.then((outcome) => {
      seen.outcome = outcome;
    });
    return seen;
  }

  it("reports a stale action at once while the module chunk hangs", async () => {
    const seen = observe(startBotCheck(() => hang(), staleAction));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.outcome).toEqual({ kind: "stale" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["the module load hangs", () => hang<unknown>(), answered],
    ["the module fails and the action hangs", chunkFailed, () => hang<BotChallengeResult>()],
    ["the action hangs", loaded, () => hang<BotChallengeResult>()],
  ])("has no deadline: keeps waiting without a timer when %s", async (_label, loadModule, requestChallenge) => {
    const seen = observe(startBotCheck(loadModule, requestChallenge));
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(seen.outcome).toBeUndefined();
  });

  it("delivers a success however late it arrives", async () => {
    let answer: (result: BotChallengeResult) => void = () => undefined;
    const seen = observe(startBotCheck(loaded, () => new Promise((resolve) => {
      answer = resolve;
    })));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    answer({ ok: true, data: challenge });
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.outcome).toEqual({ kind: "ready", challenge });
  });

  const throwing = (error: Error) => () => {
    throw error;
  };

  it.each([
    ["the module loader", throwing(new Error("boom")), answered, { kind: "outdated" }],
    ["the challenge request", loaded, throwing(new Error("boom")), { kind: "error", message: null }],
    ["a stale challenge request", loaded, throwing(unrecognized()), { kind: "stale" }],
  ])("settles into a visible state when %s throws synchronously", async (_label, loadModule, requestChallenge, expected) => {
    const seen = observe(startBotCheck(loadModule, requestChallenge));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.outcome).toEqual(expected);
  });

  it("settles into a retryable error when the answer has an unexpected shape", async () => {
    const seen = observe(startBotCheck(loaded, () => Promise.resolve(undefined as unknown as BotChallengeResult)));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.outcome).toEqual({ kind: "error", message: null });
  });

  it("still waits for the stale action when the module chunk fails first", async () => {
    let reject: (reason: unknown) => void = () => undefined;
    const seen = observe(startBotCheck(chunkFailed, () => new Promise((_, fail) => {
      reject = fail;
    })));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen.outcome).toBeUndefined();
    reject(unrecognized());
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.outcome).toEqual({ kind: "stale" });
  });

  it("does not cut a non-stale action failure short", async () => {
    const offline = () => Promise.reject(new TypeError("Failed to fetch"));
    const waiting = observe(startBotCheck(() => hang(), offline));
    await vi.advanceTimersByTimeAsync(0);
    expect(waiting.outcome).toBeUndefined();

    const ready = observe(startBotCheck(loaded, answered));
    await vi.advanceTimersByTimeAsync(0);
    expect(ready.outcome).toEqual({ kind: "ready", challenge });
  });
});

describe("cachedLoader", () => {
  it("shares one load and forgets a rejected one so the next call retries", async () => {
    const load = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("Loading chunk failed"))
      .mockResolvedValueOnce("altcha");
    const loadAltcha = cachedLoader(load);

    await expect(loadAltcha()).rejects.toThrow("Loading chunk failed");
    const [first, second] = [loadAltcha(), loadAltcha()];
    expect(first).toBe(second);
    await expect(first).resolves.toBe("altcha");
    await expect(loadAltcha()).resolves.toBe("altcha");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
