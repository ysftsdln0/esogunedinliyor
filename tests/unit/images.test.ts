import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { ACCEPTED_IMAGE_TYPES, ERROR_MESSAGES, MAX_IMAGE_BYTES } from "../../src/lib/upload-contract";
import {
  DUPLICATE_MAX_DISTANCE, computeDHash, detectImageKind, hammingDistance, normalizeImage, readUploads,
} from "../../src/server/images";
import { asBlob, makeScreenshot } from "../helpers/images";

describe("dHash", () => {
  it("is deterministic for the same image", async () => {
    const image = await makeScreenshot(1);
    expect(await computeDHash(image)).toBe(await computeDHash(image));
  });

  it("stays within the duplicate threshold across re-encoding and rescaling", async () => {
    const original = await computeDHash(await makeScreenshot(7));
    const variants = await Promise.all([
      makeScreenshot(7, { format: "jpeg", quality: 60 }),
      makeScreenshot(7, { format: "webp", quality: 70 }),
      makeScreenshot(7, { width: 360, height: 640 }),
      makeScreenshot(7, { width: 1170, height: 2080, format: "jpeg", quality: 80 }),
    ]);
    for (const variant of variants) {
      expect(hammingDistance(original, await computeDHash(variant))).toBeLessThanOrEqual(DUPLICATE_MAX_DISTANCE);
    }
  });

  it("separates different screenshots", async () => {
    const hashes = await Promise.all([11, 12, 13, 14, 15].map(async (seed) => computeDHash(await makeScreenshot(seed))));
    for (let i = 0; i < hashes.length; i += 1) {
      for (let j = i + 1; j < hashes.length; j += 1) {
        expect(hammingDistance(hashes[i], hashes[j])).toBeGreaterThan(DUPLICATE_MAX_DISTANCE);
      }
    }
  });

  it("fits Postgres bigint and counts bits on the unsigned value", () => {
    expect(hammingDistance(BigInt(-1), BigInt(0))).toBe(64);
    expect(hammingDistance(BigInt(5), BigInt(6))).toBe(2);
  });
});

describe("magic bytes", () => {
  it("detects formats regardless of declared type", async () => {
    expect(detectImageKind(await makeScreenshot(1, { format: "png" }))).toBe("png");
    expect(detectImageKind(await makeScreenshot(1, { format: "jpeg" }))).toBe("jpeg");
    expect(detectImageKind(await makeScreenshot(1, { format: "webp" }))).toBe("webp");
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(16)]);
    expect(detectImageKind(heic)).toBe("heif");
    expect(detectImageKind(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(detectImageKind(Buffer.from("GIF89a"))).toBeNull();
  });
});

describe("readUploads", () => {
  it("rejects empty, too many, oversized and non-image uploads", async () => {
    const png = asBlob(await makeScreenshot(1, { width: 40, height: 80 }));
    expect(await readUploads([])).toEqual({ ok: false, error: { code: "no_images" } });
    expect(await readUploads([new Blob([])])).toEqual({ ok: false, error: { code: "no_images" } });
    expect(await readUploads(Array(6).fill(png))).toEqual({ ok: false, error: { code: "too_many_images" } });
    expect(await readUploads([png, new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)])]))
      .toEqual({ ok: false, error: { code: "image_too_large", imageIndex: 1 } });
    expect(await readUploads([png, new Blob(["<html></html>"], { type: "image/png" })]))
      .toEqual({ ok: false, error: { code: "unsupported_image", imageIndex: 1 } });
    expect(await readUploads(["not a file"])).toMatchObject({ ok: false, error: { code: "unsupported_image" } });
    expect(await readUploads([png])).toMatchObject({ ok: true });
  });

  it("rejects HEIC/HEIF with its own error code and accepts JPEG, PNG and WebP", async () => {
    const heif = (brand: string) => asBlob(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(16)]));
    const png = asBlob(await makeScreenshot(2, { width: 40, height: 80 }));
    for (const brand of ["heic", "heix", "mif1"]) {
      expect(await readUploads([png, heif(brand)])).toEqual({ ok: false, error: { code: "unsupported_heic", imageIndex: 1 } });
    }
    const formats = await Promise.all((["jpeg", "png", "webp"] as const)
      .map(async (format) => asBlob(await makeScreenshot(2, { width: 40, height: 80, format }))));
    expect(await readUploads(formats)).toMatchObject({ ok: true });
    expect(ACCEPTED_IMAGE_TYPES).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(ERROR_MESSAGES.unsupported_heic).toBe("HEIC desteklenmiyor. Ekran görüntüsünü PNG ya da JPEG olarak yükle.");
  });
});

describe("normalizeImage", () => {
  it("strips EXIF and limits the longest edge to 1600 px", async () => {
    const withExif = await sharp(await makeScreenshot(3, { width: 1290, height: 2796 }))
      .withExif({ IFD0: { Artist: "Gizli Kişi", Copyright: "konum" } })
      .jpeg()
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();

    const normalized = await normalizeImage(withExif);
    const metadata = await sharp(normalized.jpeg).metadata();
    expect(metadata.format).toBe("jpeg");
    expect(metadata.exif).toBeUndefined();
    expect(Math.max(normalized.width, normalized.height)).toBe(1600);
    expect(normalized.jpeg.includes(Buffer.from("Gizli"))).toBe(false);
  });

  it("does not enlarge small images", async () => {
    const normalized = await normalizeImage(await makeScreenshot(4, { width: 300, height: 500 }));
    expect([normalized.width, normalized.height]).toEqual([300, 500]);
  });

  it("fails on corrupt data", async () => {
    const png = await makeScreenshot(5);
    await expect(normalizeImage(png.subarray(0, 64))).rejects.toThrow();
  });
});
