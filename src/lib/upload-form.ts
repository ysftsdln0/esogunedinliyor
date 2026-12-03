import type { OcrDraft } from "@/lib/wrapped-read/types";
import { MAX_DEPARTMENT_ID_LENGTH } from "@/lib/departments";
import { normalizeGenre, normalizeName } from "@/lib/normalize";
import { PERSON_NAME_FIELDS, parsePersonName, type PersonNameField } from "@/lib/person-name";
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
  type FacultyOption,
  type SubmitErrorCode,
  type SubmitInput,
} from "@/lib/upload-contract";

const CLASS_YEAR_SET: ReadonlySet<string> = new Set(CLASS_YEARS.map((item) => item.value));

/**
 * Satırın OCR taslağındaki özgün yuvası (`OcrDraft.topArtists`/`topTracks` indeksi).
 * Elle eklenen satırlarda `null`. Satır silinse de değişmez; düzeltme
 * sayısı bu kimlik üzerinden hesaplanır.
 */
export type OcrSlot = number | null;

export interface UploadFormArtistValue {
  value: string;
  ocrSlot: OcrSlot;
}

export interface UploadFormTrackValue {
  title: string;
  artist: string;
  ocrSlot: OcrSlot;
}

export interface UploadFormValues {
  /** İsteğe bağlı ad; boş bırakılabilir. Yalnızca yönetici panelinde görünür. */
  firstName: string;
  /** İsteğe bağlı soyad; boş bırakılabilir. Yalnızca yönetici panelinde görünür. */
  lastName: string;
  facultyId: string;
  /** Seçilen fakülteye ait bölüm; seçilmediyse boş. */
  departmentId: string;
  classYear: ClassYear | "";
  artists: UploadFormArtistValue[];
  tracks: UploadFormTrackValue[];
  minutesInput: string;
  topGenre: string;
  kvkkConsent: boolean;
  /** ALTCHA çözüm yükü; widget doğrulamayı bitirmeden boştur. */
  botCheckPayload: string;
  entryMethod: EntryMethod;
  ocrDraft: OcrDraft | null;
}

/** OCR'nin okuyamadığı sıra için bıraktığı boş yuvada kalan satırın hata metni. */
export const UNREAD_SLOT_ERROR = "Bu sıra okunamadı. Doldur ya da satırı sil.";
/** Elle eklenip boş bırakılan satırın hata metni (sıralar sessizce kaymasın). */
export const EMPTY_ROW_ERROR = "Bu satır boş. Doldur ya da satırı sil.";
/**
 * Ardından görselden okunan sıralar gelen okunamayan satırın hata metni: bu satır
 * silinemez (sonraki sıralar kayardı), doldurulması gerekir.
 */
export const UNREAD_GAP_ERROR = "Bu sıra okunamadı. Wrapped kartından bakıp doldur.";

/**
 * Görsel okumasının sıra konumunu korumak için bıraktığı boş yuva mı?
 * (`mergeReadPages` okunamayan sırayı `{ value: "" }` / `{ title: "", artist: null }`
 * olarak yazar.)
 */
export function isUnreadArtistSlot(draft: OcrDraft | null, slot: OcrSlot): boolean {
  if (draft === null || slot === null) return false;
  const item = draft.topArtists[slot];
  return item !== undefined && collapseSpaces(item.value).length === 0;
}

export function isUnreadTrackSlot(draft: OcrDraft | null, slot: OcrSlot): boolean {
  if (draft === null || slot === null) return false;
  const item = draft.topTracks[slot];
  return (
    item !== undefined &&
    collapseSpaces(item.title).length === 0 &&
    collapseSpaces(item.artist ?? "").length === 0
  );
}

/**
 * OCR girişinde okunamayan satır, ardından görselden okunan bir satır geliyorsa
 * silinemez: silmek sonraki (kilitli) sıraları bir üste kaydırırdı, oysa sıra
 * görselde okunan sıradır. Bu satır doldurulmalıdır. Sondaki okunamayan satırlar
 * (ardında yalnızca elle eklenen satır olanlar dahil) silinebilir.
 */
export function isUnreadGapRow(
  entryMethod: EntryMethod,
  rows: readonly { ocrSlot: OcrSlot }[],
  index: number,
  unread: boolean,
): boolean {
  return (
    entryMethod === "ocr" &&
    unread &&
    rows.slice(index + 1).some((row) => row.ocrSlot !== null)
  );
}

