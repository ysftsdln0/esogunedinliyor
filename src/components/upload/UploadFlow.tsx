"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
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
} from "@/components/upload/OcrStep";
import {
  ReviewStep,
  type EditableArtist,
  type EditableTrack,
} from "@/components/upload/ReviewStep";
import { SITE } from "@/config/site";
import type { FieldConfidence, OcrDraft } from "@/lib/ocr/types";
import type { CampusStats, PersonalStats } from "@/lib/types";
import {
  CLASS_YEARS,
  MAX_IMAGES,
  MAX_LIST_ITEMS,
  type ActionError,
  type ClassYear,
  type EntryMethod,
  type FacultyOption,
  type SubmitErrorCode,
} from "@/lib/upload-contract";
import {
  isUnreadArtistSlot,
  isUnreadTrackSlot,
  moveItem,
  remapServerFieldErrors,
  validateUploadForm,
} from "@/lib/upload-form";
import { submitWrapped } from "@/server/actions/upload";

type UploadFlowProps = {
  faculties: FacultyOption[];
  ownCardPath: string | null;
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

const HEIC_ONLY_ERROR =
  "HEIC/HEIF biçimi tarayıcıda okunamıyor. Ekran görüntüsünü JPEG, PNG veya WebP olarak kaydet ya da bilgileri elle gir.";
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
    nicheArtists: [],
  };
}

async function readFileHeaderBytes(file: File): Promise<Uint8Array | undefined> {
  try {
    const buffer = await file.slice(0, 12).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return undefined;
  }
}

