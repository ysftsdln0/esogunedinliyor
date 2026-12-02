import { DrizzleQueryError } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataUnavailableError, guardedRead, readOrThrow } from "../../src/server/safe-read";

const SECRET_PARAMS = ["9b1d-card-token-hash", "203.0.113.42"];

function driverError(): DrizzleQueryError {
  const cause = Object.assign(new Error(`relation lookup failed for ${SECRET_PARAMS[0]}`), {
    name: "PostgresError",
    code: "57P01",
  });
  return new DrizzleQueryError("select * from submissions where token_hash = $1 and ip = $2", SECRET_PARAMS, cause);
}

function captureConsole(): string[] {
  const lines: string[] = [];
  const record = (...args: unknown[]) => { lines.push(args.map((value) => String(value)).join(" ")); };
  for (const method of ["error", "warn", "log", "info"] as const) vi.spyOn(console, method).mockImplementation(record);
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("guardedRead", () => {
  it("returns the value when the read succeeds without logging", async () => {
    const lines = captureConsole();
    expect(await guardedRead("card_read_failed", async () => 42)).toEqual({ ok: true, value: 42 });
    expect(lines).toEqual([]);
  });

  it("logs only the code on a driver error and returns a detail-free failure", async () => {
    const lines = captureConsole();
    const result = await guardedRead("card_read_failed", async () => { throw driverError(); });
    expect(result).toEqual({ ok: false });
    expect(lines).toEqual(["[esoguwrapped] card_read_failed Error sqlstate=57P01"]);
    const logged = lines.join("\n");
    for (const secret of SECRET_PARAMS) expect(logged).not.toContain(secret);
    expect(logged).not.toContain("select");
  });

  it("rethrows Next control-flow errors untouched", async () => {
    const lines = captureConsole();
    await expect(guardedRead("dashboard_failed", async () => redirect("/panel/giris")))
      .rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT/) });
    await expect(guardedRead("card_read_failed", async () => notFound()))
      .rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_HTTP_ERROR_FALLBACK;404/) });
    expect(lines).toEqual([]);
  });
});

describe("readOrThrow", () => {
  it("throws a DataUnavailableError without the driver message or params", async () => {
    const lines = captureConsole();
    const failure = readOrThrow("campus_stats_failed", async () => { throw driverError(); });
    await expect(failure).rejects.toBeInstanceOf(DataUnavailableError);
    const error = await failure.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) return;
    expect(error.message).toBe("Veriye şu an ulaşılamıyor.");
    expect(error.cause).toBeUndefined();
    for (const secret of SECRET_PARAMS) expect(`${error.message}${error.stack ?? ""}`).not.toContain(secret);
    expect(lines).toEqual(["[esoguwrapped] campus_stats_failed Error sqlstate=57P01"]);
  });

  it("returns the value on success", async () => {
    expect(await readOrThrow("campus_stats_failed", async () => "ok")).toBe("ok");
  });
});