/**
 * Görselden okunan alanlar (`confidence: "high"`) kilitlidir: kontrol ekranında
 * düzenlenemez, silinemez ve gönderim yükünde taslaktaki değerle yazılır. Kilit hiçbir
 * koşulda açılmaz (doğrulama hatası dahil). Yalnızca okunamayan (boş) alanlar
 * öğrencinin doldurmasına açıktır.
 */
export function lockedArtistValue(draft: OcrDraft | null, slot: OcrSlot): string | null {
  if (draft === null || slot === null) return null;
  const item = draft.topArtists[slot];
  if (item === undefined || item.confidence !== "high") return null;
  const value = collapseSpaces(item.value);
  return value.length > 0 ? value : null;
}

export interface TrackFieldLocks {
  /** Kilitli şarkı adı; düzenlenebilirse `null`. */
  title: string | null;
  /** Kilitli şarkı sanatçısı; düzenlenebilirse `null`. */
  artist: string | null;
}

export function lockedTrackFields(draft: OcrDraft | null, slot: OcrSlot): TrackFieldLocks {
  if (draft === null || slot === null) return { title: null, artist: null };
  const item = draft.topTracks[slot];
  if (item === undefined || item.confidence !== "high") return { title: null, artist: null };
  const title = collapseSpaces(item.title);
  const artist = collapseSpaces(item.artist ?? "");
  return {
    title: title.length > 0 ? title : null,
    artist: artist.length > 0 ? artist : null,
  };
}

/**
 * Şarkı satırında görselden okunan (kilitli) en az bir alan var mı? Adı ya da
 * sanatçısı okunan satır silinemez: silmek okunan değeri atar ve alttaki okunan
 * sıraları bir üste kaydırırdı.
 */
export function trackRowHasReadValue(draft: OcrDraft | null, slot: OcrSlot): boolean {
  const locks = lockedTrackFields(draft, slot);
  return locks.title !== null || locks.artist !== null;
}

/**
 * Şarkı satırı kontrol ekranında silinebilir mi? Okunan alanı olan satır ve
 * ardından okunan sıralar gelen okunamayan satır (`isUnreadGapRow`) silinemez.
 * Elle eklenen satırlar, sondaki okunamayan satırlar ve elle girişteki tüm
 * satırlar silinebilir.
 */
export function canRemoveTrackRow(
  entryMethod: EntryMethod,
  draft: OcrDraft | null,
  rows: readonly { ocrSlot: OcrSlot; unread: boolean }[],
  index: number,
): boolean {
  const row = rows[index];
  if (row === undefined) return false;
  if (entryMethod !== "ocr") return true;
  return (
    !trackRowHasReadValue(draft, row.ocrSlot) &&
    !isUnreadGapRow(entryMethod, rows, index, row.unread)
  );
}

/** Kilitli dakika değeri (taslakta yüksek güvenle okunduysa), aksi hâlde `null`. */
export function lockedMinutesValue(draft: OcrDraft | null): number | null {
  return draft?.minutes?.confidence === "high" ? draft.minutes.value : null;
}

/** Kilitli top tür (taslakta yüksek güvenle okunduysa), aksi hâlde `null`. */
export function lockedGenreValue(draft: OcrDraft | null): string | null {
  if (draft?.topGenre?.confidence !== "high") return null;
  const value = collapseSpaces(draft.topGenre.value);
  return value.length > 0 ? value : null;
}

/**
 * Listeye satır eklenebilir mi? Liste `MAX_LIST_ITEMS`'tan kısaysa evet. OCR
 * girişinde de geçerlidir: OCR sondaki sıraları kaçırdıysa (ör. yalnız 1–3
 * okunduysa) öğrenci eksik sıraları görselden okunan satırların ardına elle ekler.
 * Eklenen satır (`ocrSlot: null`) kilitsizdir; düzenlenir ve silinir.
 */
export function canAddListRows(rows: readonly { ocrSlot: OcrSlot }[]): boolean {
  return rows.length < MAX_LIST_ITEMS;
}

/**
 * Görselden okunan bir değer gönderilemiyorsa gösterilen form düzeyi hata. Kilit
 * açılmaz; öğrenci görselleri değiştirir ya da elle girer.
 */
export const LOCKED_FIELD_ERROR =
  "Görselden okunan bir değer gönderilemedi. Görselleri değiştir ya da 2. adımda “Elle gireceğim” düğmesiyle bilgilerini kendin yaz.";

