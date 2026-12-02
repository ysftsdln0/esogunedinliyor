import type { OcrDraft } from "@/lib/ocr/types";
import { normalizeGenre, normalizeName } from "@/lib/normalize";
import {
  CLASS_YEARS,
  MAX_GENRE_LENGTH,
  MAX_BOT_CHECK_PAYLOAD_LENGTH,
  MAX_LIST_ITEMS,
  MAX_MINUTES,
  MAX_NAME_LENGTH,
  MAX_OCR_CORRECTIONS,
  actionError,
  type ActionError,
  type ClassYear,
  type EntryMethod,
  type SubmitErrorCode,
  type SubmitInput,
} from "@/lib/upload-contract";

const CLASS_YEAR_SET: ReadonlySet<string> = new Set(CLASS_YEARS.map((item) => item.value));

export interface UploadFormTrackValue {
  title: string;
  artist: string;
}

export interface UploadFormValues {
  facultyId: string;
  classYear: ClassYear | "";
  artists: string[];
  tracks: UploadFormTrackValue[];
  minutesInput: string;
  topGenre: string;
  kvkkConsent: boolean;
  /** ALTCHA çözüm yükü; widget doğrulamayı bitirmeden boştur. */
  botCheckPayload: string;
  entryMethod: EntryMethod;
  ocrDraft: OcrDraft | null;
}

export type ClientValidationResult =
  | {
      ok: true;
      payload: SubmitInput;
      /** Gönderilen `topArtists` dizisindeki her öğenin arayüzdeki satır indeksi. */
      artistIndexMap: number[];
      /** Gönderilen `topTracks` dizisindeki her öğenin arayüzdeki satır indeksi. */
      trackIndexMap: number[];
    }
  | {
      ok: false;
      error: ActionError<SubmitErrorCode>;
    };

