import { describe, expect, it } from "vitest";
import {
  apportion, balancePlan, type Catalog, CLONE_PREFIX, cloneId, cloneTemplate, cloneTemplates, compareViews, createRng,
  expandPlan, isCloneId, minutesPercentShift, modelCampus, planClones, type RankingView, refinePlan,
  type SourceSubmission,
} from "../../scripts/seed-clone-plan";

const catalog: Catalog = {
  artists: new Map([["x", "Sanatçı X"], ["y", "Sanatçı Y"], ["z", "Sanatçı Z"]]),
  tracks: new Map([["tx", { title: "Şarkı X", artistId: "x" }], ["ty", { title: "Şarkı Y", artistId: "y" }]]),
};

function row(
  id: string, facultyId: string, departmentId: string | null, minutes: number, topGenre: string | null,
  extraArtist?: string,
): SourceSubmission {
  const artists = [{ rank: 1, id: "x" }, { rank: 2, id: "y" }];
  if (extraArtist) artists.push({ rank: 3, id: extraArtist });
  return {
    id, facultyId, departmentId, classYear: "2", minutes, topGenre, artists,
    tracks: [{ rank: 1, id: "tx" }, { rank: 2, id: "ty" }],
  };
}

/**
 * A: a1 ve a2 12'şer, a3 3 kişi (eşik altı) → artık 3, a1/a2'den küçüğü tamamlayıcı gizlenir.
 * B: b1 12 kişi, b-diger 10 kişi → artık 10, b1 görünür. C: 4 kişi, fakülte yayımlanmaz.
 * D: 5 kişi, tam fakülte eşiğinde (5) yayımlanır; d1 bölümü de görünür.
 * Türler: 30 Pop, 5 Caz (gizli → Diğer kovası), 6 "Diğer", gerisi boş.
 */
function dataset(): SourceSubmission[] {
  const rows: SourceSubmission[] = [];
  const add = (count: number, facultyId: string, departmentId: string | null, base: number) => {
    for (let i = 0; i < count; i += 1) rows.push(row(`${departmentId ?? facultyId}-${i}`, facultyId, departmentId, base + i * 100, null));
  };
  add(12, "A", "a1", 20_000);
  add(12, "A", "a2", 30_000);
  add(3, "A", "a3", 40_000);
  add(12, "B", "b1", 25_000);
  add(10, "B", "B-diger", 35_000);
  add(4, "C", "c1", 10_000);
  add(5, "D", "d1", 15_000);
  rows.forEach((value, index) => {
    value.topGenre = index < 30 ? "Pop" : index < 35 ? "Caz" : index < 41 ? "Diğer" : null;
  });
  rows[0] = { ...rows[0], artists: [...rows[0].artists, { rank: 3, id: "z" }] };
  return rows;
}

