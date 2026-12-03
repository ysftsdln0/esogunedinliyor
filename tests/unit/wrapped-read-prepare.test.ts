import { describe, expect, it, vi } from "vitest";
import {
  ImagePrepareError, JPEG_QUALITY_STEPS, MAX_READ_LONG_SIDE, computeReadDimensions, encodeWithinLimit,
  isUnsupportedHeicFile, type Dimensions,
} from "@/lib/wrapped-read/prepare-image";
import { MAX_READ_IMAGE_BYTES } from "@/lib/upload-contract";

describe("computeReadDimensions", () => {
  it("scales the long side down to the limit and keeps the aspect ratio", () => {
    expect(computeReadDimensions(1080, 4000)).toEqual({ width: 540, height: MAX_READ_LONG_SIDE });
    expect(computeReadDimensions(4000, 1080)).toEqual({ width: MAX_READ_LONG_SIDE, height: 540 });
  });

  it("never upscales a small image", () => {
    expect(computeReadDimensions(720, 1280)).toEqual({ width: 720, height: 1280 });
  });

  it("returns zero size for an empty or broken image", () => {
    expect(computeReadDimensions(0, 100)).toEqual({ width: 0, height: 0 });
    expect(computeReadDimensions(Number.NaN, 100)).toEqual({ width: 0, height: 0 });
  });
});

/** Sahte kodlayıcı: çıktı boyutu piksel sayısı × kalite ile orantılı. */
function sizedEncoder(bytesPerPixelAtFullQuality: number) {
  return vi.fn(async ({ width, height }: Dimensions, quality: number) =>
    new Blob([new Uint8Array(Math.round(width * height * bytesPerPixelAtFullQuality * quality))], { type: "image/jpeg" }));
}

describe("encodeWithinLimit", () => {
  it("returns the first quality step that fits", async () => {
    const encode = sizedEncoder(0.1);
    const blob = await encodeWithinLimit({ width: 1000, height: 2000 }, encode);
    expect(blob.size).toBeLessThanOrEqual(MAX_READ_IMAGE_BYTES);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(encode.mock.calls[0][1]).toBe(JPEG_QUALITY_STEPS[0]);
  });

  it("tries lower qualities before shrinking the image", async () => {
    const encode = sizedEncoder(0.5);
    await encodeWithinLimit({ width: 1000, height: 2000 }, encode, 760_000);
    expect(encode.mock.calls.map((call) => call[1])).toEqual([0.9, 0.82, 0.74]);
    expect(encode.mock.calls.every((call) => call[0].width === 1000)).toBe(true);
  });

  it("shrinks the image when no quality step fits", async () => {
    const encode = sizedEncoder(1);
    const blob = await encodeWithinLimit({ width: 1000, height: 2000 }, encode, 1_000_000);
    expect(blob.size).toBeLessThanOrEqual(1_000_000);
    const last = encode.mock.calls.at(-1)?.[0];
    expect(last?.width).toBeLessThan(1000);
    expect((last?.height ?? 0) / (last?.width ?? 1)).toBeCloseTo(2, 1);
  });

  it("gives up after the shrink rounds with an ImagePrepareError", async () => {
    const encode = vi.fn(async () => new Blob([new Uint8Array(10)]));
    await expect(encodeWithinLimit({ width: 100, height: 100 }, encode, 5)).rejects.toBeInstanceOf(ImagePrepareError);
  });

  it("treats an empty encoder output as a failure, not a success", async () => {
    const encode = vi.fn(async () => new Blob([]));
    await expect(encodeWithinLimit({ width: 10, height: 10 }, encode)).rejects.toBeInstanceOf(ImagePrepareError);
  });
});

describe("isUnsupportedHeicFile", () => {
  const header = (brand: string) => new Uint8Array([0, 0, 0, 24, ...Array.from("ftyp" + brand, (c) => c.charCodeAt(0))]);

  it("detects HEIC by type, extension or ftyp brand", () => {
    expect(isUnsupportedHeicFile({ type: "image/heic", name: "a.jpg" })).toBe(true);
    expect(isUnsupportedHeicFile({ type: "", name: "IMG_0001.HEIC" })).toBe(true);
    expect(isUnsupportedHeicFile({ type: "image/jpeg", name: "a.jpg" }, header("heic"))).toBe(true);
  });

  it("accepts regular images", () => {
    expect(isUnsupportedHeicFile({ type: "image/png", name: "a.png" }, new Uint8Array(12))).toBe(false);
    expect(isUnsupportedHeicFile({ type: "image/jpeg", name: "a.jpg" }, header("isom"))).toBe(false);
  });
});
