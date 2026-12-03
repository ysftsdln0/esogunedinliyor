import { describe, expect, it } from "vitest";
import type { InkComponent, LineEvidence } from "@/lib/ocr/line-image";
import {
  barGlyphRisk,
  casingRule,
  classifyGap,
  dotTest,
  markTest,
  mergeLineReadings,
  type EngineReading,
  type GlyphBox,
} from "@/lib/ocr/line-merge";

/**
 * Elle kurulmuş piksel kanıtıyla birleştirme kuralları. Satır: üst 10, x-yüksekliği 20, taban 40.
 * Büyük harf/çıkıntı 10–40, küçük harf 20–40, alt uzantı 20–48.
 */

type Kind = "cap" | "x" | "dotted-x" | "dotted-cap" | "cedilla-x" | "cedilla-cap" | "desc";

interface Spec {
  ch: string;
  kind: Kind;
  /** Harften önceki boşluk (px) */
  gap: number;
  width?: number;
}

function comp(x0: number, y0: number, x1: number, y1: number, neckY: number | null = null): InkComponent {
  return { x0, y0, x1, y1, area: Math.max(1, (x1 - x0) * (y1 - y0)), neckY };
}

/** Glif listesinden kanıt ve glif kutuları üretir */
function layout(specs: readonly Spec[]): { evidence: LineEvidence; glyphs: GlyphBox[] } {
  const components: InkComponent[] = [];
  const glyphs: GlyphBox[] = [];
  let x = 4;
  for (const spec of specs) {
    x += spec.gap;
    const narrow = spec.kind === "dotted-x" || spec.kind === "dotted-cap";
    const w = spec.width ?? (narrow ? 3 : 14);
    const x0 = x;
    const x1 = x + w;
    switch (spec.kind) {
      case "cap":
        components.push(comp(x0, 10, x1, 40));
        break;
      case "x":
        components.push(comp(x0, 20, x1, 40));
        break;
      case "desc":
        components.push(comp(x0, 20, x1, 48));
        break;
      case "dotted-x":
        components.push(comp(x0, 20, x1, 40));
        components.push(comp(x0, 13, x1, 17));
        break;
      case "dotted-cap":
        components.push(comp(x0, 10, x1, 40));
        components.push(comp(x0, 3, x1, 7));
        break;
      case "cedilla-x":
        components.push(comp(x0, 20, x1, 40));
        components.push(comp(x0 + 4, 42, x0 + 9, 47));
        break;
      case "cedilla-cap":
        components.push(comp(x0, 10, x1, 40));
        components.push(comp(x0 + 4, 42, x0 + 9, 47));
        break;
    }
    glyphs.push({ ch: spec.ch, x0, x1 });
    x = x1;
  }
  return {
    evidence: { width: x + 8, height: 52, lineBox: { x0: 4, y0: 10, x1: x, y1: 40 }, components },
    glyphs,
  };
}

/** Eğik fotoğraf: her bileşen x konumuna göre düşeyde kayar (taban çizgisi satır boyunca iner/çıkar) */
function tilt(evidence: LineEvidence, slope: number): LineEvidence {
  return {
    ...evidence,
    components: evidence.components.map((c) => {
      const dy = Math.round(slope * ((c.x0 + c.x1) / 2));
      return { ...c, y0: c.y0 + dy, y1: c.y1 + dy, neckY: c.neckY === null ? null : c.neckY + dy };
    }),
  };
}

/**
 * Yoklama bölgesi ekler (kırpmanın bileşenleriyle, düşeyde geniş): gövdenin üstündeki nokta penceresi
 * görülür. Yoklamasız kanıtta pencere kırpmanın dışına taşar ve "nokta kesin yok" kararı verilmez.
 */
function observed(evidence: LineEvidence): LineEvidence {
  return { ...evidence, context: { x0: -40, x1: evidence.width + 40, y0: -30, y1: 82, components: evidence.components } };
}

/** Motor okuması: metindeki boşluk dışı her karakter sırayla bir glif kutusu alır */
function reading(text: string, glyphs: readonly GlyphBox[], confidence = 95): EngineReading {
  const chars = [...text].filter((ch) => ch !== " ");
  if (chars.length !== glyphs.length) throw new Error(`glif sayısı uyuşmuyor: ${text}`);
  return { text, confidence, glyphs: chars.map((ch, i) => ({ ...glyphs[i], ch })) };
}

const WORD_GAP = 12;
const LETTER_GAP = 2;

function word(letters: string, kinds: readonly Kind[], firstGap: number): Spec[] {
  return [...letters].map((ch, i) => ({ ch, kind: kinds[i], gap: i === 0 ? firstGap : LETTER_GAP }));
}

