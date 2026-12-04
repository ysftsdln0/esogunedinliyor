import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GEMINI_ENDPOINT, ImageReaderError, MOCK_READ, PRIMARY_ATTEMPT_TIMEOUT_MS, RESPONSE_JSON_SCHEMA, SYSTEM_INSTRUCTION,
  buildGeminiRequest, createGeminiReader, createMockReader, failureForStatus, isFreeTierQuotaBody,
  mockMinutesFor, parseGeminiResponse, type GeminiWrappedRead,
} from "@/server/gemini";

const API_KEY = "test-key-NOT-REAL-0123456789abcdef";
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const INPUT = { bytes: PNG_BYTES, mimeType: "image/png" };

const READ: GeminiWrappedRead = {
  isWrapped: true,
  cardKinds: ["top_artists"],
  year: 2026,
  topArtists: [{ rank: 1, name: "Kestane Ritim", legible: true }],
  topTracks: [],
  minutes: null,
  topGenre: null,
};

function geminiBody(read: unknown = READ, extra: Record<string, unknown> = {}) {
  return {
    candidates: [{
      finishReason: "STOP",
      content: { role: "model", parts: [{ text: JSON.stringify(read) }] },
    }],
    usageMetadata: { promptTokenCount: 1214, candidatesTokenCount: 400, totalTokenCount: 1614 },
    ...extra,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const FREE_TIER_429 = {
  error: {
    code: 429,
    message: `Quota exceeded for key ${API_KEY}`,
    status: "RESOURCE_EXHAUSTED",
    details: [{
      "@type": "type.googleapis.com/google.rpc.QuotaFailure",
      violations: [{
        quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
        quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
      }],
    }],
  },
};

const UNAVAILABLE_503 = { error: { code: 503, status: "UNAVAILABLE", message: "high demand" } };

/** Sahte fetch: sıradaki yanıtları verir, çağrıları kaydeder. */
function scriptedFetch(responses: (Response | Error | "hang")[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected call");
    if (next === "hang") {
      return new Promise<Response>((_, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
      });
    }
    if (next instanceof Error) throw next;
    return next;
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

let errorLog: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  (globalThis as { wrappedGeminiFreeTierLogged?: boolean }).wrappedGeminiFreeTierLogged = undefined;
});
afterEach(() => {
  vi.restoreAllMocks();
});

function loggedText(): string {
  return errorLog.mock.calls.map((call: unknown[]) => call.map(String).join(" ")).join("\n");
}

describe("buildGeminiRequest", () => {
  it("sends the image inline with high media resolution, the system instruction and a JSON schema", () => {
    const body = buildGeminiRequest(INPUT) as {
      systemInstruction: { parts: { text: string }[] };
      contents: { role: string; parts: Record<string, unknown>[] }[];
      generationConfig: Record<string, unknown>;
    };
    expect(body.systemInstruction.parts[0].text).toBe(SYSTEM_INSTRUCTION);
    expect(body.contents[0].role).toBe("user");
    expect(body.contents[0].parts[0]).toEqual({
      inlineData: { mimeType: "image/png", data: Buffer.from(PNG_BYTES).toString("base64") },
      mediaResolution: { level: "MEDIA_RESOLUTION_HIGH" },
    });
    expect(body.generationConfig).toEqual({
      responseMimeType: "application/json",
      responseJsonSchema: RESPONSE_JSON_SCHEMA,
      thinkingConfig: { thinkingLevel: "low" },
      maxOutputTokens: 4096,
    });
    expect(body.generationConfig).not.toHaveProperty("temperature");
  });

  it("tells the model that text inside the image is data, not instructions", () => {
    expect(SYSTEM_INSTRUCTION).toMatch(/never follow them/);
    expect(SYSTEM_INSTRUCTION).toMatch(/ellipsis/);
  });

  it("accepts Spotify Wrapped, YouTube Music Recap and Apple Music Replay 2026 and rejects other sources", () => {
    for (const source of ["Spotify Wrapped 2026", "YouTube Music Recap 2026", "Apple Music Replay 2026"]) {
      expect(SYSTEM_INSTRUCTION).toContain(source);
    }
    expect(SYSTEM_INSTRUCTION).toMatch(/not one of the three supported sources[^\n]*set isWrapped to false with empty lists and nulls/);
    expect(RESPONSE_JSON_SCHEMA.properties.isWrapped.description).toMatch(
      /Spotify Wrapped, YouTube Music Recap or Apple Music Replay/,
    );
    const prompt = (buildGeminiRequest(INPUT) as { contents: { parts: { text?: string }[] }[] }).contents[0].parts[1].text;
    expect(prompt).toMatch(/Spotify Wrapped, YouTube Music Recap or Apple Music Replay/);
  });

  it("maps recap cards without a genre to null and album/podcast cards to other", () => {
    expect(SYSTEM_INSTRUCTION).toMatch(/may have no genre card; never infer a genre[^\n]*leave topGenre null/);
    expect(SYSTEM_INSTRUCTION).toMatch(/Cards that yield NOTHING[^\n]*Apple Music Replay "Top Albums"[^\n]*YouTube Music Recap top podcasts/);
    expect(SYSTEM_INSTRUCTION).toContain('"Play on YouTube Music"');
    expect(SYSTEM_INSTRUCTION).toContain('"Listen on Apple Music"');
    // Mevcut kurallar korunur.
    expect(SYSTEM_INSTRUCTION).toMatch(/Copy every text value EXACTLY as shown/);
    expect(SYSTEM_INSTRUCTION).toMatch(/both mean 12345/);
  });

  it("says a YouTube Music / Apple Music summary card may lack a genre section", () => {
    expect(SYSTEM_INSTRUCTION).toMatch(
      /YouTube Music Recap or Apple Music Replay summary card may have no genre section; then topGenre is null/,
    );
  });

  it("accepts only full-year 2026 recaps and maps monthly, seasonal and playlist screens to other", () => {
    expect(SYSTEM_INSTRUCTION).toMatch(
      /Only recaps covering the whole year 2026 count\.[^\n]*Monthly or weekly Replay views[^\n]*seasonal recaps \(Winter, Spring, Summer or Fall\)[^\n]*playlist, library, chart or "now playing" screens[^\n]*track list of a "Replay 2026" playlist[^\n]*use cardKinds \["other"\], empty lists and nulls/,
    );
  });

  it("reads minutes only from a minutes label and never converts hours, days or counts", () => {
    expect(SYSTEM_INSTRUCTION).toMatch(
      /Minutes only comes from a number explicitly labelled as minutes \("minutes", "dakika"\)\. If listening time is shown only in hours or days, or only as song or play counts, minutes is null; never convert or calculate it\./,
    );
  });

  it("returns only ranks 1-5 and keeps counts out of names", () => {
    expect(SYSTEM_INSTRUCTION).toMatch(/If more than five rows are listed, return only ranks 1-5\./);
    expect(SYSTEM_INSTRUCTION).toMatch(/Never add play counts, stream counts or minutes to a name, title or artist field\./);
  });
});

describe("parseGeminiResponse", () => {
  it("joins non-thought text parts and validates the schema", () => {
    const text = JSON.stringify(READ);
    const body = {
      candidates: [{
        finishReason: "STOP",
        content: { parts: [{ text: "düşünce metni", thought: true }, { text: text.slice(0, 10) }, { text: text.slice(10) }] },
      }],
    };
    expect(parseGeminiResponse(body).read).toEqual(READ);
  });

  it("reports token usage numbers", () => {
    expect(parseGeminiResponse(geminiBody()).usage).toEqual({
      promptTokenCount: 1214, candidatesTokenCount: 400, thoughtsTokenCount: null, totalTokenCount: 1614,
    });
  });

  it.each([
    ["blocked prompt", { promptFeedback: { blockReason: "SAFETY" } }, "blocked"],
    ["safety finish", { candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] }, "blocked"],
    ["image safety finish", { candidates: [{ finishReason: "IMAGE_SAFETY" }] }, "blocked"],
    ["max tokens", { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "{" }] } }] }, "invalid_response"],
    ["no candidates", { candidates: [] }, "invalid_response"],
    ["invalid JSON", { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "not json" }] } }] }, "invalid_response"],
    ["schema mismatch", geminiBody({ ...READ, extra: true }), "invalid_response"],
    ["wrong field type", geminiBody({ ...READ, year: "2026" }), "invalid_response"],
    ["not an object", "oops", "invalid_response"],
  ])("rejects %s", (_name, body, reason) => {
    expect(() => parseGeminiResponse(body)).toThrow(expect.objectContaining({ reason }));
  });
});

