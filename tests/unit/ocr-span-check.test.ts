import { describe, expect, it } from "vitest";
import { prepareLineCrop, type InkComponent, type LineEvidence, type RgbaImage } from "@/lib/ocr/line-image";
import type { EngineReading, GlyphBox, LineReading } from "@/lib/ocr/line-merge";
import { checkTextSpan, extentToBox, probeBox, trailingDigitClear } from "@/lib/ocr/span-check";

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

  it("ignores components taller than the line (cover edges) beyond a chain gap and ink outside the row band", () => {
    // Harf boyu 30 (tek boy sınıfı): işaret aralığı tahmini büyük harf boyu 43,5; kapak kenarı 52 px uzakta
    expect(checkTextSpan(line([letter(-16, 0, 50, 4)])).complete).toBe(true);
    // Satırın düşey kapsamının (taban çizgisi 40, altına 0,35 × büyük harf boyu) dışındaki mürekkep
    expect(checkTextSpan(line([letter(100, 62, 70)])).complete).toBe(true);
  });

  it("chains a significant mark within the row's extent: a bar or comma one chain gap away is unexplained (J2)", () => {
    // "|" biçimli ince çizgi (satır kapsamında) ve taban çizgisinin hemen altındaki virgül biçimli işaret
    expect(checkTextSpan(line([letter(20, 0, 50, 4)]))).toMatchObject({ complete: false, unexplained: 1 });
    expect(checkTextSpan(line([letter(100, 42, 50, 5)]))).toMatchObject({ complete: false, unexplained: 1 });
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

  it("is incomplete when the chain runs past the crop both engines read, even if every glyph is explained", () => {
    // Kırpma genişliği 130: x 120–132'deki harf kırpmada kesik; motorların bir harfi onunla örtüşüyor
    // (kesik glif "açıklanmış" görünür). Zincir kırpmanın dışına taşıyor: açıklık eksik
    const base = line([letter(108), letter(120)]);
    const glyphs = [...glyphsOf(base.evidence.components, "abcd"), { ch: "e", x0: 108, x1: 120 }, { ch: "n", x0: 120, x1: 130 }];
    const cut: LineReading = { ...base, tesseract: reading("abcde n", glyphs), paddle: reading("abcde n", glyphs) };
    expect(checkTextSpan(cut)).toMatchObject({ complete: false, unexplained: 0, outsideCrop: true, extent: { x0: 40, x1: 132 } });
    // Kontrol: aynı zincir kırpmanın içindeyse tam
    const inside: LineReading = { ...cut, evidence: { ...cut.evidence, width: 140 } };
    expect(checkTextSpan(inside)).toMatchObject({ complete: true, outsideCrop: false });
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
    // Sıra rakamı x 10–20, düşmüş kelime x 60–80, değer kutusu x 100–200 (satır y 40–70); kanıt glifleri:
    // satırın sıra rakamı x 84–92, yan sütunun ilk glifi x 236–248
    const img = image(400, 120, [
      { x0: 10, y0: 40, x1: 20, y1: 70 },
      { x0: 60, y0: 40, x1: 80, y1: 70 },
      { x0: 84, y0: 40, x1: 92, y1: 70 },
      { x0: 100, y0: 40, x1: 200, y1: 70 },
      { x0: 236, y0: 40, x1: 248, y1: 70 },
    ]);
    const box = { x0: 100, y0: 40, x1: 200, y1: 70 };
    const free = prepareLineCrop(img, box);
    expect(free?.evidence.context?.components.some((c) => c.x1 + (free?.region.x0 ?? 0) === 80)).toBe(true);

    const rank = { x0: 10, y0: 40, x1: 20, y1: 70 };
    const bounded = prepareLineCrop(img, box, { left: 25, right: null, leftKind: "hard", rightKind: "hard", leftGlyph: rank });
    expect(bounded?.region.x0).toBe(91);
    const context = bounded?.evidence.context;
    // Yoklama 1,5 satır yüksekliği solda başlar (kutunun 45 px solu = 55 > rakamın mürekkep kenarı 20):
    // kenar açıktır; düşmüş kelimenin sağ ucu görünür
    expect((context?.x0 ?? 0) + (bounded?.region.x0 ?? 0)).toBe(55);
    expect(context?.bounded).toEqual({ left: false, right: false });
    expect(context?.glyphCheck).toEqual({ left: "ok", right: null });
    const tight = prepareLineCrop(img, box, {
      left: 98,
      right: 230,
      leftKind: "hard",
      rightKind: "hard",
      leftGlyph: { x0: 84, y0: 40, x1: 92, y1: 70 },
      rightGlyph: { x0: 236, y0: 40, x1: 248, y1: 70 },
    });
    // Kırpma (okunan) sol sınırda durur, sağda pay (0,3 × 30) sınırın içinde kalır; yoklama (denetlenen)
    // doğrulanan glifin MÜREKKEP kenarına kadar uzanır
    expect(tight?.region.x0).toBe(98);
    expect(tight?.region.x1).toBe(209);
    const tightX0 = (tight?.evidence.context?.x0 ?? 0) + (tight?.region.x0 ?? 0);
    const tightX1 = (tight?.evidence.context?.x1 ?? 0) + (tight?.region.x0 ?? 0);
    expect([tightX0, tightX1]).toEqual([92, 236]);
    // Glifin kendi mürekkebi yoklamada değildir
    expect(tight?.evidence.context?.components.every((c) => c.x0 + (tight?.region.x0 ?? 0) >= 92)).toBe(true);
    expect(tight?.evidence.context?.components.every((c) => c.x1 + (tight?.region.x0 ?? 0) <= 236)).toBe(true);
    // Sınırla kesilen kenarlar bilinen sınırdır
    expect(tight?.evidence.context?.bounded).toEqual({ left: true, right: true });
    expect(tight?.evidence.context?.glyphCheck).toEqual({ left: "ok", right: "ok" });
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
    // Yoklama (denetlenen) sınırın 3,5 satır yüksekliği ötesine uzanır; kenarı açık kenardır
    expect((context?.x1 ?? 0) + region.x0).toBe(310);
    expect(context?.bounded).toEqual({ left: false, right: false });
    expect(context?.soft).toEqual({ left: null, right: 205 - region.x0 });
    expect(context?.components.some((c) => c.x0 + region.x0 === 214)).toBe(true);
    // Aynı sınır kanıtlıysa ve kanıt glifi (x 214–234) pikselle doğrulanırsa yoklama glifin mürekkep
    // kenarında biter
    const glyph = { x0: 214, y0: 40, x1: 234, y1: 70 };
    const hard = prepareLineCrop(img, box, { left: null, right: 205, leftKind: "soft", rightKind: "hard", rightGlyph: glyph });
    expect((hard?.evidence.context?.x1 ?? 0) + (hard?.region.x0 ?? 0)).toBe(214);
    expect(hard?.evidence.context?.bounded).toEqual({ left: false, right: true });
    expect(hard?.evidence.context?.soft).toBeUndefined();
    // Kanıt glifi olmayan ya da pikselde doğrulanamayan kanıtlı sınır tahmini sınır gibi davranır
    const noGlyph = prepareLineCrop(img, box, { left: null, right: 205, leftKind: "soft", rightKind: "hard" });
    const shifted = prepareLineCrop(img, box, {
      left: null,
      right: 205,
      leftKind: "soft",
      rightKind: "hard",
      rightGlyph: { ...glyph, x0: 196 },
    });
    for (const [crop, verdict] of [
      [noGlyph, "no-glyph"],
      [shifted, "clusters"],
    ] as const) {
      expect(crop?.evidence.context?.glyphCheck?.right, verdict).toBe(verdict);
      expect((crop?.evidence.context?.x1 ?? 0) + (crop?.region.x0 ?? 0), verdict).toBe(310);
      expect(crop?.evidence.context?.bounded, verdict).toEqual({ left: false, right: false });
      expect(crop?.evidence.context?.soft, verdict).toEqual({ left: null, right: 205 - (crop?.region.x0 ?? 0) });
    }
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

describe("a trailing bare digit needs clear ink to its right (trailingDigitClear)", () => {
  /** "abcd" x 40–94 (harf boyu 30: temiz mesafe 3 × 30 = 90 px, x 184'e kadar); yoklama x 260'a kadar */
  const clear = (extra: readonly InkComponent[], probe?: { x0: number; x1: number }) => {
    const reading = line(extra, probe);
    return trailingDigitClear(reading, checkTextSpan(reading));
  };

  it("is clear when no ink lies within 3 × cap height of the last glyph", () => {
    expect(clear([])).toBe(true);
    expect(clear([letter(94 + 92)])).toBe(true);
  });

  it("ink beyond one chain gap but within 3 × cap height is foreign: not clear", () => {
    for (const gap of [34, 55, 70, 88]) expect(clear([letter(94 + gap)]), `gap ${gap}`).toBe(false);
  });

  it("a soft or hard bound within the distance, or a probe too short to cover it, is not clear", () => {
    const soft = line([]);
    const context = soft.evidence.context;
    if (!context) throw new Error("context");
    const withSoft: LineReading = { ...soft, evidence: { ...soft.evidence, context: { ...context, soft: { left: null, right: 150 } } } };
    expect(trailingDigitClear(withSoft, checkTextSpan(withSoft))).toBe(false);
    const hard: LineReading = {
      ...soft,
      evidence: { ...soft.evidence, context: { ...context, x1: 150, bounded: { left: false, right: true } } },
    };
    expect(trailingDigitClear(hard, checkTextSpan(hard))).toBe(false);
    expect(clear([], { x0: -40, x1: 170 })).toBe(false);
  });
});

describe("tall ink in the span chain", () => {
  /**
   * Yalnız x-yüksekliğindeki "mor" kalmış: satır kutusu y 20–40 (x-yüksekliği 20). Düşmüş "(Live)"ın
   * parantezi y 6–50 (44 px: 1,25 × 20 = 25'i aşar). Yoklama düşeyde y −28…88.
   */
  function xLine(extra: readonly InkComponent[], probeY: { y0: number; y1: number } = { y0: -28, y1: 88 }): LineReading {
    const own = [40, 54, 68].map((x) => letter(x, 20, 40));
    const evidence: LineEvidence = {
      width: 120,
      height: 28,
      lineBox: { x0: 40, y0: 20, x1: 80, y1: 40 },
      components: own,
      context: { x0: -40, x1: 260, ...probeY, components: [...own, ...extra] },
    };
    const glyphs = glyphsOf(own, "mor");
    return { tesseract: reading("mor", glyphs), paddle: reading("mor", glyphs), evidence };
  }
  const paren = (x0: number, y0 = 6, y1 = 50): InkComponent => ({ x0, y0, x1: x0 + 6, y1, area: 6 * (y1 - y0), neckY: null });

  it("a parenthesis taller than the x-height line box one word gap away makes the span incomplete", () => {
    expect(checkTextSpan(xLine([])).complete).toBe(true);
    expect(checkTextSpan(xLine([paren(86)]))).toMatchObject({ complete: false, unexplained: 1 });
    // Düşmüş ilk kelimenin kapanış parantezi solda
    expect(checkTextSpan(xLine([paren(28)]))).toMatchObject({ complete: false, unexplained: 1 });
  });

  it("ink taller than the cap (3 × the x-only cap estimate) or touching the probe's top/bottom is not text but blocks the span within a chain gap (J6)", () => {
    // x-only okumada harf boyu tahmini 20 × 1,45 = 29; sınır 87 px. Zincire bir aralık yakınındaki
    // mürekkep kaynaşmış bir harf içerebilir: açıklık kanıtlanamaz
    expect(checkTextSpan(xLine([paren(86, -20, 70)]))).toMatchObject({ complete: false, unexplained: 0, foreignInk: true });
    expect(checkTextSpan(xLine([paren(86, -28, 50)]))).toMatchObject({ complete: false, unexplained: 0, foreignInk: true });
    // Bir zincir aralığından (20 px) uzaktaki kapak açıklığı etkilemez
    expect(checkTextSpan(xLine([paren(130, -20, 70)]))).toMatchObject({ complete: true, foreignInk: false });
    expect(checkTextSpan(xLine([paren(130, -28, 50)]))).toMatchObject({ complete: true, foreignInk: false });
    // Satır bandının ortasını kesmeyen mürekkep (komşu satırın harfi) zincire girmez
    expect(checkTextSpan(xLine([paren(86, -20, 26)]))).toMatchObject({ complete: true, foreignInk: false });
  });

  it("on an x-only line the cap height is estimated as 1,45 × x-height: a 70 px bracket (3,5 × the line box) is still text", () => {
    // 3 × satır kutusu (20) = 60 px'i aşar; 3 × 1,45 × 20 = 87 px'i aşmaz
    expect(checkTextSpan(xLine([paren(86, -10, 60)]))).toMatchObject({ complete: false, unexplained: 1 });
  });

  it("a recording without the probe's vertical range keeps the crop range: a parenthesis clipped by the crop is not text", () => {
    const old = xLine([paren(86, 0, 28)]);
    const context = old.evidence.context;
    if (!context) throw new Error("context");
    const withoutY: LineReading = { ...old, evidence: { ...old.evidence, context: { x0: context.x0, x1: context.x1, components: context.components } } };
    expect(checkTextSpan(withoutY).complete).toBe(true);
  });

  it("widening follows the chain's ink vertically so caps and tall ink are not clipped", () => {
    const span = checkTextSpan(xLine([paren(86)]));
    expect(span.extent).toMatchObject({ y0: 6, y1: 50 });
    const box = { x0: 500, y0: 300, x1: 540, y1: 320 };
    expect(extentToBox(box, xLine([]).evidence, span.extent)).toEqual({ x0: 500, y0: 286, x1: 552, y1: 330 });
  });

  it("prepareLineCrop probes 2.4 line heights above and below the line box centre", () => {
    const width = 300;
    const height = 200;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const paint = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    };
    paint(100, 100, 112, 120);
    paint(114, 100, 126, 120);
    // Parantez y 86–130: kırpmanın düşey payını (y 96–124) aşar
    paint(140, 86, 146, 130);
    const crop = prepareLineCrop({ width, height, data }, { x0: 100, y0: 100, x1: 126, y1: 120 });
    const context = crop?.evidence.context;
    expect(context).toBeDefined();
    const T = crop?.region.y0 ?? 0;
    expect((context?.y0 ?? 0) + T).toBe(62);
    expect((context?.y1 ?? 0) + T).toBe(158);
    expect(context?.components.some((c) => c.y0 + T === 86 && c.y1 + T === 130)).toBe(true);
  });
});
