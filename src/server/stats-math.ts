import { createHash } from "node:crypto";
import { type DepartmentVisibility, isOtherDepartment } from "../lib/departments";
import type { NicheArtist } from "../lib/types";

export const GROUP_MINIMUM = 10;

/**
 * Fakülte ve bölüm yayım eşiği (sahip kararı 2026-12-12, k = 5). Yalnız fakülte kartı,
 * bölüm kartı ve bunlara bağlı tamamlayıcı gizleme için geçerlidir; kampüs geneli, tür
 * ve kişisel karşılaştırma eşikleri `GROUP_MINIMUM` (10) olarak kalır.
 */
export const ORG_GROUP_MINIMUM = 5;
/** Kampüs hikâyesindeki en çok dinlenen sanatçı ve şarkı listelerinin uzunluğu. */
export const TOP_LIMIT = 10;
/** Tür dağılımının yayımlanması için gereken, türünü yazmış en az katılımcı sayısı. */
export const GENRE_MINIMUM = 30;

export interface RankedCount {
  id: string;
  listeners: number;
  firstPlaceCount: number;
}

/** Dinleyici sayısı, sonra bir numara sayısı, eşitlikte kimlik: kampüs sıralamasının tek kuralı. */
export function compareRank(a: RankedCount, b: RankedCount): number {
  return b.listeners - a.listeners || b.firstPlaceCount - a.firstPlaceCount || a.id.localeCompare(b.id);
}

export function meetsGroupThreshold(participants: number, minimum = GROUP_MINIMUM): boolean {
  return participants >= minimum;
}

export type { DepartmentVisibility };

export interface DepartmentGroup {
  id: string;
  facultyId: string;
  participants: number;
}

/**
 * Tamamlayıcı gizleme (complementary suppression).
 *
 * Fakülte toplamından (katılımcı × ortalama) yayımlanan bölümlerin toplamı çıkarılınca
 * kalan "artık" grup — "Diğer bölüm", eşik altı bölümler ve bölümü olmayan eski
 * gönderimler — hesaplanabilir. Her fakülte için
 * `artık = fakültenin tüm uygun katılımcıları − yayımlanan bölümlerin katılımcıları`
 * ve `0 < artık < minimum` olduğu sürece o fakültenin yayımlanan en küçük bölümü
 * (katılımcıya göre; eşitlikte kimliği alfabetik olarak önce gelen) gizlenir. Kural
 * fakültenin kendisi yayımlansın ya da yayımlanmasın aynıdır. Gizlenen bölüm en az
 * `minimum` kişi olduğundan bir düşürme artığı her zaman eşiğin üstüne çıkarır; döngü
 * bu varsayıma dayanmadan yine de her adımda yeniden denetler.
 *
 * `facultyParticipants` her fakültenin işaretsiz tüm gönderim sayısıdır (bölümü `NULL`
 * ve "Diğer bölüm" dahil); `departments` en az bir gönderimi olan bölümlerdir.
 */
export function departmentVisibility(
  departments: readonly DepartmentGroup[],
  facultyParticipants: ReadonlyMap<string, number>,
  minimum = GROUP_MINIMUM,
): Map<string, DepartmentVisibility> {
  const result = new Map<string, DepartmentVisibility>();
  const candidates = new Map<string, DepartmentGroup[]>();
  for (const department of departments) {
    if (isOtherDepartment(department.id)) {
      result.set(department.id, "other");
    } else if (!meetsGroupThreshold(department.participants, minimum)) {
      result.set(department.id, "below-threshold");
    } else {
      result.set(department.id, "visible");
      const list = candidates.get(department.facultyId) ?? [];
      list.push(department);
      candidates.set(department.facultyId, list);
    }
  }

  for (const [facultyId, list] of candidates) {
    // Büyükten küçüğe; gizlenecek aday her zaman sondaki.
    const visible = [...list].sort((a, b) => b.participants - a.participants || b.id.localeCompare(a.id));
    const published = visible.reduce((sum, { participants }) => sum + participants, 0);
    let residual = (facultyParticipants.get(facultyId) ?? 0) - published;
    while (residual > 0 && !meetsGroupThreshold(residual, minimum)) {
      const dropped = visible.pop();
      if (!dropped) break;
      residual += dropped.participants;
      result.set(dropped.id, "complementary");
    }
  }
  return result;
}

export function topPercent(
  cohort: readonly number[],
  value: number,
  better: "higher" | "lower",
): number {
  if (cohort.length === 0) return 100;

  const ahead = cohort.filter((score) => better === "higher" ? score > value : score < value).length;
  return Math.min(100, Math.ceil(((ahead + 1) / cohort.length) * 100));
}

type NicheCandidate = {
  id: string;
  name: string;
  imageUrl: string | null;
  listeners: number;
};

export function selectNicheArtists(candidates: readonly NicheCandidate[], seed: string): NicheArtist[] {
  return candidates
    .filter(({ listeners }) => listeners === 1 || listeners === 2)
    .map((artist) => ({
      artist,
      order: createHash("sha256").update(seed).update("\0").update(artist.id).digest("hex"),
    }))
    .sort((a, b) => a.order.localeCompare(b.order))
    .slice(0, 8)
    .map(({ artist: { name, listeners, imageUrl } }) => ({
      name,
      listeners,
      imageUrl: imageUrl ?? undefined,
    }));
}
