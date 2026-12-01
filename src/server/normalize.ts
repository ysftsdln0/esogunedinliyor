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

/** Tür adını boşluklardan arındırıp Türkçe yazım kurallarına göre standartlaştırır. */
export function normalizeGenre(value: string): string {
  const collapsed = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  return collapsed.replace(/\p{L}+/gu, (word) => {
    const [first, ...rest] = Array.from(word);
    return `${first.toLocaleUpperCase("tr")}${rest.join("").toLocaleLowerCase("tr")}`;
  });
}

/** Tür gruplaması için Türkçe büyük/küçük harf duyarsız kanonik anahtar üretir. */
export function genreCanonicalKey(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase("tr");
}
