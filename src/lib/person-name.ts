/**
 * İsteğe bağlı ad / soyad doğrulaması. İstemci (`upload-form.ts`) ve sunucu
 * (`src/server/upload.ts`) aynı fonksiyonu kullanır; kurallar tek yerdedir.
 *
 * Ad ve soyad YALNIZCA yönetici panelinde gösterilir; kişisel kart, paylaşım,
 * kampüs istatistiği ve günlükler bu alanları asla okumaz.
 */

/** DB'deki `submissions_*_name_valid` CHECK kısıtıyla aynı üst sınır (Unicode kod noktası). */
export const MAX_PERSON_NAME_LENGTH = 50;

/**
 * Normalize edilmeden önce kabul edilen en uzun ham değer. Daha uzun girdi
 * düzenli ifadelere hiç sokulmadan reddedilir.
 */
export const MAX_PERSON_NAME_INPUT_LENGTH = 200;

export const PERSON_NAME_FIELDS = ["firstName", "lastName"] as const;
export type PersonNameField = (typeof PERSON_NAME_FIELDS)[number];

const FIELD_LABELS: Record<PersonNameField, string> = { firstName: "Ad", lastName: "Soyad" };

export type PersonNameResult =
  | { ok: true; value: string | null }
  | { ok: false; message: string };

/** Kontrol, biçim (sıfır genişlikli, yön değiştirici), özel kullanım ve atanmamış kod noktaları. */
const CONTROL = /\p{C}/u;
const DIGIT = /\p{N}/u;
const LINK = /:\/\/|www\.|@|\.[\p{L}]{2,}/iu;
/** Harf (birleşik işaretler dahil), boşluk, kesme işareti (' veya ’) ve tire. */
const ALLOWED = /^[\p{L}\p{M} '’-]+$/u;
const STARTS_WITH_LETTER = /^\p{L}/u;
const ENDS_WITH_LETTER = /[\p{L}\p{M}]$/u;

/**
 * Ham değeri doğrular ve saklanacak biçime getirir: Unicode NFC, ardışık boşluklar
 * tek boşluğa indirilir, kırpılır; boşsa `null`. Rakam, bağlantı, kontrol
 * karakteri ve harf / boşluk / kesme işareti / tire dışındaki karakterler reddedilir.
 */
export function parsePersonName(raw: string | null | undefined, field: PersonNameField): PersonNameResult {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const label = FIELD_LABELS[field];
  const tooLong = `${label} en fazla ${MAX_PERSON_NAME_LENGTH} karakter olabilir.`;
  if (raw.length > MAX_PERSON_NAME_INPUT_LENGTH) return { ok: false, message: tooLong };
  // Satır sonu ve sekme de kontrol karakteridir; boşluk sıkıştırmadan önce yakalanır.
  if (CONTROL.test(raw)) return { ok: false, message: `${label} geçersiz bir karakter içeriyor.` };

  const value = raw.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (value.length === 0) return { ok: true, value: null };
  if (Array.from(value).length > MAX_PERSON_NAME_LENGTH) return { ok: false, message: tooLong };
  if (LINK.test(value)) return { ok: false, message: `${label} bağlantı veya e-posta içeremez.` };
  if (DIGIT.test(value)) return { ok: false, message: `${label} rakam içeremez.` };
  if (!ALLOWED.test(value)) {
    return { ok: false, message: `${label} yalnızca harf, boşluk, kesme işareti (') ve tire (-) içerebilir.` };
  }
  if (!STARTS_WITH_LETTER.test(value) || !ENDS_WITH_LETTER.test(value)) {
    return { ok: false, message: `${label} harfle başlamalı ve harfle bitmeli.` };
  }
  return { ok: true, value };
}