/**
 * Kilitli (görselden okunan) alana düşen hata anahtarları. Hata anahtarları
 * arayüzdeki satır indeksiyle gelir (istemci doğrulaması ya da
 * `remapServerFieldErrors` sonrası sunucu hatası).
 */
export function lockedFieldErrorKeys(
  values: Pick<UploadFormValues, "entryMethod" | "ocrDraft" | "artists" | "tracks">,
  fieldErrors: Readonly<Record<string, string>> | undefined,
): string[] {
  const draft = values.entryMethod === "ocr" ? values.ocrDraft : null;
  if (draft === null || fieldErrors === undefined) return [];
  return Object.keys(fieldErrors).filter((key) => {
    if (key === "minutes") return lockedMinutesValue(draft) !== null;
    if (key === "topGenre") return lockedGenreValue(draft) !== null;
    const artistMatch = /^topArtists\.(\d+)$/.exec(key);
    if (artistMatch) {
      return lockedArtistValue(draft, values.artists[Number(artistMatch[1])]?.ocrSlot ?? null) !== null;
    }
    const trackMatch = /^topTracks\.(\d+)\.(title|artist)$/.exec(key);
    if (trackMatch) {
      const locks = lockedTrackFields(draft, values.tracks[Number(trackMatch[1])]?.ocrSlot ?? null);
      return (trackMatch[2] === "title" ? locks.title : locks.artist) !== null;
    }
    return false;
  });
}

/**
 * Kilitli alana düşen hataları form düzeyi `LOCKED_FIELD_ERROR` mesajına çevirir;
 * kilitli alan hiçbir koşulda açılmaz. Diğer alan hataları yerinde kalır. Temizleme
 * ve birleştirme gönderimin reddedeceği değeri zaten boşalttığı için bu yol
 * pratikte devreye girmez; emniyet ağıdır.
 */
export function withLockedFieldErrorsAsFormError<C extends SubmitErrorCode>(
  values: Pick<UploadFormValues, "entryMethod" | "ocrDraft" | "artists" | "tracks">,
  error: ActionError<C>,
): ActionError<C> {
  const lockedKeys = lockedFieldErrorKeys(values, error.fieldErrors);
  if (lockedKeys.length === 0 || error.fieldErrors === undefined) return error;
  const remaining = Object.fromEntries(
    Object.entries(error.fieldErrors).filter(([key]) => !lockedKeys.includes(key)),
  );
  return { ...error, message: LOCKED_FIELD_ERROR, fieldErrors: remaining };
}

/**
 * Gönderimden önce kilitli alanları taslaktaki değere sabitler. Arayüz bu alanları
 * zaten düzenletmez; bu adım gönderim yükünün aynı kurala uymasını garanti eder.
 * Elle girişte (ya da taslak yoksa) değerler olduğu gibi döner.
 */