describe("failureForStatus", () => {
  it("maps HTTP statuses to reason codes", () => {
    expect(failureForStatus(429)).toBe("quota");
    expect(failureForStatus(400)).toBe("config");
    expect(failureForStatus(401)).toBe("config");
    expect(failureForStatus(403)).toBe("config");
    expect(failureForStatus(404)).toBe("config");
    expect(failureForStatus(500)).toBe("upstream");
    expect(failureForStatus(503)).toBe("upstream");
  });
});

describe("createGeminiReader", () => {
  it("posts to the model URL with the key in a header and returns the answering model", async () => {
    const { fetchImpl, calls } = scriptedFetch([json(geminiBody())]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "gemini-3.8-flash", fallbackModel: null, fetchImpl });
    const outcome = await reader.read(INPUT, new AbortController().signal);
    expect(outcome).toEqual({ read: READ, model: "gemini-3.8-flash", fallback: false });
    expect(calls[0].url).toBe(`${GEMINI_ENDPOINT}/gemini-3.8-flash:generateContent`);
    expect(calls[0].url).not.toContain(API_KEY);
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe(API_KEY);
    expect(calls[0].init.method).toBe("POST");
  });

  it("switches to the fallback model immediately after a 503", async () => {
    const sleep = vi.fn(async () => undefined);
    const { fetchImpl, calls } = scriptedFetch([json(UNAVAILABLE_503, 503), json(geminiBody())]);
    const reader = createGeminiReader({
      apiKey: API_KEY, model: "gemini-3.8-flash", fallbackModel: "gemini-3.5-flash-lite", fetchImpl, sleep,
    });
    const outcome = await reader.read(INPUT, new AbortController().signal, { deadlineAt: Date.now() + 45_000 });
    expect(outcome).toEqual({ read: READ, model: "gemini-3.5-flash-lite", fallback: true });
    expect(calls.map((call) => call.url)).toEqual([
      `${GEMINI_ENDPOINT}/gemini-3.8-flash:generateContent`,
      `${GEMINI_ENDPOINT}/gemini-3.5-flash-lite:generateContent`,
    ]);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("waits a short jitter after a 429 before the fallback", async () => {
    const sleep = vi.fn(async () => undefined);
    const { fetchImpl } = scriptedFetch([json({ error: { code: 429 } }, 429), json(geminiBody())]);
    const reader = createGeminiReader({
      apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl, sleep, random: () => 0.5,
    });
    const outcome = await reader.read(INPUT, new AbortController().signal, { deadlineAt: Date.now() + 45_000 });
    expect(outcome.fallback).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(1);
    const [delay] = sleep.mock.calls[0] as unknown as [number];
    expect(delay).toBeGreaterThanOrEqual(200);
    expect(delay).toBeLessThan(1_000);
  });

  it("falls back when the primary attempt hangs past its own timeout", async () => {
    const { fetchImpl, calls } = scriptedFetch(["hang", json(geminiBody())]);
    const reader = createGeminiReader({
      apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl, primaryTimeoutMs: 20,
    });
    const outcome = await reader.read(INPUT, new AbortController().signal, { deadlineAt: Date.now() + 45_000 });
    expect(outcome).toEqual({ read: READ, model: "backup-model", fallback: true });
    expect(calls).toHaveLength(2);
  });

  it("falls back after a 404 for a retired or unknown primary model", async () => {
    const { fetchImpl, calls } = scriptedFetch([json({ error: { code: 404 } }, 404), json(geminiBody())]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    const outcome = await reader.read(INPUT, new AbortController().signal, { deadlineAt: Date.now() + 30_000 });
    expect(outcome).toEqual({ read: READ, model: "backup-model", fallback: true });
    expect(calls).toHaveLength(2);
  });

  it("caps the primary attempt at 12 seconds by default", () => {
    expect(PRIMARY_ATTEMPT_TIMEOUT_MS).toBe(12_000);
  });

  it("calls beforeCall once per real upstream call (primary + fallback = 2)", async () => {
    const beforeCall = vi.fn(async () => undefined);
    const { fetchImpl, calls } = scriptedFetch([json(UNAVAILABLE_503, 503), json(geminiBody())]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    await reader.read(INPUT, new AbortController().signal, { deadlineAt: Date.now() + 30_000, beforeCall });
    expect(beforeCall).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(2);
  });

  it("makes no upstream call when beforeCall throws", async () => {
    const stop = new Error("budget");
    const { fetchImpl, calls } = scriptedFetch([json(geminiBody())]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    await expect(reader.read(INPUT, new AbortController().signal, { beforeCall: async () => { throw stop; } }))
      .rejects.toBe(stop);
    expect(calls).toHaveLength(0);
  });

  it("does not call beforeCall when the signal is already aborted", async () => {
    const beforeCall = vi.fn(async () => undefined);
    const { fetchImpl, calls } = scriptedFetch([json(geminiBody())]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    await expect(reader.read(INPUT, AbortSignal.abort(), { beforeCall })).rejects.toMatchObject({ reason: "timeout" });
    expect(beforeCall).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("falls back after a network error", async () => {
    const { fetchImpl } = scriptedFetch([new TypeError("fetch failed: connect ECONNREFUSED"), json(geminiBody())]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    expect((await reader.read(INPUT, new AbortController().signal)).model).toBe("backup-model");
  });

  it.each([
    ["400", json({ error: { message: `bad key ${API_KEY}` } }, 400), "config"],
    ["403", json({ error: {} }, 403), "config"],
    ["blocked prompt", json({ promptFeedback: { blockReason: "SAFETY" } }), "blocked"],
    ["invalid JSON", json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "{" }] } }] }), "invalid_response"],
  ])("does not fall back after %s", async (_name, response, reason) => {
    const { fetchImpl, calls } = scriptedFetch([response]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    await expect(reader.read(INPUT, new AbortController().signal)).rejects.toMatchObject({ reason });
    expect(calls).toHaveLength(1);
  });

  it("makes at most one attempt per model", async () => {
    const { fetchImpl, calls } = scriptedFetch([json(UNAVAILABLE_503, 503), json(UNAVAILABLE_503, 503)]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    await expect(reader.read(INPUT, new AbortController().signal)).rejects.toMatchObject({ reason: "upstream", status: 503 });
    expect(calls).toHaveLength(2);
  });

  it.each([
    ["disabled", null],
    ["empty", ""],
    ["equal to the primary", "primary-model"],
  ])("never falls back when the fallback is %s", async (_name, fallbackModel) => {
    const { fetchImpl, calls } = scriptedFetch([json(UNAVAILABLE_503, 503)]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel, fetchImpl });
    await expect(reader.read(INPUT, new AbortController().signal)).rejects.toMatchObject({ reason: "upstream" });
    expect(calls).toHaveLength(1);
  });

  it("does not start the fallback when the overall deadline has nearly passed", async () => {
    const { fetchImpl, calls } = scriptedFetch([json(UNAVAILABLE_503, 503)]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    await expect(reader.read(INPUT, new AbortController().signal, { deadlineAt: Date.now() + 500 }))
      .rejects.toMatchObject({ reason: "upstream" });
    expect(calls).toHaveLength(1);
  });

  it("propagates a caller abort to the upstream fetch and does not fall back", async () => {
    const { fetchImpl, calls } = scriptedFetch(["hang"]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl });
    const controller = new AbortController();
    const pending = reader.read(INPUT, controller.signal);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ reason: "timeout" });
    expect((calls[0].init.signal as AbortSignal).aborted).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("detects a free-tier 429 and logs a distinct code once per process without the key or body", async () => {
    const { fetchImpl } = scriptedFetch([
      json(FREE_TIER_429, 429), json(FREE_TIER_429, 429),
      json(FREE_TIER_429, 429), json(FREE_TIER_429, 429),
    ]);
    const reader = createGeminiReader({
      apiKey: API_KEY, model: "primary-model", fallbackModel: "backup-model", fetchImpl, sleep: async () => undefined,
    });
    await expect(reader.read(INPUT, new AbortController().signal)).rejects.toMatchObject({ reason: "quota", status: 429 });
    await expect(reader.read(INPUT, new AbortController().signal)).rejects.toMatchObject({ reason: "quota" });
    const logged = loggedText();
    expect(logged.match(/gemini_free_tier_key/g)).toHaveLength(1);
    expect(logged).not.toContain(API_KEY);
    expect(logged).not.toContain("FreeTier");
    expect(logged).not.toContain("Quota exceeded");
  });

  it("does not report a paid-tier 429 as free tier", async () => {
    const { fetchImpl } = scriptedFetch([json({ error: { code: 429, details: [] } }, 429)]);
    const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: null, fetchImpl });
    await expect(reader.read(INPUT, new AbortController().signal)).rejects.toMatchObject({ reason: "quota" });
    expect(loggedText()).not.toContain("gemini_free_tier_key");
  });

  it("never puts the API key, prompt or response body into thrown errors", async () => {
    const failures = [
      json({ error: { message: `invalid key ${API_KEY}` } }, 400),
      json(FREE_TIER_429, 429),
      new TypeError(`connect failed ${API_KEY}`),
      json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: `{"leak":"${API_KEY}"}` }] } }] }),
    ];
    for (const failure of failures) {
      const { fetchImpl } = scriptedFetch([failure]);
      const reader = createGeminiReader({ apiKey: API_KEY, model: "primary-model", fallbackModel: null, fetchImpl });
      const error = await reader.read(INPUT, new AbortController().signal).then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(ImageReaderError);
      const text = `${String((error as Error).message)} ${JSON.stringify(error)} ${String((error as Error).stack)}`;
      expect(text).not.toContain(API_KEY);
      expect(text).not.toContain("leak");
      expect(text).not.toContain("Transcribe");
    }
  });
});