export function UploadFlow({
  faculties,
  ownCardPath,
}: UploadFlowProps) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(1);
  const [stepAnnouncement, setStepAnnouncement] = useState("");

  // Step 1
  const [facultyId, setFacultyId] = useState("");
  const [classYear, setClassYear] = useState<ClassYear | "">("");
  const [step1Error, setStep1Error] = useState<string | null>(null);

  // Step 2 (OCR)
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

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceOnPickRef = useRef(false);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const prevStepRef = useRef<Step>(1);
  const idCounterRef = useRef(0);
  const imagesRef = useRef<SelectedImageItem[]>([]);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const ocrRunIdRef = useRef(0);

  const validFacultyIds = useMemo(
    () => new Set(faculties.map((f) => f.id)),
    [faculties],
  );

  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  useEffect(() => {
    if (prevStepRef.current === step) return;
    prevStepRef.current = step;
    stepHeadingRef.current?.focus({ preventScroll: true });
  }, [step]);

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
    if (!facultyId) {
      setStep1Error("Devam etmek için fakülteni seç.");
      return;
    }
    setStep1Error(null);
    goToStep(2);
  }

  function abortOngoingOcr() {
    if (ocrAbortRef.current) {
      ocrAbortRef.current.abort();
      ocrAbortRef.current = null;
    }
  }

  async function executeBrowserOcr(targetImages: SelectedImageItem[]) {
    if (targetImages.length === 0) return;

    abortOngoingOcr();
    const runId = ocrRunIdRef.current + 1;
    ocrRunIdRef.current = runId;
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    setOcrRunning(true);
    setOcrCancelled(false);
    setOcrError(null);
    setOcrProgress({
      stage: "loading_engine",
      currentIndex: 0,
      totalReadable: targetImages.length,
      overallPercent: 0,
    });
    setImages((prev) =>
      prev.map((item) => ({ ...item, status: "pending", progress: 0 })),
    );

    try {
      // OCR kütüphanesi yalnızca görsel seçildiğinde / okunurken dinamik yüklenir.
      const ocr = await import("@/lib/ocr");
      if (controller.signal.aborted || ocrRunIdRef.current !== runId) return;

      const heicIds = new Set<string>();
      const heicNotices: string[] = [];
      const readableEntries: {
        item: SelectedImageItem;
        displayIndex: number;
      }[] = [];

      for (let i = 0; i < targetImages.length; i += 1) {
        const item = targetImages[i];
        const headerBytes = await readFileHeaderBytes(item.file);
        if (controller.signal.aborted || ocrRunIdRef.current !== runId) return;
        if (ocr.isUnsupportedHeicFile(item.file, headerBytes)) {
          heicIds.add(item.id);
          heicNotices.push(
            `#${i + 1} (${item.file.name}) — HEIC biçimi desteklenmez`,
          );
        } else {
          readableEntries.push({ item, displayIndex: i + 1 });
        }
      }

      if (heicIds.size > 0) {
        setImages((prev) =>
          prev.map((item) =>
            heicIds.has(item.id)
              ? { ...item, status: "heic", progress: 1 }
              : item,
          ),
        );
      }

      if (readableEntries.length === 0) {
        setOcrError({
          code: "heic_only",
          message: HEIC_ONLY_ERROR,
          retryable: false,
        });
        return;
      }

      setOcrProgress({
        stage: "loading_engine",
        currentIndex: 0,
        totalReadable: readableEntries.length,
        overallPercent: 0,
      });

      const readableFiles = readableEntries.map((entry) => entry.item.file);
      const draft = await ocr.runOcr(readableFiles, {
        signal: controller.signal,
        onProgress: ({ imageIndex, ratio }) => {
          if (controller.signal.aborted || ocrRunIdRef.current !== runId) {
            return;
          }
          const activeEntry = readableEntries[imageIndex];
          const overall = Math.round(
            ((imageIndex + ratio) / readableEntries.length) * 100,
          );
          setOcrProgress({
            stage: "reading",
            currentIndex: imageIndex,
            totalReadable: readableEntries.length,
            overallPercent: Math.min(100, Math.max(0, overall)),
          });

          if (activeEntry) {
            setImages((prev) =>
              prev.map((item) => {
                if (item.id === activeEntry.item.id) {
                  return {
                    ...item,
                    status: ratio >= 1 ? "done" : "reading",
                    progress: ratio,
                  };
                }
                const entryIdx = readableEntries.findIndex(
                  (entry) => entry.item.id === item.id,
                );
                if (entryIdx !== -1 && entryIdx < imageIndex) {
                  return { ...item, status: "done", progress: 1 };
                }
                return item;
              }),
            );
          }
        },
      });

      if (controller.signal.aborted || ocrRunIdRef.current !== runId) return;

      const unreadableIdSet = new Set<string>();
      const unreadableList: string[] = [...heicNotices];
      for (const idx of draft.unreadableImages) {
        const entry = readableEntries[idx];
        if (entry) {
          unreadableIdSet.add(entry.item.id);
          unreadableList.push(
            `#${entry.displayIndex} (${entry.item.file.name}) — Wrapped kartı algılanamadı`,
          );
        }
      }

      setImages((prev) =>
        prev.map((item) => {
          if (heicIds.has(item.id)) {
            return { ...item, status: "heic", progress: 1 };
          }
          if (unreadableIdSet.has(item.id)) {
            return { ...item, status: "unreadable", progress: 1 };
          }
          return { ...item, status: "done", progress: 1 };
        }),
      );

      if (draft.recognizedCards.length === 0) {
        setOcrError({
          code: "nothing_read",
          message: NOTHING_READ_ERROR,
          retryable: true,
        });
        return;
      }

      // Adım 3 alanlarını OcrDraft ile doldur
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
      setMinutesInput(
        draft.minutes !== null ? String(draft.minutes.value) : "",
      );
      setMinutesConfidence(draft.minutes?.confidence ?? null);
      setMissingMinutesFromOcr(draft.minutes === null);
      setTopGenre(draft.topGenre?.value ?? "");
      setTopGenreConfidence(draft.topGenre?.confidence ?? null);
      setSubmitError(null);
      setBotCheckPayload("");
      setBotCheckResetKey((k) => k + 1);
      goToStep(3);
    } catch (error) {
      if (ocrRunIdRef.current !== runId) return;

      const isAbort =
        controller.signal.aborted ||
        (error instanceof Error &&
          "code" in error &&
          (error as { code: unknown }).code === "aborted");
      if (isAbort) {
        setOcrCancelled(true);
        setOcrError(null);
        return;
      }

      const code =
        error instanceof Error &&
        "code" in error &&
        typeof (error as { code: unknown }).code === "string"
          ? (error as { code: string }).code
          : "ocr_failed";
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Görseller okunurken beklenmedik bir hata oluştu. Tekrar dene ya da bilgileri elle gir.";

      setOcrError({
        code,
        message,
        retryable: code !== "unsupported_environment" && code !== "no_files",
      });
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
      progress: 0,
    }));

    const combined = [...base, ...added];
    setImages(combined);
    imagesRef.current = combined;
    void executeBrowserOcr(combined);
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

    const validation = validateUploadForm(
      {
        facultyId,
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
      },
      validFacultyIds,
    );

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
        const remappedError: ActionError<SubmitErrorCode> = {
          ...result.error,
          fieldErrors: remapServerFieldErrors(
            result.error.fieldErrors,
            validation.artistIndexMap,
            validation.trackIndexMap,
          ),
        };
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
      className="space-y-3 rounded-2xl border-2 border-ink bg-paper p-5 text-ink shadow-[4px_4px_0_#0b0b0b]"
    >
      <p className="text-xs font-bold uppercase tracking-wider text-blue">
        Tamamlandı
      </p>
      <p className="text-sm font-semibold">
        Wrapped’ın kaydedildi. Kişisel kartına yönlendiriliyorsun…
      </p>
      <Link
        href={redirectingTo}
        className="inline-flex h-10 items-center rounded-xl border-2 border-ink bg-ink px-4 text-xs font-bold uppercase text-lime"
      >
        Kartını gör →
      </Link>
    </div>
  ) : step === 4 && submitted ? (
    <div className="space-y-6">
      <div className="rounded-2xl border-2 border-ink bg-paper p-5 text-ink shadow-[4px_4px_0_#0b0b0b]">
        <p className="text-xs font-bold uppercase tracking-wider text-blue">
          Tamamlandı
        </p>
        <h1
          ref={stepHeadingRef}
          tabIndex={-1}
          className="headline mt-1 text-[clamp(2rem,7vw,3.5rem)] uppercase focus:outline-none"
        >
          Wrapped’ın eklendi
        </h1>
        <p className="mt-2 text-sm text-ink/80">
          Yalnızca onayladığın özet veriler kaydedildi. Kişisel kartın hazır.
        </p>
      </div>

      <PersonalCardView
        personal={submitted.personal}
        campus={buildMinimalCampus(faculties)}
        cardPath={submitted.cardPath}
        showOpenCardPageLink
      />
    </div>
  ) : (
    <div className="space-y-6">
      {ownCardPath && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-2xl border-2 border-ink bg-lime px-5 py-4 text-ink shadow-[4px_4px_0_#0b0b0b] sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="text-sm font-bold">
              Bu cihazdan zaten gönderim yaptın.
            </p>
            <p className="text-xs text-ink/80">
              Kişisel kartına istediğin zaman dönebilirsin.
            </p>
          </div>
          <Link
            href={ownCardPath}
            className="inline-flex h-10 shrink-0 items-center justify-center rounded-xl border-2 border-ink bg-ink px-4 text-xs font-bold uppercase text-lime transition-transform hover:-translate-y-0.5"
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
                className={`flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-ink px-2 py-2 text-center text-[11px] font-bold leading-tight transition-colors sm:flex-row sm:justify-start sm:gap-2 sm:px-3 sm:py-2.5 sm:text-left sm:text-sm sm:leading-snug ${
                  active
                    ? "bg-lime text-ink shadow-[3px_3px_0_#0b0b0b]"
                    : done
                      ? "bg-ink text-lime"
                      : "bg-paper/75 text-ink/65"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`grid size-6 shrink-0 place-items-center rounded-full border-2 text-xs tabular-nums ${
                    active
                      ? "border-ink bg-ink text-lime"
                      : done
                        ? "border-lime bg-lime text-ink"
                        : "border-ink/30 text-ink/60"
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
          className="space-y-6 rounded-3xl border-2 border-ink bg-paper p-5 text-ink shadow-[6px_6px_0_#0b0b0b] sm:p-8"
        >
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-blue">
              Adım 1 / 3
            </p>
            <h1
              ref={stepHeadingRef}
              tabIndex={-1}
              className="headline mt-1 text-[clamp(2.2rem,8vw,3.75rem)] uppercase focus:outline-none"
            >
              Seni tanıyalım
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink/80">
              E-posta veya hesap yok. Fakülte kapışması için yalnızca fakülteni
              ve istersen sınıfını soruyoruz.
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="faculty-select"
              className="block text-sm font-bold text-ink"
            >
              Fakülten <span className="text-pink">*</span>
            </label>
            {faculties.length > 0 ? (
              <select
                id="faculty-select"
                name="facultyId"
                required
                value={facultyId}
                onChange={(event) => {
                  setFacultyId(event.target.value);
                  setStep1Error(null);
                }}
                className="h-12 w-full rounded-xl border-2 border-ink bg-paper px-3.5 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue"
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
                className="rounded-xl border-2 border-orange bg-orange/15 px-4 py-3 text-sm font-medium text-ink"
              >
                Fakülte listesi yüklenemedi. Sayfayı yenileyip tekrar dene.
              </p>
            )}
            {step1Error && (
              <p role="alert" className="text-xs font-semibold text-ink">
                {step1Error}
              </p>
            )}
          </div>

          <fieldset className="space-y-2.5">
            <legend className="text-sm font-bold text-ink">
              Sınıfın{" "}
              <span className="font-normal text-ink/60">(isteğe bağlı)</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={classYear === ""}
                onClick={() => setClassYear("")}
                className={`rounded-xl border-2 border-ink px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                  classYear === ""
                    ? "bg-ink text-lime"
                    : "bg-paper text-ink hover:bg-ink/5"
                }`}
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
                    className={`rounded-xl border-2 border-ink px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                      selected
                        ? "bg-blue text-paper shadow-[2px_2px_0_#0b0b0b]"
                        : "bg-paper text-ink hover:bg-ink/5"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex items-center justify-end border-t-2 border-ink/10 pt-5">
            <button
              type="submit"
              disabled={faculties.length === 0}
              className="inline-flex h-12 items-center gap-2 rounded-xl border-2 border-ink bg-ink px-6 text-sm font-bold text-lime shadow-[4px_4px_0_#ff4fb6] transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[6px_6px_0_#3d2bff] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Devam et
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </form>
      )}

      {/* ADIM 2: Görsel seç (tarayıcıda OCR) ya da elle giriş */}
      {step === 2 && (
        <OcrStep
          headingRef={stepHeadingRef}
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
          onRunOcr={() => void executeBrowserOcr(imagesRef.current)}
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
          ocrYear={ocrDraft?.year ?? null}
          unreadableNotices={unreadableNotices}
          facultyId={facultyId}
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
            setFacultyId(value);
            clearFieldError(["facultyId"]);
          }}
          onClassYearChange={(value) => {
            setClassYear(value);
            clearFieldError(["classYear"]);
          }}
          onMinutesChange={(value) => {
            setMinutesInput(value);
            setMinutesConfidence("high");
            clearFieldError(["minutes"]);
          }}
          onTopGenreChange={(value) => {
            setTopGenre(value);
            setTopGenreConfidence("high");
            clearFieldError(["topGenre"]);
          }}
          onArtistChange={(id, value) => {
            const idx = artists.findIndex((item) => item.id === id);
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
            if (artists.length >= MAX_LIST_ITEMS) return;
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
            setArtists((prev) => prev.filter((item) => item.id !== id));
            setSubmitError((prev) =>
              prev?.code === "invalid_input" ? null : prev,
            );
          }}
          onArtistMove={(fromIndex, toIndex) => {
            setArtists((prev) => moveItem(prev, fromIndex, toIndex));
            setSubmitError((prev) =>
              prev?.code === "invalid_input" ? null : prev,
            );
          }}
          onTrackTitleChange={(id, value) => {
            const idx = tracks.findIndex((item) => item.id === id);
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
            if (tracks.length >= MAX_LIST_ITEMS) return;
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
            setTracks((prev) => prev.filter((item) => item.id !== id));
            setSubmitError((prev) =>
              prev?.code === "invalid_input" ? null : prev,
            );
          }}
          onTrackMove={(fromIndex, toIndex) => {
            setTracks((prev) => moveItem(prev, fromIndex, toIndex));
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
