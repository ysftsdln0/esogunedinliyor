/** Büyük/küçük harf ve aksanı katlar (Türkçe kurallarıyla); başka bir şeye dokunmaz. */
function foldCaseAndMarks(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("tr")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replaceAll("ı", "i");
}

/** Harf ve rakam dışındaki her şeyi tek boşluğa indirger. */
function lettersAndDigits(value: string): string {
  return value.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Ortak yazım ve aksan farklarını katalog aramasında tek anahtara indirger. */
export function normalizeName(value: string): string {
  return lettersAndDigits(foldCaseAndMarks(value)
    .replace(/\s*[([]\s*(?:feat\.|ft[.:]|(?:feat|ft|featuring)(?=\s|[)\]])).*$/u, "")
    .trim()
    .replace(/(?:\s*[-–—]\s*|\s+)(?:feat\.|ft[.:]|(?:feat|ft|featuring)(?=\s)).*$/u, ""));
}

/**
 * `normalizeName` gibi katlar ama `(feat. …)`/`ft. …` sonrasını atmaz: metnin
 * tamamında sözcük aramak için (ör. `Song feat. X Remix` içindeki `remix`).
 */
export function foldName(value: string): string {
  return lettersAndDigits(foldCaseAndMarks(value));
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