/** Sunucudaki `name` dönüşümüyle birebir: ardışık boşlukları tek boşluğa indirip kırpar. */
export function collapseSpaces(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * OCR taslağı ile kullanıcının onayladığı değerler arasındaki düzeltme sayısını
 * hesaplar (`0..MAX_OCR_CORRECTIONS`).
 *
 * Kural (plan Görev C):
 * - Elle girişte (`entryMethod === "manual"` veya `draft === null`) her zaman `0`.
 * - OCR girişinde 17 düzenlenebilir alan üzerinden (en fazla 5 sanatçı, en fazla
 *   5×2 şarkı adı/sanatçısı, 1 dakika, 1 tür) her bir yuva için:
 *   OCR'nin doldurduğu değer değiştirildiyse veya silindiyse, ya da OCR boş
 *   bırakıp kullanıcı doldurduysa `+1` sayılır. İkisi de boşsa `0` sayılır.
 */
export function computeOcrCorrections(
  draft: OcrDraft | null,
  submitted: Pick<SubmitInput, "topArtists" | "topTracks" | "minutes" | "topGenre">,
  entryMethod: EntryMethod,
): number {
  if (entryMethod === "manual" || draft === null) {
    return 0;
  }

  let corrections = 0;

  // 1. Dinleme dakikası (1 alan)
  if (draft.minutes === null || draft.minutes.value !== submitted.minutes) {
    corrections += 1;
  }

  // 2. Top tür (1 alan)
  const initialGenre = normalizeGenre(draft.topGenre?.value ?? "");
  const finalGenre = normalizeGenre(submitted.topGenre ?? "");
  if (initialGenre !== finalGenre) {
    corrections += 1;
  }

  // 3. Top sanatçılar (en fazla 5 sıra)
  const artistSlots = Math.min(
    MAX_LIST_ITEMS,
    Math.max(draft.topArtists.length, submitted.topArtists.length),
  );
  for (let i = 0; i < artistSlots; i += 1) {
    const initialArtist = collapseSpaces(draft.topArtists[i]?.value ?? "");
    const finalArtist = collapseSpaces(submitted.topArtists[i] ?? "");
    if (initialArtist !== finalArtist) {
      corrections += 1;
    }
  }

  // 4. Top şarkılar (en fazla 5×2 = 10 alan: şarkı adı + sanatçı)
  const trackSlots = Math.min(
    MAX_LIST_ITEMS,
    Math.max(draft.topTracks.length, submitted.topTracks.length),
  );
  for (let i = 0; i < trackSlots; i += 1) {
    const initialTitle = collapseSpaces(draft.topTracks[i]?.title ?? "");
    const finalTitle = collapseSpaces(submitted.topTracks[i]?.title ?? "");
    if (initialTitle !== finalTitle) {
      corrections += 1;
    }

    const initialTrackArtist = collapseSpaces(draft.topTracks[i]?.artist ?? "");
    const finalTrackArtist = collapseSpaces(submitted.topTracks[i]?.artist ?? "");
    if (initialTrackArtist !== finalTrackArtist) {
      corrections += 1;
    }
  }

  return Math.min(MAX_OCR_CORRECTIONS, Math.max(0, corrections));
}

function validateNameValue(value: string): string | null {
  if (value.length === 0) return "Bu alan boş olamaz.";
  if (value.length > MAX_NAME_LENGTH) return `En fazla ${MAX_NAME_LENGTH} karakter olabilir.`;
  if (normalizeName(value).length === 0) return "Geçerli bir ad gir.";
  return null;
}

/**
 * İstemci tarafı doğrulaması: `src/server/upload.ts` içindeki `submitSchema` ve
 * fakülte/onay/bot doğrulaması kurallarını birebir yansıtır. Böylece geçersiz formlar
 * sunucuya gönderilmez ve 60/saat/IP `rejected` hız sınırı boşa tüketilmez.
 */
export function validateUploadForm(
  values: UploadFormValues,
  validFacultyIds: ReadonlySet<string>,
): ClientValidationResult {
  if (!values.kvkkConsent) {
    return actionError("consent_required");
  }

  if (
    values.botCheckPayload.length === 0 ||
    values.botCheckPayload.length > MAX_BOT_CHECK_PAYLOAD_LENGTH
  ) {
    return actionError("bot_check_failed");
  }

  const fieldErrors: Record<string, string> = {};

  // Fakülte
  if (values.facultyId.length === 0) {
    fieldErrors.facultyId = "Fakülte seç.";
  } else if (values.facultyId.length > 64 || !validFacultyIds.has(values.facultyId)) {
    fieldErrors.facultyId = "Geçerli bir fakülte seç.";
  }

  // Sınıf
  let parsedClassYear: ClassYear | null = null;
  if (values.classYear !== "") {
    if (!CLASS_YEAR_SET.has(values.classYear)) {
      fieldErrors.classYear = "Geçerli bir sınıf seç.";
    } else {
      parsedClassYear = values.classYear;
    }
  }

  // Dinleme dakikası
  const trimmedMinutes = values.minutesInput.trim();
  let parsedMinutes = Number.NaN;
  if (trimmedMinutes.length === 0) {
    fieldErrors.minutes = "Dakikayı sayı olarak gir.";
  } else {
    parsedMinutes = Number(trimmedMinutes);
    if (!Number.isFinite(parsedMinutes)) {
      fieldErrors.minutes = "Dakikayı sayı olarak gir.";
    } else if (!Number.isInteger(parsedMinutes)) {
      fieldErrors.minutes = "Dakika tam sayı olmalı.";
    } else if (parsedMinutes < 0) {
      fieldErrors.minutes = "Dakika 0'dan küçük olamaz.";
    } else if (parsedMinutes > MAX_MINUTES) {
      fieldErrors.minutes = `Dakika en fazla ${MAX_MINUTES.toLocaleString("tr-TR")} olabilir.`;
    }
  }

  // Top tür (isteğe bağlı)
  const normalizedGenre = normalizeGenre(values.topGenre);
  if (normalizedGenre.length > MAX_GENRE_LENGTH) {
    fieldErrors.topGenre = `En fazla ${MAX_GENRE_LENGTH} karakter olabilir.`;
  }
  const finalTopGenre = normalizedGenre || null;

  // Top sanatçılar (1–5, tekrar yok)
  const topArtists: string[] = [];
  const artistIndexMap: number[] = [];
  const seenArtists = new Set<string>();

  values.artists.forEach((raw, uiIndex) => {
    const cleaned = collapseSpaces(raw);
    if (cleaned.length === 0) return;

    topArtists.push(cleaned);
    artistIndexMap.push(uiIndex);

    const nameErr = validateNameValue(cleaned);
    if (nameErr) {
      fieldErrors[`topArtists.${uiIndex}`] ??= nameErr;
      return;
    }

    const norm = normalizeName(cleaned);
    if (seenArtists.has(norm)) {
      fieldErrors[`topArtists.${uiIndex}`] ??= "Bu sanatçı listede zaten var.";
    }
    seenArtists.add(norm);
  });

  if (topArtists.length === 0) {
    fieldErrors.topArtists = "En az bir sanatçı gir.";
    fieldErrors["topArtists.0"] ??= "Bu alan boş olamaz.";
  } else if (topArtists.length > MAX_LIST_ITEMS) {
    fieldErrors.topArtists = `En fazla ${MAX_LIST_ITEMS} sanatçı girebilirsin.`;
  }

  // Top şarkılar (0–5, her şarkının hem adı hem sanatçısı zorunlu, tekrar yok)
  const topTracks: { title: string; artist: string }[] = [];
  const trackIndexMap: number[] = [];
  const seenTracks = new Set<string>();

  values.tracks.forEach((track, uiIndex) => {
    const title = collapseSpaces(track.title);
    const artist = collapseSpaces(track.artist);
    if (title.length === 0 && artist.length === 0) return;

    topTracks.push({ title, artist });
    trackIndexMap.push(uiIndex);

    const titleErr = validateNameValue(title);
    if (titleErr) {
      fieldErrors[`topTracks.${uiIndex}.title`] ??= titleErr;
    }

    const artistErr = validateNameValue(artist);
    if (artistErr) {
      fieldErrors[`topTracks.${uiIndex}.artist`] ??= artistErr;
    }

    if (!titleErr && !artistErr) {
      const key = `${normalizeName(title)}\u0000${normalizeName(artist)}`;
      if (seenTracks.has(key)) {
        fieldErrors[`topTracks.${uiIndex}.title`] ??= "Bu şarkı listede zaten var.";
      }
      seenTracks.add(key);
    }
  });

  if (topTracks.length > MAX_LIST_ITEMS) {
    fieldErrors.topTracks = `En fazla ${MAX_LIST_ITEMS} şarkı girebilirsin.`;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return actionError("invalid_input", { fieldErrors });
  }

  const ocrCorrections = computeOcrCorrections(
    values.ocrDraft,
    {
      topArtists,
      topTracks,
      minutes: parsedMinutes,
      topGenre: finalTopGenre,
    },
    values.entryMethod,
  );

  return {
    ok: true,
    payload: {
      botCheckPayload: values.botCheckPayload,
      facultyId: values.facultyId,
      classYear: parsedClassYear,
      topArtists,
      topTracks,
      minutes: parsedMinutes,
      topGenre: finalTopGenre,
      kvkkConsent: true,
      entryMethod: values.entryMethod,
      ocrCorrections,
    },
    artistIndexMap,
    trackIndexMap,
  };
}

/**
 * Sunucudan dönen `fieldErrors` indekslerini (boş satırlar elenmiş dizi)
 * arayüzdeki satır indekslerine geri eşler.
 */
export function remapServerFieldErrors(
  serverErrors: Record<string, string> | undefined,
  artistIndexMap: readonly number[],
  trackIndexMap: readonly number[],
): Record<string, string> | undefined {
  if (!serverErrors) return undefined;
  const mapped: Record<string, string> = {};
  for (const [key, message] of Object.entries(serverErrors)) {
    const artistMatch = /^topArtists\.(\d+)$/.exec(key);
    if (artistMatch) {
      const idx = Number(artistMatch[1]);
      const uiIdx = artistIndexMap[idx] ?? idx;
      mapped[`topArtists.${uiIdx}`] = message;
      continue;
    }
    const trackMatch = /^topTracks\.(\d+)\.(title|artist)$/.exec(key);
    if (trackMatch) {
      const idx = Number(trackMatch[1]);
      const field = trackMatch[2];
      const uiIdx = trackIndexMap[idx] ?? idx;
      mapped[`topTracks.${uiIdx}.${field}`] = message;
      continue;
    }
    mapped[key] = message;
  }
  return mapped;
}

/** Liste öğesini `fromIndex` konumundan `toIndex` konumuna taşır (immutably). */
export function moveItem<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}
