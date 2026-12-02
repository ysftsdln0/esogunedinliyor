import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOT_CHALLENGE_LIMIT, TokenBucketLimiter, takeBotChallengeToken,
} from "../../src/server/memory-rate-limit";

describe("TokenBucketLimiter", () => {
  it("allows a burst up to capacity, then refills over time", () => {
    const limiter = new TokenBucketLimiter({ capacity: 3, refillPerMinute: 60, maxKeys: 10 });
    const t0 = 1_000_000;
    expect([1, 2, 3].map(() => limiter.take("ip", t0).allowed)).toEqual([true, true, true]);
    expect(limiter.take("ip", t0)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    // 60/dk = saniyede 1 hak.
    expect(limiter.take("ip", t0 + 999).allowed).toBe(false);
    expect(limiter.take("ip", t0 + 1_000).allowed).toBe(true);
    expect(limiter.take("ip", t0 + 1_000).allowed).toBe(false);
    // Başka anahtar etkilenmez.
    expect(limiter.take("other", t0).allowed).toBe(true);
  });

  it("reports how long to wait until one token is back", () => {
    const limiter = new TokenBucketLimiter({ capacity: 1, refillPerMinute: 6, maxKeys: 10 });
    expect(limiter.take("ip", 0).allowed).toBe(true);
    expect(limiter.take("ip", 0)).toEqual({ allowed: false, retryAfterSeconds: 10 });
    expect(limiter.take("ip", 4_000)).toEqual({ allowed: false, retryAfterSeconds: 6 });
  });

  it("keeps memory bounded by dropping refilled, then oldest buckets", () => {
    const limiter = new TokenBucketLimiter({ capacity: 2, refillPerMinute: 60, maxKeys: 3 });
    for (const key of ["a", "b", "c", "d", "e"]) limiter.take(key, 0);
    expect(limiter.size).toBe(3);
    // En eski ("a") atıldı: kovası yeniden dolu başlar.
    limiter.take("e", 0);
    expect(limiter.take("e", 0).allowed).toBe(false);
    expect(limiter.take("a", 0).allowed).toBe(true);

    // Dolmuş kovalar önce atılır.
    limiter.take("x", 60_000);
    expect(limiter.size).toBeLessThanOrEqual(3);
  });

  it("rejects invalid options", () => {
    expect(() => new TokenBucketLimiter({ capacity: 0, refillPerMinute: 1, maxKeys: 1 })).toThrow(RangeError);
    expect(() => new TokenBucketLimiter({ capacity: 1, refillPerMinute: 0, maxKeys: 1 })).toThrow(RangeError);
  });
});

describe("takeBotChallengeToken", () => {
  beforeEach(() => {
    vi.stubEnv("APP_SECRET", "unit-secret-0123456789-abcdefghijkl");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allows 60 challenges per IP per minute and keys by HMAC(IP), not the raw IP", () => {
    const limiter = new TokenBucketLimiter(BOT_CHALLENGE_LIMIT);
    const take = vi.spyOn(limiter, "take");
    const decisions = Array.from({ length: 61 }, () => takeBotChallengeToken("203.0.113.9", 0, limiter));
    expect(decisions.filter(({ allowed }) => allowed)).toHaveLength(60);
    expect(decisions[60]).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(takeBotChallengeToken("203.0.113.10", 0, limiter).allowed).toBe(true);
    for (const [key] of take.mock.calls) expect(key).not.toContain("203.0.113");
  });
});
