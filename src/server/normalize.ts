/** Ortak yazım ve aksan farklarını katalog aramasında tek anahtara indirger. */
export function normalizeName(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("tr")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replaceAll("ı", "i")
    .replace(/\s*[([]\s*(?:feat\.|ft[.:]|(?:feat|ft|featuring)(?=\s|[)\]])).*$/u, "")
    .trim()
    .replace(/(?:\s*[-–—]\s*|\s+)(?:feat\.|ft[.:]|(?:feat|ft|featuring)(?=\s)).*$/u, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
