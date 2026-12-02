import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoCampusStats, demoPersonalStats } from "@/data/demo";
import type { CampusStats, PersonalStats } from "@/lib/types";

const mockConnection = vi.fn<() => Promise<void>>(async () => {});
const mockCacheLife = vi.fn();
const mockCacheTag = vi.fn();
const mockDb = { tag: "mock-db" };
const mockGetDb = vi.fn(() => mockDb);
const mockComputeCampusStats = vi.fn<() => Promise<CampusStats>>();
const mockComputePersonalStats = vi.fn<() => Promise<PersonalStats | null>>();
const mockIsCampusRevealed = vi.fn<() => boolean>(() => false);

vi.mock("react", () => ({
  cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
}));
vi.mock("next/server", () => ({
  connection: mockConnection,
}));
vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));
vi.mock("@/server/db", () => ({
  getDb: mockGetDb,
}));
vi.mock("@/server/stats", () => ({
  CAMPUS_STATS_CACHE_TAG: "campus-stats",
  computeCampusStats: mockComputeCampusStats,
  computePersonalStats: mockComputePersonalStats,
  isCampusRevealed: mockIsCampusRevealed,
}));

const { getCampusStats, getPersonalStats } = await import("@/lib/stats");

const liveCampus: CampusStats = {
  ...demoCampusStats,
  source: "live",
  participants: 42,
};

const livePersonal: PersonalStats = {
  ...demoPersonalStats,
  source: "live",
  minutes: 12_345,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockComputeCampusStats.mockResolvedValue(liveCampus);
  mockComputePersonalStats.mockResolvedValue(livePersonal);
  mockIsCampusRevealed.mockReturnValue(false);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("stats source selection", () => {
  it("returns demo stats when DATA_SOURCE=demo even if DATABASE_URL is set", async () => {
    vi.stubEnv("DATA_SOURCE", "demo");
    vi.stubEnv("DATABASE_URL", "postgres://wrapped:wrapped@localhost:5432/esoguwrapped");

    expect(await getCampusStats()).toBe(demoCampusStats);
    expect(await getPersonalStats("sub-1")).toBe(demoPersonalStats);
    expect(mockConnection).toHaveBeenCalledTimes(1);
    expect(mockGetDb).not.toHaveBeenCalled();
    expect(mockComputeCampusStats).not.toHaveBeenCalled();
    expect(mockComputePersonalStats).not.toHaveBeenCalled();
  });

  it("falls back to demo stats when DATABASE_URL is missing", async () => {
    vi.stubEnv("DATA_SOURCE", "live");
    vi.stubEnv("DATABASE_URL", "");

    expect(await getCampusStats()).toBe(demoCampusStats);
    expect(await getPersonalStats("sub-1")).toBe(demoPersonalStats);
    expect(mockGetDb).not.toHaveBeenCalled();
    expect(mockComputeCampusStats).not.toHaveBeenCalled();
    expect(mockComputePersonalStats).not.toHaveBeenCalled();
  });

  it("reads live stats before reveal when DATABASE_URL is configured", async () => {
    vi.stubEnv("DATA_SOURCE", "");
    vi.stubEnv("DATABASE_URL", "postgres://wrapped:wrapped@localhost:5432/esoguwrapped");
    mockIsCampusRevealed.mockReturnValue(false);

    expect(await getCampusStats()).toBe(liveCampus);
    expect(mockConnection).toHaveBeenCalledTimes(1);
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockCacheTag).not.toHaveBeenCalled();
    expect(mockGetDb).toHaveBeenCalledTimes(1);
    expect(mockComputeCampusStats).toHaveBeenCalledWith(mockDb, expect.any(Date));

    expect(await getPersonalStats()).toBeNull();
    expect(mockComputePersonalStats).not.toHaveBeenCalled();

    expect(await getPersonalStats("sub-1")).toBe(livePersonal);
    expect(mockComputePersonalStats).toHaveBeenCalledWith(mockDb, "sub-1", expect.any(Date));
  });

  it("uses cached live campus stats after reveal when DATABASE_URL is configured", async () => {
    vi.stubEnv("DATA_SOURCE", "live");
    vi.stubEnv("DATABASE_URL", "postgres://wrapped:wrapped@localhost:5432/esoguwrapped");
    mockIsCampusRevealed.mockReturnValue(true);

    expect(await getCampusStats()).toBe(liveCampus);
    expect(mockCacheLife).toHaveBeenCalledTimes(1);
    // Panelden kalıcı silme bu etiketi `updateTag` ile hemen düşürür.
    expect(mockCacheTag).toHaveBeenCalledWith("campus-stats");
    expect(mockComputeCampusStats).toHaveBeenCalledWith(mockDb, expect.any(Date));
  });
});
