import { describe, expect, it } from "vitest";
import { artistCoverKey, trackCoverKey } from "../../src/components/upload/useCoverPreview";

describe("review cover cache keys", () => {
  it("treats spelling variants of the same name as one cache entry", () => {
    expect(artistCoverKey("  SEZEN   AKSU ")).toBe(artistCoverKey("Sezen Aksu"));
    expect(trackCoverKey("Gülümse", "Sezen Aksu")).toBe(trackCoverKey("GÜLÜMSE ", "sezen  aksu"));
  });

  it("separates artists from tracks and title from artist", () => {
    expect(artistCoverKey("Tarkan")).not.toBe(trackCoverKey("Tarkan", "Tarkan"));
    expect(trackCoverKey("A B", "C")).not.toBe(trackCoverKey("A", "B C"));
  });

  it("does not ask for names the server would reject", () => {
    expect(artistCoverKey("   ")).toBeNull();
    expect(artistCoverKey("!!!")).toBeNull();
    expect(artistCoverKey("x".repeat(121))).toBeNull();
    expect(trackCoverKey("Gülümse", "")).toBeNull();
    expect(trackCoverKey("", "Sezen Aksu")).toBeNull();
  });
});
