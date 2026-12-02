/**
 * Bölüm yardımcıları. İstemci ve sunucu ortak kullanır; gizli bilgi içermez.
 *
 * Her fakültede listede olmayan öğrenciler için bir "Diğer bölüm" satırı vardır
 * (`<fakülte-id>-diger`, `drizzle/0007_departments.sql`). Bu satır yükleme
 * formunda en sonda, panelde normal satır olarak görünür; kampüs hikâyesinde gösterilmez.
 */

/** "Diğer bölüm" satırlarının kimlik soneki. */
export const OTHER_DEPARTMENT_SUFFIX = "-diger";

/** Bölüm kimliği için en fazla karakter (fakülte kimliğiyle aynı sınır). */
export const MAX_DEPARTMENT_ID_LENGTH = 64;

/**
 * Bölümün kampüs hikâyesindeki durumu (`departmentVisibility`, `src/server/stats-math.ts`):
 * - `visible`: yayımlanır.
 * - `other`: fakültenin "Diğer bölüm" satırı; hiç yayımlanmaz.
 * - `below-threshold`: 10 kişilik gizlilik eşiğinin altında.
 * - `complementary`: eşiği geçer ama yayımlanırsa fakülte farkından eşik altı bir
 *   artık grup (Diğer + eşik altı bölümler + bölümsüz eski gönderimler) açığa çıkar.
 */
export type DepartmentVisibility = "visible" | "other" | "below-threshold" | "complementary";

/** Bölüm bir fakültenin "Diğer bölüm" satırı mı. */
export function isOtherDepartment(departmentId: string): boolean {
  return departmentId.endsWith(OTHER_DEPARTMENT_SUFFIX);
}

/** Ada göre (Türkçe sıralama) dizer; "Diğer bölüm" her zaman en sonda kalır. */
export function sortDepartments<T extends { id: string; name: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) =>
    Number(isOtherDepartment(a.id)) - Number(isOtherDepartment(b.id))
    || a.name.localeCompare(b.name, "tr")
    || a.id.localeCompare(b.id));
}

/**
 * Fakülte seçildiğinde bölüm alanının başlangıç değeri: fakültede "Diğer bölüm"
 * dışında tek bölüm varsa (ör. Tıp) o seçilir, yoksa boş kalır ve öğrenci seçer.
 */
export function defaultDepartmentId(departments: readonly { id: string }[]): string {
  const listed = departments.filter((department) => !isOtherDepartment(department.id));
  return listed.length === 1 ? listed[0].id : "";
}