describe("mergeLineReadings", () => {
  it("keeps identical readings at high confidence", () => {
    const { evidence, glyphs } = layout(word("Jefe", ["cap", "x", "cap", "x"], 0));
    const merged = mergeLineReadings({
      tesseract: reading("Jefe", glyphs),
      paddle: reading("Jefe", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "Jefe", confidence: "high" });
  });

  it("never reports a single-engine reading as high confidence", () => {
    const { evidence, glyphs } = layout(word("Jefe", ["cap", "x", "cap", "x"], 0));
    expect(mergeLineReadings({ tesseract: reading("Jefe", glyphs), paddle: null, evidence })).toMatchObject({
      text: "Jefe",
      confidence: "low",
    });
    expect(mergeLineReadings({ tesseract: null, paddle: null, evidence })).toMatchObject({
      text: "",
      confidence: "low",
    });
  });

  it("keeps a space only one engine read when the ink gap is word-sized", () => {
    const specs = [...word("Lil", ["cap", "dotted-x", "cap"], 0), ...word("Zey", ["cap", "x", "desc"], WORD_GAP)];
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("LilZey", glyphs),
      paddle: reading("Lil Zey", glyphs),
      evidence,
    });
    expect(merged.text).toBe("Lil Zey");
    expect(merged.notes).toContain("space-verified@2");
  });

  it("drops a space when the ink gap is a letter gap", () => {
    const specs = word("Prens", ["cap", "x", "x", "x", "x"], 0);
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("Prens", glyphs),
      paddle: reading("Pre ns", glyphs),
      evidence,
    });
    expect(merged.text).toBe("Prens");
  });

  it("keeps an engine space at low confidence when the gap is neither clearly a word nor a letter gap", () => {
    // Harf arası 2 px, şüpheli aralık 5 px (satır yüksekliği 30: 0,16 × 30 = 4,8 ile 0,23 × 30 = 6,9 arası)
    const specs = [...word("ab", ["x", "x"], 0), ...word("cd", ["x", "x"], 5)];
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("ab cd", glyphs),
      paddle: reading("abcd", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "ab cd", confidence: "low" });
    expect(merged.notes).toContain("space-uncertain@1");
  });

  it("resolves a bar dispute with the dot test: dotted short stem is 'i'", () => {
    const specs = word("Ride", ["cap", "dotted-x", "cap", "x"], 0);
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("Rlde", glyphs),
      paddle: reading("Ride", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "Ride", confidence: "high" });
  });

  it("resolves a dotted tall stem to 'İ' (Turkish capital) with pixel evidence", () => {
    const specs = word("İkna", ["dotted-cap", "cap", "x", "x"], 0);
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("İkna", glyphs),
      paddle: reading("Ikna", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "İkna", confidence: "high" });
  });

  it("picks the dotted letter from the word's casing when the line has one height class, but only at low confidence", () => {
    const specs = word("ESKİ", ["cap", "cap", "cap", "dotted-cap"], 0);
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("ESKİ", glyphs),
      paddle: reading("ESKI", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "ESKİ", confidence: "low" });
    expect(merged.notes).toContain("dot-casing:İ/I->İ");
  });

  it("measures stem height from the local baseline on a tilted line: an undotted ascender is never 'ı'", () => {
    const specs = [
      ...word("Blood", ["cap", "cap", "x", "x", "cap"], 0).map((s) => (s.ch === "l" ? { ...s, width: 3 } : s)),
      ...word("Orange", ["cap", "x", "x", "x", "desc", "x"], WORD_GAP),
    ];
    const { evidence: flat, glyphs } = layout(specs);
    // Satır sağa doğru yükseliyor: soldaki harfler tek medyan tabana göre kısa görünürdü
    const evidence = observed(tilt(flat, -0.08));
    const l = glyphs[1];
    expect(dotTest(evidence, (l.x0 + l.x1) / 2)).toEqual({ dot: false, tall: true });
    const merged = mergeLineReadings({
      tesseract: reading("Biood Orange", glyphs),
      paddle: reading("Blood Orange", glyphs),
      evidence,
    });
    expect(merged.text).toBe("Blood Orange");
    expect(merged.confidence).toBe("low");
    expect(merged.notes.some((n) => n.startsWith("nodot-short"))).toBe(false);
  });

  it("keeps a short line's baseline level when one body hangs below it (attached cedilla)", () => {
    const specs = word("Şant", ["cap", "x", "x", "cap"], 0);
    const { evidence: base, glyphs } = layout(specs);
    // Çengel gövdeye bitişik: "Ş" gövdesi tabanın 7 px altına iner; dört gövdeden biri sapkın
    const evidence: LineEvidence = {
      ...base,
      components: base.components.map((c, i) => (i === 0 ? { ...c, y1: 47 } : c)),
    };
    expect(markTest(evidence, "S", glyphs[0].x0, glyphs[0].x1)).toMatchObject({ present: true, attached: true });
    expect(
      mergeLineReadings({ tesseract: reading("Şant", glyphs), paddle: reading("Şant", glyphs), evidence }),
    ).toMatchObject({ text: "Şant", confidence: "high" });
  });

  it("does not take an attached hook as a cedilla when the body also rises above the cap height ('$' read 'Ş')", () => {
    const specs = word("Şant", ["cap", "x", "x", "cap"], 0);
    const { evidence: base, glyphs } = layout(specs);
    // "$": dikine çizgi gövdenin altından ve üstünden taşar (büyük harf boyu 30, gövde 34)
    const dollar: LineEvidence = {
      ...base,
      components: base.components.map((c, i) => (i === 0 ? { ...c, y0: 6, y1: 47 } : c)),
    };
    const merged = mergeLineReadings({ tesseract: reading("Şant", glyphs), paddle: reading("Şant", glyphs), evidence: dollar });
    expect(merged).toMatchObject({ text: "Şant", confidence: "low" });
    expect(merged.notes).toContain("pixel-contradicts:Ş");
    // Komşularda büyük harf boyu yoksa bitişik çengel doğrulanamaz
    const short = layout(word("Şan", ["cap", "x", "x"], 0));
    const hooked: LineEvidence = {
      ...short.evidence,
      components: short.evidence.components.map((c, i) => (i === 0 ? { ...c, y1: 47 } : c)),
    };
    expect(
      mergeLineReadings({ tesseract: reading("Şan", short.glyphs), paddle: reading("Şan", short.glyphs), evidence: hooked }),
    ).toMatchObject({ text: "Şan", confidence: "low" });
  });

  it("leaves a stem between x-height and cap height undecided (low), never 'ı' at high", () => {
    const specs = word("Kale", ["cap", "x", "cap", "x"], 0).map((s) => (s.ch === "l" ? { ...s, width: 3 } : s));
    const { evidence: base, glyphs } = layout(specs);
    // "l" gövdesi x-yüksekliği (20) ile büyük harf (30) arasında: 25 px; komşular iki boy sınıfını
    // da gösterir, yani karar boyun belirsizliğinden gelir
    const evidence: LineEvidence = observed({
      ...base,
      components: base.components.map((c, i) => (i === 2 ? { ...c, y0: 15 } : c)),
    });
    const l = glyphs[2];
    expect(dotTest(evidence, (l.x0 + l.x1) / 2)).toEqual({ dot: false, tall: null });
    // Aynı satırda tam büyük harf boyundaki gövde uzun sayılır
    expect(dotTest(observed(base), (l.x0 + l.x1) / 2)).toEqual({ dot: false, tall: true });
    const merged = mergeLineReadings({
      tesseract: reading("Kaie", glyphs),
      paddle: reading("Kale", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "Kale", confidence: "low" });
  });

  it("keeps an undotted tall bar dispute (I vs l) at low confidence", () => {
    const specs = [
      ...word("Tame", ["cap", "x", "x", "x"], 0),
      ...word("Impala", ["cap", "x", "desc", "x", "cap", "x"], WORD_GAP),
    ];
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("Tame lmpala", glyphs),
      paddle: reading("Tame Impala", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "Tame Impala", confidence: "low" });
  });

  it("takes the Turkish marked letter when the cedilla is in the pixels", () => {
    const specs = word("Çay", ["cedilla-cap", "x", "desc"], 0);
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("Çay", glyphs),
      paddle: reading("Cay", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "Çay", confidence: "high" });
  });

  it("drops the mark when the pixels show none", () => {
    const specs = word("Cay", ["cap", "x", "desc"], 0);
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("Çay", glyphs),
      paddle: reading("Cay", glyphs),
      evidence,
    });
    expect(merged.text).toBe("Cay");
  });

  it("drops a disputed mark at high confidence only when its absence is unambiguous", () => {
    const specs = word("Kor", ["cap", "x", "x"], 0);
    const { evidence, glyphs } = layout(specs);
    const certain = mergeLineReadings({
      tesseract: reading("Kör", glyphs),
      paddle: reading("Kor", glyphs),
      evidence,
    });
    expect(certain).toMatchObject({ text: "Kor", confidence: "high" });
    expect(certain.notes).toContain("mark-absent:ö/o->o");

    // Gövde x-yüksekliğinden uzun: noktalar gövdeye kaynamış olabilir, "yok" kararı kesin değil
    const merged: LineEvidence = {
      ...evidence,
      components: evidence.components.map((c, i) => (i === 1 ? { ...c, y0: 13 } : c)),
    };
    const uncertain = mergeLineReadings({
      tesseract: reading("Kör", glyphs),
      paddle: reading("Kor", glyphs),
      evidence: merged,
    });
    expect(uncertain).toMatchObject({ text: "Kor", confidence: "low" });
    expect(uncertain.notes).toContain("mark-absent-uncertain:ö/o->o");

    // İki motorun kutusu farklı gövdelere düşüyor: kesin değil
    const shifted = glyphs.map((g, i) => (i === 1 ? { ...g, x0: glyphs[2].x0, x1: glyphs[2].x1 } : g));
    expect(
      mergeLineReadings({ tesseract: reading("Kör", shifted), paddle: reading("Kor", glyphs), evidence }),
    ).toMatchObject({ text: "Kor", confidence: "low" });
  });

  it("never reads a fused descender (one 's'+'y' blob below the baseline) as a cedilla at high", () => {
    // "Easy Bo": E büyük harf (y 4–30), a (16–28), "sy" tek bileşen (30–56; y'nin alt uzantısı 38'e
    // iner), taban 30. Bileşen tek harften geniş: alt uzantı 's'e çengel olarak yüklenemez.
    const comps: InkComponent[] = [
      { x0: 0, y0: 4, x1: 14, y1: 30, area: 200, neckY: null },
      { x0: 16, y0: 12, x1: 28, y1: 30, area: 120, neckY: null },
      { x0: 30, y0: 12, x1: 56, y1: 38, area: 260, neckY: null },
      { x0: 68, y0: 4, x1: 82, y1: 30, area: 200, neckY: null },
      { x0: 84, y0: 12, x1: 96, y1: 30, area: 120, neckY: null },
    ];
    const evidence: LineEvidence = {
      width: 100,
      height: 44,
      lineBox: { x0: 0, y0: 4, x1: 96, y1: 38 },
      components: comps,
      context: { x0: -50, x1: 150, components: comps },
    };
    const xs: [number, number][] = [[0, 14], [16, 28], [30, 42], [44, 56], [68, 82], [84, 96]];
    const reading = (text: string): EngineReading => ({
      text,
      confidence: 90,
      glyphs: [...text.replace(/ /g, "")].map((ch, i) => ({ ch, x0: xs[i][0], x1: xs[i][1] })),
    });
    // Motorlar s/ş'de çelişir: piksel karar veremez, değer ne olursa olsun düşük güvenli
    for (const [t, p] of [["Easy Bo", "Eaşy Bo"], ["Eaşy Bo", "Easy Bo"]]) {
      const merged = mergeLineReadings({ tesseract: reading(t), paddle: reading(p), evidence });
      expect(merged.confidence, `${t} | ${p}`).toBe("low");
    }
    expect(markTest(evidence, "s", 30, 42).present).toBeNull();
  });

  it("keeps an unverifiable disputed mark at low confidence", () => {
    const specs = word("Kör", ["cap", "x", "x"], 0);
    const { evidence, glyphs } = layout(specs);
    // "ö" konumunda gövde yok (ör. kutular boşluğa düştü): piksel testi yapılamaz
    const noBody: LineEvidence = { ...evidence, components: evidence.components.filter((_, i) => i !== 1) };
    const merged = mergeLineReadings({
      tesseract: reading("Kör", glyphs),
      paddle: reading("Kor", glyphs),
      evidence: noBody,
    });
    expect(merged).toMatchObject({ text: "Kör", confidence: "low" });
    expect(merged.notes).toContain("mark-unverified:ö/o->ö");
  });

  it("lowers a letter both engines agree on when the pixels contradict it, but never rewrites it", () => {
    const specs = word("Çay", ["cedilla-cap", "x", "desc"], 0);
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("Cay", glyphs),
      paddle: reading("Cay", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "Cay", confidence: "low" });
    expect(merged.notes).toContain("pixel-contradicts:C");
  });

  it("does not overrule agreement when the two engines' glyph boxes disagree about the pixels", () => {
    const specs = word("Mot", ["cap", "x", "cap"], 0);
    const { evidence, glyphs } = layout([...specs, { ch: "i", kind: "dotted-x", gap: LETTER_GAP }]);
    // Tesseract'ın "i" kutusu bir harf sola kaymış (t gövdesinin üstünde): tek kutu çelişki göstermez
    const shifted = glyphs.map((g, i) => (i === 3 ? { ...g, x0: glyphs[2].x0, x1: glyphs[2].x1 } : g));
    const merged = mergeLineReadings({
      tesseract: reading("Moti", shifted),
      paddle: reading("Moti", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "Moti", confidence: "high" });
  });

  it("gives no pixel verdict on a bar dispute when the engines' boxes land on different stems", () => {
    // "r" dar (çubuğa benzer); Tesseract'ın son harf kutusu "r" gövdesine kaymış
    const specs = (last: Kind) => [
      ...word("Yar", ["cap", "x", "x"], 0).map((s) => (s.ch === "r" ? { ...s, width: 10 } : s)),
      { ch: "ı", kind: last, gap: LETTER_GAP, width: 3 },
    ];
    for (const [last, text] of [
      ["x", "Yarı"],
      ["dotted-x", "Yari"],
    ] as const) {
      const { evidence, glyphs } = layout(specs(last));
      const shifted = glyphs.map((g, i) => (i === 3 ? { ...g, x0: glyphs[2].x0, x1: glyphs[2].x1 } : g));
      const merged = mergeLineReadings({
        tesseract: reading("Yarı", shifted),
        paddle: reading("Yari", glyphs),
        evidence,
      });
      // Karar yok: değer motorlardan birinin harfiyle kalır (iki motorun da okumadığı "l" değil), düşük güvenli
      expect(merged.confidence, text).toBe("low");
      expect(merged.text, text).toBe("Yarı");
    }
  });

  it("keeps a truncated value verbatim at low confidence", () => {
    const specs = [
      ...word("The", ["cap", "cap", "x"], 0),
      ...word("Win", ["cap", "dotted-x", "x"], WORD_GAP),
      { ch: ".", kind: "x" as const, gap: LETTER_GAP, width: 3 },
      { ch: ".", kind: "x" as const, gap: LETTER_GAP, width: 3 },
      { ch: ".", kind: "x" as const, gap: LETTER_GAP, width: 3 },
    ];
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("The Win...", glyphs),
      paddle: reading("The Win...", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "The Win...", confidence: "low" });
  });

  it("takes a conflicting block from the side with Turkish letters, else Paddle, always low", () => {
    const specs = word("Gold", ["cap", "x", "cap", "cap"], 0);
    const { evidence, glyphs } = layout(specs);
    const merged = mergeLineReadings({
      tesseract: reading("Gole", glyphs),
      paddle: reading("Gold", glyphs),
      evidence,
    });
    expect(merged).toMatchObject({ text: "Gold", confidence: "low" });
  });
});

