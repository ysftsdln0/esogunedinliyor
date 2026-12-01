/** Ortak yazım ve aksan farklarını katalog aramasında tek anahtara indirger. */
export function normalizeName(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("tr")
    .replace(/\s*[([]\s*(?:feat|ft|featuring)(?:\.\s*|\s+).*$/u, "")
    .trim()
    .replace(/\s+(?:feat|ft|featuring)(?:\.\s*|\s+).*$/u, "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replaceAll("ı", "i")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
