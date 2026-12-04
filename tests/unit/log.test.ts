import { DrizzleQueryError } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../src/server/db";
import { recordEvent } from "../../src/server/events";
import { logError, logNotice } from "../../src/server/log";

const SECRET_PARAMS = ["7f3a9c-card-token", "198.51.100.7", "Gizli Kişi Adı"];

function driverError(): DrizzleQueryError {
  const cause = Object.assign(new Error(`duplicate key value violates unique constraint (${SECRET_PARAMS[2]})`), {
    name: "PostgresError",
    code: "23505",
    detail: `Key (token_hash)=(${SECRET_PARAMS[0]}) already exists.`,
  });
  return new DrizzleQueryError("insert into submissions values ($1, $2, $3)", SECRET_PARAMS, cause);
}

function captureConsole() {
  const lines: string[] = [];
  const record = (...args: unknown[]) => { lines.push(args.map((value) => String(value)).join(" ")); };
  for (const method of ["error", "warn", "log", "info"] as const) vi.spyOn(console, method).mockImplementation(record);
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logError", () => {
  it("writes only the code, error class and SQLSTATE, never message or params", () => {
    const lines = captureConsole();
    logError("submit_failed", driverError());
    expect(lines).toEqual(["[esoguwrapped] submit_failed Error sqlstate=23505"]);
    for (const secret of SECRET_PARAMS) expect(lines.join("\n")).not.toContain(secret);
    expect(lines.join("\n")).not.toContain("insert into");
  });

  it("does not trust arbitrary error names or non-error values", () => {
    const lines = captureConsole();
    const weird = new Error("x");
    weird.name = `Error: ${SECRET_PARAMS[1]}`;
    logError("submit_failed", weird);
    logError("submit_failed", SECRET_PARAMS[0]);
    expect(lines).toEqual(["[esoguwrapped] submit_failed Error", "[esoguwrapped] submit_failed NonError"]);
  });

  it("keeps event write failures out of the log", async () => {
    const lines = captureConsole();
    const failingDb = {
      insert: () => ({ values: async () => { throw driverError(); } }),
    } as unknown as Pick<Db, "insert">;
    await recordEvent(failingDb, "submit_ok", { flagged: false });
    expect(lines).toEqual(["[esoguwrapped] event_write_failed Error sqlstate=23505"]);
  });
});

describe("logNotice", () => {
  it("writes the code and safe field values; free text becomes other", () => {
    const lines = captureConsole();
    logNotice("spotify_blocked", { reason: "QUOTA_EXCEEDED", wait_s: 14_480 });
    logNotice("spotify_blocked", { reason: `Bearer ${SECRET_PARAMS[0]} ${SECRET_PARAMS[2]}`, wait_s: Number.NaN });
    logNotice("spotify_blocked", { reason: null, wait_s: 30.4 });
    expect(lines).toEqual([
      "[esoguwrapped] spotify_blocked reason=QUOTA_EXCEEDED wait_s=14480",
      "[esoguwrapped] spotify_blocked reason=other wait_s=nan",
      "[esoguwrapped] spotify_blocked reason=none wait_s=30",
    ]);
    for (const secret of SECRET_PARAMS) expect(lines.join("\n")).not.toContain(secret);
  });
});
