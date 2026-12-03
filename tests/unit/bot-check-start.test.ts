import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { describe, expect, it, vi } from "vitest";
import { BOT_CHECK_OUTDATED_MESSAGE, settleBotCheckStart } from "@/components/upload/bot-check-start";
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
