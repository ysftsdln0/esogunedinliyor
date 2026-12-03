import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigError, getGeminiConfig } from "@/server/config";
import { getWrappedImageReader, MOCK_MODEL } from "@/server/gemini";

afterEach(() => {
  vi.unstubAllEnvs();
});

function stubKey() {
  vi.stubEnv("GEMINI_API_KEY", "test-key-NOT-REAL");
}

describe("getGeminiConfig", () => {
  it("is disabled without an API key", () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(getGeminiConfig()).toBeNull();
  });

  it("uses the default models and daily limit", () => {
    stubKey();
    vi.stubEnv("GEMINI_MODEL", "");
    vi.stubEnv("GEMINI_DAILY_IMAGE_LIMIT", "");
    delete process.env.GEMINI_FALLBACK_MODEL;
    expect(getGeminiConfig()).toEqual({
      apiKey: "test-key-NOT-REAL",
      model: "gemini-3.8-flash",
      fallbackModel: "gemini-3.5-flash-lite",
      dailyImageLimit: 10_000,
    });
  });

  it("reads a custom model, fallback and limit", () => {
    stubKey();
    vi.stubEnv("GEMINI_MODEL", "gemini-3.6-flash");
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "gemini-4-hydrogen");
    vi.stubEnv("GEMINI_DAILY_IMAGE_LIMIT", "250");
    expect(getGeminiConfig()).toMatchObject({ model: "gemini-3.6-flash", fallbackModel: "gemini-4-hydrogen", dailyImageLimit: 250 });
  });

  it("disables the fallback when it is empty or equal to the primary model", () => {
    stubKey();
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "");
    expect(getGeminiConfig()?.fallbackModel).toBeNull();
    vi.stubEnv("GEMINI_MODEL", "gemini-3.5-flash-lite");
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "gemini-3.5-flash-lite");
    expect(getGeminiConfig()?.fallbackModel).toBeNull();
  });

  it.each(["../models/x", "Gemini-3", "gemini 3", "gemini/3", "gemini:3", `${"a".repeat(65)}`, "-gemini"])(
    "rejects model name %j before it reaches the URL",
    (model) => {
      stubKey();
      vi.stubEnv("GEMINI_MODEL", model);
      expect(() => getGeminiConfig()).toThrow(ConfigError);
      vi.stubEnv("GEMINI_MODEL", "");
      vi.stubEnv("GEMINI_FALLBACK_MODEL", model);
      expect(() => getGeminiConfig()).toThrow(ConfigError);
    },
  );

  it.each(["0", "-5", "1.5", "abc", "1e3"])("rejects daily limit %j", (limit) => {
    stubKey();
    vi.stubEnv("GEMINI_DAILY_IMAGE_LIMIT", limit);
    expect(() => getGeminiConfig()).toThrow(ConfigError);
  });

  it("never puts the API key into configuration error messages", () => {
    vi.stubEnv("GEMINI_API_KEY", "secret-key-NOT-REAL");
    vi.stubEnv("GEMINI_MODEL", "bad model");
    expect(() => getGeminiConfig()).toThrow(expect.objectContaining({ message: expect.not.stringContaining("secret-key") }));
  });
});

describe("getWrappedImageReader", () => {
  it("returns null when reading is not configured", () => {
    vi.stubEnv("MOCK_EXTERNAL", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(getWrappedImageReader()).toBeNull();
  });

  it("returns the mock reader under MOCK_EXTERNAL=1 even without a key", () => {
    vi.stubEnv("MOCK_EXTERNAL", "1");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(getWrappedImageReader()).toMatchObject({ model: MOCK_MODEL, dailyImageLimit: 10_000 });
  });

  it("refuses the mock reader in production", () => {
    vi.stubEnv("MOCK_EXTERNAL", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => getWrappedImageReader()).toThrow(ConfigError);
  });

  it("builds the real reader with the configured model and limit", () => {
    vi.stubEnv("MOCK_EXTERNAL", "");
    stubKey();
    vi.stubEnv("GEMINI_MODEL", "gemini-3.6-flash");
    vi.stubEnv("GEMINI_DAILY_IMAGE_LIMIT", "42");
    expect(getWrappedImageReader()).toMatchObject({ model: "gemini-3.6-flash", dailyImageLimit: 42 });
  });
});