describe("seed-clone rng and ids", () => {
  it("is deterministic per seed and stays in [0, 1)", () => {
    const a = createRng(7);
    const b = createRng(7);
    const values = Array.from({ length: 100 }, () => a());
    expect(values).toEqual(Array.from({ length: 100 }, () => b()));
    expect(values.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(createRng(8)()).not.toBe(values[0]);
  });

  it("builds valid UUIDs under a prefix distinct from seed:fake fixtures", () => {
    const rng = createRng(1);
    const id = cloneId(rng);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(id.startsWith(CLONE_PREFIX)).toBe(true);
    expect(isCloneId(id)).toBe(true);
    expect(isCloneId("9cd712ea-42ab-4000-a000-000000000000")).toBe(false);
    expect(CLONE_PREFIX.startsWith("9cd712ea")).toBe(false);
  });
});

describe("apportion", () => {
  it("splits the total proportionally and exactly", () => {
    const result = apportion(new Map([["a", 3], ["b", 1], ["c", 1]]), 11);
    expect([...result.values()].reduce((sum, value) => sum + value, 0)).toBe(11);
    expect(result.get("a")).toBe(7);
    expect(new Set([result.get("b"), result.get("c")])).toEqual(new Set([2]));
    expect(apportion(new Map(), 5).size).toBe(0);
  });
});

describe("cloneTemplate", () => {
  const rows = dataset();
  const model = modelCampus(rows, catalog);
  const find = (id: string) => {
    const source = rows.find((value) => value.id === id);
    if (!source) throw new Error(id);
    return source;
  };

  it("models visibility the same way the stats code does", () => {
    expect(model.departmentVisibility.get("a1")).toBe("complementary");
    expect(model.departmentVisibility.get("a2")).toBe("visible");
    expect(model.departmentVisibility.get("a3")).toBe("below-threshold");
    expect(model.departmentVisibility.get("b1")).toBe("visible");
    expect(model.departmentVisibility.get("B-diger")).toBe("other");
    expect([...model.complementaryFaculties]).toEqual(["A"]);
    expect(model.view.faculties.map(({ id }) => id).sort()).toEqual(["A", "B", "D"]);
    expect(model.view.departments.map(({ id }) => id).sort()).toEqual(["a2", "b1", "d1"]);
    expect(model.departmentVisibility.get("c1")).toBe("below-threshold");
    expect(model.departmentVisibility.get("d1")).toBe("visible");
  });

  it("skips unpublished faculties and residual rows of faculties with complementary suppression", () => {
    expect(cloneTemplate(find("c1-0"), model)).toBeNull();
    expect(cloneTemplate(find("a3-0"), model)).toBeNull();
    expect(cloneTemplate(find("d1-0"), model)?.departmentId).toBe("d1");
  });

  it("keeps visible and complementary departments, moves other residual rows to no department", () => {
    expect(cloneTemplate(find("a1-1"), model)?.departmentId).toBe("a1");
    expect(cloneTemplate(find("a2-0"), model)?.departmentId).toBe("a2");
    expect(cloneTemplate(find("b1-0"), model)?.departmentId).toBe("b1");
    expect(cloneTemplate(find("B-diger-0"), model)?.departmentId).toBeNull();
  });

  it("drops artists with at most two real listeners and keeps original ranks", () => {
    const template = cloneTemplate(rows[0], model);
    expect(template?.artists).toEqual([{ rank: 1, id: "x" }, { rank: 2, id: "y" }]);
    const withoutTop = cloneTemplate({ ...rows[1], artists: [{ rank: 1, id: "z" }, { rank: 2, id: "y" }] }, model);
    expect(withoutTop?.artists).toEqual([{ rank: 2, id: "y" }]);
  });

  it("copies published genres, sends hidden ones to Diğer", () => {
    expect(cloneTemplate(rows[1], model)?.topGenre).toBe("Pop");
    expect(cloneTemplate({ ...rows[1], topGenre: "Caz" }, model)?.topGenre).toBe("Diğer");
    expect(cloneTemplate({ ...rows[1], topGenre: "  " }, model)?.topGenre).toBeNull();
    expect(cloneTemplate({ ...rows[1], topGenre: null }, model)?.topGenre).toBeNull();
  });

  it("returns null genre for hidden genres when Diğer itself is not published", () => {
    const fewOther = dataset().map((value) => (value.topGenre === "Diğer" ? { ...value, topGenre: null } : value))
      .map((value, index) => (index >= 30 && index < 35 ? { ...value, topGenre: "Caz" } : value))
      .map((value, index) => (index >= 35 && index < 40 ? { ...value, topGenre: "Pop" } : value));
    const otherModel = modelCampus(fewOther, catalog);
    expect(otherModel.genres.otherPublished).toBe(false);
    expect(cloneTemplate({ ...fewOther[1], topGenre: "Caz" }, otherModel)?.topGenre).toBeNull();
  });
});

describe("planClones and balancePlan", () => {
  const rows = dataset();
  const model = modelCampus(rows, catalog);
  const templates = cloneTemplates(rows, model);

  it("places the exact clone count with faculty quotas proportional to sources", () => {
    const plan = planClones(templates, 70, createRng(3));
    const clones = expandPlan(plan);
    expect(clones).toHaveLength(70);
    const perFaculty = (list: readonly SourceSubmission[]) => {
      const counts = new Map<string, number>();
      for (const { facultyId } of list) counts.set(facultyId, (counts.get(facultyId) ?? 0) + 1);
      return counts;
    };
    const sources = perFaculty(templates);
    const placed = perFaculty(clones);
    for (const [facultyId, count] of sources) {
      expect(Math.abs((placed.get(facultyId) ?? 0) - (70 * count) / templates.length)).toBeLessThan(1);
    }
    expect(Math.max(...plan.counts) - Math.min(...plan.counts)).toBeLessThanOrEqual(1);
  });

  it("rebalances within faculties without changing totals or exceeding the copy cap", () => {
    const plan = planClones(templates, 70, createRng(3));
    const before = new Map([...plan.groups].map(([id, group]) => [id, group.reduce((sum, i) => sum + plan.counts[i], 0)]));
    const untouched = balancePlan(planClones(templates, 70, createRng(3)), rows, model, createRng(4), 0);
    const balanced = balancePlan(plan, rows, model, createRng(4), 20_000);
    expect(balanced).toBeLessThanOrEqual(untouched);
    for (const [id, group] of plan.groups) {
      expect(group.reduce((sum, i) => sum + plan.counts[i], 0)).toBe(before.get(id));
    }
    expect(Math.max(...plan.counts)).toBeLessThanOrEqual(plan.cap);
    expect(plan.counts.every((value) => value >= 0)).toBe(true);
  });

  it("refines to a plan whose simulated campus matches the original rankings", () => {
    const plan = planClones(templates, 70, createRng(5));
    balancePlan(plan, rows, model, createRng(5), 20_000);
    const { diffs } = refinePlan(plan, rows, catalog, model.view, createRng(6), 2000);
    expect(diffs).toEqual([]);
    expect(compareViews(model.view, modelCampus([...rows, ...expandPlan(plan)], catalog).view)).toEqual([]);
  });
});

const view: RankingView = {
  participants: 100,
  totalMinutes: 1000,
  avgMinutes: 10,
  topArtists: [
    { name: "A", listeners: 40, topListShare: 0.4, firstPlaceCount: 10 },
    { name: "B", listeners: 30, topListShare: 0.3, firstPlaceCount: 12 },
  ],
  topTracks: [{ title: "T", artist: "A", listeners: 20, topListShare: 0.2 }],
  genres: [{ name: "Pop", share: 0.6 }, { name: "Rock", share: 0.4 }],
  faculties: [{ id: "f1", avgMinutes: 20, topArtist: "A" }, { id: "f2", avgMinutes: 10, topArtist: "B" }],
  departments: [{ id: "d1", avgMinutes: 20, topArtist: "A" }],
  nicheArtists: [{ name: "N", listeners: 1 }],
};

describe("compareViews", () => {
  it("ignores participant and minute totals", () => {
    expect(compareViews(view, { ...view, participants: 300, totalMinutes: 5000, avgMinutes: 17 })).toEqual([]);
  });

  it("flags order changes, leader changes, niche changes and shares beyond tolerance", () => {
    const changed: RankingView = {
      ...view,
      topArtists: [
        { name: "A", listeners: 120, topListShare: 0.44, firstPlaceCount: 40 },
        { name: "B", listeners: 90, topListShare: 0.3, firstPlaceCount: 36 },
      ],
      faculties: [{ id: "f2", avgMinutes: 21, topArtist: "B" }, { id: "f1", avgMinutes: 20, topArtist: "A" }],
      departments: [{ id: "d1", avgMinutes: 20, topArtist: "B" }],
      nicheArtists: [{ name: "N", listeners: 2 }],
      genres: [{ name: "Pop", share: 0.62 }, { name: "Rock", share: 0.38 }],
    };
    const sections = compareViews(view, changed).map(({ section }) => section);
    expect(sections).toContain("Bir numara sırası");
    expect(sections).toContain("Fakülte sırası");
    expect(sections).toContain("Bölüm lideri");
    expect(sections).toContain("Niş köşe");
    expect(sections).toContain("Sanatçı payı");
    expect(sections).not.toContain("Tür payı");
    expect(sections).not.toContain("Sanatçı top 10");
  });

  it("flags a new entry appearing in a published list", () => {
    const diffs = compareViews(view, { ...view, departments: [...view.departments, { id: "d2", avgMinutes: 5, topArtist: "A" }] });
    expect(diffs).toContainEqual({ section: "Bölüm sırası", message: "#2: — → d2" });
    expect(diffs).toContainEqual({ section: "Bölüm lideri", message: "#2: — → d2: A" });
  });
});

describe("minutesPercentShift", () => {
  it("stays within one rounding step when clones mirror the real distribution", () => {
    const real = [100, 200, 300, 400];
    // topPercent = ceil((önde + 1) / n): 4 kişide 25/50/75/100, 8 kişide 13/38/63/88.
    expect(minutesPercentShift(real, real)).toEqual({ max: 12, mean: 12 });
    expect(minutesPercentShift([], [1])).toEqual({ max: 0, mean: 0 });
  });

  it("reports how far real users move when clones skew the distribution", () => {
    const shift = minutesPercentShift([100, 200, 300, 400], [500, 500, 500, 500]);
    expect(shift.max).toBe(38);
    expect(shift.mean).toBe(19);
  });
});
