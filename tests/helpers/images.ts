import sharp from "sharp";

function prng(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

export interface ScreenshotOptions {
  width?: number;
  height?: number;
  format?: "png" | "jpeg" | "webp";
  quality?: number;
}

/**
 * Tohumdan deterministik, yumuşak geçişli "ekran görüntüsü" üretir. Farklı
 * tohumlar birbirinden çok farklı dHash verir; aynı tohum yeniden kodlamada
 * benzer kalır.
 */
export async function makeScreenshot(seed: number, options: ScreenshotOptions = {}): Promise<Buffer> {
  const { width = 720, height = 1280, format = "png", quality = 90 } = options;
  const random = prng(seed);
  const gridWidth = 6;
  const gridHeight = 10;
  const grid = Buffer.alloc(gridWidth * gridHeight * 3);
  for (let index = 0; index < grid.length; index += 1) grid[index] = Math.floor(random() * 256);
  const image = sharp(grid, { raw: { width: gridWidth, height: gridHeight, channels: 3 } })
    .resize(width, height, { kernel: "cubic", fit: "fill" });
  if (format === "jpeg") return image.jpeg({ quality }).toBuffer();
  if (format === "webp") return image.webp({ quality }).toBuffer();
  return image.png().toBuffer();
}

export function asBlob(bytes: Buffer, type = "image/png"): Blob {
  return new Blob([new Uint8Array(bytes)], { type });
}
