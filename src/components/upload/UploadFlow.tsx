"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { CoverArt } from "@/components/CoverArt";
import { PersonalCardView } from "@/components/card/PersonalCardView";
import { EqualizerBars } from "@/components/story/StoryDecor";
import { TurnstileWidget } from "@/components/upload/TurnstileWidget";
import { WrappedCardExamples } from "@/components/upload/WrappedCardExamples";
import { SITE } from "@/config/site";
import type { CampusStats, PersonalStats } from "@/lib/types";
import {
  ACCEPTED_IMAGE_TYPES,
  CLASS_YEARS,
  ERROR_MESSAGES,
  EXPECTED_WRAPPED_YEAR,
  MAX_GENRE_LENGTH,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  MAX_LIST_ITEMS,
  MAX_MINUTES,
  MAX_NAME_LENGTH,
  MAX_TOTAL_IMAGE_BYTES,
  PARSE_FORM_FIELDS,
  TURNSTILE_ACTIONS,
  type ActionError,
  type ClassYear,
  type FacultyOption,
  type ParseErrorCode,
  type ParseSuccess,
  type ParseWarning,
  type SubmitErrorCode,
  type UploadStatus,
} from "@/lib/upload-contract";
import { parseScreenshots, submitWrapped } from "@/server/actions/upload";

type UploadFlowProps = {
  status: UploadStatus;
  faculties: FacultyOption[];
  ownCardPath: string | null;
};

type SelectedImage = {
  id: string;
  file: File;
  previewUrl: string;
};

type EditableTrack = {
  id: string;
  title: string;
  artist: string;
  missingArtist: boolean;
};

type Step = 1 | 2 | 3 | 4;

const STEP_LABELS = [
  { step: 1 as const, label: "Seni tanıyalım" },
  { step: 2 as const, label: "Ekran görüntüleri" },
  { step: 3 as const, label: "Kontrol et" },
] as const;

const STEP_ANNOUNCEMENTS: Record<Step, string> = {
  1: "Adım 1 / 3: Seni tanıyalım",
  2: "Adım 2 / 3: Ekran görüntüleri",
  3: "Adım 3 / 3: Kontrol et",
  4: "Tamamlandı: Wrapped’ın eklendi",
};

const WARNING_COPY: Record<ParseWarning, string> = {
  old_year: `Görsellerde ${EXPECTED_WRAPPED_YEAR} dışında bir yıl görünüyor. ${EXPECTED_WRAPPED_YEAR} Wrapped kartlarını yüklediğinden emin ol.`,
  low_confidence:
    "Bazı yazılar bulanık veya kesik okundu. Aşağıdaki tüm alanları dikkatle kontrol et.",
  missing_fields:
    "Bazı alanlar görsellerden okunamadı. İşaretli boş alanları doldurabilir veya istemediğin satırları silebilirsin.",
};

const RETRYABLE_PARSE_ERRORS: ReadonlySet<ParseErrorCode> = new Set([
  "vision_failed",
  "turnstile_failed",
  "rate_limited",
  "origin_rejected",
  "server_misconfigured",
  "nothing_read",
]);

const HEIC_FILE_PATTERN = /\.(heic|heif)$/i;

