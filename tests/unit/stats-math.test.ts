import { describe, expect, it } from "vitest";
import { demoCampusStats, demoDepartmentParticipants, demoFacultyParticipants } from "../../src/data/demo";
import {
  departmentVisibility, GROUP_MINIMUM, meetsGroupThreshold, ORG_GROUP_MINIMUM, selectNicheArtists, topPercent,
  type DepartmentGroup,
} from "../../src/server/stats-math";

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

  it("keeps the organisation minimum at 5 and the general minimum at 10", () => {
    expect(ORG_GROUP_MINIMUM).toBe(5);
    expect(GROUP_MINIMUM).toBe(10);
    expect([4, 5, 9].map((count) => meetsGroupThreshold(count, ORG_GROUP_MINIMUM))).toEqual([false, true, true]);
    expect([4, 5, 9].map((count) => meetsGroupThreshold(count))).toEqual([false, false, false]);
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

describe("departmentVisibility (complementary suppression)", () => {
  const dept = (id: string, participants: number, facultyId = "f"): DepartmentGroup => ({ id, facultyId, participants });
  const totals = (entries: Record<string, number>) => new Map(Object.entries(entries));
  const visibleIds = (result: Map<string, string>) =>
    [...result].filter(([, status]) => status === "visible").map(([id]) => id).sort();

  it("drops the only department when one person sits in the residual", () => {
    // Tıp: 29 kişi `tip`, 1 kişi `tip-diger` → fakülte 30; artık 1 kişi açığa çıkardı.
    const result = departmentVisibility([dept("tip", 29, "tip"), dept("tip-diger", 1, "tip")], totals({ tip: 30 }));
    expect(result.get("tip")).toBe("complementary");
    expect(result.get("tip-diger")).toBe("other");
  });

  it("drops only the smallest visible department when the residual is 1", () => {
    const result = departmentVisibility([dept("a", 30), dept("b", 20), dept("c", 12)], totals({ f: 63 }));
    expect(Object.fromEntries(result)).toEqual({ a: "visible", b: "visible", c: "complementary" });
  });

  it("keeps every department when the residual is 0", () => {
    const result = departmentVisibility([dept("a", 30), dept("b", 12)], totals({ f: 42 }));
    expect(visibleIds(result)).toEqual(["a", "b"]);
  });

  it("keeps every department when the residual meets the threshold", () => {
    expect(visibleIds(departmentVisibility([dept("a", 30), dept("b", 12)], totals({ f: 52 })))).toEqual(["a", "b"]);
    expect(visibleIds(departmentVisibility([dept("a", 30), dept("b", 12)], totals({ f: 80 })))).toEqual(["a", "b"]);
  });

  it("counts below-threshold and other departments toward the residual", () => {
    // 20 görünür + 5 eşik altı + 3 "Diğer" + 1 bölümsüz = 29; artık 9 → `a` gizlenir.
    const result = departmentVisibility([dept("a", 20), dept("b", 5), dept("f-diger", 3)], totals({ f: 29 }));
    expect(Object.fromEntries(result)).toEqual({ a: "complementary", b: "below-threshold", "f-diger": "other" });
  });

  it("re-checks the residual after each drop and stops once it clears the threshold", () => {
    // Artık 9 → en küçük (12) düşer → artık 21 ≥ 10, 15 görünür kalır.
    const result = departmentVisibility([dept("a", 15), dept("b", 12), dept("c", 3)], totals({ f: 36 }));
    expect(Object.fromEntries(result)).toEqual({ a: "visible", b: "complementary", c: "below-threshold" });
  });

  it("breaks ties deterministically by id regardless of input order", () => {
    const rows = [dept("zeta", 10), dept("alfa", 10), dept("beta", 25)];
    const expected = { alfa: "complementary", beta: "visible", zeta: "visible" };
    expect(Object.fromEntries(departmentVisibility(rows, totals({ f: 46 })))).toEqual(expected);
    expect(Object.fromEntries(departmentVisibility([...rows].reverse(), totals({ f: 46 })))).toEqual(expected);
  });

  it("evaluates each faculty independently, published or not", () => {
    const result = departmentVisibility(
      [dept("a", 12, "f1"), dept("b", 12, "f2"), dept("c", 3, "f3")],
      totals({ f1: 13, f2: 24, f3: 3 }),
    );
    expect(Object.fromEntries(result)).toEqual({ a: "complementary", b: "visible", c: "below-threshold" });
  });

  describe("with the organisation minimum (5)", () => {
    const org = (rows: DepartmentGroup[], faculty: Record<string, number>) =>
      Object.fromEntries(departmentVisibility(rows, totals(faculty), ORG_GROUP_MINIMUM));

    it("publishes departments of 5–9 people that the default minimum would hide", () => {
      const rows = [dept("a", 30), dept("b", 5), dept("c", 4)];
      expect(Object.fromEntries(departmentVisibility(rows, totals({ f: 39 })))).toMatchObject({ b: "below-threshold" });
      // Artık 4 kişi (c) → en küçük görünür (b) gizlenir: artık 9 ≥ 5.
      expect(org(rows, { f: 39 })).toEqual({ a: "visible", b: "complementary", c: "below-threshold" });
      expect(org(rows, { f: 35 })).toEqual({ a: "visible", b: "visible", c: "below-threshold" });
    });

    it("accepts a residual of exactly 5 and suppresses one of 1–4", () => {
      expect(org([dept("a", 20), dept("x-diger", 5)], { f: 25 })).toEqual({ a: "visible", "x-diger": "other" });
      expect(org([dept("a", 20), dept("x-diger", 4)], { f: 24 })).toEqual({ a: "complementary", "x-diger": "other" });
      expect(org([dept("a", 20), dept("x-diger", 1)], { f: 21 })).toEqual({ a: "complementary", "x-diger": "other" });
    });

    it("never leaves a residual between 1 and 4 (randomised)", () => {
      let seed = 11;
      const random = (max: number) => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        return seed % max;
      };
      for (let round = 0; round < 500; round += 1) {
        const rows = Array.from({ length: 1 + random(6) }, (_, i) => dept(`d${i}`, random(20)));
        const total = rows.reduce((sum, { participants }) => sum + participants, 0) + random(12);
        const result = departmentVisibility(rows, totals({ f: total }), ORG_GROUP_MINIMUM);
        const published = rows.filter(({ id }) => result.get(id) === "visible");
        const residual = total - published.reduce((sum, { participants }) => sum + participants, 0);
        if (published.length > 0) expect(residual === 0 || residual >= ORG_GROUP_MINIMUM).toBe(true);
        expect(published.every(({ participants }) => participants >= ORG_GROUP_MINIMUM)).toBe(true);
      }
    });
  });

  it("never leaves a residual between 1 and GROUP_MINIMUM − 1 (randomised)", () => {
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % max;
    };
    for (let round = 0; round < 500; round += 1) {
      const rows = Array.from({ length: 1 + random(6) }, (_, i) => dept(`d${i}`, random(40)));
      const unassigned = random(25);
      const total = rows.reduce((sum, { participants }) => sum + participants, 0) + unassigned;
      const result = departmentVisibility(rows, totals({ f: total }));
      const published = rows.filter(({ id }) => result.get(id) === "visible");
      const residual = total - published.reduce((sum, { participants }) => sum + participants, 0);
      // Hiç bölüm yayımlanmazsa "artık" fakültenin kendisidir; onu fakülte eşiği korur.
      if (published.length > 0) expect(residual === 0 || residual >= GROUP_MINIMUM).toBe(true);
      expect(published.every(({ participants }) => participants >= GROUP_MINIMUM)).toBe(true);
    }
  });
});