describe("bar glyphs both engines agree on (I, l, 1, |)", () => {
  /** Çubuk: büyük harf boyunda dar gövde; diğer harfler büyük/küçük boyda */
  const kindOf = (ch: string): Kind => (/[Il1|]/u.test(ch) || /\p{Lu}/u.test(ch) ? "cap" : ch === "i" ? "dotted-x" : "x");
  function agreed(text: string) {
    const specs: Spec[] = [];
    text.split(" ").forEach((w, k) => {
      [...w].forEach((ch, i) => {
        const bar = /[Il1|]/u.test(ch);
        specs.push({ ch, kind: kindOf(ch), gap: i === 0 ? (k === 0 ? 0 : WORD_GAP) : LETTER_GAP, ...(bar ? { width: 3 } : {}) });
      });
    });
    const { evidence, glyphs } = layout(specs);
    return mergeLineReadings({ tesseract: reading(text, glyphs), paddle: reading(text, glyphs), evidence });
  }

  it("a token of two or more bar glyphs is low even when both engines agree", () => {
    for (const text of ["mama lll", "II Seren", "Il Seren", "Kuzey 11"]) {
      expect(agreed(text), text).toMatchObject({ text, confidence: "low" });
      expect(barGlyphRisk(text), text).toMatch(/^bar-token:/u);
    }
  });

  it("a bar with irregular casing inside a word is low even when both engines agree", () => {
    for (const text of ["KlRAN", "NOVA KlRAN", "SarIa", "kaIa Deniz"]) {
      expect(agreed(text), text).toMatchObject({ text, confidence: "low" });
      expect(barGlyphRisk(text), text).toMatch(/^bar-case:/u);
    }
  });

  it("controls: the pronoun 'I', 'Lil', 'KIRAN' and 'Illada' keep their agreed reading at high", () => {
    for (const text of ["I Sevda", "Lil Doru", "KIRAN", "Illada", "NOVA KIRAN"]) {
      expect(barGlyphRisk(text), text).toBeNull();
      expect(agreed(text), text).toMatchObject({ text, confidence: "high" });
    }
  });
});

