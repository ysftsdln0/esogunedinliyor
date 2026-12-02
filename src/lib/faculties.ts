import type { FacultyStats } from "./types";

/** DB fakülteleri ve demo verisi için kısa ad yedeği (açılış öncesi `campus.faculties` boşken kullanılır). */
export const FACULTY_SHORT_NAMES: Readonly<Record<string, string>> = {
  "dis-hekimligi": "Diş Hekimliği",
  egitim: "Eğitim",
  fen: "Fen",
  "fen-edebiyat": "Fen-Edebiyat",
  hukuk: "Hukuk",
  iibf: "İİBF",
  ilahiyat: "İlahiyat",
  "insan-toplum-bilimleri": "İnsan ve Toplum",
  "muhendislik-mimarlik": "Mühendislik",
  "saglik-bilimleri": "Sağlık Bilimleri",
  "sanat-tasarim": "Sanat ve Tasarım",
  tip: "Tıp",
  turizm: "Turizm",
  ziraat: "Ziraat",
};

export function resolveFacultyShortName(
  facultyId: string,
  campusFaculties?: readonly FacultyStats[],
): string {
  const fromCampus = campusFaculties?.find((f) => f.id === facultyId)?.shortName;
  return fromCampus ?? FACULTY_SHORT_NAMES[facultyId] ?? "ESOGÜ";
}