describe("demo faculty and department figures", () => {
  it("are mutually consistent and pass complementary suppression", () => {
    const faculties = new Map(demoCampusStats.faculties.map((faculty) => [faculty.id, faculty]));
    const groups = Object.entries(demoDepartmentParticipants).map(([id, group]) => ({ id, ...group }));
    expect(groups.map(({ id }) => id).sort()).toEqual(demoCampusStats.departments.map(({ id }) => id).sort());

    const visibility = departmentVisibility(groups, new Map(Object.entries(demoFacultyParticipants)));
    expect([...visibility.values()].every((status) => status === "visible")).toBe(true);

    for (const [facultyId, facultyParticipants] of Object.entries(demoFacultyParticipants)) {
      const faculty = faculties.get(facultyId);
      expect(faculty).toBeDefined();
      const inFaculty = demoCampusStats.departments.filter(({ id }) => demoDepartmentParticipants[id].facultyId === facultyId);
      for (const department of inFaculty) expect(department.facultyShortName).toBe(faculty?.shortName);

      // Artık grubun (Diğer + bölümsüz) kişi sayısı ve ortalaması makul olmalı.
      const listed = inFaculty.reduce((sum, { id }) => sum + demoDepartmentParticipants[id].participants, 0);
      const listedMinutes = inFaculty.reduce((sum, { id, avgMinutes }) => sum + demoDepartmentParticipants[id].participants * avgMinutes, 0);
      const residual = facultyParticipants - listed;
      expect(residual).toBeGreaterThanOrEqual(0);
      if (residual > 0) {
        const residualAvg = (facultyParticipants * (faculty?.avgMinutes ?? 0) - listedMinutes) / residual;
        expect(residualAvg).toBeGreaterThan(10_000);
        expect(residualAvg).toBeLessThan(60_000);
      }
    }
    expect(demoCampusStats.participants)
      .toBe(Object.values(demoFacultyParticipants).reduce((sum, count) => sum + count, 0));
  });
});
