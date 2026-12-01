import { describe, expect, it, vi } from "vitest";
import { getStoryData } from "../../src/app/hikaye/actions";
import { demoCampusStats, demoEmptyCampusStats, demoPersonalStats } from "../../src/data/demo";
import { loadStoryData, parsePreviewScenario } from "../../src/lib/story-data";

vi.mock("../../src/app/hikaye/actions", () => ({ getStoryData: vi.fn() }));

describe("story preview", () => {
  it.each([
    ["", "normal"],
    ["?onizleme=bos", "bos"],
    ["?onizleme=hata", "hata"],
    ["?onizleme=anonim", "anonim"],
    ["?onizleme=bilinmiyor", "normal"],
  ])("maps %j to %j", (query, scenario) => {
    expect(parsePreviewScenario(query)).toBe(scenario);
  });

  it("preserves the normal, empty, error and anonymous story results", async () => {
    const story = { campus: demoCampusStats, personal: demoPersonalStats };
    vi.mocked(getStoryData).mockResolvedValue(story);
    await Promise.all([
      expect(loadStoryData()).resolves.toEqual(story),
      expect(loadStoryData("bos")).resolves.toEqual({ campus: demoEmptyCampusStats, personal: null }),
      expect(loadStoryData("hata")).rejects.toThrow("Kampüs verisine şu an ulaşılamıyor."),
      expect(loadStoryData("anonim")).resolves.toEqual({ campus: demoCampusStats, personal: null }),
    ]);
    expect(getStoryData).toHaveBeenCalledTimes(2);
  });

  it("surfaces server failures in Turkish", async () => {
    vi.mocked(getStoryData).mockRejectedValueOnce(new Error("Database unavailable"));
    await expect(loadStoryData()).rejects.toThrow("Kampüs verisine şu an ulaşılamıyor.");
  });
});