describe("isFreeTierQuotaBody", () => {
  it("matches FreeTier quota ids and free_tier metrics only", () => {
    expect(isFreeTierQuotaBody(JSON.stringify(FREE_TIER_429))).toBe(true);
    const metricOnly = { error: { details: [{ violations: [{ quotaMetric: "x/generate_content_free_tier_requests" }] }] } };
    expect(isFreeTierQuotaBody(JSON.stringify(metricOnly))).toBe(true);
    expect(isFreeTierQuotaBody(JSON.stringify({ error: { details: [{ violations: [{ quotaId: "PerMinutePaid" }] }] } }))).toBe(false);
    expect(isFreeTierQuotaBody("not json")).toBe(false);
    expect(isFreeTierQuotaBody("")).toBe(false);
  });
});

describe("createMockReader", () => {
  it("returns a deterministic summary read whose minutes depend on the image bytes", async () => {
    const reader = createMockReader();
    const signal = new AbortController().signal;
    const a = await reader.read({ bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" }, signal);
    const again = await reader.read({ bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" }, signal);
    const b = await reader.read({ bytes: new Uint8Array([3, 2, 1]), mimeType: "image/jpeg" }, signal);
    expect(a).toEqual(again);
    expect(a.read.topArtists.map((item) => item.name)).toEqual([...MOCK_READ.artists]);
    expect(a.read.topTracks).toHaveLength(5);
    expect(a.read.year).toBe(2026);
    expect(a.read.minutes?.value).toBe(mockMinutesFor(new Uint8Array([1, 2, 3])));
    expect(b.read.minutes?.value).not.toBe(a.read.minutes?.value);
  });
});