describe("pixel tests", () => {
  it("dotTest finds a separate dot above a narrow stem and the stem height class", () => {
    const { evidence, glyphs } = layout(word("Kai", ["cap", "x", "dotted-x"], 0));
    const g = glyphs[2];
    expect(dotTest(evidence, (g.x0 + g.x1) / 2)).toEqual({ dot: true, tall: false });
    // Yakında tek boy sınıfı varsa boy kararı verilmez
    const single = layout(word("Ki", ["cap", "dotted-x"], 0));
    const s = single.glyphs[1];
    expect(dotTest(single.evidence, (s.x0 + s.x1) / 2)).toEqual({ dot: true, tall: null });
  });

  it("dotTest treats a dot bridged to the stem by a thin neck as a dot", () => {
    const evidence: LineEvidence = {
      width: 60,
      height: 52,
      lineBox: { x0: 4, y0: 10, x1: 40, y1: 40 },
      components: [comp(4, 10, 18, 40), comp(22, 13, 25, 40, 18)],
    };
    expect(dotTest(evidence, 23.5)?.dot).toBe(true);
  });

  it("markTest sees a cedilla below the baseline", () => {
    const { evidence, glyphs } = layout(word("çaK", ["cedilla-x", "x", "cap"], 0));
    expect(markTest(evidence, "c", glyphs[0].x0, glyphs[0].x1)).toMatchObject({ present: true });
    expect(markTest(evidence, "c", glyphs[1].x0, glyphs[1].x1)).toMatchObject({ present: false, certain: true });
  });

  it("classifyGap separates word gaps, letter gaps, and the uncertain middle", () => {
    expect(classifyGap({ widest: 12, lineHeight: 30, medianGap: 2, bodyHeight: 20 })).toBe("word");
    expect(classifyGap({ widest: 2, lineHeight: 30, medianGap: 2, bodyHeight: 20 })).toBe("none");
    expect(classifyGap({ widest: 5, lineHeight: 30, medianGap: 2, bodyHeight: 20 })).toBe("uncertain");
  });
});

