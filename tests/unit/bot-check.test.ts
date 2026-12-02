import { createChallenge } from "altcha-lib";
import { deriveKey as shaDeriveKey } from "altcha-lib/algorithms/sha";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOT_CHECK_ALGORITHM, BOT_CHECK_DIFFICULTY, BOT_CHECK_TTL_MS, MOCK_BOT_CHECK_DIFFICULTY,
  createBotChallenge, createBotCheckVerifier, type ReplayStore,
} from "../../src/server/bot-check";
import { encodePayload, freshPayload, solvePayload } from "../support/altcha";

const SECRET = "test-secret-0123456789-abcdefghijklmnop";

function memoryReplays(): ReplayStore & { claimed: Map<string, Date> } {
  const claimed = new Map<string, Date>();
  return {
    claimed,
    async claim(hash, expiresAt) {
      const key = hash.toString("hex");
      if (claimed.has(key)) return false;
      claimed.set(key, expiresAt);
      return true;
    },
  };
}

function decode(payload: string) {
  return JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as {
    challenge: { parameters: Record<string, unknown>; signature: string };
    solution: { counter: number; derivedKey: string };
  };
}

beforeEach(() => {
  vi.stubEnv("APP_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ALTCHA challenge", () => {
  it("issues a signed PBKDF2 challenge bound to the submit action that expires in 10 minutes", async () => {
    const now = Date.UTC(2026, 11, 2, 9, 0, 0);
    const challenge = await createBotChallenge({ now, difficulty: BOT_CHECK_DIFFICULTY });
    expect(challenge.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(challenge.parameters).toMatchObject({
      algorithm: BOT_CHECK_ALGORITHM,
      cost: BOT_CHECK_DIFFICULTY.cost,
      expiresAt: (now + BOT_CHECK_TTL_MS) / 1000,
      data: { action: "submit" },
      keyLength: 32,
    });
    expect(challenge.parameters.keyPrefix).toMatch(/^[0-9a-f]{32}$/);
    expect(challenge.parameters.keySignature).toMatch(/^[0-9a-f]{64}$/);
    // Gizli sayaç ve anahtar istemciye gitmez.
    expect(JSON.stringify(challenge)).not.toMatch(/counter|derivedKey|secret/i);
  });

  it("keeps the production difficulty within the measured 1–3 s budget", () => {
    expect(BOT_CHECK_DIFFICULTY.cost).toBe(1_000);
    expect(BOT_CHECK_DIFFICULTY.minCounter).toBeGreaterThan(0);
    expect(BOT_CHECK_DIFFICULTY.minCounter).toBeGreaterThanOrEqual(1_000);
    expect(BOT_CHECK_DIFFICULTY.maxCounter).toBeLessThanOrEqual(3_000);
    expect(MOCK_BOT_CHECK_DIFFICULTY.maxCounter).toBeLessThan(BOT_CHECK_DIFFICULTY.minCounter);
  });
});

describe("ALTCHA verification", () => {
  it("accepts a solved challenge once and rejects its replay", async () => {
    const replays = memoryReplays();
    const verifier = createBotCheckVerifier({ replays });
    const payload = await freshPayload();
    expect(await verifier.verify(payload, "submit")).toEqual({ ok: true });
    expect(await verifier.verify(payload, "submit")).toEqual({ ok: false, reason: "replayed" });
    const [expiresAt] = replays.claimed.values();
    expect(expiresAt.getTime()).toBe(decode(payload).challenge.parameters.expiresAt as number * 1000);
  });

  it("rejects expired challenges before touching the replay store", async () => {
    const replays = memoryReplays();
    const payload = await freshPayload({ now: Date.now() - BOT_CHECK_TTL_MS - 1_000 });
    expect(await createBotCheckVerifier({ replays }).verify(payload, "submit")).toEqual({ ok: false, reason: "expired" });

    const current = await freshPayload();
    const later = createBotCheckVerifier({ replays, clock: () => Date.now() + BOT_CHECK_TTL_MS + 1 });
    expect(await later.verify(current, "submit")).toEqual({ ok: false, reason: "expired" });
    expect(replays.claimed.size).toBe(0);
  });

  it("rejects tampered parameters, wrong solutions and other secrets", async () => {
    const verifier = createBotCheckVerifier({ replays: memoryReplays() });
    const original = decode(await freshPayload());
    const tamper = (change: (value: ReturnType<typeof decode>) => void) => {
      const copy = structuredClone(original);
      change(copy);
      return verifier.verify(encodePayload(copy), "submit");
    };
    const rejected = { ok: false, reason: "rejected" };
    expect(await tamper((value) => { value.challenge.parameters.cost = 1; })).toEqual(rejected);
    expect(await tamper((value) => { value.challenge.parameters.data = { action: "login" }; })).toEqual(rejected);
    expect(await tamper((value) => { value.challenge.parameters.keyPrefix = "00"; })).toEqual(rejected);
    expect(await tamper((value) => { value.challenge.parameters.expiresAt = 4_102_444_800; })).toEqual(rejected);
    expect(await tamper((value) => { value.solution.derivedKey = "ab".repeat(32); })).toEqual(rejected);
    expect(await tamper((value) => { value.challenge.signature = "0".repeat(64); })).toEqual(rejected);

    const payload = await freshPayload();
    vi.stubEnv("APP_SECRET", `${SECRET}-rotated`);
    expect(await verifier.verify(payload, "submit")).toEqual(rejected);
  });

  it("rejects malformed, oversized, test-mode and legacy payloads", async () => {
    const verifier = createBotCheckVerifier({ replays: memoryReplays() });
    expect(await verifier.verify("", "submit")).toEqual({ ok: false, reason: "missing" });
    expect(await verifier.verify("a".repeat(5_000), "submit")).toEqual({ ok: false, reason: "missing" });
    const malformed = { ok: false, reason: "malformed" };
    expect(await verifier.verify("not-base64-json", "submit")).toEqual(malformed);
    // Widget'ın `test` modu ve ALTCHA v1 yükleri kabul edilmez.
    expect(await verifier.verify(encodePayload({ challenge: null, solution: null, test: true }), "submit")).toEqual(malformed);
    expect(await verifier.verify(encodePayload({
      algorithm: "SHA-256", challenge: "ab", number: 1, salt: "x", signature: "cd", took: 1,
    }), "submit")).toEqual(malformed);
    const extra = decode(await freshPayload());
    expect(await verifier.verify(encodePayload({ ...extra, extra: true }), "submit")).toEqual(malformed);
  });

  it("rejects a challenge signed for another algorithm", async () => {
    const challenge = await createChallenge({
      algorithm: "SHA-256", cost: 1, counter: 3, deriveKey: shaDeriveKey, expiresAt: new Date(Date.now() + 60_000),
      data: { action: "submit" }, hmacSignatureSecret: "x".repeat(64),
    });
    const verifier = createBotCheckVerifier({ replays: memoryReplays() });
    const { signature, parameters } = challenge;
    const payload = encodePayload({ challenge: { parameters, signature }, solution: { counter: 3, derivedKey: "ab".repeat(32) } });
    expect(await verifier.verify(payload, "submit")).toEqual({ ok: false, reason: "rejected" });
  });

  it("solves the mock difficulty quickly for e2e and dev", async () => {
    const started = performance.now();
    const payload = await solvePayload(await createBotChallenge({ difficulty: MOCK_BOT_CHECK_DIFFICULTY }));
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(await createBotCheckVerifier({ replays: memoryReplays() }).verify(payload, "submit")).toEqual({ ok: true });
  });
});
