import { describe, expect, it } from "vitest";
import {
  COVER_PREVIEW_MAX_ATTEMPTS, COVER_PREVIEW_RETRY_DELAY_MS, CoverPreviewTracker, acceptCoverPath, pathsFromResponse,
} from "../../src/components/upload/cover-preview-tracker";

const CANONICAL = "/kapak/00000000-0000-4000-8000-000000000001";
const PREVIEW = "/kapak/onizleme/00000000-0000-4000-8000-000000000002";

describe("CoverPreviewTracker", () => {
  it("stores found paths and never asks for them again", () => {
    const tracker = new CoverPreviewTracker();
    expect(tracker.isRequestable("a:tarkan", 0)).toBe(true);
    tracker.begin(["a:tarkan"]);
    expect(tracker.isRequestable("a:tarkan", 0)).toBe(false);
    tracker.settle("a:tarkan", PREVIEW, 10);
    expect(tracker.path("a:tarkan")).toBe(PREVIEW);
    expect(tracker.isRequestable("a:tarkan", 1_000_000)).toBe(false);
    expect(tracker.nextRetryAt(["a:tarkan"])).toBeNull();
  });

  it("does not cache null: retries once after the backoff, then gives up", () => {
    expect(COVER_PREVIEW_MAX_ATTEMPTS).toBe(2);
    const tracker = new CoverPreviewTracker();
    tracker.begin(["a:tark"]);
    tracker.settle("a:tark", null, 1_000);
    expect(tracker.path("a:tark")).toBeUndefined();
    expect(tracker.isRequestable("a:tark", 1_000 + COVER_PREVIEW_RETRY_DELAY_MS - 1)).toBe(false);
    expect(tracker.nextRetryAt(["a:tark"])).toBe(1_000 + COVER_PREVIEW_RETRY_DELAY_MS);
    expect(tracker.isRequestable("a:tark", 1_000 + COVER_PREVIEW_RETRY_DELAY_MS)).toBe(true);

    tracker.begin(["a:tark"]);
    tracker.settle("a:tark", null, 5_000);
    expect(tracker.isRequestable("a:tark", 1_000_000)).toBe(false);
    expect(tracker.nextRetryAt(["a:tark"])).toBeNull();
  });

  it("finds the cover on the retry after a failed (rate limited or busy) first attempt", () => {
    const tracker = new CoverPreviewTracker();
    tracker.begin(["a:tarkan"]);
    tracker.settle("a:tarkan", null, 0);
    tracker.begin(["a:tarkan"]);
    tracker.settle("a:tarkan", CANONICAL, COVER_PREVIEW_RETRY_DELAY_MS);
    expect(tracker.path("a:tarkan")).toBe(CANONICAL);
    expect(tracker.nextRetryAt(["a:tarkan"])).toBeNull();
  });

  it("asks again for a given-up name once it was edited away and typed back", () => {
    const tracker = new CoverPreviewTracker();
    for (const at of [0, COVER_PREVIEW_RETRY_DELAY_MS]) {
      tracker.begin(["a:tark"]);
      tracker.settle("a:tark", null, at);
    }
    tracker.forgetExcept(new Set(["a:tark", "a:tarkan"]));
    expect(tracker.isRequestable("a:tark", 1_000_000)).toBe(false);
    tracker.forgetExcept(new Set(["a:tarkan"]));
    expect(tracker.isRequestable("a:tark", 0)).toBe(true);
  });

  it("does not count cancelled requests as attempts", () => {
    const tracker = new CoverPreviewTracker();
    tracker.begin(["a:tarkan", "t:kuzu\u0000tarkan"]);
    tracker.cancel(["a:tarkan", "t:kuzu\u0000tarkan"]);
    expect(tracker.isRequestable("a:tarkan", 0)).toBe(true);
    expect(tracker.nextRetryAt(["a:tarkan"])).toBeNull();
  });

  it("reports the earliest pending retry among the given keys only", () => {
    const tracker = new CoverPreviewTracker();
    tracker.begin(["a:x", "a:y"]);
    tracker.settle("a:x", null, 500);
    tracker.settle("a:y", null, 100);
    expect(tracker.nextRetryAt(["a:x", "a:y"])).toBe(100 + COVER_PREVIEW_RETRY_DELAY_MS);
    expect(tracker.nextRetryAt(["a:x"])).toBe(500 + COVER_PREVIEW_RETRY_DELAY_MS);
    expect(tracker.nextRetryAt(["a:z"])).toBeNull();
  });
});

describe("cover preview responses", () => {
  it("accepts only our own canonical and preview cover paths", () => {
    expect(acceptCoverPath(CANONICAL)).toBe(CANONICAL);
    expect(acceptCoverPath(PREVIEW)).toBe(PREVIEW);
    for (const value of [
      "https://i.scdn.co/image/ab67616d0000b273", "//evil.example/kapak/00000000-0000-4000-8000-000000000001",
      "/kapak/onizleme/../00000000-0000-4000-8000-000000000001", "/kapak/x/00000000-0000-4000-8000-000000000001",
      `${CANONICAL}?x=1`, 42, null,
    ]) expect(acceptCoverPath(value), String(value)).toBeNull();
  });

  it("aligns paths with the request and treats short, missing or malformed bodies as nulls", () => {
    expect(pathsFromResponse({ artists: [CANONICAL, null], tracks: [] }, "artists", 3)).toEqual([CANONICAL, null, null]);
    expect(pathsFromResponse({ artists: [], tracks: [PREVIEW] }, "tracks", 1)).toEqual([PREVIEW]);
    expect(pathsFromResponse({ artists: "x" }, "artists", 2)).toEqual([null, null]);
    expect(pathsFromResponse(null, "tracks", 1)).toEqual([null]);
    expect(pathsFromResponse("nope", "artists", 1)).toEqual([null]);
  });
});
