import { describe, expect, it } from "vitest";
import { normalizeName } from "../../src/server/normalize";

describe("normalizeName", () => {
  it.each([
    ["  İŞIK   ve Işıl  ", "isik ve isil"],
    ["I\u0307stanbul / Çığ", "istanbul cig"],
    ["Björk — Déjà Vu", "bjork deja vu"],
    ["Şarkı (feat. Başka Biri)", "sarki"],
    ["Şarkı (FEAT. Başka Biri)", "sarki"],
    ["Şarkı [FT. Başka Biri]", "sarki"],
    ["Şarkı [Ft. Başka Biri]", "sarki"],
    ["Şarkı (ft: Başka Biri)", "sarki"],
    ["Şarkı [FT: Başka Biri]", "sarki"],
    ["Şarkı (feat Başka Biri)", "sarki"],
    ["Şarkı [ft Başka Biri]", "sarki"],
    ["Şarkı (FEATURING Başka Biri)", "sarki"],
    ["Şarkı [Featuring Başka Biri]", "sarki"],
    ["Şarkı FEATURING Başka Biri", "sarki"],
    ["Şarkı featuring Başka Biri", "sarki"],
    ["Şarkı feat Başka Biri", "sarki"],
    ["Şarkı ft Başka Biri", "sarki"],
    ["Şarkı ft: Başka Biri", "sarki"],
    ["Şarkı - feat. X", "sarki"],
    ["Şarkı — FT. X", "sarki"],
    ["Şarkı – ft: X", "sarki"],
    ["Şarkı - Featuring X", "sarki"],
    ["Şarkı feature Başka", "sarki feature baska"],
    ["Şarkı (featured)", "sarki featured"],
    ["Featuring Sounds", "featuring sounds"],
    ["宇多田ヒカル", "宇多田ヒカル"],
    ["   ", ""],
  ])("normalizes %j to %j", (input, canonical) => {
    expect(normalizeName(input)).toBe(canonical);
  });
});
