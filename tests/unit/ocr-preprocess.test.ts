import { describe, expect, it } from "vitest";
import {
  computeScaledDimensions,
  hasChromaticContent,
  isUnsupportedHeicFile,
  preprocessRgbaColorAccent,
  preprocessRgbaPrimary,
  selectSecondPassVariant,
  suppressLargeGraphicRegions,
} from "@/lib/ocr";

function makeSolidRgba(width: number, height: number, r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = 255;
  }
  return data;
}

describe("preprocess helpers", () => {
  it("scales widths > 1600 proportionally and leaves smaller images untouched", () => {
    expect(computeScaledDimensions(1080, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(computeScaledDimensions(1600, 2400)).toEqual({ width: 1600, height: 2400 });
    expect(computeScaledDimensions(3200, 1600)).toEqual({ width: 1600, height: 800 });
    expect(computeScaledDimensions(0, 100)).toEqual({ width: 0, height: 0 });
  });

  it("detects HEIC/HEIF by MIME type, extension, and ftyp magic bytes", () => {
    expect(isUnsupportedHeicFile({ type: "image/heic", name: "photo.jpg" })).toBe(true);
    expect(isUnsupportedHeicFile({ type: "image/heif", name: "photo.png" })).toBe(true);
    expect(isUnsupportedHeicFile({ type: "", name: "IMG_1234.HEIC" })).toBe(true);
    expect(isUnsupportedHeicFile({ type: "application/octet-stream", name: "shot.heif" })).toBe(true);

    const heicHeader = new Uint8Array([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70, // "ftyp"
      0x68, 0x65, 0x69, 0x63, // "heic"
    ]);
    expect(isUnsupportedHeicFile({ type: "", name: "mystery.bin" }, heicHeader)).toBe(true);

    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(isUnsupportedHeicFile({ type: "image/png", name: "wrapped.png" }, pngHeader)).toBe(false);
  });

  it("inverts dark backgrounds, preserves light backgrounds, and stretches contrast without mutating input", () => {
    // Koyu zemin (20,20,20) üstünde açık gri metin şeridi (200,200,200)
    const dark = makeSolidRgba(40, 40, 20, 20, 20);
    for (let i = 0; i < 160; i += 1) {
      const o = i * 4;
      dark[o] = 200;
      dark[o + 1] = 200;
      dark[o + 2] = 200;
    }
    const snapshot = new Uint8ClampedArray(dark);
    const result = preprocessRgbaPrimary(dark, 40, 40);

    expect(dark).toEqual(snapshot);
    expect(result.inverted).toBe(true);
    // Metin (ilk piksel) koyu, arka plan (son piksel) beyaz olmalı
    expect(result.data[0]).toBeLessThan(30);
    expect(result.data[(40 * 40 - 1) * 4]).toBeGreaterThan(225);
    // Gri ton kontrolü
    expect(result.data[0]).toBe(result.data[1]);
    expect(result.data[1]).toBe(result.data[2]);
    expect(result.data[3]).toBe(255);

    // Açık zemin (230) üstünde koyu metin (80) → ters çevrilmemeli, kontrast gerilmeli
    const light = makeSolidRgba(40, 40, 220, 220, 220);
    for (let i = 0; i < 160; i += 1) {
      const o = i * 4;
      light[o] = 80;
      light[o + 1] = 80;
      light[o + 2] = 80;
    }
    const lightResult = preprocessRgbaPrimary(light, 40, 40);
    expect(lightResult.inverted).toBe(false);
    expect(lightResult.data[0]).toBe(0);
    expect(lightResult.data[(40 * 40 - 1) * 4]).toBe(255);
  });

  it("separates iso-luminant chromatic text in the second color-accent pass", () => {
    // Arka plan: canlı kırmızı/pembe (210, 40, 120) → lum ≈ 100
    // Ön plan: canlı yeşil (40, 150, 20) → lum ≈ 102 (neredeyse eş parlaklık!)
    const width = 40;
    const height = 40;
    const img = makeSolidRgba(width, height, 210, 40, 120);
    for (let i = 0; i < 160; i += 1) {
      const o = i * 4;
      img[o] = 40;
      img[o + 1] = 150;
      img[o + 2] = 20;
    }

    expect(hasChromaticContent(img)).toBe(true);
    expect(hasChromaticContent(makeSolidRgba(20, 20, 120, 120, 120))).toBe(false);

    const accent = preprocessRgbaColorAccent(img, width, height);
    // Ön plan (ilk piksel) siyah (0), arka plan (son piksel) beyaz (255)
    expect(accent[0]).toBeLessThan(20);
    expect(accent[(width * height - 1) * 4]).toBeGreaterThan(235);
  });

  it("paints large dense graphics (album covers) with the background but keeps thin text strokes", () => {
    const width = 540;
    const height = 400;
    const img = makeSolidRgba(width, height, 240, 240, 240);
    const paint = (x0: number, y0: number, x1: number, y1: number, v: number): void => {
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const o = (y * width + x) * 4;
          img[o] = v;
          img[o + 1] = v;
          img[o + 2] = v;
        }
      }
    };
    // 120×120 koyu "kapak" ve yanında 6 px kalınlığında metin benzeri dikey/yatay çizgiler
    paint(60, 60, 180, 180, 20);
    paint(260, 60, 266, 120, 20);
    paint(260, 114, 320, 120, 20);

    const masked = suppressLargeGraphicRegions(img, width, height);

    expect(masked).toBe(1);
    expect(img[(120 * width + 120) * 4]).toBe(240);
    expect(img[(90 * width + 262) * 4]).toBe(20);
    expect(img[(116 * width + 300) * 4]).toBe(20);
    expect(suppressLargeGraphicRegions(new Uint8ClampedArray(0), 0, 0)).toBe(0);
  });

  it("keeps soft gradient blobs (and text next to them) untouched", () => {
    const width = 540;
    const height = 400;
    const img = makeSolidRgba(width, height, 240, 240, 240);
    // Merkezden kenara yumuşakça açılan koyu leke (renk geçişli arka plan)
    for (let y = 0; y < 260; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const d = Math.hypot((x - 270) / 260, (y - 60) / 200);
        const v = Math.round(Math.min(240, 20 + Math.max(0, d) * 260));
        const o = (y * width + x) * 4;
        img[o] = v;
        img[o + 1] = v;
        img[o + 2] = v;
      }
    }
    const snapshot = new Uint8ClampedArray(img);
    expect(suppressLargeGraphicRegions(img, width, height)).toBe(0);
    expect(img).toEqual(snapshot);
  });

  it("never lets the graphic mask be the only pass", () => {
    expect(selectSecondPassVariant(true, 0)).toBe("accent-masked");
    expect(selectSecondPassVariant(true, 2)).toBe("accent-unmasked");
    expect(selectSecondPassVariant(false, 1)).toBe("primary-unmasked");
    expect(selectSecondPassVariant(false, 0)).toBeNull();

    // Maske kapalıyken yoğun blok olduğu gibi kalır ve maskelenen bölge sayısı 0 döner
    const width = 400;
    const height = 400;
    const rgba = makeSolidRgba(width, height, 240, 240, 240);
    for (let y = 100; y < 300; y += 1) {
      for (let x = 100; x < 300; x += 1) {
        const o = (y * width + x) * 4;
        rgba[o] = 20;
        rgba[o + 1] = 20;
        rgba[o + 2] = 20;
      }
    }
    const masked = preprocessRgbaPrimary(rgba, width, height);
    const unmasked = preprocessRgbaPrimary(rgba, width, height, { suppressGraphics: false });
    const centre = (200 * width + 200) * 4;
    expect(masked.maskedRegions).toBe(1);
    expect(unmasked.maskedRegions).toBe(0);
    expect(masked.data[centre]).toBeGreaterThan(200);
    expect(unmasked.data[centre]).toBeLessThan(50);
  });

  it("measures very large graphic components without spreading them into Math.max", () => {
    // 540×12000 görselin sağ %45'i tek yoğun bileşen (~200 bin hücre): yayma çağrısı yığını taşırırdı
    const width = 540;
    const height = 12_000;
    const rgba = makeSolidRgba(width, height, 30, 30, 30);
    for (let y = 0; y < height; y += 1) {
      for (let x = 300; x < width; x += 1) {
        const o = (y * width + x) * 4;
        rgba[o] = 230;
        rgba[o + 1] = 230;
        rgba[o + 2] = 230;
      }
    }
    expect(suppressLargeGraphicRegions(rgba, width, height)).toBe(1);
    expect(rgba[(6000 * width + 400) * 4]).toBe(30);
  });
});