describe("casingRule", () => {
  const split = (text: string) => {
    const chars: string[] = [];
    const spaceAfter: boolean[] = [];
    for (const ch of text) {
      if (ch === " ") {
        spaceAfter[chars.length - 1] = true;
        continue;
      }
      chars.push(ch);
      spaceAfter.push(false);
    }
    return { chars, spaceAfter };
  };

  it("a bar after a lowercase letter is 'l'", () => {
    const { chars, spaceAfter } = split("Bowie AIl");
    expect(casingRule(chars, spaceAfter, chars.length - 2)).toBe("l");
  });

  it("a bar starting a word in a title-cased line is 'I'", () => {
    const { chars, spaceAfter } = split("Risk lt All");
    expect(casingRule(chars, spaceAfter, 4)).toBe("I");
  });

  it("a bar in an all-lowercase line is 'l'", () => {
    const { chars, spaceAfter } = split("muamma lo");
    expect(casingRule(chars, spaceAfter, 6)).toBe("l");
  });
});

describe("pixel verification of letters both engines agree on", () => {
  const agreed = (text: string, evidence: LineEvidence, glyphs: readonly GlyphBox[]) =>
    mergeLineReadings({ tesseract: reading(text, glyphs), paddle: reading(text, glyphs), evidence });

  it("a serif dotless stem (wider than 0,6 × its height) read 'i' by both engines is LOW when no dot is above it", () => {
    // "Pınar": "ı" gövdesi 14 × 20 (Georgia serifi); yoklama gövdenin üstünü görür, nokta yok
    const specs = word("Pinar", ["cap", "x", "x", "x", "x"], 0).map((s, i) => (i === 1 ? { ...s, width: 14 } : s));
    const { evidence: base, glyphs } = layout(specs);
    const evidence: LineEvidence = { ...base, context: { x0: -40, x1: base.width + 40, y0: -30, y1: 82, components: base.components } };
    const merged = agreed("Pinar", evidence, glyphs);
    expect(merged).toMatchObject({ text: "Pinar", confidence: "low" });
    expect(merged.notes).toContain("pixel-contradicts:i");
    // Kontrol: noktalı aynı gövde yüksek güvenli kalır
    const dotted: LineEvidence = {
      ...evidence,
      components: [...evidence.components, { x0: glyphs[1].x0 + 4, y0: 13, x1: glyphs[1].x0 + 9, y1: 17, area: 20, neckY: null }],
    };
    expect(agreed("Pinar", dotted, glyphs)).toMatchObject({ text: "Pinar", confidence: "high" });
  });

  it("an agreed 'i' without a dot is LOW even on a line with one height class ('sari rn')", () => {
    const specs = [...word("sari", ["x", "x", "x", "x"], 0), ...word("rn", ["x", "x"], WORD_GAP)].map((s) =>
      s.ch === "i" ? { ...s, width: 3 } : s,
    );
    const { evidence, glyphs } = layout(specs);
    const merged = agreed("sari rn", evidence, glyphs);
    expect(merged).toMatchObject({ text: "sari rn", confidence: "low" });
    expect(merged.notes).toContain("pixel-contradicts:i");
  });

  it("a dot above the crop is found in the probe: an agreed 'ı' under it is LOW", () => {
    // Kırpma yalnız x-yüksekliğini kapsıyor (y 0–30, gövdeler 8–28); nokta y −2…2 yalnız yoklamada
    const bodies = [4, 20, 36].map((x) => ({ x0: x, y0: 8, x1: x + 12, y1: 28, area: 240, neckY: null }));
    const stem = { x0: 52, y0: 8, x1: 55, y1: 28, area: 60, neckY: null };
    const dot = { x0: 52, y0: -2, x1: 55, y1: 2, area: 12, neckY: null };
    const components = [...bodies, stem];
    const evidence: LineEvidence = {
      width: 64,
      height: 30,
      lineBox: { x0: 4, y0: 8, x1: 55, y1: 28 },
      components,
      context: { x0: -20, x1: 100, y0: -40, y1: 76, components: [...components, dot] },
    };
    const glyphs: GlyphBox[] = [...bodies, stem].map((c, i) => ({ ch: "sarı"[i], x0: c.x0, x1: c.x1 }));
    const merged = agreed("sarı", evidence, glyphs);
    expect(merged).toMatchObject({ text: "sarı", confidence: "low" });
    expect(merged.notes).toContain("pixel-contradicts:ı");
    // Kontrol: noktasız gövde yüksek güvenli kalır
    const clean: LineEvidence = { ...evidence, context: { ...evidence.context, x0: -20, x1: 100, components } };
    expect(agreed("sarı", clean, glyphs)).toMatchObject({ text: "sarı", confidence: "high" });
  });

  it("an agreed dotless letter on a stem of the wrong height class is LOW ('ı' on a tall stem, 'İ' on a short one)", () => {
    const tall = layout(word("Kaı", ["cap", "x", "cap"], 0).map((s, i) => (i === 2 ? { ...s, width: 3 } : s)));
    const evidenceTall: LineEvidence = { ...tall.evidence, context: { x0: -40, x1: 120, y0: -30, y1: 82, components: tall.evidence.components } };
    const merged = agreed("Kaı", evidenceTall, tall.glyphs);
    expect(merged).toMatchObject({ text: "Kaı", confidence: "low" });
    expect(merged.notes).toContain("pixel-contradicts:ı");
    const short = layout(word("KaİK", ["cap", "x", "dotted-x", "cap"], 0));
    expect(agreed("KaİK", short.evidence, short.glyphs).notes).toContain("pixel-contradicts:İ");
  });

  it("neighbours cut by the crop top do not set the cap height: a dotted stem keeps its agreed 'i'", () => {
    // "K"ler kırpmanın üstüne değiyor (gerçek boyları bilinmez, 40 px görünür); noktalı gövde 36 px
    const comp = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1, area: (x1 - x0) * (y1 - y0), neckY: null });
    const components = [comp(4, 0, 16, 40), comp(20, 20, 32, 40), comp(36, 4, 39, 40), comp(36, 0, 39, 2), comp(43, 20, 55, 40), comp(59, 0, 71, 40)];
    const evidence: LineEvidence = { width: 80, height: 48, lineBox: { x0: 4, y0: 4, x1: 71, y1: 40 }, components };
    const glyphs: GlyphBox[] = [components[0], components[1], components[2], components[4], components[5]].map((c, i) => ({
      ch: "KainK"[i],
      x0: c.x0,
      x1: c.x1,
    }));
    expect(agreed("KainK", evidence, glyphs)).toMatchObject({ text: "KainK", confidence: "high" });
  });

  it("an inconclusive test does not lower agreement: a stem cut by the crop top has no height class", () => {
    const specs = word("Lin", ["cap", "dotted-x", "x"], 0);
    const { evidence: base, glyphs } = layout(specs);
    // "L" kırpmanın üstüne değiyor: boyu bilinmez, büyük harf sınıfı kurulmaz; nokta var, karar tutarlı
    const evidence: LineEvidence = { ...base, components: base.components.map((c, i) => (i === 0 ? { ...c, y0: 0 } : c)) };
    expect(agreed("Lin", evidence, glyphs)).toMatchObject({ text: "Lin", confidence: "high" });
  });

  it("both engines reading no space over a clearly word-sized ink gap is LOW ('mavirn')", () => {
    const specs = [...word("mavi", ["x", "x", "x", "dotted-x"], 0), ...word("rn", ["x", "x"], WORD_GAP)];
    const { evidence, glyphs } = layout(specs);
    const merged = agreed("mavirn", evidence, glyphs);
    expect(merged).toMatchObject({ text: "mavirn", confidence: "low" });
    expect(merged.notes).toContain("space-missing@3");
    // Kontrol: sıkı aralıklı yazıda 3 px'lik harf arası (medyan 1 px) kelime aralığı değildir
    const tight = layout([
      { ch: "J", kind: "cap", gap: 0 },
      { ch: "e", kind: "x", gap: 3 },
      { ch: "f", kind: "cap", gap: 1 },
      { ch: "e", kind: "x", gap: 1 },
    ]);
    expect(agreed("Jefe", tight.evidence, tight.glyphs)).toMatchObject({ text: "Jefe", confidence: "high" });
  });

  it("a lone lowercase 'l' token is LOW even when both engines agree ('oya | Kum' read 'oya l Kum')", () => {
    expect(barGlyphRisk("oya l Kum")).toBe("bar-token:l");
    expect(barGlyphRisk("oya I Kum")).toBeNull();
  });

  it("a bar glyph right after a word-initial 'Mc' or 'Mac' is LOW ('McIlgaz' read 'Mcllgaz')", () => {
    for (const value of ["Mcllgaz", "McIlgaz", "Mc1gaz", "Macllan", "Kum Mcl", "(Mcllgaz)"]) {
      expect(barGlyphRisk(value), value).toMatch(/^bar-/u);
    }
    for (const value of ["Emcee", "Mc Kum", "Mcan", "Macar", "Tomcl"]) {
      expect(barGlyphRisk(value), value).toBeNull();
    }
  });

  it("a letter whose upper and lower forms differ only in size is checked against the line's height classes", () => {
    // "SUS Kum": gövdeler x-yüksekliğinde, "K" büyük harf boyunda; iki motor "SUS" okudu
    const specs = [...word("SUS", ["x", "x", "x"], 0), ...word("Kum", ["cap", "x", "x"], WORD_GAP)];
    const { evidence, glyphs } = layout(specs);
    const merged = agreed("SUS Kum", evidence, glyphs);
    expect(merged.confidence).toBe("low");
    expect(merged.notes).toContain("pixel-contradicts:S");
    expect(agreed("sus Kum", evidence, glyphs)).toMatchObject({ text: "sus Kum", confidence: "high" });
    // Tek boy sınıflı satırda yalnız bu harflerden oluşan değerin büyüklüğü pikselden çıkarılamaz
    const alone = layout(word("SUS", ["x", "x", "x"], 0));
    const lone = agreed("SUS", alone.evidence, alone.glyphs);
    expect(lone.confidence).toBe("low");
    expect(lone.notes).toContain("case-shape-ambiguous");
    // Kontrol: başka harfi olan değer etkilenmez
    const zoo = layout(word("Zoo", ["cap", "x", "x"], 0));
    expect(agreed("Zoo", zoo.evidence, zoo.glyphs)).toMatchObject({ text: "Zoo", confidence: "high" });
  });
});

