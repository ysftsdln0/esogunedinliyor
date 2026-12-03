"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { PersonalCardView } from "@/components/card/PersonalCardView";
import {
  OcrStep,
  type OcrProgressSummary,
  type OcrStepError,
  type SelectedImageItem,
  type SelectedImageStatus,
} from "@/components/upload/OcrStep";
import { PersonNameFields } from "@/components/upload/PersonNameFields";
import { SubmitSuccessHeader } from "@/components/upload/SubmitSuccessHeader";
import {
  ReviewStep,
  type EditableArtist,
  type EditableTrack,
} from "@/components/upload/ReviewStep";
import * as ui from "@/components/upload/ui";
import { SITE } from "@/config/site";
import { defaultDepartmentId } from "@/lib/departments";
import { readWrappedImageWithRetry } from "@/lib/wrapped-read/client";
import { hasAnyValue, mergeReadPages } from "@/lib/wrapped-read/merge";
import { isUnsupportedHeicFile, prepareImageForRead, readFileHeaderBytes } from "@/lib/wrapped-read/prepare-image";
import {
  EMPTY_READ_PAGE,
  type FieldConfidence,
  type OcrDraft,
  type ReadPage,
} from "@/lib/wrapped-read/types";
import type { CampusStats, PersonalStats } from "@/lib/types";
import {
  CLASS_YEARS,
  ERROR_MESSAGES,
  MAX_IMAGES,
  type ActionError,
  type ClassYear,
  type EntryMethod,
  type FacultyOption,
  type ImageReadErrorCode,
  type ImageReadResult,
  type SubmitErrorCode,
} from "@/lib/upload-contract";
import {
  canAddListRows,
  isUnreadArtistSlot,
  isUnreadGapRow,
  isUnreadTrackSlot,
  lockedArtistValue,
  lockedGenreValue,
  lockedMinutesValue,
  lockedTrackFields,
  remapServerFieldErrors,
  validatePersonNames,
  validateUploadForm,
  withLockedFieldErrorsAsFormError,
  type PersonNameErrors,
  type UploadFormValues,
} from "@/lib/upload-form";
import type { PersonNameField } from "@/lib/person-name";
import { submitWrapped } from "@/server/actions/upload";

type UploadFlowProps = {
  faculties: FacultyOption[];
  ownCardPath: string | null;
  /** Sunucuda görsel okuma yapılandırılmış mı? Değilse 2. adımda yalnızca elle giriş vardır. */
  imageReadEnabled: boolean;
};

type Step = 1 | 2 | 3 | 4;

const STEP_LABELS = [
  { step: 1 as const, label: "Seni tanıyalım" },
  { step: 2 as const, label: "Wrapped’ın" },
  { step: 3 as const, label: "Kontrol et" },
] as const;

const STEP_ANNOUNCEMENTS: Record<Step, string> = {
  1: "Adım 1 / 3: Seni tanıyalım",
  2: "Adım 2 / 3: Wrapped’ın",
  3: "Adım 3 / 3: Kontrol et",
  4: "Tamamlandı: Wrapped’ın eklendi",
};

/** Gönderim sonrası kutlama süresi; kart ardından görünür (atlanabilir). */
const CELEBRATION_MS = 1300;

/** Yeni ekran sayfanın en üstünden başlar (boyamadan önce, kaydırma animasyonu olmadan). */
function scrollPageToTop() {
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
}

const HEIC_ONLY_ERROR =
  "HEIC/HEIF biçimi desteklenmiyor. Ekran görüntüsünü JPEG, PNG veya WebP olarak kaydet ya da bilgileri elle gir.";
const NOTHING_READ_ERROR =
  "Seçilen görsellerde Spotify Wrapped kartı okunamadı. Daha net bir ekran görüntüsü dene ya da bilgileri elle gir.";

function buildMinimalCampus(faculties: FacultyOption[]): CampusStats {
  return {
    source: "live",
    year: SITE.year,
    generatedAt: new Date().toISOString(),
    participants: 0,
    totalMinutes: 0,
    avgMinutes: 0,
    topArtists: [],
    topTracks: [],
    genres: [],
    faculties: faculties.map((f) => ({
      id: f.id,
      name: f.name,
      shortName: f.shortName,
      participants: 0,
      avgMinutes: 0,
      topArtist: "",
    })),
    departments: [],
    nicheArtists: [],
  };
}

/** Aynı anda okunan en fazla görsel. */
const READ_CONCURRENCY = 3;
/** Tekrar denemenin anlamlı olduğu okuma hataları. */
const RETRYABLE_READ_ERRORS: ReadonlySet<string> = new Set<ImageReadErrorCode>([
  "rate_limited", "read_failed", "read_busy",
]);

function formatReadRetryWait(seconds: number): string {
  if (seconds >= 120) return `Yaklaşık ${Math.ceil(seconds / 60)} dakika sonra tekrar dene.`;
  return `${seconds} saniye sonra tekrar dene.`;
}

