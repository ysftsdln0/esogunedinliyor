import { describe, expect, it } from "vitest";
import { prepareLineCrop, type InkComponent, type LineEvidence, type RgbaImage } from "@/lib/ocr/line-image";
import type { EngineReading, GlyphBox, LineReading } from "@/lib/ocr/line-merge";
import { checkTextSpan, extentToBox, probeBox } from "@/lib/ocr/span-check";

/**
 * Metin açıklığı denetimi. Satır kutusu y 10–40 (yükseklik 30), harf 12 px genişliğinde. Yoklama
 * bölgesi kırpma çerçevesinde −40…260.
 */

function letter(x0: number, y0 = 10, y1 = 40, width = 12): InkComponent {
  return { x0, y0, x1: x0 + width, y1, area: width * (y1 - y0), neckY: null };
}

function glyphsOf(comps: readonly InkComponent[], text: string): GlyphBox[] {
  return [...text].map((ch, i) => ({ ch, x0: comps[i].x0, x1: comps[i].x1 }));
}

function reading(text: string, glyphs: readonly GlyphBox[]): EngineReading {
  return { text, confidence: 95, glyphs: [...glyphs] };
}

/** Kırpma "abcd" harflerini kapsar (x 40–94); `extra` yalnız yoklama bölgesinde */
function line(extra: readonly InkComponent[], probe: { x0: number; x1: number } = { x0: -40, x1: 260 }): LineReading {
  const own = [40, 54, 68, 82].map((x) => letter(x));
  const evidence: LineEvidence = {
    width: 130,
    height: 50,
    lineBox: { x0: 40, y0: 10, x1: 94, y1: 40 },
    components: own,
    context: { ...probe, components: [...own, ...extra] },
  };
  const glyphs = glyphsOf(own, "abcd");
  return { tesseract: reading("abcd", glyphs), paddle: reading("abcd", glyphs), evidence };
}

describe("checkTextSpan", () => {
  it("is complete when every text-like component is explained by a glyph", () => {
    expect(checkTextSpan(line([]))).toMatchObject({ complete: true, unexplained: 0, extent: { x0: 40, x1: 94 } });
  });

  it("flags a word one word-gap away that neither engine read", () => {
    // Kelime aralığı 10 px (0,33 × satır yüksekliği)
    const check = checkTextSpan(line([letter(4), letter(18)]));
    expect(check).toMatchObject({ complete: false, unexplained: 2, extent: { x0: 4, x1: 94 } });
  });

  it("does not chain ink beyond a column gap (> 0,8 × line height)", () => {
    expect(checkTextSpan(line([letter(94 + 30, 10, 40)])).complete).toBe(true);
    expect(checkTextSpan(line([letter(94 + 20, 10, 40)])).complete).toBe(false);
  });

  it("ignores components taller than the line (cover edges) and ink outside the row band", () => {
    expect(checkTextSpan(line([letter(20, 0, 50, 4)])).complete).toBe(true);
    expect(checkTextSpan(line([letter(100, 42, 50)])).complete).toBe(true);
  });

  it("flags ink inside the crop that no glyph explains", () => {
    const base = line([]);
    const gap = letter(96, 10, 40, 6);
    const evidence: LineEvidence = {
      ...base.evidence,
      components: [...base.evidence.components, gap],
      context: base.evidence.context ? { ...base.evidence.context, components: [...base.evidence.context.components, gap] } : undefined,
    };
    expect(checkTextSpan({ ...base, evidence })).toMatchObject({ complete: false, unexplained: 1 });
  });

  it("is incomplete when the text chain reaches the edge of the probe region", () => {
    expect(checkTextSpan(line([letter(-40), letter(-26), letter(-12), letter(2), letter(16)]))).toMatchObject({
      complete: false,
      touchesProbeEdge: true,
    });
  });

  it("is incomplete without a probe region or without glyphs", () => {
    const base = line([]);
    expect(checkTextSpan({ ...base, evidence: { ...base.evidence, context: undefined } }).complete).toBe(false);
    expect(checkTextSpan({ ...base, tesseract: null, paddle: null }).complete).toBe(false);
  });
});

describe("span boxes", () => {
  it("maps a crop-frame extent back to source coordinates and never shrinks the box", () => {
    const evidence = line([]).evidence;
    const box = { x0: 500, y0: 100, x1: 554, y1: 130 };
    // Kırpma çerçevesinde lineBox.x0 = 40 → kaynakta 500
    expect(extentToBox(box, evidence, { x0: 4, x1: 94 })).toEqual({ x0: 464, y0: 100, x1: 554, y1: 130 });
    expect(extentToBox(box, evidence, { x0: 50, x1: 60 })).toEqual(box);
    expect(probeBox(box, evidence)).toEqual({ x0: 420, y0: 100, x1: 720, y1: 130 });
  });
});

describe("prepareLineCrop probe region", () => {
  /** Beyaz zemin, siyah dikdörtgenler */
  function image(width: number, height: number, blocks: readonly { x0: number; y0: number; x1: number; y1: number }[]): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const b of blocks) {
      for (let y = b.y0; y < b.y1; y += 1) {
        for (let x = b.x0; x < b.x1; x += 1) {
          const i = (y * width + x) * 4;
          data[i] = 0;
          data[i + 1] = 0;
          data[i + 2] = 0;
        }
      }
    }
    return { width, height, data };
  }

  it("sees ink beside the box within one line height and keeps padding and probe inside the bounds", () => {
    // Sıra rakamı x 10–20, düşmüş kelime x 60–80, değer kutusu x 100–200 (satır y 40–70)
    const img = image(400, 120, [
      { x0: 10, y0: 40, x1: 20, y1: 70 },
      { x0: 60, y0: 40, x1: 80, y1: 70 },
      { x0: 100, y0: 40, x1: 200, y1: 70 },
    ]);
    const box = { x0: 100, y0: 40, x1: 200, y1: 70 };
    const free = prepareLineCrop(img, box);
    expect(free?.evidence.context?.components.some((c) => c.x1 + (free?.region.x0 ?? 0) === 80)).toBe(true);

    const bounded = prepareLineCrop(img, box, { left: 25, right: null });
    expect(bounded?.region.x0).toBe(91);
    const context = bounded?.evidence.context;
    // Yoklama sol sınırda başlar (kutunun 30 px solu = 70 > 25 sınırı); düşmüş kelimenin sağ ucu görünür
    expect((context?.x0 ?? 0) + (bounded?.region.x0 ?? 0)).toBe(70);
    const tight = prepareLineCrop(img, box, { left: 98, right: null });
    expect(tight?.region.x0).toBe(98);
    expect((tight?.evidence.context?.x0 ?? 0) + (tight?.region.x0 ?? 0)).toBe(98);
    expect(tight?.evidence.context?.components.every((c) => c.x0 + (tight?.region.x0 ?? 0) >= 98)).toBe(true);
  });
});
