/**
 * Uzun isimlerin dev başlıklarda taşmaması için yazı boyutunu metin uzunluğuna
 * göre küçültür. `budget`, satıra sığması istenen toplam "karakter × boyut".
 */
export function fitSize(
  text: string,
  max: number,
  budget: number,
  unit: "cqw" | "px",
): string {
  const length = Math.max(Array.from(text).length, 1);
  const size = Math.min(max, budget / length);
  return `${Math.round(size * 100) / 100}${unit}`;
}
