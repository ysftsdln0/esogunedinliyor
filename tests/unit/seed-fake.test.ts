import { describe, expect, it } from "vitest";
import { assertSafeSeedTarget } from "../../scripts/seed-fake-data";

describe("assertSafeSeedTarget", () => {
  it.each([
    ["development", "postgres://wrapped:wrapped@localhost:5432/esoguwrapped"],
    ["test", "postgres://wrapped:wrapped@127.0.0.1:5432/esoguwrapped"],
    [undefined, "postgres://wrapped:wrapped@[::1]:5432/esoguwrapped"],
    ["development", "postgres://wrapped:wrapped@LOCALHOST:5432/esoguwrapped"],
  ])("allows local database targets (%s, %s)", (nodeEnv, databaseUrl) => {
    expect(() => assertSafeSeedTarget({ nodeEnv, databaseUrl })).not.toThrow();
  });

  it("refuses NODE_ENV=production unless allowProduction is set", () => {
    const databaseUrl = "postgres://wrapped:wrapped@localhost:5432/esoguwrapped";
    expect(() => assertSafeSeedTarget({ nodeEnv: "production", databaseUrl })).toThrow(/--allow-production/);
    expect(() =>
      assertSafeSeedTarget({ nodeEnv: "production", databaseUrl, allowProduction: true }),
    ).not.toThrow();
  });

  it.each([
    "postgres://wrapped:wrapped@db.example.com:5432/esoguwrapped",
    "postgres://wrapped:wrapped@10.0.0.12:5432/esoguwrapped",
    "postgres://wrapped:wrapped@localhost.evil.com:5432/esoguwrapped",
    "postgres://wrapped:wrapped@127.0.0.2:5432/esoguwrapped",
    "postgres:///esoguwrapped?host=/var/run/postgresql",
  ])("refuses non-local DATABASE_URL host %s unless allowRemote is set", (databaseUrl) => {
    expect(() => assertSafeSeedTarget({ nodeEnv: "development", databaseUrl })).toThrow(/--allow-remote/);
    expect(() =>
      assertSafeSeedTarget({ nodeEnv: "development", databaseUrl, allowRemote: true }),
    ).not.toThrow();
  });

  it("requires both overrides when production and remote are combined", () => {
    const databaseUrl = "postgres://wrapped:wrapped@db.example.com:5432/esoguwrapped";
    expect(() =>
      assertSafeSeedTarget({ nodeEnv: "production", databaseUrl, allowProduction: true }),
    ).toThrow(/--allow-remote/);
    expect(() =>
      assertSafeSeedTarget({ nodeEnv: "production", databaseUrl, allowRemote: true }),
    ).toThrow(/--allow-production/);
    expect(() =>
      assertSafeSeedTarget({
        nodeEnv: "production",
        databaseUrl,
        allowProduction: true,
        allowRemote: true,
      }),
    ).not.toThrow();
  });

  it("rejects malformed DATABASE_URL values", () => {
    expect(() => assertSafeSeedTarget({ nodeEnv: "development", databaseUrl: "not-a-url" })).toThrow();
  });
});
