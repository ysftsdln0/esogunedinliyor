import { describe, expect, it } from "vitest";
import { meetsGroupThreshold, selectNicheArtists, topPercent } from "../../src/server/stats-math";

describe("topPercent", () => {
  it("uses the best rank for ties and rounds up", () => {
    expect(topPercent([0, 4, 4, 7], 4, "higher")).toBe(50);
    expect(topPercent([0, 1, 2], 1, "lower")).toBe(67);
    expect(topPercent([0, 1, 2], 0, "lower")).toBe(34);
  });

  it("stays within 1–100 for empty, tied and out-of-range cohorts", () => {
    expect(topPercent([], 5, "higher")).toBe(100);
    expect(topPercent([10, 10], 10, "higher")).toBe(50);
    expect(topPercent([10, 20], -1, "higher")).toBe(100);
    expect(topPercent(Array.from({ length: 200 }, () => 0), 1, "higher")).toBe(1);
  });
});

describe("group thresholds", () => {
  it("uses inclusive minimums for faculty and genres", () => {
    expect([9, 10].map((count) => meetsGroupThreshold(count))).toEqual([false, true]);
    expect([29, 30].map((count) => meetsGroupThreshold(count, 30))).toEqual([false, true]);
  });
});

describe("selectNicheArtists", () => {
  it("selects eight eligible artists independently of input order", () => {
    const candidates = Array.from({ length: 14 }, (_, index) => ({
      id: String(index),
      name: `Sanatçı ${index}`,
      listeners: index % 4,
      imageUrl: null,
    }));
    const picked = selectNicheArtists(candidates, "2026");
    expect(picked).toHaveLength(7);
    expect(picked.every(({ listeners }) => listeners === 1 || listeners === 2)).toBe(true);
    expect(selectNicheArtists(candidates.toReversed(), "2026")).toEqual(picked);
    const more = candidates.concat({ id: "14", name: "Sanatçı 14", listeners: 2, imageUrl: null });
    expect(selectNicheArtists(more, "2026")).toHaveLength(8);
  });
});
