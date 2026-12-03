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

  it("does not chain ink beyond a column gap (> 1,0 × cap height)", () => {
    // Harf boyu 30 (tek boy sınıfı = büyük harf boyu): aralık 34 zincire girmez, 24 girer
    expect(checkTextSpan(line([letter(94 + 34, 10, 40)])).complete).toBe(true);
    expect(checkTextSpan(line([letter(94 + 24, 10, 40)])).complete).toBe(false);
  });

  it("measures the chain gap against the cap height, not the descender-dependent line box", () => {
    // Aynı harfler; satır kutusu bir kez harf boyunda (y 10–40), bir kez alt uzantıyla %40 uzamış
    // (y 10–52). Karar iki kutuda aynıdır: aralık 28 zincire girer, 32 girmez.
    const withBox = (extra: readonly InkComponent[], y1: number): LineReading => {
      const base = line(extra);
      const evidence: LineEvidence = { ...base.evidence, lineBox: { ...base.evidence.lineBox, y1 } };
      return { ...base, evidence };
    };
    for (const y1 of [40, 52]) {
      expect(checkTextSpan(withBox([letter(94 + 28, 10, 40)], y1)).complete, `y1=${y1} gap 28`).toBe(false);
      expect(checkTextSpan(withBox([letter(94 + 32, 10, 40)], y1)).complete, `y1=${y1} gap 32`).toBe(true);
    }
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

    const bounded = prepareLineCrop(img, box, { left: 25, right: null, leftKind: "hard", rightKind: "hard" });
    expect(bounded?.region.x0).toBe(91);
    const context = bounded?.evidence.context;
    // Yoklama 1,5 satır yüksekliği solda başlar (kutunun 45 px solu = 55 > 25 sınırı): kenar açıktır;
    // düşmüş kelimenin sağ ucu görünür
    expect((context?.x0 ?? 0) + (bounded?.region.x0 ?? 0)).toBe(55);
    expect(context?.bounded).toEqual({ left: false, right: false });
    const tight = prepareLineCrop(img, box, { left: 98, right: 230, leftKind: "hard", rightKind: "hard" });
    expect(tight?.region.x0).toBe(98);
    expect((tight?.evidence.context?.x0 ?? 0) + (tight?.region.x0 ?? 0)).toBe(98);
    expect(tight?.evidence.context?.components.every((c) => c.x0 + (tight?.region.x0 ?? 0) >= 98)).toBe(true);
    // Sınırla kesilen kenarlar bilinen sınırdır
    expect(tight?.evidence.context?.bounded).toEqual({ left: true, right: true });
    expect((tight?.evidence.context?.x1 ?? 0) + (tight?.region.x0 ?? 0)).toBe(230);
  });

  it("a soft bound clips the crop but the probe runs past it with an open edge", () => {
    // Değer kutusu x 100–200, satır y 40–70 (yükseklik 30); sağda x 214–234'te düşmüş kelime
    const img = image(400, 120, [
      { x0: 100, y0: 40, x1: 200, y1: 70 },
      { x0: 214, y0: 40, x1: 234, y1: 70 },
    ]);
    const box = { x0: 100, y0: 40, x1: 200, y1: 70 };
    const soft = prepareLineCrop(img, box, { left: null, right: 205, leftKind: "soft", rightKind: "soft" });
    const region = soft?.region ?? { x0: 0, x1: 0 };
    const context = soft?.evidence.context;
    // Kırpma (okunan) sınırda durur
    expect(region.x1).toBe(205);
    // Yoklama (denetlenen) sınırın 1,5 satır yüksekliği ötesine uzanır; kenarı açık kenardır
    expect((context?.x1 ?? 0) + region.x0).toBe(250);
    expect(context?.bounded).toEqual({ left: false, right: false });
    expect(context?.soft).toEqual({ left: null, right: 205 - region.x0 });
    expect(context?.components.some((c) => c.x0 + region.x0 === 214)).toBe(true);
    // Aynı sınır kanıtlıysa yoklama sınırda biter
    const hard = prepareLineCrop(img, box, { left: null, right: 205, leftKind: "soft", rightKind: "hard" });
    expect((hard?.evidence.context?.x1 ?? 0) + (hard?.region.x0 ?? 0)).toBe(205);
    expect(hard?.evidence.context?.bounded).toEqual({ left: false, right: true });
    expect(hard?.evidence.context?.soft).toBeUndefined();
  });
});

describe("soft column bounds in the span check", () => {
  /** `line` okuması, yoklama bölgesinde tahmini sağ sınırla (kırpma çerçevesinde) */
  const withSoft = (base: LineReading, right: number): LineReading => {
    const context = base.evidence.context;
    if (!context) throw new Error("context");
    return { ...base, evidence: { ...base.evidence, context: { ...context, soft: { left: null, right } } } };
  };

  it("a value chain crossing a soft bound is incomplete even when every component is explained", () => {
    // "abcd" x 40–94, tamamı açıklanıyor; tahmini sınır x 90 son harfin içinde
    const check = checkTextSpan(withSoft(line([]), 90));
    expect(check).toMatchObject({ complete: false, unexplained: 0, crossesSoftBound: true });
  });

  it("ink beyond a soft bound within one chain gap of the value makes the field incomplete", () => {
    // Tahmini sınır x 100 (değerden 6 px sonra); sınırın ötesinde 14 px aralıkla harf
    const check = checkTextSpan(withSoft(line([letter(108)]), 100));
    expect(check).toMatchObject({ complete: false, crossesSoftBound: true });
  });

  it("ink beyond a soft bound farther than one chain gap does not chain", () => {
    // Harf boyu 30: aralık 34 zincire girmez
    const check = checkTextSpan(withSoft(line([letter(94 + 34)]), 100));
    expect(check).toMatchObject({ complete: true, crossesSoftBound: false });
  });
});

describe("open and bounded probe edges", () => {
  it("an open probe edge within one chain gap of the text means the text may continue beyond it", () => {
    // Zincir 40–94, yoklama sağ kenarı 110 (16 px < harf boyu 30): kenar açıksa eksik, sınırsa tam
    const open = line([], { x0: -40, x1: 110 });
    expect(checkTextSpan(open)).toMatchObject({ complete: false, touchesProbeEdge: true });
    const context = open.evidence.context;
    expect(context).toBeDefined();
    if (!context) return;
    const bounded: LineReading = {
      ...open,
      evidence: { ...open.evidence, context: { ...context, bounded: { left: false, right: true } } },
    };
    expect(checkTextSpan(bounded)).toMatchObject({ complete: true, touchesProbeEdge: false });
    // Açık kenar bir zincir aralığından uzaksa tam
    expect(checkTextSpan(line([], { x0: -40, x1: 130 })).complete).toBe(true);
  });
});