export function UploadFlow({
  faculties,
  ownCardPath,
  imageReadEnabled,
}: UploadFlowProps) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(1);
  const [stepAnnouncement, setStepAnnouncement] = useState("");

  // Step 1
  // İsteğe bağlı ad / soyad: yalnızca yönetici panelinde görünür.
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [facultyId, setFacultyId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [classYear, setClassYear] = useState<ClassYear | "">("");
  const [step1Errors, setStep1Errors] = useState<{
    facultyId?: string;
    departmentId?: string;
  }>({});
  const [step1NameErrors, setStep1NameErrors] = useState<PersonNameErrors>({});

  // Step 2 (görselden okuma)
  const [images, setImages] = useState<SelectedImageItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgressSummary | null>(null);
  const [ocrCancelled, setOcrCancelled] = useState(false);
  const [ocrError, setOcrError] = useState<OcrStepError | null>(null);

  // Step 3 (Review)
  const [entryMethod, setEntryMethod] = useState<EntryMethod>("manual");
  const [ocrDraft, setOcrDraft] = useState<OcrDraft | null>(null);
  // Doğrulamadan geçemeyen kilitli OCR alanları kalıcı olarak açılır (yeni okumada sıfırlanır).
  const [unreadableNotices, setUnreadableNotices] = useState<string[]>([]);
  const [kvkkConsent, setKvkkConsent] = useState(false);
  const [artists, setArtists] = useState<EditableArtist[]>([
    { id: "artist-init", value: "", confidence: null, ocrSlot: null, unread: false },
  ]);
  const [missingArtistsFromOcr, setMissingArtistsFromOcr] = useState(false);
  const [tracks, setTracks] = useState<EditableTrack[]>([]);
  const [minutesInput, setMinutesInput] = useState("");
  const [minutesConfidence, setMinutesConfidence] =
    useState<FieldConfidence | null>(null);
  const [missingMinutesFromOcr, setMissingMinutesFromOcr] = useState(false);
  const [topGenre, setTopGenre] = useState("");
  const [topGenreConfidence, setTopGenreConfidence] =
    useState<FieldConfidence | null>(null);
  const [botCheckPayload, setBotCheckPayload] = useState("");
  const [botCheckResetKey, setBotCheckResetKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] =
    useState<ActionError<SubmitErrorCode> | null>(null);
  const [errorFocusKey, setErrorFocusKey] = useState(0);

  // Step 4 (Success)
  const [submitted, setSubmitted] = useState<{
    cardPath: string;
    personal: PersonalStats;
  } | null>(null);
  const [redirectingTo, setRedirectingTo] = useState<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceOnPickRef = useRef(false);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const celebrationSkipRef = useRef<HTMLButtonElement>(null);
  const prevStepRef = useRef<Step>(1);
  const idCounterRef = useRef(0);
  const imagesRef = useRef<SelectedImageItem[]>([]);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const ocrRunIdRef = useRef(0);
  /**
   * Başarıyla okunan görsellerin sayfası (görsel kimliğine göre). Yeniden okuma (görsel
   * ekleme, 3. adımdan dönüş, hata sonrası "Tekrar dene") yalnızca önbellekte olmayan
   * görselleri sunucuya gönderir; böylece aynı görsel için ikinci kez ücretli Gemini
   * çağrısı yapılmaz. Başarısız görsel önbelleğe girmez.
   */
  const readCacheRef = useRef(new Map<string, ReadPage>());

  // Görselden okunan alanlar kilitli; aşağıdaki işleyiciler onları değiştirmez.
  const lockDraft = entryMethod === "ocr" ? ocrDraft : null;

  const departmentOptions = useMemo(
    () => faculties.find((f) => f.id === facultyId)?.departments ?? [],
    [faculties, facultyId],
  );

  /** Fakülte değişince bölüm sıfırlanır (tek bölümlü fakültede o bölüm seçilir). */
  function changeFaculty(value: string) {
    setFacultyId(value);
    const departments = faculties.find((f) => f.id === value)?.departments ?? [];
    setDepartmentId(defaultDepartmentId(departments));
  }

  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  // Adım değişince sayfa başa döner: uzun formun altındaki düğmeye basan öğrenci
  // yeni adımı (ve başarı ekranını) ortasından değil başlığından görür.
  useLayoutEffect(() => {
    if (prevStepRef.current === step) return;
    prevStepRef.current = step;
    scrollPageToTop();
    stepHeadingRef.current?.focus({ preventScroll: true });
  }, [step]);

  useLayoutEffect(() => {
    if (redirectingTo) scrollPageToTop();
  }, [redirectingTo]);

  /**
   * Kutlamayı bitirir. "Kartımı hemen göster" düğmesi kutlamayla birlikte kalkar;
   * odak o düğmedeyse `<body>`'ye düşmesin diye başlığa taşınır.
   */
  const endCelebration = useCallback(() => {
    const skipButton = celebrationSkipRef.current;
    if (skipButton !== null && document.activeElement === skipButton) {
      stepHeadingRef.current?.focus({ preventScroll: true });
    }
    setCelebrating(false);
  }, []);

  useEffect(() => {
    if (!celebrating) return;
    const timer = window.setTimeout(endCelebration, CELEBRATION_MS);
    return () => window.clearTimeout(timer);
  }, [celebrating, endCelebration]);

  useEffect(
    () => () => {
      ocrAbortRef.current?.abort();
      ocrAbortRef.current = null;
      for (const item of imagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    },
    [],
  );

  function goToStep(nextStep: Step) {
    setStep(nextStep);
    setStepAnnouncement(STEP_ANNOUNCEMENTS[nextStep]);
  }

  const nextId = (prefix = "item") => {
    idCounterRef.current += 1;
    return `${prefix}-${idCounterRef.current}`;
  };

  const handleBotCheckPayload = useCallback((payload: string) => {
    setBotCheckPayload(payload);
  }, []);

  function clearFieldError(keys: string[]) {
    setSubmitError((prev) => {
      if (!prev || prev.code !== "invalid_input" || !prev.fieldErrors) {
        return prev;
      }
      const nextErrors = { ...prev.fieldErrors };
      let changed = false;
      for (const key of keys) {
        if (key in nextErrors) {
          delete nextErrors[key];
          changed = true;
        }
      }
      if (!changed) return prev;
      if (Object.keys(nextErrors).length === 0) return null;
      return { ...prev, fieldErrors: nextErrors };
    });
  }

  function handleStep1Next(event: FormEvent) {
    event.preventDefault();
    const errors: { facultyId?: string; departmentId?: string } = {};
    if (!facultyId) {
      errors.facultyId = "Devam etmek için fakülteni seç.";
    } else if (!departmentOptions.some((d) => d.id === departmentId)) {
      errors.departmentId = "Devam etmek için bölümünü seç.";
    }
    setStep1Errors(errors);
    const nameErrors = validatePersonNames({ firstName, lastName }).errors;
    setStep1NameErrors(nameErrors);
    if (errors.facultyId || errors.departmentId) return;
    const invalidName = (["firstName", "lastName"] as const).find((field) => nameErrors[field]);
    if (invalidName) {
      document.getElementById(`step1-${invalidName}`)?.focus();
      return;
    }
    goToStep(2);
  }

  /** Ad / soyad değişince o alanın 1. adım ve gönderim hatası temizlenir. */
  function changePersonName(field: PersonNameField, value: string) {
    if (field === "firstName") setFirstName(value);
    else setLastName(value);
    setStep1NameErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    clearFieldError([field]);
  }

  function abortOngoingOcr() {
    if (ocrAbortRef.current) {
      ocrAbortRef.current.abort();
      ocrAbortRef.current = null;
    }
  }

  /**
   * Seçilen görselleri sunucuda okutur: her görsel tarayıcıda küçültülüp JPEG'e
   * çevrilir (EXIF atılır), en fazla `READ_CONCURRENCY` görsel aynı anda okunur.
   * Önbellekte sayfası olan görsel yeniden gönderilmez. Geçici hatalar
   * (`read_busy`, `rate_limited`, `read_failed`) görsel başına kendiliğinden yeniden
   * denenir. Tek görselin geçersiz olması yalnız o görseli "okunamadı" yapar; denemeler
   * bittikten sonraki okuma hizmeti, sınır ya da istek kapısı hatası tüm okumayı durdurur.
   */
  async function executeImageRead(targetImages: SelectedImageItem[]) {
    if (targetImages.length === 0) return;

    abortOngoingOcr();
    const runId = ocrRunIdRef.current + 1;
    ocrRunIdRef.current = runId;
    const controller = new AbortController();
    ocrAbortRef.current = controller;
    const isCurrent = () => !controller.signal.aborted && ocrRunIdRef.current === runId;
    const setStatus = (id: string, status: SelectedImageStatus) =>
      setImages((prev) => prev.map((item) => (item.id === id ? { ...item, status } : item)));

    setOcrRunning(true);
    setOcrCancelled(false);
    setOcrError(null);
    setOcrProgress({ finished: 0, total: targetImages.length });
    setImages((prev) => prev.map((item) => ({ ...item, status: "pending" })));

    try {
      const heicIds = new Set<string>();
      const heicNotices: string[] = [];
      const readableEntries: { item: SelectedImageItem; displayIndex: number }[] = [];

      for (let i = 0; i < targetImages.length; i += 1) {
        const item = targetImages[i];
        const headerBytes = await readFileHeaderBytes(item.file);
        if (!isCurrent()) return;
        if (isUnsupportedHeicFile(item.file, headerBytes)) {
          heicIds.add(item.id);
          heicNotices.push(`#${i + 1} (${item.file.name}) — HEIC biçimi desteklenmez`);
        } else {
          readableEntries.push({ item, displayIndex: i + 1 });
        }
      }

      if (heicIds.size > 0) {
        setImages((prev) =>
          prev.map((item) => (heicIds.has(item.id) ? { ...item, status: "heic" } : item)),
        );
      }

      if (readableEntries.length === 0) {
        setOcrError({ code: "heic_only", message: HEIC_ONLY_ERROR, retryable: false });
        return;
      }

      setOcrProgress({ finished: 0, total: readableEntries.length });

      const cache = readCacheRef.current;
      const pages: ReadPage[] = readableEntries.map(({ item }) => cache.get(item.id) ?? EMPTY_READ_PAGE);
      const pending = readableEntries.flatMap((entry, index) => (cache.has(entry.item.id) ? [] : [index]));
      const invalidIndices = new Set<number>();
      let fatal: ActionError<ImageReadErrorCode> | null = null;
      let finished = readableEntries.length - pending.length;
      let nextPending = 0;

      // Önbellekteki görseller beklemeden biter.
      if (finished > 0) {
        const statusById = new Map<string, SelectedImageStatus>();
        readableEntries.forEach(({ item }, index) => {
          if (!cache.has(item.id)) return;
          statusById.set(item.id, pages[index].isWrapped && hasAnyValue(pages[index]) ? "done" : "unreadable");
        });
        setImages((prev) =>
          prev.map((item) => {
            const status = statusById.get(item.id);
            return status ? { ...item, status } : item;
          }),
        );
        setOcrProgress({ finished, total: readableEntries.length });
      }

      const finishOne = () => {
        finished += 1;
        if (isCurrent()) setOcrProgress({ finished, total: readableEntries.length });
      };

      const worker = async () => {
        while (fatal === null && nextPending < pending.length) {
          const index = pending[nextPending];
          nextPending += 1;
          const entry = readableEntries[index];
          if (!isCurrent()) return;
          setStatus(entry.item.id, "reading");

          let prepared: Blob;
          try {
            prepared = await prepareImageForRead(entry.item.file);
          } catch {
            // Tarayıcı görseli çözemedi ya da sınıra sığdıramadı: yalnız bu görsel okunamadı.
            if (!isCurrent()) return;
            invalidIndices.add(index);
            setStatus(entry.item.id, "unreadable");
            finishOne();
            continue;
          }
          if (!isCurrent() || fatal !== null) return;

          let result: ImageReadResult;
          try {
            result = await readWrappedImageWithRetry(prepared, controller.signal);
          } catch {
            // Yalnızca iptal fırlatır (öğrenci iptal etti ya da başka görselin hatası durdurdu).
            return;
          }
          if (!isCurrent()) return;

          if (result.ok) {
            pages[index] = result.data.page;
            cache.set(entry.item.id, result.data.page);
            const readable = result.data.page.isWrapped && hasAnyValue(result.data.page);
            setStatus(entry.item.id, readable ? "done" : "unreadable");
          } else if (result.error.code === "invalid_image") {
            invalidIndices.add(index);
            setStatus(entry.item.id, "unreadable");
          } else {
            fatal ??= result.error;
            // Uçuştaki diğer okumalar da durur; sonuçları kullanılmaz.
            controller.abort();
            return;
          }
          finishOne();
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(READ_CONCURRENCY, pending.length) }, () => worker()),
      );
      if (ocrRunIdRef.current !== runId) return;

      if (fatal !== null) {
        const error: ActionError<ImageReadErrorCode> = fatal;
        setImages((prev) =>
          prev.map((item) => (item.status === "reading" ? { ...item, status: "pending" } : item)),
        );
        setOcrError({
          code: error.code,
          message:
            error.code === "rate_limited" && error.retryAfterSeconds !== undefined
              ? `${error.message} ${formatReadRetryWait(error.retryAfterSeconds)}`
              : error.message,
          retryable: RETRYABLE_READ_ERRORS.has(error.code),
        });
        return;
      }
      if (controller.signal.aborted) return;

      const draft = mergeReadPages(pages);

      const unreadableList: string[] = [...heicNotices];
      readableEntries.forEach((entry, index) => {
        if (invalidIndices.has(index)) {
          unreadableList.push(`#${entry.displayIndex} (${entry.item.file.name}) — görsel okunamadı`);
        } else if (draft.unreadableImages.includes(index)) {
          unreadableList.push(`#${entry.displayIndex} (${entry.item.file.name}) — Wrapped kartı algılanamadı`);
        }
      });

      if (draft.recognizedCards.length === 0) {
        setOcrError({ code: "nothing_read", message: NOTHING_READ_ERROR, retryable: true });
        return;
      }

      // Adım 3 alanlarını taslakla doldur
      setEntryMethod("ocr");
      setOcrDraft(draft);
      setUnreadableNotices(unreadableList);
      setArtists(
        draft.topArtists.length > 0
          ? draft.topArtists.map((artist, slot) => ({
              id: nextId("artist"),
              value: artist.value,
              confidence: artist.confidence,
              ocrSlot: slot,
              unread: isUnreadArtistSlot(draft, slot),
            }))
          : [
              {
                id: nextId("artist"),
                value: "",
                confidence: null,
                ocrSlot: null,
                unread: false,
              },
            ],
      );
      setMissingArtistsFromOcr(draft.topArtists.length === 0);
      setTracks(
        draft.topTracks.map((track, slot) => {
          const unread = isUnreadTrackSlot(draft, slot);
          return {
            id: nextId("track"),
            title: track.title,
            artist: track.artist ?? "",
            confidence: track.confidence,
            // Okunamayan sıranın boş yuvası kendi rozetini taşır; "Sanatçı eksik" ayrıca gösterilmez.
            missingArtist: track.artist === null && !unread,
            ocrSlot: slot,
            unread,
          };
        }),
      );
      setMinutesInput(draft.minutes !== null ? String(draft.minutes.value) : "");
      setMinutesConfidence(draft.minutes?.confidence ?? null);
      setMissingMinutesFromOcr(draft.minutes === null);
      setTopGenre(draft.topGenre?.value ?? "");
      setTopGenreConfidence(draft.topGenre?.confidence ?? null);
      setSubmitError(null);
      setBotCheckPayload("");
      setBotCheckResetKey((k) => k + 1);
      goToStep(3);
    } catch {
      if (ocrRunIdRef.current !== runId || controller.signal.aborted) return;
      setOcrError({ code: "read_failed", message: ERROR_MESSAGES.read_failed, retryable: true });
    } finally {
      if (ocrRunIdRef.current === runId) {
        ocrAbortRef.current = null;
        setOcrRunning(false);
        setOcrProgress(null);
      }
    }
  }

  function addSelectedFiles(fileList: FileList | File[], replaceExisting: boolean) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0 || ocrRunning) return;

    setSelectionNotice(null);
    setOcrError(null);
    setOcrCancelled(false);

    let base: SelectedImageItem[];
    if (replaceExisting) {
      for (const old of imagesRef.current) {
        URL.revokeObjectURL(old.previewUrl);
      }
      readCacheRef.current.clear();
      base = [];
    } else {
      base = [...imagesRef.current];
    }

    const availableSlots = MAX_IMAGES - base.length;
    if (availableSlots <= 0) {
      setSelectionNotice(`En fazla ${MAX_IMAGES} ekran görüntüsü seçebilirsin.`);
      return;
    }

    const acceptedFiles = incoming.slice(0, availableSlots);
    if (incoming.length > availableSlots) {
      setSelectionNotice(
        `En fazla ${MAX_IMAGES} ekran görüntüsü seçebilirsin; ilk ${MAX_IMAGES} görsel alındı.`,
      );
    }

    const added: SelectedImageItem[] = acceptedFiles.map((file) => ({
      id: nextId("img"),
      file,
      previewUrl: URL.createObjectURL(file),
      status: "pending",
    }));

    const combined = [...base, ...added];
    setImages(combined);
    imagesRef.current = combined;
    void executeImageRead(combined);
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    const replace = replaceOnPickRef.current;
    replaceOnPickRef.current = false;
    if (files && files.length > 0) {
      addSelectedFiles(files, replace);
    }
    event.target.value = "";
  }

  function handleDropFiles(event: DragEvent<HTMLDivElement>) {
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      addSelectedFiles(event.dataTransfer.files, false);
    }
  }

  function handleRemoveImage(id: string) {
    if (ocrRunning) return;
    setOcrError(null);
    setOcrCancelled(false);
    setSelectionNotice(null);
    readCacheRef.current.delete(id);
    setImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  function handleClearImages() {
    if (ocrRunning) return;
    for (const item of imagesRef.current) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setImages([]);
    imagesRef.current = [];
    readCacheRef.current.clear();
    setOcrError(null);
    setOcrCancelled(false);
    setSelectionNotice(null);
  }

  function handleCancelOcr() {
    abortOngoingOcr();
    setOcrCancelled(true);
    setOcrRunning(false);
    setOcrProgress(null);
  }

  /** Elle giriş: tüm alanlar boş başlar, öğrenci Wrapped bilgilerini kendisi yazar. */
  function startManualEntry() {
    abortOngoingOcr();
    setOcrRunning(false);
    setOcrProgress(null);
    setEntryMethod("manual");
    setOcrDraft(null);
    setUnreadableNotices([]);
    setArtists([
      { id: nextId("artist"), value: "", confidence: null, ocrSlot: null, unread: false },
    ]);
    setMissingArtistsFromOcr(false);
    setTracks([]);
    setMinutesInput("");
    setMinutesConfidence(null);
    setMissingMinutesFromOcr(false);
    setTopGenre("");
    setTopGenreConfidence(null);
    setSubmitError(null);
    setBotCheckPayload("");
    setBotCheckResetKey((k) => k + 1);
    goToStep(3);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!kvkkConsent || submitting) return;

    const formValues: UploadFormValues = {
      firstName,
      lastName,
      facultyId,
      departmentId,
      classYear,
      artists: artists.map((a) => ({ value: a.value, ocrSlot: a.ocrSlot })),
      tracks: tracks.map((t) => ({
        title: t.title,
        artist: t.artist,
        ocrSlot: t.ocrSlot,
      })),
      minutesInput,
      topGenre,
      kvkkConsent,
      botCheckPayload,
      entryMethod,
      ocrDraft,
    };

    const validation = validateUploadForm(formValues, faculties);

    if (!validation.ok) {
      setSubmitError(validation.error);
      setErrorFocusKey((k) => k + 1);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setBotCheckPayload("");

    try {
      const result = await submitWrapped(validation.payload);

      if (!result.ok) {
        // Görselden okunan değer hiçbir koşulda açılmaz: kilitli alana düşen sunucu
        // hatası form düzeyi mesaja çevrilir (görselleri değiştir ya da elle gir).
        const remappedError: ActionError<SubmitErrorCode> = withLockedFieldErrorsAsFormError(formValues, {
          ...result.error,
          fieldErrors: remapServerFieldErrors(
            result.error.fieldErrors,
            validation.artistIndexMap,
            validation.trackIndexMap,
          ),
        });
        setSubmitError(remappedError);
        if (remappedError.fieldErrors) setErrorFocusKey((k) => k + 1);
        setBotCheckResetKey((k) => k + 1);
        return;
      }

      const { cardPath, personal } = result.data;
      if (personal === null) {
        // Gönderim kaydedildi ama kart burada hesaplanamadı; kart sayfası kendisi hesaplar.
        setRedirectingTo(cardPath);
        router.push(cardPath);
        return;
      }
      setSubmitted({ cardPath, personal });
      setCelebrating(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      goToStep(4);
    } catch {
      setSubmitError({
        code: "submit_failed",
        message: "Gönderim sırasında bağlantı koptu. Tekrar dene.",
      });
      setBotCheckResetKey((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  }

  const body = redirectingTo ? (
    <div
      role="status"
      aria-live="polite"
      className={`${ui.panel} space-y-3!`}
    >
      <p className={ui.eyebrow}>
        Tamamlandı
      </p>
      <p className="text-base font-semibold text-cream">
        Wrapped’ın kaydedildi. Kişisel kartına yönlendiriliyorsun…
      </p>
      <Link
        href={redirectingTo}
        className={ui.smallPrimaryButton}
      >
        Kartını gör →
      </Link>
    </div>
  ) : step === 4 && submitted ? (
    <div className="space-y-6">
      <SubmitSuccessHeader
        headingRef={stepHeadingRef}
        celebrating={celebrating}
        skipButtonRef={celebrationSkipRef}
        onSkip={endCelebration}
      />

      {!celebrating && (
        <div data-testid="submitted-card" className="animate-hero-rise">
          <PersonalCardView
            personal={submitted.personal}
            campus={buildMinimalCampus(faculties)}
            cardPath={submitted.cardPath}
            showOpenCardPageLink
          />
        </div>
      )}
    </div>
  ) : (
    <div className="space-y-6">
      {ownCardPath && (
        <div
          role="status"
          className={`${ui.noticeTone.info} flex flex-col gap-3 px-5! py-4! sm:flex-row sm:items-center sm:justify-between`}
        >
          <div>
            <p className="text-sm font-semibold text-cream">
              Bu cihazdan zaten gönderim yaptın.
            </p>
            <p className="mt-0.5 text-xs text-cream/80">
              Kişisel kartına istediğin zaman dönebilirsin.
            </p>
          </div>
          <Link
            href={ownCardPath}
            className={`${ui.smallAccentButton} shrink-0`}
          >
            Kartını gör
          </Link>
        </div>
      )}

      {/* Adım göstergesi */}
      <nav aria-label="Yükleme adımları">
        <ol className="grid grid-cols-3 gap-2 sm:gap-3">
          {STEP_LABELS.map((item) => {
            const active = step === item.step;
            const done = step > item.step;
            return (
              <li
                key={item.step}
                aria-current={active ? "step" : undefined}
                className={`flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-2 text-center text-[11px] font-semibold leading-tight transition-colors sm:flex-row sm:justify-start sm:gap-2 sm:px-3 sm:py-2.5 sm:text-left sm:text-sm sm:leading-snug ${
                  active
                    ? "bg-salmon text-night"
                    : done
                      ? "bg-night-deep/90 text-lilac ring-1 ring-lilac/55 backdrop-blur-md"
                      : "bg-night-deep/90 text-cream/80 ring-1 ring-cream/20 backdrop-blur-md"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums ${
                    active
                      ? "bg-night text-salmon"
                      : done
                        ? "bg-lilac text-night"
                        : "ring-1 ring-cream/40 text-cream/80"
                  }`}
                >
                  {done ? "✓" : item.step}
                </span>
                <span data-testid="step-label" className="min-w-0 max-w-full">
                  {item.label}
                </span>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* ADIM 1: Fakülte ve sınıf */}
      {step === 1 && (
        <form
          onSubmit={handleStep1Next}
          noValidate
          className={ui.panel}
        >
          <div>
            <p className={ui.eyebrow}>
              Adım 1 / 3
            </p>
            <h1
              ref={stepHeadingRef}
              tabIndex={-1}
              className={ui.stepHeading}
            >
              Seni tanıyalım
            </h1>
            <p className={ui.lead}>
              E-posta veya hesap yok. Fakülte ve bölüm kapışması için yalnızca
              fakülteni, bölümünü ve istersen sınıfını soruyoruz. Adını yazmak
              da isteğe bağlı.
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="faculty-select"
              className={ui.label}
            >
              Fakülten <span className={ui.requiredMark}>*</span>
            </label>
            {faculties.length > 0 ? (
              <select
                id="faculty-select"
                name="facultyId"
                required
                value={facultyId}
                aria-invalid={Boolean(step1Errors.facultyId) || undefined}
                aria-describedby={
                  step1Errors.facultyId ? "faculty-select-error" : undefined
                }
                onChange={(event) => {
                  changeFaculty(event.target.value);
                  setStep1Errors({});
                }}
                className={ui.field(
                  step1Errors.facultyId ? "error" : "default",
                  "h-12",
                )}
              >
                <option value="">Fakülte seç…</option>
                {faculties.map((faculty) => (
                  <option key={faculty.id} value={faculty.id}>
                    {faculty.name}
                  </option>
                ))}
              </select>
            ) : (
              <p
                role="alert"
                className={`${ui.noticeTone.danger} text-sm font-medium`}
              >
                Fakülte listesi yüklenemedi. Sayfayı yenileyip tekrar dene.
              </p>
            )}
            {step1Errors.facultyId && (
              <p
                id="faculty-select-error"
                role="alert"
                className={ui.errorText}
              >
                {step1Errors.facultyId}
              </p>
            )}
          </div>

          {faculties.length > 0 && (
            <div className="space-y-2">
              <label htmlFor="department-select" className={ui.label}>
                Bölümün <span className={ui.requiredMark}>*</span>
              </label>
              <select
                id="department-select"
                name="departmentId"
                required
                disabled={!facultyId}
                value={departmentId}
                aria-invalid={Boolean(step1Errors.departmentId) || undefined}
                aria-describedby={
                  step1Errors.departmentId
                    ? "department-select-error"
                    : "department-select-hint"
                }
                onChange={(event) => {
                  setDepartmentId(event.target.value);
                  setStep1Errors({});
                }}
                className={ui.field(
                  step1Errors.departmentId ? "error" : "default",
                  "h-12",
                )}
              >
                <option value="">
                  {facultyId ? "Bölüm seç…" : "Önce fakülte seç…"}
                </option>
                {departmentOptions.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
              {step1Errors.departmentId ? (
                <p
                  id="department-select-error"
                  role="alert"
                  className={ui.errorText}
                >
                  {step1Errors.departmentId}
                </p>
              ) : (
                <p id="department-select-hint" className={ui.hint}>
                  Bölümün listede yoksa “Diğer bölüm”ü seç.
                </p>
              )}
            </div>
          )}

          <fieldset className="space-y-2.5">
            <legend className={ui.label}>
              Sınıfın{" "}
              <span className={ui.optional}>(isteğe bağlı)</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={classYear === ""}
                onClick={() => setClassYear("")}
                className={ui.chip(classYear === "")}
              >
                Belirtmek istemiyorum
              </button>
              {CLASS_YEARS.map((item) => {
                const selected = classYear === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setClassYear(item.value)}
                    className={ui.chip(selected)}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <PersonNameFields
            idPrefix="step1"
            firstName={firstName}
            lastName={lastName}
            errors={step1NameErrors}
            announceErrors
            onChange={changePersonName}
          />

          <div className={`flex items-center justify-end ${ui.divider}`}>
            <button
              type="submit"
              disabled={faculties.length === 0}
              className={ui.primaryButton}
            >
              Devam et
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </form>
      )}

      {/* ADIM 2: Görsel seç (sunucuda okunur) ya da elle giriş */}
      {step === 2 && (
        <OcrStep
          headingRef={stepHeadingRef}
          imageReadEnabled={imageReadEnabled}
          fileInputRef={fileInputRef}
          images={images}
          dragActive={dragActive}
          ocrRunning={ocrRunning}
          ocrProgress={ocrProgress}
          ocrCancelled={ocrCancelled}
          ocrError={ocrError}
          selectionNotice={selectionNotice}
          onDragActiveChange={setDragActive}
          onFileInputChange={handleFileInputChange}
          onDropFiles={handleDropFiles}
          onPickAppend={() => {
            replaceOnPickRef.current = false;
            fileInputRef.current?.click();
          }}
          onPickReplace={() => {
            replaceOnPickRef.current = true;
            fileInputRef.current?.click();
          }}
          onRemoveImage={handleRemoveImage}
          onClearImages={handleClearImages}
          onRunOcr={() => void executeImageRead(imagesRef.current)}
          onCancelOcr={handleCancelOcr}
          onStartManual={startManualEntry}
          onBack={() => {
            abortOngoingOcr();
            setOcrRunning(false);
            setOcrProgress(null);
            goToStep(1);
          }}
        />
      )}

      {/* ADIM 3: Okunan veriyi kontrol et ve düzenle */}
      {step === 3 && (
        <ReviewStep
          headingRef={stepHeadingRef}
          faculties={faculties}
          entryMethod={entryMethod}
          ocrDraft={ocrDraft}
          ocrYear={ocrDraft?.year ?? null}
          unreadableNotices={unreadableNotices}
          firstName={firstName}
          lastName={lastName}
          facultyId={facultyId}
          departmentId={departmentId}
          classYear={classYear}
          minutesInput={minutesInput}
          minutesConfidence={minutesConfidence}
          missingMinutesFromOcr={missingMinutesFromOcr}
          topGenre={topGenre}
          topGenreConfidence={topGenreConfidence}
          artists={artists}
          missingArtistsFromOcr={missingArtistsFromOcr}
          tracks={tracks}
          kvkkConsent={kvkkConsent}
          botCheckPayload={botCheckPayload}
          botCheckResetKey={botCheckResetKey}
          submitting={submitting}
          submitError={submitError}
          errorFocusKey={errorFocusKey}
          onFacultyChange={(value) => {
            changeFaculty(value);
            clearFieldError(["facultyId", "departmentId"]);
          }}
          onDepartmentChange={(value) => {
            setDepartmentId(value);
            clearFieldError(["departmentId"]);
          }}
          onClassYearChange={(value) => {
            setClassYear(value);
            clearFieldError(["classYear"]);
          }}
          onPersonNameChange={changePersonName}
          onMinutesChange={(value) => {
            if (lockedMinutesValue(lockDraft) !== null) return;
            setMinutesInput(value);
            setMinutesConfidence("high");
            clearFieldError(["minutes"]);
          }}
          onTopGenreChange={(value) => {
            if (lockedGenreValue(lockDraft) !== null) return;
            setTopGenre(value);
            setTopGenreConfidence("high");
            clearFieldError(["topGenre"]);
          }}
          onArtistChange={(id, value) => {
            const idx = artists.findIndex((item) => item.id === id);
            if (idx < 0 || lockedArtistValue(lockDraft, artists[idx].ocrSlot) !== null) {
              return;
            }
            setArtists((prev) =>
              prev.map((item) =>
                item.id === id
                  ? { ...item, value, confidence: "high" }
                  : item,
              ),
            );
            clearFieldError(["topArtists", ...(idx >= 0 ? [`topArtists.${idx}`] : [])]);
          }}
          onArtistAdd={() => {
            if (!canAddListRows(artists)) return;
            setArtists((prev) => [
              ...prev,
              {
                id: nextId("artist"),
                value: "",
                confidence: null,
                ocrSlot: null,
                unread: false,
              },
            ]);
          }}
          onArtistRemove={(id) => {
            const idx = artists.findIndex((item) => item.id === id);
            if (idx < 0) return;
            const row = artists[idx];
            if (
              lockedArtistValue(lockDraft, row.ocrSlot) !== null ||
              isUnreadGapRow(entryMethod, artists, idx, row.unread)
            ) {
              return;
            }
            setArtists((prev) => prev.filter((item) => item.id !== id));
            setSubmitError((prev) =>
              prev?.code === "invalid_input" ? null : prev,
            );
          }}
          onTrackTitleChange={(id, value) => {
            const idx = tracks.findIndex((item) => item.id === id);
            if (idx < 0 || lockedTrackFields(lockDraft, tracks[idx].ocrSlot).title !== null) {
              return;
            }
            setTracks((prev) =>
              prev.map((item) =>
                item.id === id
                  ? { ...item, title: value, confidence: "high" }
                  : item,
              ),
            );
            clearFieldError([
              "topTracks",
              ...(idx >= 0 ? [`topTracks.${idx}.title`] : []),
            ]);
          }}
          onTrackArtistChange={(id, value) => {
            const idx = tracks.findIndex((item) => item.id === id);
            if (idx < 0 || lockedTrackFields(lockDraft, tracks[idx].ocrSlot).artist !== null) {
              return;
            }
            setTracks((prev) =>
              prev.map((item) =>
                item.id === id
                  ? {
                      ...item,
                      artist: value,
                      confidence: "high",
                      missingArtist: false,
                    }
                  : item,
              ),
            );
            clearFieldError([
              "topTracks",
              ...(idx >= 0 ? [`topTracks.${idx}.artist`] : []),
            ]);
          }}
          onTrackAdd={() => {
            if (!canAddListRows(tracks)) return;
            setTracks((prev) => [
              ...prev,
              {
                id: nextId("track"),
                title: "",
                artist: "",
                confidence: null,
                missingArtist: false,
                ocrSlot: null,
                unread: false,
              },
            ]);
          }}
          onTrackRemove={(id) => {
            const idx = tracks.findIndex((item) => item.id === id);
            if (idx < 0) return;
            const row = tracks[idx];
            const locks = lockedTrackFields(lockDraft, row.ocrSlot);
            if (
              (locks.title !== null && locks.artist !== null) ||
              isUnreadGapRow(entryMethod, tracks, idx, row.unread)
            ) {
              return;
            }
            setTracks((prev) => prev.filter((item) => item.id !== id));
            setSubmitError((prev) =>
              prev?.code === "invalid_input" ? null : prev,
            );
          }}
          onKvkkChange={(checked) => {
            setKvkkConsent(checked);
            if (submitError?.code === "consent_required") {
              setSubmitError(null);
            }
          }}
          onBotCheckPayload={handleBotCheckPayload}
          onBack={() => goToStep(2)}
          onSubmit={handleSubmit}
        />
      )}
    </div>
  );

  return (
    <>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {stepAnnouncement}
      </p>
      {body}
    </>
  );
}