/** iPhone'un HEIC/HEIF biçimi desteklenmez; sunucu da `unsupported_heic` döner. */
function isHeicFile(file: File): boolean {
  return /^image\/hei[cf](-sequence)?$/i.test(file.type) || HEIC_FILE_PATTERN.test(file.name);
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatRetryWait(seconds: number): string {
  if (seconds >= 120) {
    return `Yaklaşık ${Math.ceil(seconds / 60)} dakika sonra tekrar dene.`;
  }
  return `${seconds} saniye sonra tekrar dene.`;
}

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

export function UploadFlow({
  status,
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

  // Step 2
  const [images, setImages] = useState<SelectedImage[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [clientFileError, setClientFileError] = useState<string | null>(null);
  const [kvkkConsent, setKvkkConsent] = useState(false);
  const [parseToken, setParseToken] = useState("");
  const [parseTurnstileReset, setParseTurnstileReset] = useState(0);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<ActionError<ParseErrorCode> | null>(null);

  // Step 3
  const [parseResult, setParseResult] = useState<ParseSuccess | null>(null);
  const [artists, setArtists] = useState<string[]>([""]);
  const [tracks, setTracks] = useState<EditableTrack[]>([]);
  const [minutesInput, setMinutesInput] = useState("");
  const [missingMinutes, setMissingMinutes] = useState(false);
  const [topGenre, setTopGenre] = useState("");
  const [submitToken, setSubmitToken] = useState("");
  const [submitTurnstileReset, setSubmitTurnstileReset] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<ActionError<SubmitErrorCode> | null>(null);

  // Step 4 (success)
  const [submitted, setSubmitted] = useState<{
    cardPath: string;
    personal: PersonalStats;
  } | null>(null);
  const [redirectingTo, setRedirectingTo] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const prevStepRef = useRef<Step>(1);
  const idCounterRef = useRef(0);
  const imagesRef = useRef<SelectedImage[]>([]);

  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  useEffect(() => {
    if (prevStepRef.current === step) return;
    prevStepRef.current = step;
    stepHeadingRef.current?.focus({ preventScroll: true });
  }, [step]);

  function goToStep(nextStep: Step) {
    setStep(nextStep);
    setStepAnnouncement(STEP_ANNOUNCEMENTS[nextStep]);
  }

  useEffect(
    () => () => {
      for (const item of imagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    },
    [],
  );

  const nextId = () => {
    idCounterRef.current += 1;
    return `item-${idCounterRef.current}`;
  };

  const handleParseToken = useCallback((token: string) => {
    setParseToken(token);
  }, []);

  const handleSubmitToken = useCallback((token: string) => {
    setSubmitToken(token);
  }, []);

  function addFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    setClientFileError(null);
    setParseError(null);

    const next: SelectedImage[] = [...images];
    let totalBytes = next.reduce((sum, item) => sum + item.file.size, 0);
    let warning: string | null = null;

    for (const file of incoming) {
      if (next.length >= MAX_IMAGES) {
        warning = `En fazla ${MAX_IMAGES} ekran görüntüsü ekleyebilirsin.`;
        break;
      }
      if (isHeicFile(file)) {
        warning = `${file.name}: ${ERROR_MESSAGES.unsupported_heic}`;
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        warning = `${file.name} dosyası 8 MB sınırını aşıyor.`;
        continue;
      }
      if (totalBytes + file.size > MAX_TOTAL_IMAGE_BYTES) {
        warning = "Görsellerin toplam boyutu sınırı aşıyor.";
        break;
      }
      totalBytes += file.size;
      next.push({
        id: nextId(),
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }

    setImages(next);
    if (warning) setClientFileError(warning);
  }

  function removeImage(id: string) {
    setParseError(null);
    setClientFileError(null);
    setImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) {
      addFiles(event.target.files);
      event.target.value = "";
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (event.dataTransfer.files) {
      addFiles(event.dataTransfer.files);
    }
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

  async function runParse() {
    if (!kvkkConsent || images.length === 0 || !parseToken || parsing) return;

    setParsing(true);
    setParseError(null);
    setClientFileError(null);

    const formData = new FormData();
    for (const item of images) {
      formData.append(PARSE_FORM_FIELDS.images, item.file);
    }
    formData.append(PARSE_FORM_FIELDS.turnstileToken, parseToken);
    formData.append(PARSE_FORM_FIELDS.kvkkConsent, "true");

    // Turnstile tokenları tek kullanımlık: her denemeden sonra widget'tan taze token beklenir.
    setParseToken("");

    try {
      const result = await parseScreenshots(formData);
      if (!result.ok) {
        setParseError(result.error);
        setParseTurnstileReset((k) => k + 1);
        return;
      }

      const data = result.data;
      setParseResult(data);
      setArtists(
        data.parsed.topArtists.length > 0 ? [...data.parsed.topArtists] : [""],
      );
      setTracks(
        data.parsed.topTracks.map((track) => ({
          id: nextId(),
          title: track.title,
          artist: track.artist ?? "",
          missingArtist: track.artist === null,
        })),
      );
      setMinutesInput(
        data.parsed.minutes !== null ? String(data.parsed.minutes) : "",
      );
      setMissingMinutes(data.parsed.minutes === null);
      setTopGenre(data.parsed.topGenre ?? "");
      setSubmitError(null);
      setSubmitToken("");
      setSubmitTurnstileReset((k) => k + 1);
      goToStep(3);
    } catch {
      setParseError({
        code: "vision_failed",
        message: "Görseller okunurken bağlantı kesildi. Tekrar dene.",
      });
      setParseTurnstileReset((k) => k + 1);
    } finally {
      setParsing(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!parseResult || submitting) return;

    const trimmedMinutes = minutesInput.trim();
    const numericMinutes =
      trimmedMinutes === "" ? Number.NaN : Number(trimmedMinutes);

    const turnstileToken = submitToken;
    setSubmitting(true);
    setSubmitError(null);
    setSubmitToken("");

    try {
      const result = await submitWrapped({
        draftToken: parseResult.draftToken,
        turnstileToken,
        facultyId,
        classYear: classYear || null,
        topArtists: artists.map((name) => name.trim()).filter(Boolean),
        topTracks: tracks
          .filter((t) => t.title.trim() || t.artist.trim())
          .map((t) => ({ title: t.title.trim(), artist: t.artist.trim() })),
        minutes: numericMinutes,
        topGenre: topGenre.trim() || null,
        kvkkConsent,
      });

      if (!result.ok) {
        setSubmitError(result.error);
        setSubmitTurnstileReset((k) => k + 1);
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
      setSubmitTurnstileReset((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  }

  const fieldErrors = submitError?.fieldErrors ?? {};
  const canParse =
    kvkkConsent && images.length > 0 && Boolean(parseToken) && !parsing;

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
          Ekran görüntülerin silindi; yalnızca onayladığın özet veriler
          kaydedildi. Kişisel kartın hazır.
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
          className="space-y-6 rounded-3xl border-2 border-ink bg-paper p-6 text-ink shadow-[6px_6px_0_#0b0b0b] sm:p-8"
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
              <p role="alert" className="text-xs font-semibold text-orange">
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

      {/* ADIM 2: Ekran görüntüleri + KVKK onayı + Turnstile */}
      {step === 2 && (
        <div className="space-y-6 rounded-3xl border-2 border-ink bg-paper p-6 text-ink shadow-[6px_6px_0_#0b0b0b] sm:p-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-blue">
              Adım 2 / 3
            </p>
            <h1
              ref={stepHeadingRef}
              tabIndex={-1}
              className="headline mt-1 text-[clamp(2.2rem,8vw,3.75rem)] uppercase focus:outline-none"
            >
              Ekran görüntüleri
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink/80">
              Spotify Wrapped ekran görüntülerini ekle (1–{MAX_IMAGES} görsel,
              JPEG, PNG veya WebP, dosya başı en fazla 8 MB). Bir sonraki adımda
              okunan tüm verileri düzenleyebileceksin.
            </p>
          </div>

          <WrappedCardExamples />

          <div className="space-y-3">
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-colors sm:p-8 ${
                dragActive
                  ? "border-blue bg-blue/10"
                  : "border-ink/40 bg-ink/[0.03] hover:border-ink"
              }`}
            >
              <input
                ref={fileInputRef}
                id="wrapped-images-input"
                type="file"
                multiple
                accept={ACCEPTED_IMAGE_TYPES.join(",")}
                onChange={handleFileChange}
                className="sr-only"
              />
              <p className="headline-wide text-base uppercase text-ink">
                Görselleri buraya bırak veya seç
              </p>
              <p className="mt-1 text-xs text-ink/70">
                JPEG, PNG veya WebP (HEIC desteklenmez)
                {` · ${images.length}/${MAX_IMAGES} görsel seçildi`}
              </p>
              <button
                type="button"
                disabled={images.length >= MAX_IMAGES || parsing}
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 inline-flex h-11 items-center rounded-xl border-2 border-ink bg-lime px-5 text-sm font-bold text-ink shadow-[3px_3px_0_#0b0b0b] transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Ekran görüntüsü seç
              </button>
            </div>

            <p className="text-xs font-medium text-ink/75">
              Görseller okunduktan sonra silinir.
            </p>

            {clientFileError && (
              <p
                role="alert"
                className="rounded-xl border-2 border-orange bg-orange/15 px-4 py-2.5 text-xs font-semibold text-ink"
              >
                {clientFileError}
              </p>
            )}
          </div>

          {/* Seçili görsel ön izlemeleri */}
          {images.length > 0 && (
            <ul
              aria-label="Seçilen ekran görüntüleri"
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5"
            >
              {images.map((item, index) => {
                const isErrored = parseError?.imageIndex === index;
                return (
                  <li
                    key={item.id}
                    className={`relative overflow-hidden rounded-xl border-2 bg-ink ${
                      isErrored
                        ? "border-orange ring-2 ring-orange"
                        : "border-ink"
                    }`}
                  >
                    <div className="aspect-[9/14] w-full overflow-hidden bg-ink">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewUrl}
                        alt={`Ekran görüntüsü ${index + 1}: ${item.file.name}`}
                        className="size-full object-cover"
                      />
                    </div>
                    <span className="absolute left-2 top-2 rounded-md bg-ink/85 px-1.5 py-0.5 text-[11px] font-bold text-lime tabular-nums">
                      #{index + 1}
                    </span>
                    <button
                      type="button"
                      disabled={parsing}
                      aria-label={`${item.file.name} görselini kaldır`}
                      onClick={() => removeImage(item.id)}
                      className="absolute right-2 top-2 grid size-7 place-items-center rounded-md bg-ink/85 text-xs font-bold text-paper transition-colors hover:bg-pink hover:text-ink disabled:opacity-50"
                    >
                      ✕
                    </button>
                    <div className="bg-ink px-2 py-1.5 text-[11px] text-paper">
                      <p className="truncate font-medium">{item.file.name}</p>
                      <p className="text-paper/65 tabular-nums">
                        {formatFileSize(item.file.size)}
                      </p>
                      {isErrored && (
                        <p className="mt-1 font-bold text-orange">
                          Sorunlu görsel
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Turnstile doğrulaması */}
          <div className="space-y-1.5">
            <TurnstileWidget
              siteKey={status.turnstileSiteKey}
              mockExternal={status.mockExternal}
              action={TURNSTILE_ACTIONS.parse}
              resetKey={parseTurnstileReset}
              onToken={handleParseToken}
            />
          </div>

          {/* KVKK Açık Rıza Kutusu (sahip kararı: Adım 2'de, yükle düğmesinin üstünde, baştan işaretsiz) */}
          <div className="rounded-2xl border-2 border-ink bg-lime/25 p-4">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                id="kvkk-consent"
                name={PARSE_FORM_FIELDS.kvkkConsent}
                type="checkbox"
                checked={kvkkConsent}
                disabled={parsing}
                onChange={(event) => {
                  setKvkkConsent(event.target.checked);
                  if (parseError?.code === "consent_required") {
                    setParseError(null);
                  }
                }}
                className="mt-0.5 size-5 shrink-0 accent-ink"
              />
              <span className="text-xs leading-relaxed text-ink sm:text-sm">
                Yüklediğim ekran görüntülerinin okunmak için yurt dışındaki bir
                yapay zekâ hizmetine (Anthropic) gönderilmesini ve okunduktan
                sonra saklanmamasını,{" "}
                <Link
                  href="/kvkk"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold text-blue underline underline-offset-4"
                >
                  KVKK Aydınlatma Metni
                </Link>{" "}
                kapsamında onaylıyorum.
              </span>
            </label>
            {images.length > 0 && !kvkkConsent && (
              <p className="mt-2 pl-8 text-xs font-medium text-ink/75">
                Devam etmek için yukarıdaki KVKK onay kutusunu işaretle.
              </p>
            )}
          </div>

          {/* Okuma hatası */}
          {parseError && (
            <div
              role="alert"
              className="space-y-2 rounded-2xl border-2 border-ink bg-orange/25 p-4 text-sm text-ink"
            >
              <p className="font-bold">
                {parseError.imageIndex !== undefined
                  ? `Görsel #${parseError.imageIndex + 1}: ${parseError.message}`
                  : parseError.message}
              </p>
              {parseError.code === "rate_limited" &&
                parseError.retryAfterSeconds !== undefined && (
                  <p className="text-xs font-medium text-ink/85">
                    {formatRetryWait(parseError.retryAfterSeconds)}
                  </p>
                )}
              {RETRYABLE_PARSE_ERRORS.has(parseError.code) && (
                <button
                  type="button"
                  disabled={!canParse}
                  onClick={runParse}
                  className="inline-flex h-9 items-center rounded-lg border-2 border-ink bg-ink px-3.5 text-xs font-bold text-lime disabled:opacity-50"
                >
                  Tekrar dene
                </button>
              )}
            </div>
          )}

          {/* Okuma yükleniyor durumu */}
          {parsing && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-3 rounded-2xl border-2 border-ink bg-ink px-4 py-3.5 text-sm font-semibold text-paper"
            >
              <EqualizerBars
                count={4}
                colors={["#c6f432", "#ff4fb6", "#3d2bff", "#ff7a1a"]}
                className="h-4"
                barClassName="w-[3px] rounded-full"
              />
              <span>
                Görseller okunuyor… Bu işlem birkaç saniye sürebilir.
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink/10 pt-5">
            <button
              type="button"
              disabled={parsing}
              onClick={() => goToStep(1)}
              className="inline-flex h-12 items-center rounded-xl border-2 border-ink bg-paper px-5 text-sm font-semibold text-ink hover:bg-ink/5 disabled:opacity-50"
            >
              ← Geri
            </button>
            <button
              type="button"
              disabled={!canParse}
              onClick={runParse}
              className="inline-flex h-12 items-center gap-2 rounded-xl border-2 border-ink bg-ink px-6 text-sm font-bold text-lime shadow-[4px_4px_0_#ff4fb6] transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[6px_6px_0_#3d2bff] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
            >
              {parsing ? "Görseller okunuyor…" : "Görselleri oku"}
            </button>
          </div>
        </div>
      )}

      {/* ADIM 3: Okunan veriyi kontrol et ve düzenle */}
      {step === 3 && parseResult && (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-6 rounded-3xl border-2 border-ink bg-paper p-6 text-ink shadow-[6px_6px_0_#0b0b0b] sm:p-8"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue">
                Adım 3 / 3
              </p>
              <h1
                ref={stepHeadingRef}
                tabIndex={-1}
                className="headline mt-1 text-[clamp(2.2rem,8vw,3.75rem)] uppercase focus:outline-none"
              >
                Kontrol et
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-ink/80">
                Ekran görüntülerinden okunan veriler aşağıda. Yanlış veya eksik
                gördüğün her yeri doğrudan düzeltebilirsin.
              </p>
            </div>
            <span className="rounded-full border-2 border-ink bg-lime/40 px-3 py-1 text-xs font-bold text-ink">
              Onay için 30 dk süren var
            </span>
          </div>

          {/* Kısmen reddedilen kopya görseller */}
          {parseResult.rejectedImages.length > 0 && (
            <div
              role="status"
              className="rounded-2xl border-2 border-ink bg-pink/25 p-4 text-sm text-ink"
            >
              <p className="font-bold">Bazı görseller kopya olduğu için atlandı</p>
              <ul className="mt-1 list-disc pl-5 text-xs text-ink/85">
                {parseResult.rejectedImages.map((item) => (
                  <li key={item.index}>
                    Görsel #{item.index + 1} daha önce yüklenmiş; kalan görseller
                    okundu.
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Okuma uyarıları */}
          {parseResult.warnings.length > 0 && (
            <div
              role="status"
              className="space-y-1.5 rounded-2xl border-2 border-ink bg-orange/20 p-4 text-sm text-ink"
            >
              <p className="font-bold">Dikkat etmen gerekenler</p>
              <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink/85">
                {parseResult.warnings.map((warning) => (
                  <li key={warning}>{WARNING_COPY[warning]}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Fakülte & Sınıf hızlı düzenleme */}
          <div className="grid gap-4 rounded-2xl border-2 border-ink/15 bg-ink/[0.03] p-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="review-faculty"
                className="block text-xs font-bold uppercase tracking-wide text-ink/80"
              >
                Fakülte *
              </label>
              <select
                id="review-faculty"
                value={facultyId}
                onChange={(event) => setFacultyId(event.target.value)}
                className={`h-11 w-full rounded-xl border-2 bg-paper px-3 text-sm font-medium ${
                  fieldErrors.facultyId ? "border-orange" : "border-ink"
                }`}
              >
                <option value="">Fakülte seç…</option>
                {faculties.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              {fieldErrors.facultyId && (
                <p className="text-xs font-semibold text-orange">
                  {fieldErrors.facultyId}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="review-class-year"
                className="block text-xs font-bold uppercase tracking-wide text-ink/80"
              >
                Sınıf (isteğe bağlı)
              </label>
              <select
                id="review-class-year"
                value={classYear}
                onChange={(event) =>
                  setClassYear(event.target.value as ClassYear | "")
                }
                className={`h-11 w-full rounded-xl border-2 bg-paper px-3 text-sm font-medium ${
                  fieldErrors.classYear ? "border-orange" : "border-ink"
                }`}
              >
                <option value="">Belirtmek istemiyorum</option>
                {CLASS_YEARS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
              {fieldErrors.classYear && (
                <p className="text-xs font-semibold text-orange">
                  {fieldErrors.classYear}
                </p>
              )}
            </div>
          </div>

          {/* Dakika + Top Tür */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="review-minutes"
                className="flex items-center justify-between text-sm font-bold text-ink"
              >
                <span>
                  Dinleme dakikası <span className="text-pink">*</span>
                </span>
                {missingMinutes && !minutesInput.trim() && (
                  <span className="rounded bg-orange/25 px-2 py-0.5 text-[11px] font-bold text-ink">
                    Okunamadı
                  </span>
                )}
              </label>
              <input
                id="review-minutes"
                name="minutes"
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_MINUTES}
                step={1}
                required
                placeholder="Örn. 34500"
                value={minutesInput}
                onChange={(event) => setMinutesInput(event.target.value)}
                className={`h-11 w-full rounded-xl border-2 bg-paper px-3.5 text-sm font-semibold tabular-nums ${
                  fieldErrors.minutes || (missingMinutes && !minutesInput.trim())
                    ? "border-orange bg-orange/10"
                    : "border-ink"
                }`}
              />
              {fieldErrors.minutes && (
                <p className="text-xs font-semibold text-orange">
                  {fieldErrors.minutes}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="review-genre"
                className="block text-sm font-bold text-ink"
              >
                Top tür{" "}
                <span className="font-normal text-ink/60">(isteğe bağlı)</span>
              </label>
              <input
                id="review-genre"
                name="topGenre"
                type="text"
                maxLength={MAX_GENRE_LENGTH}
                placeholder="Örn. Türkçe Pop, Rock…"
                value={topGenre}
                onChange={(event) => setTopGenre(event.target.value)}
                className={`h-11 w-full rounded-xl border-2 bg-paper px-3.5 text-sm font-medium ${
                  fieldErrors.topGenre ? "border-orange" : "border-ink"
                }`}
              />
              {fieldErrors.topGenre && (
                <p className="text-xs font-semibold text-orange">
                  {fieldErrors.topGenre}
                </p>
              )}
            </div>
          </div>

          {/* Top 5 Sanatçılar */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-ink">
                  Top sanatçılar (1–{MAX_LIST_ITEMS}){" "}
                  <span className="text-pink">*</span>
                </h2>
                <p className="text-xs text-ink/65">
                  1. sıra en çok dinlediğin sanatçı olmalı.
                </p>
              </div>
              {artists.length < MAX_LIST_ITEMS && (
                <button
                  type="button"
                  onClick={() => setArtists((prev) => [...prev, ""])}
                  className="rounded-lg border-2 border-ink bg-lime px-3 py-1.5 text-xs font-bold text-ink"
                >
                  + Sanatçı ekle
                </button>
              )}
            </div>

            {fieldErrors.topArtists && (
              <p role="alert" className="text-xs font-semibold text-orange">
                {fieldErrors.topArtists}
              </p>
            )}

            <ol className="space-y-2.5">
              {artists.map((artist, index) => {
                const rowError = fieldErrors[`topArtists.${index}`];
                const isBlank = !artist.trim();
                return (
                  <li key={index} className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      <span className="w-5 shrink-0 text-center text-xs font-bold text-ink/70 tabular-nums">
                        {index + 1}
                      </span>
                      <CoverArt
                        name={artist || `Sanatçı ${index + 1}`}
                        className="size-9 shrink-0 rounded-lg border border-ink/25"
                      />
                      <input
                        type="text"
                        aria-label={`${index + 1}. sanatçı`}
                        maxLength={MAX_NAME_LENGTH}
                        placeholder={`${index + 1}. sanatçı adı`}
                        value={artist}
                        onChange={(event) => {
                          const value = event.target.value;
                          setArtists((prev) =>
                            prev.map((item, i) => (i === index ? value : item)),
                          );
                        }}
                        className={`h-10 min-w-0 flex-1 rounded-xl border-2 bg-paper px-3 text-sm font-medium ${
                          rowError || isBlank
                            ? "border-orange bg-orange/10"
                            : "border-ink"
                        }`}
                      />
                      {artists.length > 1 && (
                        <button
                          type="button"
                          aria-label={`${index + 1}. sanatçıyı sil`}
                          onClick={() =>
                            setArtists((prev) =>
                              prev.filter((_, i) => i !== index),
                            )
                          }
                          className="grid size-9 shrink-0 place-items-center rounded-lg border-2 border-ink/30 text-xs font-bold text-ink/70 hover:border-ink hover:bg-ink hover:text-paper"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    {rowError && (
                      <p className="pl-16 text-xs font-semibold text-orange">
                        {rowError}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Top 5 Şarkılar */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-ink">
                  Top şarkılar (0–{MAX_LIST_ITEMS})
                </h2>
                <p className="text-xs text-ink/65">
                  Her şarkı için şarkı adı ve sanatçı adı gerekir.
                </p>
              </div>
              {tracks.length < MAX_LIST_ITEMS && (
                <button
                  type="button"
                  onClick={() =>
                    setTracks((prev) => [
                      ...prev,
                      { id: nextId(), title: "", artist: "", missingArtist: false },
                    ])
                  }
                  className="rounded-lg border-2 border-ink bg-pink/35 px-3 py-1.5 text-xs font-bold text-ink"
                >
                  + Şarkı ekle
                </button>
              )}
            </div>

            {fieldErrors.topTracks && (
              <p role="alert" className="text-xs font-semibold text-orange">
                {fieldErrors.topTracks}
              </p>
            )}

            {tracks.length === 0 ? (
              <p className="rounded-xl border-2 border-dashed border-ink/25 px-4 py-3 text-xs text-ink/70">
                Şarkı listesi boş. İstersen yukarıdan şarkı ekleyebilir veya bu
                şekilde devam edebilirsin.
              </p>
            ) : (
              <ol className="space-y-3">
                {tracks.map((track, index) => {
                  const titleErr = fieldErrors[`topTracks.${index}.title`];
                  const artistErr = fieldErrors[`topTracks.${index}.artist`];
                  const needsArtist =
                    (track.missingArtist || Boolean(track.title.trim())) &&
                    !track.artist.trim();
                  return (
                    <li
                      key={track.id}
                      className="rounded-xl border-2 border-ink/20 bg-ink/[0.02] p-3"
                    >
                      <div className="flex items-start gap-2.5">
                        <span className="mt-2.5 w-4 shrink-0 text-center text-xs font-bold text-ink/70 tabular-nums">
                          {index + 1}
                        </span>
                        <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                          <div>
                            <input
                              type="text"
                              aria-label={`${index + 1}. şarkı adı`}
                              maxLength={MAX_NAME_LENGTH}
                              placeholder="Şarkı adı"
                              value={track.title}
                              onChange={(event) => {
                                const value = event.target.value;
                                setTracks((prev) =>
                                  prev.map((item) =>
                                    item.id === track.id
                                      ? { ...item, title: value }
                                      : item,
                                  ),
                                );
                              }}
                              className={`h-10 w-full rounded-xl border-2 bg-paper px-3 text-sm font-medium ${
                                titleErr
                                  ? "border-orange bg-orange/10"
                                  : "border-ink"
                              }`}
                            />
                            {titleErr && (
                              <p className="mt-1 text-xs font-semibold text-orange">
                                {titleErr}
                              </p>
                            )}
                          </div>
                          <div>
                            <input
                              type="text"
                              aria-label={`${index + 1}. şarkının sanatçısı`}
                              maxLength={MAX_NAME_LENGTH}
                              placeholder={
                                needsArtist
                                  ? "Sanatçı okunamadı — doldur"
                                  : "Sanatçı adı"
                              }
                              value={track.artist}
                              onChange={(event) => {
                                const value = event.target.value;
                                setTracks((prev) =>
                                  prev.map((item) =>
                                    item.id === track.id
                                      ? { ...item, artist: value }
                                      : item,
                                  ),
                                );
                              }}
                              className={`h-10 w-full rounded-xl border-2 bg-paper px-3 text-sm font-medium ${
                                artistErr || needsArtist
                                  ? "border-orange bg-orange/10"
                                  : "border-ink"
                              }`}
                            />
                            {artistErr ? (
                              <p className="mt-1 text-xs font-semibold text-orange">
                                {artistErr}
                              </p>
                            ) : needsArtist ? (
                              <p className="mt-1 text-[11px] font-semibold text-orange">
                                Sanatçı okunamadı; doldur veya bu şarkıyı sil.
                              </p>
                            ) : null}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`${index + 1}. şarkıyı sil`}
                          onClick={() =>
                            setTracks((prev) =>
                              prev.filter((item) => item.id !== track.id),
                            )
                          }
                          className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border-2 border-ink/30 text-xs font-bold text-ink/70 hover:border-ink hover:bg-ink hover:text-paper"
                        >
                          ✕
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {/* Gönderim için taze Turnstile doğrulaması */}
          <div className="space-y-2 border-t-2 border-ink/10 pt-5">
            <TurnstileWidget
              siteKey={status.turnstileSiteKey}
              mockExternal={status.mockExternal}
              action={TURNSTILE_ACTIONS.submit}
              resetKey={submitTurnstileReset}
              onToken={handleSubmitToken}
            />
            <p className="text-xs text-ink/70">
              Adım 2’de verdiğin{" "}
              <Link
                href="/kvkk"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue underline underline-offset-4"
              >
                KVKK aydınlatma onayı
              </Link>{" "}
              bu gönderim için de geçerlidir.
            </p>
          </div>

          {/* Gönderim hatası */}
          {submitError && (
            <div
              role="alert"
              className="space-y-2.5 rounded-2xl border-2 border-ink bg-orange/25 p-4 text-sm text-ink"
            >
              <p className="font-bold">{submitError.message}</p>
              {submitError.code === "rate_limited" &&
                submitError.retryAfterSeconds !== undefined && (
                  <p className="text-xs font-medium text-ink/85">
                    {formatRetryWait(submitError.retryAfterSeconds)}
                  </p>
                )}
              {submitError.code === "already_submitted" &&
                submitError.cardPath && (
                  <Link
                    href={submitError.cardPath}
                    className="inline-flex h-10 items-center rounded-xl border-2 border-ink bg-ink px-4 text-xs font-bold uppercase text-lime"
                  >
                    Kartını gör →
                  </Link>
                )}
              {submitError.code === "draft_expired" && (
                <button
                  type="button"
                  onClick={() => {
                    setParseResult(null);
                    setSubmitError(null);
                    setParseToken("");
                    setParseTurnstileReset((k) => k + 1);
                    goToStep(2);
                  }}
                  className="inline-flex h-10 items-center rounded-xl border-2 border-ink bg-ink px-4 text-xs font-bold uppercase text-lime"
                >
                  Görselleri yeniden yükle
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink/10 pt-5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setParseToken("");
                setParseTurnstileReset((k) => k + 1);
                goToStep(2);
              }}
              className="inline-flex h-12 items-center rounded-xl border-2 border-ink bg-paper px-5 text-sm font-semibold text-ink hover:bg-ink/5 disabled:opacity-50"
            >
              ← Görsellere dön
            </button>
            <button
              type="submit"
              disabled={submitting || !submitToken}
              className="inline-flex h-12 items-center gap-2 rounded-xl border-2 border-ink bg-ink px-6 text-sm font-bold text-lime shadow-[4px_4px_0_#3d2bff] transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[6px_6px_0_#ff4fb6] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? "Kaydediliyor…" : "Gönder ve kartımı oluştur"}
            </button>
          </div>
        </form>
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