/**
 * İnceleme bulguları (J1, J3, J4, J6): elle kurulmuş kanıtla yeniden üreticiler. Her vaka f3f18b3'te (J3
 * takibi 7ae85b9'da) yanlış değeri yüksek güvenle veriyordu.
 */
describe("review findings: dot window, other-row ink, rejected space, foreign marks", () => {
  /** Kanıtın bileşenlerine üst satırın glifini ekler (yoklama dahil) */
  function withInk(evidence: LineEvidence, extra: readonly InkComponent[]): LineEvidence {
    const components = [...evidence.components, ...extra];
    return { ...evidence, components, context: { x0: -40, x1: evidence.width + 40, y0: -30, y1: 82, components } };
  }

  it("J1: an agreed 'i' with a fully observed window and only non-dot ink above (a V arm) is LOW", () => {
    // "kip": ortadaki gövde x-yüksekliğinde ve noktasız; penceresinde üst satırın 28 px'lik kolu var
    const { evidence, glyphs } = layout([
      { ch: "k", kind: "cap", gap: 0 },
      { ch: "i", kind: "x", gap: LETTER_GAP, width: 3 },
      { ch: "p", kind: "desc", gap: LETTER_GAP },
    ]);
    const stem = glyphs[1];
    const arm = comp(stem.x0 - 4, -16, stem.x1 + 4, 12);
    const merged = mergeLineReadings({ tesseract: reading("kip", glyphs), paddle: reading("kip", glyphs), evidence: withInk(evidence, [arm]) });
    expect(merged).toMatchObject({ text: "kip", confidence: "low" });
  });

  it("J3: a dot nearer its own stem than a glyph of the row above stays the dot of 'İ'", () => {
    // "İk": nokta y 3–7, gövde tepesi 10 (aralık 3). Üst satırın glifi çaprazda 4 px ötede
    const { evidence, glyphs } = layout([
      { ch: "İ", kind: "dotted-cap", gap: 0 },
      { ch: "k", kind: "cap", gap: LETTER_GAP },
      { ch: "o", kind: "x", gap: LETTER_GAP },
    ]);
    const stem = glyphs[0];
    const above = comp(stem.x1 + 4, -26, stem.x1 + 18, -1);
    const merged = mergeLineReadings({
      tesseract: reading("İko", glyphs),
      paddle: reading("lko", glyphs),
      evidence: withInk(evidence, [above]),
    });
    expect(merged.text).toBe("İko");
  });

  it("J3: a flat sliver above a disputed bar is not a dot (width outside ±50 % of the stroke)", () => {
    // "kıp" / "kip": ortadaki gövde noktasız; üstünde 13 px genişliğinde, 2 px yüksekliğinde yatay kırıntı
    // (üst satırın çizgisi). f3f18b3'te her küçük mürekkep nokta sayılıyor ve "i" yüksek güvenli seçiliyordu
    const { evidence, glyphs } = layout([
      { ch: "k", kind: "cap", gap: 0 },
      { ch: "ı", kind: "x", gap: LETTER_GAP, width: 3 },
      { ch: "p", kind: "desc", gap: LETTER_GAP },
    ]);
    const stem = glyphs[1];
    const sliver = comp(stem.x0 - 5, 14, stem.x1 + 5, 16);
    const merged = mergeLineReadings({
      tesseract: reading("kip", glyphs),
      paddle: reading("kıp", glyphs),
      evidence: withInk(evidence, [sliver]),
    });
    expect(merged.confidence === "high" && merged.text === "kip", JSON.stringify(merged)).toBe(false);
    // Kontrol: gövde genişliğinde nokta "i" olarak kabul edilir
    const dot = comp(stem.x0, 13, stem.x1, 17);
    expect(
      mergeLineReadings({ tesseract: reading("kip", glyphs), paddle: reading("kıp", glyphs), evidence: withInk(evidence, [dot]) }),
    ).toMatchObject({ text: "kip", confidence: "high" });
  });

  it("X2: an agreed dotted 'i' whose glyph box centre lies on the next (wide) letter keeps its own stem", () => {
    // "kiw": i kutusu x i.x0–w.x1 (merkez geniş "w" üstünde). Gövde kutunun merkezinde değil, kutunun
    // içinde aranır; "w" gövdesinin üstünde nokta yoktur ama i'nin noktası vardır
    const { evidence, glyphs } = layout([
      { ch: "k", kind: "cap", gap: 0 },
      { ch: "i", kind: "dotted-x", gap: LETTER_GAP },
      { ch: "w", kind: "x", gap: LETTER_GAP, width: 22 },
    ]);
    const wide = glyphs.map((g, i) => (i === 1 ? { ...g, x1: glyphs[2].x1 } : g));
    const merged = mergeLineReadings({
      tesseract: reading("kiw", wide),
      paddle: reading("kiw", wide),
      evidence: withInk(evidence, []),
    });
    expect(merged).toMatchObject({ text: "kiw", confidence: "high" });
  });

  it("J4: a space only one engine read and the pixels reject is LOW", () => {
    const { evidence, glyphs } = layout(word("sura", ["x", "x", "x", "x"], 0));
    const merged = mergeLineReadings({ tesseract: reading("sura", glyphs), paddle: reading("su ra", glyphs), evidence });
    expect(merged).toMatchObject({ text: "sura", confidence: "low" });
    expect(merged.notes).toContain("space-rejected@1");
  });

  it("J6: umlaut-like ink touching a glyph of the row above is not the mark of an agreed 'ö'", () => {
    // "kör": ö gövdesi x-yüksekliğinde; üstündeki iki küçük parça üst satırın glifine 3 px yakın
    const { evidence, glyphs } = layout(word("kor", ["cap", "x", "x"], 0));
    const body = glyphs[1];
    const dots = [comp(body.x0 + 2, 13, body.x0 + 5, 16), comp(body.x0 + 9, 13, body.x0 + 12, 16)];
    const above = comp(body.x0, -20, body.x1, 10);
    const merged = mergeLineReadings({
      tesseract: reading("kör", glyphs),
      paddle: reading("kör", glyphs),
      evidence: withInk(evidence, [...dots, above]),
    });
    expect(merged).toMatchObject({ text: "kör", confidence: "low" });
    // Kontrol: üst satır glifi yokken aynı işaret kabul edilir
    const clean = mergeLineReadings({
      tesseract: reading("kör", glyphs),
      paddle: reading("kör", glyphs),
      evidence: withInk(evidence, dots),
    });
    expect(clean).toMatchObject({ text: "kör", confidence: "high" });
  });
});
