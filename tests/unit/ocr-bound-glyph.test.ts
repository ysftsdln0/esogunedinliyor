import { describe, expect, it } from "vitest";
import type { OcrBbox } from "@/lib/ocr";
import { checkBoundGlyph, prepareLineCrop, type RgbaImage } from "@/lib/ocr/line-image";
import type { GlyphBox, LineReading } from "@/lib/ocr/line-merge";
import { checkTextSpan } from "@/lib/ocr/span-check";

/**
 * Kanıtlı sınırın kanıt glifinin piksel denetimi (`checkBoundGlyph`). Beyaz zemin, siyah dikdörtgen
 * mürekkep; alanın satır bandı y 40–70 (yükseklik 30, kenar payı max(2, 0,05 × 30) = 2 px).
 */

const BAND: OcrBbox = { x0: 100, y0: 40, x1: 200, y1: 70 };

function image(width: number, height: number, blocks: readonly OcrBbox[]): RgbaImage {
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

/** Siyah piksel = tam mürekkep (255) */
function inkOf(img: RgbaImage): (x: number, y: number) => number {
  return (x, y) => 255 - img.data[(y * img.width + x) * 4];
}

function check(blocks: readonly OcrBbox[], glyph: OcrBbox, facing: "left" | "right") {
  const img = image(400, 120, blocks);
  return checkBoundGlyph(inkOf(img), img.width, img.height, glyph, BAND, facing);
}

const block = (x0: number, x1: number, y0 = 40, y1 = 70): OcrBbox => ({ x0, y0, x1, y1 });

describe("checkBoundGlyph", () => {
  it("accepts one glyph that reaches the box edge facing the field and returns its INK edge", () => {
    // Sağ sınır: glif yan sütunda, alana sol yanı bakar; kutu mürekkepten 2 px önce başlıyor (payın içinde)
    expect(check([block(230, 244)], block(228, 244), "left")).toEqual({ verdict: "ok", edge: 230 });
    // Sol sınır: satırın sıra rakamı, alana sağ yanı bakar
    expect(check([block(60, 72)], block(60, 74), "right")).toEqual({ verdict: "ok", edge: 72 });
    // Aynı glifin üst üste parçaları (i noktası) tek kümedir
    expect(check([block(230, 236, 50, 70), block(230, 236, 40, 46)], block(230, 236), "left").verdict).toBe("ok");
  });

  it("two side-by-side glyphs are two clusters even without a blank column between them", () => {
    // Kuyruk x 220–226 ve glif x 225–240: yatayda 1 px örtüşür (boş sütun yok) ama ayrı bileşenler
    const tail = block(220, 226, 40, 54);
    const glyph = block(225, 240, 58, 70);
    expect(check([tail, glyph], block(220, 240), "left")).toEqual({ verdict: "clusters", edge: null });
  });

  it("a blank column splitting the ink fails even when the split-off part is below the noise filter", () => {
    // Kuyruk 2 × 2 px (alan 4 < 30² / 150 = 6: gürültü süzgeci onu küme saymaz) ve 4 px boşluk
    const speck = block(220, 222, 60, 62);
    expect(check([speck, block(226, 240)], block(220, 240), "left")).toEqual({ verdict: "blank-column", edge: null });
  });

  it("a box whose facing edge is more than max(2 px, 0,05 × H) from the glyph ink fails", () => {
    expect(check([block(230, 244)], block(226, 244), "left")).toEqual({ verdict: "edge", edge: null });
    expect(check([block(60, 72)], block(60, 76), "right")).toEqual({ verdict: "edge", edge: null });
  });

  it("a left-bound rank digit clipped by its box is followed past the box (≤ 0,3 × H) to its ink end", () => {
    // Rakam mürekkebi x 60–76, sayfa geçişi kutusu x 60–72: 4 px'lik parça kutunun dışında kalır
    expect(check([block(60, 76)], block(60, 72), "right")).toEqual({ verdict: "ok", edge: 76 });
    // Ayrı glif (boşlukla) izlenmez
    expect(check([block(60, 72), block(75, 80)], block(60, 72), "right")).toEqual({ verdict: "ok", edge: 72 });
    // Bağlı mürekkep 0,3 × 30 = 9 px içinde bitmiyorsa glif alanın metnine yapışıktır: doğrulanmaz
    expect(check([block(60, 90)], block(60, 72), "right")).toEqual({ verdict: "edge", edge: null });
    // Sağ sınırda (yan sütunun ilk glifi) izleme yapılmaz: alanın kuyruğu glife yapışık olabilir
    expect(check([block(222, 244)], block(230, 244), "left")).toEqual({ verdict: "ok", edge: 230 });
  });

  it("J8: a rank digit glued to the field's first letter is not followed into the letter", () => {
    // Rakam kutusu x 80–92, bağlı mürekkep x 100'de bitiyor (genişlik 20 ≤ 22,5, izleme payı 9 px içinde);
    // alanın kutusu x 95'te başlıyor. f3f18b3'te sınır x 100'e, alanın ilk harfinin içine konuyordu
    const glued = { x0: 80, y0: 40, x1: 100, y1: 70 };
    expect(
      checkBoundGlyph(inkOf(image(400, 120, [glued])), 400, 120, block(80, 92), { ...BAND, x0: 95 }, "right"),
    ).toEqual({ verdict: "edge", edge: null });
    // Kutunun ötesine izlenen glif rakam genişliğini (0,75 × 30 = 22,5 px) aşıyorsa alanın kutusundan önce
    // bitse de rakam değildir: kutu x 60–76, bağlı mürekkep x 84'e (izleme payı içinde) uzanıyor.
    // f3f18b3'te sınır x 84'teydi
    expect(check([block(60, 84)], block(60, 76), "right")).toEqual({ verdict: "edge", edge: null });
    // Kontrol: kutusunun içinde bütün geniş glif (kalın "4": 0,8 × satır yüksekliği) kabul edilir
    expect(check([block(60, 84)], block(60, 84), "right")).toEqual({ verdict: "ok", edge: 84 });
  });

  it("an empty box fails", () => {
    expect(check([], block(230, 244), "left")).toEqual({ verdict: "no-ink", edge: null });
  });
});

describe("the hard bound sits at the validated ink edge, not at the page-pass box edge", () => {
  /**
   * Değer "abcd" x 100–154 (harf 12 px, aralık 2 px), yan sütunun ilk glifi x 170–184. Sayfa geçişi
   * kutusu glifle doğru başlıyor (x 170); ayrıştırıcının sınırı kutu kenarı eksi pay (x 168). Değerin
   * düşürülmüş 2 px'lik kuyruğu x 168–170: pay bölgesinde, glif kutusunun dışında.
   */
  const letters = [100, 114, 128, 142].map((x) => block(x, x + 12));
  const tail = block(168, 170, 44, 70);
  const glyph = block(170, 184);
  const box: OcrBbox = { x0: 100, y0: 40, x1: 154, y1: 70 };

  function readingOf(img: RgbaImage): LineReading {
    const crop = prepareLineCrop(img, box, { left: null, right: 168, leftKind: "soft", rightKind: "hard", rightGlyph: glyph });
    if (crop === null) throw new Error("crop");
    const glyphs: GlyphBox[] = letters.map((l, i) => ({ ch: "abcd"[i], x0: l.x0 - crop.region.x0, x1: l.x1 - crop.region.x0 }));
    return {
      tesseract: { text: "abcd", confidence: 95, glyphs },
      paddle: { text: "abcd", confidence: 95, glyphs },
      evidence: crop.evidence,
    };
  }

  it("the probe runs up to the glyph ink and sees a tail hidden in the bound margin", () => {
    const withTail = readingOf(image(400, 120, [...letters, tail, glyph]));
    expect(withTail.evidence.context?.glyphCheck?.right).toBe("ok");
    expect((withTail.evidence.context?.x1 ?? 0) + (withTail.evidence.context ? 100 - withTail.evidence.lineBox.x0 : 0)).toBe(170);
    expect(checkTextSpan(withTail)).toMatchObject({ complete: false, unexplained: 1 });
    // Kontrol: kuyruk yoksa açıklık tamdır
    expect(checkTextSpan(readingOf(image(400, 120, [...letters, glyph]))).complete).toBe(true);
  });
});
