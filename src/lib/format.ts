const numberFormat = new Intl.NumberFormat("tr-TR");
const decimalFormat = new Intl.NumberFormat("tr-TR", {
  maximumFractionDigits: 1,
});

const MINUTES_PER_YEAR = 60 * 24 * 365;

/** 1240 → "1.240" */
export function formatNumber(value: number): string {
  return numberFormat.format(Math.round(value));
}

/** 0.384 → "%38" (Türkçede yüzde işareti başa gelir). */
export function formatShare(share: number): string {
  return `%${numberFormat.format(Math.round(share * 100))}`;
}

/** Dakikayı yıla çevirir; 10 yıldan azsa tek ondalık tutar. */
export function minutesToYears(minutes: number): number {
  const years = minutes / MINUTES_PER_YEAR;
  return years >= 10 ? Math.round(years) : Math.round(years * 10) / 10;
}

export function formatYears(years: number): string {
  return decimalFormat.format(years);
}

/**
 * Bir oranı insanca söyler:
 * 0.34 → "Her 3 ESOGÜ’lüden biri", 0.62 → "ESOGÜ’lülerin %62’si".
 */
export function describeShare(share: number): string {
  if (share <= 0) return "Hiç kimse";
  if (share > 0.5) {
    return `ESOGÜ’lülerin ${formatShare(share)}${possessiveSuffix(Math.round(share * 100))}`;
  }
  const n = Math.max(2, Math.round(1 / share));
  return `Her ${n} ESOGÜ’lüden biri`;
}

/*
 * Rakamdan sonra gelen 3. tekil iyelik eki ("4’ü", "10’u", "20’si").
 * Ek, sayının okunuşundaki son sözcüğe göre seçilir.
 */
const UNIT_SUFFIX: Record<number, string> = {
  1: "i",
  2: "si",
  3: "ü",
  4: "ü",
  5: "i",
  6: "sı",
  7: "si",
  8: "i",
  9: "u",
};

const TENS_SUFFIX: Record<number, string> = {
  1: "u",
  2: "si",
  3: "u",
  4: "ı",
  5: "si",
  6: "ı",
  7: "i",
  8: "i",
  9: "ı",
};

export function possessiveSuffix(value: number): string {
  const n = Math.abs(Math.trunc(value));
  if (n === 0) return "’ı";
  const unit = n % 10;
  if (unit !== 0) return `’${UNIT_SUFFIX[unit]}`;
  const tens = Math.floor(n / 10) % 10;
  if (tens !== 0) return `’${TENS_SUFFIX[tens]}`;
  if (n % 1_000_000 === 0) return "’u";
  if (n % 1000 === 0) return "’i";
  return "’ü";
}

/*
 * Rakamdan sonra gelen bulunma eki ("2’de", "4’te", "6’da", "40’ta"). Ünlü uyumu ve
 * sertleşme sayının okunuşundaki son sözcüğe göre seçilir.
 */
const UNIT_LOCATIVE: Record<number, string> = {
  1: "de",
  2: "de",
  3: "te",
  4: "te",
  5: "te",
  6: "da",
  7: "de",
  8: "de",
  9: "da",
};

const TENS_LOCATIVE: Record<number, string> = {
  1: "da",
  2: "de",
  3: "da",
  4: "ta",
  5: "de",
  6: "ta",
  7: "te",
  8: "de",
  9: "da",
};

export function locativeSuffix(value: number): string {
  const n = Math.abs(Math.trunc(value));
  if (n === 0) return "’da";
  const unit = n % 10;
  if (unit !== 0) return `’${UNIT_LOCATIVE[unit]}`;
  const tens = Math.floor(n / 10) % 10;
  if (tens !== 0) return `’${TENS_LOCATIVE[tens]}`;
  if (n % 1_000_000 === 0) return "’da";
  return "’de";
}

/** 4 → "#4’ü" */
export function formatRank(rank: number): string {
  return `#${rank}${possessiveSuffix(rank)}`;
}