export function applyOcrLocks(values: UploadFormValues): UploadFormValues {
  const draft = values.ocrDraft;
  if (values.entryMethod !== "ocr" || draft === null) return values;
  const minutes = lockedMinutesValue(draft);
  const genre = lockedGenreValue(draft);
  return {
    ...values,
    artists: values.artists.map((row) => {
      const locked = lockedArtistValue(draft, row.ocrSlot);
      return locked === null ? row : { ...row, value: locked };
    }),
    tracks: values.tracks.map((row) => {
      const locks = lockedTrackFields(draft, row.ocrSlot);
      return {
        ...row,
        title: locks.title ?? row.title,
        artist: locks.artist ?? row.artist,
      };
    }),
    minutesInput: minutes === null ? values.minutesInput : String(minutes),
    topGenre: genre ?? values.topGenre,
  };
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
 * Gönderilen satırlardan OCR yuvalarının sırası korunmuş mu? Yalnızca OCR'den gelen
 * satırlar arasındaki göreli sıraya bakılır: silinen ya da elle eklenen satırların
 * kaydırdığı satırlar "taşındı" sayılmaz. Taşınan her yuva kümeye eklenir.
 */
function movedOcrSlots(rows: readonly { ocrSlot: OcrSlot }[]): Set<number> {
  const order = rows
    .map((row) => row.ocrSlot)
    .filter((slot): slot is number => slot !== null);
  const sorted = [...order].sort((a, b) => a - b);
  const moved = new Set<number>();
  order.forEach((slot, index) => {
    if (sorted[index] !== slot) moved.add(slot);
  });
  return moved;
}

export interface CorrectionArtistRow {
  value: string;
  ocrSlot: OcrSlot;
}

export interface CorrectionTrackRow {
  title: string;
  artist: string;
  ocrSlot: OcrSlot;
}

/**
 * OCR taslağı ile kullanıcının onayladığı değerler arasındaki düzeltme sayısını
 * hesaplar (`0..MAX_OCR_CORRECTIONS`).
 *
 * Kural (plan Görev C):
 * - Elle girişte (`entryMethod === "manual"` veya `draft === null`) her zaman `0`.
 * - Sayım birimi düzenlenebilir alandır: sanatçı yuvası 1 alan, şarkı yuvası
 *   2 alan (ad + sanatçı), ayrıca 1 dakika ve 1 tür.
 * - Satırlar dizi konumuyla değil, OCR'deki özgün yuvalarıyla (`ocrSlot`) eşlenir.
 *   Bir yuvanın her alanı için `+1` sayılır, eğer:
 *   - değer değiştirildiyse ya da OCR'nin boş bıraktığı alan doldurulduysa,
 *   - yuva (satır) silindiyse,
 *   - yuva diğer OCR yuvalarına göre başka bir sıraya taşındıysa.
 *   Silinen ya da eklenen bir satır yüzünden aşağıdakilerin kayması taşıma sayılmaz.
 * - Elle eklenen (`ocrSlot === null`) her dolu alan `+1` sayılır.
 * - Hiç dokunulmamış taslak `0` verir.
 */
export function computeOcrCorrections(
  draft: OcrDraft | null,
  submitted: {
    topArtists: readonly CorrectionArtistRow[];
    topTracks: readonly CorrectionTrackRow[];
    minutes: number;
    topGenre: string | null;
  },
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

  // 3. Top sanatçılar: her OCR yuvası 1 alan
  const movedArtists = movedOcrSlots(submitted.topArtists);
  const artistSlotCount = Math.min(MAX_LIST_ITEMS, draft.topArtists.length);
  for (let slot = 0; slot < artistSlotCount; slot += 1) {
    const row = submitted.topArtists.find((item) => item.ocrSlot === slot);
    if (
      row === undefined ||
      movedArtists.has(slot) ||
      collapseSpaces(row.value) !== collapseSpaces(draft.topArtists[slot].value)
    ) {
      corrections += 1;
    }
  }
  for (const row of submitted.topArtists) {
    if (row.ocrSlot === null && collapseSpaces(row.value).length > 0) {
      corrections += 1;
    }
  }

  // 4. Top şarkılar: her OCR yuvası 2 alan (şarkı adı + sanatçı)
  const movedTracks = movedOcrSlots(submitted.topTracks);
  const trackSlotCount = Math.min(MAX_LIST_ITEMS, draft.topTracks.length);
  for (let slot = 0; slot < trackSlotCount; slot += 1) {
    const initial = draft.topTracks[slot];
    const row = submitted.topTracks.find((item) => item.ocrSlot === slot);
    if (row === undefined || movedTracks.has(slot)) {
      corrections += 2;
      continue;
    }
    if (collapseSpaces(row.title) !== collapseSpaces(initial.title)) {
      corrections += 1;
    }
    if (collapseSpaces(row.artist) !== collapseSpaces(initial.artist ?? "")) {
      corrections += 1;
    }
  }
  for (const row of submitted.topTracks) {
    if (row.ocrSlot !== null) continue;
    if (collapseSpaces(row.title).length > 0) corrections += 1;
    if (collapseSpaces(row.artist).length > 0) corrections += 1;
  }

  return Math.min(MAX_OCR_CORRECTIONS, Math.max(0, corrections));
}

export type PersonNameErrors = Partial<Record<PersonNameField, string>>;

/**
 * Ad / soyad alanlarını sunucuyla aynı kuralla (`parsePersonName`) doğrular.
 * 1. adımda "Devam et" ve son gönderimde kullanılır; hata yoksa boş nesne döner.
 */
export function validatePersonNames(values: Pick<UploadFormValues, PersonNameField>): {
  errors: PersonNameErrors;
  firstName: string | null;
  lastName: string | null;
} {
  const errors: PersonNameErrors = {};
  const parsed: Record<PersonNameField, string | null> = { firstName: null, lastName: null };
  for (const field of PERSON_NAME_FIELDS) {
    const result = parsePersonName(values[field], field);
    if (result.ok) parsed[field] = result.value;
    else errors[field] = result.message;
  }
  return { errors, ...parsed };
}

function validateNameValue(value: string): string | null {
  if (value.length === 0) return "Bu alan boş olamaz.";
  if (value.length > MAX_NAME_LENGTH) return `En fazla ${MAX_NAME_LENGTH} karakter olabilir.`;
  if (normalizeName(value).length === 0) return "Geçerli bir ad gir.";
  return null;
}

/**
 * İstemci tarafı doğrulaması: `src/server/upload.ts` içindeki `submitSchema` ve
 * fakülte/bölüm/onay/bot doğrulaması kurallarını birebir yansıtır. Böylece geçersiz formlar
 * sunucuya gönderilmez ve 60/saat/IP `rejected` hız sınırı boşa tüketilmez.
 * `faculties`, sayfanın DB'den okuduğu fakülte + bölüm listesidir.
 */
export function validateUploadForm(
  input: UploadFormValues,
  faculties: readonly Pick<FacultyOption, "id" | "departments">[],
): ClientValidationResult {
  const values = applyOcrLocks(input);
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

  // Ad / soyad (isteğe bağlı)
  const personNames = validatePersonNames(values);
  Object.assign(fieldErrors, personNames.errors);

  // Fakülte
  const faculty = faculties.find((item) => item.id === values.facultyId);
  if (values.facultyId.length === 0) {
    fieldErrors.facultyId = "Fakülte seç.";
  } else if (values.facultyId.length > 64 || !faculty) {
    fieldErrors.facultyId = "Geçerli bir fakülte seç.";
  }

  // Bölüm: zorunlu ve seçilen fakülteye ait olmalı. Boş/uzun değer şema hatasıdır
  // (fakülteden bağımsız); fakülteye aitlik ise sunucudaki gibi yalnızca fakülte
  // geçerliyse denetlenir, böylece geçersiz fakültede ek bir bölüm hatası çıkmaz.
  if (values.departmentId.length === 0) {
    fieldErrors.departmentId = "Bölüm seç.";
  } else if (values.departmentId.length > MAX_DEPARTMENT_ID_LENGTH) {
    fieldErrors.departmentId = "Geçerli bir bölüm seç.";
  } else if (
    !fieldErrors.facultyId &&
    !faculty?.departments.some((department) => department.id === values.departmentId)
  ) {
    fieldErrors.departmentId = "Geçerli bir bölüm seç.";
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

  // Top sanatçılar (1–5, tekrar yok). Boş satır atlanmaz: atlansaydı sonraki
  // sıralar sessizce bir üste kayardı. Kullanıcı ya doldurur ya da satırı siler.
  const topArtists: string[] = [];
  const artistIndexMap: number[] = [];
  const artistRows: CorrectionArtistRow[] = [];
  const artistGroups = new Map<string, { uiIndex: number; locked: boolean }[]>();
  const hasAnyArtist = values.artists.some((row) => collapseSpaces(row.value).length > 0);

  values.artists.forEach((row, uiIndex) => {
    const cleaned = collapseSpaces(row.value);
    if (cleaned.length === 0) {
      fieldErrors[`topArtists.${uiIndex}`] ??= isUnreadArtistSlot(values.ocrDraft, row.ocrSlot)
        ? values.artists.length === 1 ||
          isUnreadGapRow(values.entryMethod, values.artists, uiIndex, true)
          ? UNREAD_GAP_ERROR
          : UNREAD_SLOT_ERROR
        : !hasAnyArtist && uiIndex === 0
          ? "Bu alan boş olamaz."
          : EMPTY_ROW_ERROR;
      return;
    }

    topArtists.push(cleaned);
    artistIndexMap.push(uiIndex);
    artistRows.push({ value: cleaned, ocrSlot: row.ocrSlot });

    const nameErr = validateNameValue(cleaned);
    if (nameErr) {
      fieldErrors[`topArtists.${uiIndex}`] ??= nameErr;
      return;
    }

    const norm = normalizeName(cleaned);
    const group = artistGroups.get(norm) ?? [];
    group.push({ uiIndex, locked: lockedArtistValue(values.ocrDraft, row.ocrSlot) !== null });
    artistGroups.set(norm, group);
  });

  // Tekrar hatası düzenlenebilir satıra düşer, kilitli (görselden okunan) satıra asla:
  // grupta kilitli satır varsa o kalır, diğerleri işaretlenir; yoksa ilk satır kalır.
  for (const members of artistGroups.values()) {
    if (members.length < 2) continue;
    const anchor = members.find((member) => member.locked) ?? members[0];
    for (const member of members) {
      if (member !== anchor) fieldErrors[`topArtists.${member.uiIndex}`] ??= "Bu sanatçı listede zaten var.";
    }
  }

  if (!hasAnyArtist) {
    fieldErrors.topArtists = "En az bir sanatçı gir.";
    fieldErrors["topArtists.0"] ??= "Bu alan boş olamaz.";
  } else if (values.artists.length > MAX_LIST_ITEMS) {
    fieldErrors.topArtists = `En fazla ${MAX_LIST_ITEMS} sanatçı girebilirsin.`;
  }

  // Top şarkılar (0–5, her şarkının hem adı hem sanatçısı zorunlu, tekrar yok).
  // Tamamen boş satır da hata: hata şarkı adı alanında gösterilir.
  const topTracks: { title: string; artist: string }[] = [];
  const trackIndexMap: number[] = [];
  const trackRows: CorrectionTrackRow[] = [];
  const trackGroups = new Map<string, { uiIndex: number; titleLocked: boolean; artistLocked: boolean }[]>();

  values.tracks.forEach((track, uiIndex) => {
    const title = collapseSpaces(track.title);
    const artist = collapseSpaces(track.artist);
    if (title.length === 0 && artist.length === 0) {
      fieldErrors[`topTracks.${uiIndex}.title`] ??= isUnreadTrackSlot(values.ocrDraft, track.ocrSlot)
        ? isUnreadGapRow(values.entryMethod, values.tracks, uiIndex, true)
          ? UNREAD_GAP_ERROR
          : UNREAD_SLOT_ERROR
        : EMPTY_ROW_ERROR;
      return;
    }

    topTracks.push({ title, artist });
    trackIndexMap.push(uiIndex);
    trackRows.push({ title, artist, ocrSlot: track.ocrSlot });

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
      const locks = lockedTrackFields(values.ocrDraft, track.ocrSlot);
      const group = trackGroups.get(key) ?? [];
      group.push({ uiIndex, titleLocked: locks.title !== null, artistLocked: locks.artist !== null });
      trackGroups.set(key, group);
    }
  });

  // Tekrar hatası düzenlenebilir alana düşer: en çok kilitli alanı olan satır kalır
  // (eşitlikte ilki), diğer satırlarda hata önce düzenlenebilir şarkı adına, o
  // kilitliyse düzenlenebilir sanatçıya yazılır.
  for (const members of trackGroups.values()) {
    if (members.length < 2) continue;
    const lockCount = (member: (typeof members)[number]) => Number(member.titleLocked) + Number(member.artistLocked);
    const anchor = members.reduce((best, member) => (lockCount(member) > lockCount(best) ? member : best));
    for (const member of members) {
      if (member === anchor) continue;
      const field = !member.titleLocked ? "title" : !member.artistLocked ? "artist" : "title";
      fieldErrors[`topTracks.${member.uiIndex}.${field}`] ??= "Bu şarkı listede zaten var.";
    }
  }

  if (values.tracks.length > MAX_LIST_ITEMS) {
    fieldErrors.topTracks = `En fazla ${MAX_LIST_ITEMS} şarkı girebilirsin.`;
  }

  if (Object.keys(fieldErrors).length > 0) {
    // Kilitli alana düşen hata (iki okunan değer çakışırsa) form düzeyine taşınır; kilit açılmaz.
    return { ok: false, error: withLockedFieldErrorsAsFormError(values, actionError("invalid_input", { fieldErrors }).error) };
  }

  const ocrCorrections = computeOcrCorrections(
    values.ocrDraft,
    {
      topArtists: artistRows,
      topTracks: trackRows,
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
      departmentId: values.departmentId,
      classYear: parsedClassYear,
      topArtists,
      topTracks,
      minutes: parsedMinutes,
      topGenre: finalTopGenre,
      kvkkConsent: true,
      entryMethod: values.entryMethod,
      ocrCorrections,
      firstName: personNames.firstName,
      lastName: personNames.lastName,
    },
    artistIndexMap,
    trackIndexMap,
  };
}

/**
 * Sunucudan dönen `fieldErrors` indekslerini (gönderilen dizi) arayüzdeki satır
 * indekslerine geri eşler. Boş satır gönderimi engellendiği için eşleme bugün
 * birebirdir; yine de dizi ile arayüz arasındaki tek sözleşme olarak tutulur.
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
