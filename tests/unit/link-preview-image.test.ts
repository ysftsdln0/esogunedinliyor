import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SITE } from "@/config/site";

const IMAGE = fileURLToPath(new URL("../../src/app/opengraph-image.jpg", import.meta.url));
const ALT = fileURLToPath(new URL("../../src/app/opengraph-image.alt.txt", import.meta.url));

/** JPEG başlangıç çerçevesinden (SOF0–SOF15, DHT/JPG/DAC hariç) genişlik ve yükseklik. */
function jpegSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.readUInt16BE(0)).toBe(0xffd8);
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) throw new Error(`Bozuk JPEG işaretçisi: ${offset}`);
    const marker = bytes[offset + 1];
    const length = bytes.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  throw new Error("JPEG boyutu bulunamadı.");
}

describe("link preview image", () => {
  it("is a 1200x630 JPEG under WhatsApp's 300 KB preview limit", () => {
    expect(statSync(IMAGE).size).toBeLessThan(300 * 1024);
    expect(jpegSize(readFileSync(IMAGE))).toEqual({ width: 1200, height: 630 });
  });

  it("has Turkish alt text that Next copies verbatim into og:image:alt", () => {
    const alt = readFileSync(ALT, "utf8");
    expect(alt).toBe(alt.trim());
    expect(alt).toContain("ESOGÜ ne dinliyor?");
    expect(alt.length).toBeLessThan(300);
  });

  it("resolves preview URLs against a fixed https origin known at build time", () => {
    const url = new URL(SITE.url);
    expect(url.protocol).toBe("https:");
    expect(url.origin).toBe(SITE.url);
  });

  it("disclaims affiliation with all three music services, in the README too", () => {
    expect(SITE.disclaimer).toBe("Spotify, YouTube veya Apple ile bağlantılı değildir.");
    const readme = readFileSync(fileURLToPath(new URL("../../README.md", import.meta.url)), "utf8");
    expect(readme).toContain(`> **Not:** ${SITE.disclaimer}`);
  });

  it("keeps the share description short enough for a two-line card", () => {
    expect(SITE.shareDescription.length).toBeLessThanOrEqual(100);
  });
});
