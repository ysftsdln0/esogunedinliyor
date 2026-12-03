"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type Ref, type RefObject } from "react";
import { CoverArt } from "@/components/CoverArt";
import { StaleDeployNotice } from "@/components/StaleDeployNotice";
import { BotCheckWidget } from "@/components/upload/BotCheckWidget";
import { guardBlockedSubmit } from "@/components/upload/blocked-submit";
import { PersonNameFields } from "@/components/upload/PersonNameFields";
import * as ui from "@/components/upload/ui";
import { useCoverPreview } from "@/components/upload/useCoverPreview";
import { formatNumber } from "@/lib/format";
import { UPLOAD_RELOAD_NOTE } from "@/lib/stale-deploy";
import type { FieldConfidence, OcrDraft, ReadConflicts } from "@/lib/wrapped-read/types";
import { PERSON_NAME_FIELDS, type PersonNameField } from "@/lib/person-name";
import {
  CLASS_YEARS,
  EXPECTED_WRAPPED_YEAR,
  MAX_LIST_ITEMS,
  MAX_NAME_LENGTH,
  type ActionError,
  type ClassYear,
  type FacultyOption,
  type SubmitErrorCode,
} from "@/lib/upload-contract";
import {
  artistsUnreadMessage,
  canAddListRows,
  canRemoveTrackRow,
  genreUnreadNote,
  isUnreadGapRow,
  lockedArtistValue,
  lockedGenreValue,
  lockedMinutesValue,
  lockedTrackFields,
  minutesUnreadMessage,
  readSections,
  requiredUnreadReasons,
  tracksUnreadNote,
  type PersonNameErrors,
} from "@/lib/upload-form";

export interface EditableArtist {
  id: string;
  value: string;
  confidence: FieldConfidence | null;
  /** OCR taslağındaki özgün yuva; öğrencinin sonradan eklediği satırda `null`. */
  ocrSlot: number | null;
  /** Satır, OCR'nin okuyamadığı bir sıranın boş yuvasından oluştu. */
  unread: boolean;
}

export interface EditableTrack {
  id: string;
  title: string;
  artist: string;
  confidence: FieldConfidence | null;
  missingArtist: boolean;
  /** OCR taslağındaki özgün yuva; öğrencinin sonradan eklediği satırda `null`. */
  ocrSlot: number | null;
  /** Satır, OCR'nin okuyamadığı bir sıranın boş yuvasından oluştu. */
  unread: boolean;
}

const UNREAD_BADGE_LABEL = "Okunamadı — doldur ya da sil";
/** Ardından görselden okunan sıralar gelen okunamayan satır silinemez, doldurulur. */
const UNREAD_GAP_BADGE_LABEL = "Okunamadı — doldur";

function isUnreadArtistBlank(artist: EditableArtist): boolean {
  return artist.unread && !artist.value.trim();
}

function isUnreadTrackBlank(track: EditableTrack): boolean {
  return track.unread && !track.title.trim() && !track.artist.trim();
}

interface ReviewStepProps {
  headingRef: RefObject<HTMLHeadingElement | null>;
  faculties: FacultyOption[];
  /** Görselden okunan taslak; okunan alanlar buna göre salt okunur gösterilir. */
  ocrDraft: OcrDraft;
  ocrYear: number | null;
  unreadableNotices: string[];
  /** Görseller arası çelişki; zorunlu bölüm bu yüzden boşsa mesaj bunu söyler. */
  readConflicts: ReadConflicts;
  /** İsteğe bağlı ad / soyad; yalnızca yönetici panelinde görünür. */
  firstName: string;
  lastName: string;
  facultyId: string;
  /** Seçilen fakülteye ait bölüm; fakülte değişince üst bileşen sıfırlar. */
  departmentId: string;
  classYear: ClassYear | "";
  /** Yalnızca okunan sanatçı bölümünün satırları; bölüm okunmadıysa boş. */
  artists: EditableArtist[];
  /** Yalnızca okunan şarkı bölümünün satırları; bölüm okunmadıysa boş. */
  tracks: EditableTrack[];
  kvkkConsent: boolean;
  /** ALTCHA çözüm yükü; boşken gönder düğmesi kapalıdır. */
  botCheckPayload: string;
  /** Değişince yeni bir ALTCHA meydan okuması alınır. */
  botCheckResetKey: number;
  submitting: boolean;
  submitError: ActionError<SubmitErrorCode> | null;
  /** Gönderim action'ı sunucuda tanınmadı (site güncellendi): sayfa yenilenmeli. */
  staleDeploy: boolean;
  /** Yenileme uyarısının düğmesi; başarısız gönderimden sonra odak buraya taşınır. */
  staleButtonRef?: Ref<HTMLButtonElement>;
  /** Her doğrulama hatasında artar; ilk hatalı alana odaklanılır. */
  errorFocusKey: number;
  onFacultyChange: (value: string) => void;
  onDepartmentChange: (value: string) => void;
  onClassYearChange: (value: ClassYear | "") => void;
  onPersonNameChange: (field: PersonNameField, value: string) => void;
  onArtistChange: (id: string, value: string) => void;
  onArtistAdd: () => void;
  onArtistRemove: (id: string) => void;
  onTrackTitleChange: (id: string, value: string) => void;
  onTrackArtistChange: (id: string, value: string) => void;
  onTrackAdd: () => void;
  onTrackRemove: (id: string) => void;
  onKvkkChange: (checked: boolean) => void;
  onBotCheckPayload: (payload: string) => void;
  onBack: () => void;
  onSubmit: (event: FormEvent) => void;
}

function WarningTriangleIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      className="size-3.5 shrink-0"
    >
      <path
        d="M10 3.2L2.5 16.5h15L10 3.2z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M10 8v4M10 14.3h.01"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

const BADGE_TEST_IDS = {
  low: "low-confidence-badge",
  missing: "missing-required-badge",
  unread: "unread-slot-badge",
} as const;

function UnreadIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      className="size-3.5 shrink-0"
    >
      <circle cx="10" cy="10" r="7.25" stroke="currentColor" strokeWidth="2" strokeDasharray="3 2.4" />
      <path
        d="M8.1 8.1a2 2 0 1 1 2.6 1.9c-.45.15-.7.55-.7 1v.5M10 13.9h.01"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Rozetler renge ek olarak simge, kenar biçimi ve metinle ayrışır. */
const BADGE_TONES = {
  low: "border border-warn/75 bg-warn/12 text-warn",
  missing: "border border-danger/75 bg-danger/12 text-danger",
  unread: "border border-dashed border-lilac bg-lilac/12 text-lilac",
} as const;

function FieldBadge({
  kind,
  label,
}: {
  kind: keyof typeof BADGE_TEST_IDS;
  label: string;
}) {
  return (
    <span
      data-testid={BADGE_TEST_IDS[kind]}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold leading-tight ${BADGE_TONES[kind]}`}
    >
      {kind === "unread" ? <UnreadIcon /> : <WarningTriangleIcon />}
      <span>{label}</span>
    </span>
  );
}

/** Liste satırı çerçevesi: hata > okunamadı > zorunlu boş > düşük güven. */
function rowFrame({
  error,
  unread,
  low,
}: {
  error: boolean;
  unread: boolean;
  low: boolean;
}): string {
  if (error) return "border border-danger/75 bg-danger/[0.06]";
  if (unread) return "border border-dashed border-lilac/80 bg-lilac/[0.06]";
  if (low) return "border border-warn/65 bg-warn/[0.05]";
  return "border border-cream/12 bg-night-deep/40";
}

/**
 * Satır kapağı. Gerçek kapak (`/kapak/<id>`) önce arka planda yüklenir; yüklenene
 * kadar ve yüklenemezse desenli kapak kalır, böylece görsel gelirken titreme veya
 * boyut değişimi olmaz. Ad zaten yanındaki alanda yazılı olduğu için dekoratiftir.
 */
function ReviewCover({
  name,
  imageUrl,
  kind,
  className,
}: {
  name: string;
  imageUrl: string | undefined;
  kind: "artist" | "track";
  className: string;
}) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!imageUrl) return;
    let cancelled = false;
    const probe = new Image();
    probe.onload = () => {
      if (!cancelled) setLoadedUrl(imageUrl);
    };
    probe.src = imageUrl;
    return () => {
      cancelled = true;
      probe.onload = null;
    };
  }, [imageUrl]);

  const shown = imageUrl && loadedUrl === imageUrl ? imageUrl : undefined;
  return (
    <div
      aria-hidden="true"
      data-testid={`review-${kind}-cover`}
      data-cover={shown ? "real" : "pattern"}
      className="shrink-0"
    >
      <CoverArt name={name} imageUrl={shown} className={className} />
    </div>
  );
}

function LockIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      className="size-3.5 shrink-0 text-cream/55"
    >
      <rect x="4" y="9" width="12" height="8.5" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M7 9V6.6a3 3 0 0 1 6 0V9" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

/**
 * Görselden okunan, düzenlenemeyen değer. `<output>` etiketlenebilir bir
 * öğedir: adı görünür `<label htmlFor>` ya da `aria-label` ile verilir.
 */
function LockedValue({
  id,
  label,
  value,
  className = "",
}: {
  id?: string;
  label?: string;
  value: string;
  className?: string;
}) {
  return (
    <output
      id={id}
      aria-label={label}
      aria-live="off"
      data-locked="true"
      className={`flex min-h-10 min-w-0 items-center gap-2 rounded-xl border border-cream/12 bg-night-deep/60 px-3 py-2 text-sm font-semibold text-cream ${className}`}
    >
      <span className="min-w-0 flex-1 break-words">{value}</span>
      <LockIcon />
    </output>
  );
}

/**
 * Görselden okunamayan ve yazılamayan değer. Kilitli değer gibi `<output>`
 * kullanılır (etiketlenebilir, düzenlenemez); yanındaki metin ne yapılacağını söyler.
 */
function UnreadValue({
  id,
  describedBy,
  tone,
}: {
  id: string;
  describedBy: string;
  tone: "danger" | "muted";
}) {
  return (
    <output
      id={id}
      aria-live="off"
      aria-describedby={describedBy}
      data-unread-section="true"
      className={`flex min-h-10 min-w-0 items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-sm font-semibold ${
        tone === "danger"
          ? "border-danger/75 bg-danger/[0.06] text-danger"
          : "border-cream/25 bg-night-deep/40 text-cream/70"
      }`}
    >
      <span className="min-w-0 flex-1">Okunamadı</span>
      <UnreadIcon />
    </output>
  );
}

function formatRetryWait(seconds: number): string {
  if (seconds >= 120) {
    return `Yaklaşık ${Math.ceil(seconds / 60)} dakika sonra tekrar dene.`;
  }
  return `${seconds} saniye sonra tekrar dene.`;
}

export function ReviewStep({
  headingRef,
  faculties,
  ocrDraft,
  ocrYear,
  unreadableNotices,
  readConflicts,
  firstName,
  lastName,
  facultyId,
  departmentId,
  classYear,
  artists,
  tracks,
  kvkkConsent,
  botCheckPayload,
  botCheckResetKey,
  submitting,
  submitError,
  staleDeploy,
  staleButtonRef,
  errorFocusKey,
  onFacultyChange,
  onDepartmentChange,
  onClassYearChange,
  onPersonNameChange,
  onArtistChange,
  onArtistAdd,
  onArtistRemove,
  onTrackTitleChange,
  onTrackArtistChange,
  onTrackAdd,
  onTrackRemove,
  onKvkkChange,
  onBotCheckPayload,
  onBack,
  onSubmit,
}: ReviewStepProps) {
  const fieldErrors = submitError?.fieldErrors ?? {};
  const personNameErrors: PersonNameErrors = {};
  for (const field of PERSON_NAME_FIELDS) {
    const message = fieldErrors[field];
    if (message) personNameErrors[field] = message;
  }
  const formRef = useRef<HTMLFormElement>(null);
  const blockedNoticeRef = useRef<HTMLDivElement>(null);
  const staleNoticeRef = useRef<HTMLDivElement>(null);
  const artistNames = artists.map((artist) => artist.value);
  const { artistCover, trackCover } = useCoverPreview(artistNames, tracks);
  const departmentOptions =
    faculties.find((f) => f.id === facultyId)?.departments ?? [];

  // Doğrulama hatasından sonra ilk hatalı alanı görünür yapıp odaklan.
  useEffect(() => {
    if (errorFocusKey === 0) return;
    const firstInvalid = formRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    if (!firstInvalid) return;
    firstInvalid.scrollIntoView({ block: "center", behavior: "smooth" });
    firstInvalid.focus({ preventScroll: true });
  }, [errorFocusKey]);

  // Okunmayan bölüm kapalıdır: satırı, ekleme düğmesi ve yazılabilir alanı yoktur.
  const sections = readSections(ocrDraft);
  // Uzun mesaj bölümün kendi notunda; gönder düğmesinin yanında yalnız kısa nedenler.
  const blockingReasons = requiredUnreadReasons(sections, readConflicts);
  const submitBlocked = blockingReasons.length > 0;
  // Engelli gönderim nedenini söyleyen uyarı: site güncellendiyse yenileme uyarısı,
  // değilse okunmayan zorunlu bölümler. Bu hâllerde düğme `aria-disabled` olur
  // (odaklanabilir kalır, nedeni okunur) ve basınca odak uyarıya taşınır.
  const blockedNoticeId = staleDeploy
    ? "review-stale-deploy"
    : submitBlocked
      ? "review-submit-blocked"
      : null;
  function handleSubmit(event: FormEvent) {
    const notice = staleDeploy ? staleNoticeRef.current : blockedNoticeRef.current;
    guardBlockedSubmit(event, blockedNoticeId !== null, notice, onSubmit);
  }

  const lowConfidenceCount =
    artists.filter((a) => a.confidence === "low" && Boolean(a.value.trim())).length +
    tracks.filter((t) => t.confidence === "low" && !isUnreadTrackBlank(t)).length;

  const unreadCount =
    artists.filter(isUnreadArtistBlank).length +
    tracks.filter(isUnreadTrackBlank).length;

  const missingRequiredCount =
    tracks.filter(
      (t) =>
        ((t.missingArtist || Boolean(t.title.trim())) && !t.artist.trim()) ||
        (Boolean(t.artist.trim()) && !t.title.trim()),
    ).length;

  const hasWrongYear = ocrYear !== null && ocrYear !== EXPECTED_WRAPPED_YEAR;

  // Görselden okunan alanlar salt okunurdur (bkz. `applyOcrLocks`).
  const lockDraft = ocrDraft;
  const minutesLock = lockedMinutesValue(lockDraft);
  const genreLock = lockedGenreValue(lockDraft);
  const canAddArtists = canAddListRows(artists, sections.artists);
  const canAddTracks = canAddListRows(tracks, sections.tracks);

  const attentionParts = [
    lowConfidenceCount > 0 ? `${lowConfidenceCount} alanda okuma kesin değil` : null,
    unreadCount > 0 ? `${unreadCount} sıra görsellerden okunamadı` : null,
    missingRequiredCount > 0 ? `${missingRequiredCount} zorunlu alan eksik` : null,
  ].filter((part): part is string => part !== null);
  // Okunan bölümde kilitli satır silinemediği için kilitsiz satırın yanında her zaman
  // kilitli bir satır kalır; son sanatçıyı silme durumu oluşmaz.
  const canRemoveArtistRow = (artist: EditableArtist, index: number) =>
    lockedArtistValue(lockDraft, artist.ocrSlot) === null &&
    !isUnreadGapRow(artists, index, artist.unread);
  // Silme yalnız işaretli satırlardan en az biri gerçekten silinebiliyorsa önerilir.
  const hasRemovableFlaggedRow =
    artists.some(
      (artist, index) =>
        !artist.value.trim() && artist.unread && canRemoveArtistRow(artist, index),
    ) ||
    tracks.some(
      (t, index) =>
        (isUnreadTrackBlank(t) ||
          ((t.missingArtist || Boolean(t.title.trim())) && !t.artist.trim()) ||
          (Boolean(t.artist.trim()) && !t.title.trim())) &&
        canRemoveTrackRow(lockDraft, tracks, index),
    );
  const attentionAction =
    unreadCount > 0 || missingRequiredCount > 0
      ? hasRemovableFlaggedRow
        ? "İşaretli boş alanları tamamla ya da gereksiz satırı sil; “Kontrol et” etiketli yerleri görselle karşılaştır."
        : "İşaretli boş alanları tamamla; “Kontrol et” etiketli yerleri görselle karşılaştır."
      : "“Kontrol et” etiketli yerleri görselle karşılaştır.";

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className={ui.panel}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={ui.eyebrow}>
            Adım 3 / 3
          </p>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className={ui.stepHeading}
          >
            Kontrol et
          </h1>
          <p className={ui.lead}>
            Ekran görüntülerinden okunan veriler aşağıda. Görselden okunan alanlar
            kilitli; yalnızca okunan listelerdeki boş alanları (eksik sıra, şarkı
            adı ya da sanatçısı) tamamlayabilirsin.
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-lilac/15 px-3 py-1 text-xs font-semibold text-lilac ring-1 ring-lilac/50">
          Görselden okundu
        </span>
      </div>

      {/* OCR uyarı bantları */}
      {(hasWrongYear ||
        unreadableNotices.length > 0 ||
        attentionParts.length > 0) && (
          <div className="space-y-2.5">
            {hasWrongYear && (
              <div
                role="status"
                className={`${ui.noticeTone.warn} flex items-start gap-2.5 text-xs font-semibold sm:text-sm`}
              >
                <span className="mt-0.5 text-warn">
                  <WarningTriangleIcon />
                </span>
                <p>
                  Görsellerde {ocrYear} yılı görünüyor. {EXPECTED_WRAPPED_YEAR}{" "}
                  Wrapped kartlarını yüklediğinden emin ol.
                </p>
              </div>
            )}

            {unreadableNotices.length > 0 && (
              <div
                role="status"
                className={`${ui.noticeTone.warn} space-y-1.5 text-xs sm:text-sm`}
              >
                <p className="flex items-center gap-2 font-semibold">
                  <span className="text-warn"><WarningTriangleIcon /></span>
                  <span>Bazı görseller okunamadı</span>
                </p>
                <ul className="list-disc space-y-0.5 pl-6 text-xs text-cream/85">
                  {unreadableNotices.map((notice) => (
                    <li key={notice}>{notice}</li>
                  ))}
                </ul>
                <p className="text-xs text-cream/80">
                  Bu görsellerdeki bilgiler eksik kalmış olabilir. Daha net ekran
                  görüntülerini “Görselleri değiştir” ile ekleyip yeniden okut.
                </p>
              </div>
            )}

            {attentionParts.length > 0 && (
              <div
                role="status"
                data-testid="ocr-attention-banner"
                className={`${ui.noticeTone.info} flex items-start gap-2.5 text-xs font-semibold sm:text-sm`}
              >
                <span className="mt-0.5 text-lilac">
                  <WarningTriangleIcon />
                </span>
                <p>
                  {attentionParts.join(", ")}. {attentionAction}
                </p>
              </div>
            )}
          </div>
        )}

      <div
        data-testid="ocr-locked-notice"
        className={`${ui.subPanel} flex flex-col gap-3 py-3! sm:flex-row sm:items-center sm:justify-between`}
      >
        <p className="flex items-start gap-2 text-xs leading-relaxed text-cream/85 sm:text-sm">
          <span className="mt-0.5"><LockIcon /></span>
          <span>
            Görselden okunan alanlar değiştirilemez; yalnız okunan listelerdeki boş
            alanları (eksik sıra, şarkı adı ya da sanatçısı) doldurabilirsin. Eksik
            ya da yanlışsa görselleri değiştirip yeniden okut.
          </span>
        </p>
        <button
          type="button"
          disabled={submitting}
          onClick={onBack}
          className={`${ui.smallSecondaryButton} h-11! shrink-0`}
        >
          Görselleri değiştir
        </button>
      </div>

      {/* Fakülte, bölüm & sınıf hızlı düzenleme: fakülte + bölüm yan yana, sınıf tam satır */}
      <div className={`${ui.subPanel} grid gap-4 sm:grid-cols-2`}>
        <div className="space-y-1.5">
          <label
            htmlFor="review-faculty"
            className={ui.label}
          >
            Fakülte <span className={ui.requiredMark}>*</span>
          </label>
          <select
            id="review-faculty"
            value={facultyId}
            aria-invalid={Boolean(fieldErrors.facultyId) || undefined}
            aria-describedby={
              fieldErrors.facultyId ? "review-faculty-error" : undefined
            }
            onChange={(event) => onFacultyChange(event.target.value)}
            className={ui.field(fieldErrors.facultyId ? "error" : "default")}
          >
            <option value="">Fakülte seç…</option>
            {faculties.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          {fieldErrors.facultyId && (
            <p
              id="review-faculty-error"
              className={ui.errorText}
            >
              <WarningTriangleIcon />
              <span>{fieldErrors.facultyId}</span>
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="review-department"
            className={ui.label}
          >
            Bölüm <span className={ui.requiredMark}>*</span>
          </label>
          <select
            id="review-department"
            value={departmentId}
            disabled={!facultyId}
            aria-invalid={Boolean(fieldErrors.departmentId) || undefined}
            aria-describedby={
              fieldErrors.departmentId ? "review-department-error" : undefined
            }
            onChange={(event) => onDepartmentChange(event.target.value)}
            className={ui.field(fieldErrors.departmentId ? "error" : "default")}
          >
            <option value="">
              {facultyId ? "Bölüm seç…" : "Önce fakülte seç…"}
            </option>
            {departmentOptions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {fieldErrors.departmentId && (
            <p
              id="review-department-error"
              className={ui.errorText}
            >
              <WarningTriangleIcon />
              <span>{fieldErrors.departmentId}</span>
            </p>
          )}
        </div>

        <div className="space-y-1.5 sm:col-span-2">
          <label
            htmlFor="review-class-year"
            className={ui.label}
          >
            Sınıf <span className={ui.optional}>(isteğe bağlı)</span>
          </label>
          <select
            id="review-class-year"
            value={classYear}
            aria-invalid={Boolean(fieldErrors.classYear) || undefined}
            aria-describedby={
              fieldErrors.classYear ? "review-class-year-error" : undefined
            }
            onChange={(event) =>
              onClassYearChange(event.target.value as ClassYear | "")
            }
            className={ui.field(fieldErrors.classYear ? "error" : "default")}
          >
            <option value="">Belirtmek istemiyorum</option>
            {CLASS_YEARS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
          {fieldErrors.classYear && (
            <p
              id="review-class-year-error"
              className={ui.errorText}
            >
              <WarningTriangleIcon />
              <span>{fieldErrors.classYear}</span>
            </p>
          )}
        </div>

        <div className="min-w-0 sm:col-span-2">
          <PersonNameFields
            idPrefix="review"
            firstName={firstName}
            lastName={lastName}
            errors={personNameErrors}
            disabled={submitting}
            onChange={onPersonNameChange}
          />
        </div>
      </div>

      {/* Dakika + Top Tür: yalnızca görselden okunur, hiçbir koşulda yazılmaz */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <label
              htmlFor="review-minutes"
              className={ui.label}
            >
              Dinleme dakikası <span className={ui.requiredMark}>*</span>
            </label>
            {minutesLock === null && (
              <FieldBadge kind="missing" label="Okunamadı — zorunlu" />
            )}
          </div>
          {minutesLock !== null ? (
            <LockedValue
              id="review-minutes"
              value={`${formatNumber(minutesLock)} dakika`}
              className="tabular-nums"
            />
          ) : (
            <UnreadValue
              id="review-minutes"
              describedBy="review-minutes-unread"
              tone="danger"
            />
          )}
          {minutesLock === null ? (
            <p
              id="review-minutes-unread"
              data-testid="minutes-unread"
              className={ui.errorText}
            >
              <WarningTriangleIcon />
              <span>{minutesUnreadMessage(readConflicts)}</span>
            </p>
          ) : fieldErrors.minutes ? (
            <p
              id="review-minutes-error"
              className={ui.errorText}
            >
              <WarningTriangleIcon />
              <span>{fieldErrors.minutes}</span>
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <label
              htmlFor="review-genre"
              className={ui.label}
            >
              Top tür{" "}
              <span className={ui.optional}>(isteğe bağlı)</span>
            </label>
          </div>
          {genreLock !== null ? (
            <LockedValue id="review-genre" value={genreLock} />
          ) : (
            <UnreadValue
              id="review-genre"
              describedBy="review-genre-unread"
              tone="muted"
            />
          )}
          {genreLock === null ? (
            <p
              id="review-genre-unread"
              data-testid="genre-unread"
              className={ui.hint}
            >
              {genreUnreadNote(readConflicts)}
            </p>
          ) : fieldErrors.topGenre ? (
            <p
              id="review-genre-error"
              className={ui.errorText}
            >
              <WarningTriangleIcon />
              <span>{fieldErrors.topGenre}</span>
            </p>
          ) : null}
        </div>
      </div>

      {/* Top 5 Sanatçılar */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="headline-x text-base text-salmon">
                Top sanatçılar (1–{MAX_LIST_ITEMS}){" "}
                <span className={ui.requiredMark}>*</span>
              </h2>
              {!sections.artists && (
                <FieldBadge kind="missing" label="Okunamadı — zorunlu" />
              )}
            </div>
            {sections.artists && (
              <p className="mt-1 text-xs text-cream/75">
                {canAddArtists
                  ? "Sıra, görselde okunan sıradır. Okunamayan son sıraları sona ekleyebilirsin."
                  : "Sıra, görselde okunan sıradır."}
              </p>
            )}
          </div>
          {canAddArtists && (
            <button
              type="button"
              onClick={onArtistAdd}
              className={ui.smallAccentButton}
            >
              + Sanatçı ekle
            </button>
          )}
        </div>

        {!sections.artists ? (
          <div
            data-testid="artists-unread"
            className={`${ui.noticeTone.danger} flex items-start gap-2.5 text-xs font-semibold sm:text-sm`}
          >
            <span className="mt-0.5 text-danger">
              <WarningTriangleIcon />
            </span>
            <p>{artistsUnreadMessage(readConflicts)}</p>
          </div>
        ) : (
          <>
        {fieldErrors.topArtists && (
          <p
            role="alert"
            className={ui.errorText}
          >
            <WarningTriangleIcon />
            <span>{fieldErrors.topArtists}</span>
          </p>
        )}

        <ol className="space-y-2.5">
          {artists.map((artist, index) => {
            const rowError = fieldErrors[`topArtists.${index}`];
            const isBlank = !artist.value.trim();
            const isUnread = isUnreadArtistBlank(artist);
            const isLow = artist.confidence === "low" && !isBlank;
            const lockedValue = lockedArtistValue(lockDraft, artist.ocrSlot);
            const mustFill = isUnreadGapRow(artists, index, artist.unread);
            const removable = canRemoveArtistRow(artist, index);
            const hintId = `artist-hint-${artist.id}`;
            const errorId = `artist-error-${artist.id}`;

            return (
              <li
                key={artist.id}
                data-confidence={isLow ? "low" : undefined}
                data-unread={isUnread || undefined}
                className={`space-y-2 rounded-2xl p-2.5 sm:p-3 ${rowFrame({
                  error: Boolean(rowError),
                  unread: isUnread,
                  low: isLow,
                })}`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="w-5 shrink-0 text-center text-sm font-semibold text-cream/80 tabular-nums">
                      {index + 1}
                    </span>
                    <ReviewCover
                      kind="artist"
                      name={artist.value || `Sanatçı ${index + 1}`}
                      imageUrl={artistCover(artist.value)}
                      className="size-10 rounded-lg ring-1 ring-cream/20 sm:size-12"
                    />
                    {lockedValue !== null ? (
                      <LockedValue
                        label={`${index + 1}. sanatçı`}
                        value={lockedValue}
                        className="flex-1"
                      />
                    ) : (
                    <input
                      type="text"
                      aria-label={`${index + 1}. sanatçı`}
                      maxLength={MAX_NAME_LENGTH}
                      placeholder={
                        isUnread
                          ? `${index + 1}. sıra okunamadı — doldur`
                          : `${index + 1}. sanatçı adı`
                      }
                      value={artist.value}
                      data-confidence={isLow ? "low" : undefined}
                      aria-required={isUnread || undefined}
                      aria-invalid={Boolean(rowError) || undefined}
                      aria-describedby={
                        rowError
                          ? errorId
                          : isLow || isUnread
                            ? hintId
                            : undefined
                      }
                      onChange={(event) =>
                        onArtistChange(artist.id, event.target.value)
                      }
                      className={`${ui.field(
                        rowError
                          ? "error"
                          : isUnread
                            ? "unread"
                            : isLow
                              ? "low"
                              : "default",
                        "h-10",
                      )} w-auto! min-w-0 flex-1 px-3!`}
                    />
                    )}
                    {removable && (
                      <button
                        type="button"
                        disabled={submitting}
                        aria-label={`${index + 1}. sanatçıyı sil`}
                        onClick={() => onArtistRemove(artist.id)}
                        className={`${ui.iconButton} shrink-0`}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                {isUnread ? (
                  <div
                    id={rowError ? errorId : hintId}
                    className="flex flex-wrap items-center gap-2 pl-7 text-xs font-medium text-cream/85 sm:pl-21"
                  >
                    <FieldBadge
                      kind="unread"
                      label={removable ? UNREAD_BADGE_LABEL : UNREAD_GAP_BADGE_LABEL}
                    />
                    <span className={rowError ? "font-semibold text-danger" : undefined}>
                      {rowError ??
                        (mustFill
                          ? "Bu sıra görsellerden okunamadı; Wrapped kartından bakıp yaz. Sonraki sıralar kaymasın diye bu satır silinemez."
                          : removable
                            ? "Bu sıra görsellerden okunamadı; Wrapped kartından bakıp yaz ya da satırı sil."
                            : "Bu sıra görsellerden okunamadı; Wrapped kartından bakıp yaz.")}
                    </span>
                  </div>
                ) : rowError ? (
                  <p
                    id={errorId}
                    className={`${ui.errorText} pl-7 sm:pl-21`}
                  >
                    <WarningTriangleIcon />
                    <span>{rowError}</span>
                  </p>
                ) : isLow ? (
                  <div
                    id={hintId}
                    className="flex flex-wrap items-center gap-2 pl-7 text-xs font-medium text-cream/85 sm:pl-21"
                  >
                    <FieldBadge kind="low" label="Kontrol et" />
                    <span>Okuma kesin değil — görselle karşılaştır.</span>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
          </>
        )}
      </div>

      {/* Top 5 Şarkılar */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="headline-x text-base text-salmon">
              Top şarkılar (0–{MAX_LIST_ITEMS})
            </h2>
            {sections.tracks && (
              <p className="mt-1 text-xs text-cream/75">
                {canAddTracks
                  ? "Sıra, görselde okunan sıradır. Okunamayan son sıraları sona ekleyebilirsin."
                  : "Sıra, görselde okunan sıradır."}
              </p>
            )}
          </div>
          {canAddTracks && (
            <button
              type="button"
              onClick={onTrackAdd}
              className={ui.smallAccentButton}
            >
              + Şarkı ekle
            </button>
          )}
        </div>

        {fieldErrors.topTracks && (
          <p
            role="alert"
            className={ui.errorText}
          >
            <WarningTriangleIcon />
            <span>{fieldErrors.topTracks}</span>
          </p>
        )}

        {!sections.tracks ? (
          <p
            data-testid="tracks-unread"
            className="rounded-2xl border border-dashed border-cream/30 px-4 py-3 text-xs text-cream/75"
          >
            {tracksUnreadNote(readConflicts)}
          </p>
        ) : (
          <ol className="space-y-3">
            {tracks.map((track, index) => {
              const titleErr = fieldErrors[`topTracks.${index}.title`];
              const artistErr = fieldErrors[`topTracks.${index}.artist`];
              const needsArtist =
                (track.missingArtist || Boolean(track.title.trim())) &&
                !track.artist.trim();
              const needsTitle =
                Boolean(track.artist.trim()) && !track.title.trim();
              const isUnread = isUnreadTrackBlank(track);
              const isLow = track.confidence === "low" && !isUnread;
              const locks = lockedTrackFields(lockDraft, track.ocrSlot);
              const mustFill = isUnreadGapRow(tracks, index, track.unread);
              const removable = canRemoveTrackRow(lockDraft, tracks, index);
              const titleErrorId = `track-title-err-${track.id}`;
              const artistErrorId = `track-artist-err-${track.id}`;
              const trackHintId = `track-hint-${track.id}`;

              return (
                <li
                  key={track.id}
                  data-confidence={isLow ? "low" : undefined}
                  data-unread={isUnread || undefined}
                  className={`space-y-2.5 rounded-2xl p-3 ${rowFrame({
                    error: Boolean(titleErr || artistErr) || needsArtist || needsTitle,
                    unread: isUnread,
                    low: isLow,
                  })}`}
                >
                  <div className="flex gap-3">
                    <ReviewCover
                      kind="track"
                      name={track.title || `Şarkı ${index + 1}`}
                      imageUrl={trackCover(track.title, track.artist)}
                      className="size-14 rounded-lg ring-1 ring-cream/20 sm:size-16"
                    />
                    <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-cream/80 tabular-nums">
                        #{index + 1} şarkı
                      </span>
                      {isUnread && (
                        <FieldBadge
                          kind="unread"
                          label={mustFill ? UNREAD_GAP_BADGE_LABEL : UNREAD_BADGE_LABEL}
                        />
                      )}
                      {isLow && <FieldBadge kind="low" label="Kontrol et" />}
                      {needsArtist && (
                        <FieldBadge kind="missing" label="Sanatçı eksik" />
                      )}
                      {needsTitle && (
                        <FieldBadge kind="missing" label="Şarkı adı eksik" />
                      )}
                    </div>

                    {removable && (
                      <button
                        type="button"
                        disabled={submitting}
                        aria-label={`${index + 1}. şarkıyı sil`}
                        onClick={() => onTrackRemove(track.id)}
                        className={`${ui.iconButton} shrink-0`}
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                    <div>
                      {locks.title !== null ? (
                        <LockedValue label={`${index + 1}. şarkı adı`} value={locks.title} />
                      ) : (
                      <input
                        type="text"
                        aria-label={`${index + 1}. şarkı adı`}
                        maxLength={MAX_NAME_LENGTH}
                        placeholder={
                          isUnread ? "Sıra okunamadı — şarkı adını yaz" : "Şarkı adı"
                        }
                        value={track.title}
                        data-confidence={isLow ? "low" : undefined}
                        aria-required={isUnread || undefined}
                        aria-invalid={Boolean(titleErr) || undefined}
                        aria-describedby={
                          titleErr
                            ? titleErrorId
                            : isLow || isUnread
                              ? trackHintId
                              : undefined
                        }
                        onChange={(event) =>
                          onTrackTitleChange(track.id, event.target.value)
                        }
                        className={`${ui.field(
                          titleErr || needsTitle
                            ? "error"
                            : isUnread
                              ? "unread"
                              : isLow
                                ? "low"
                                : "default",
                          "h-10",
                        )} px-3!`}
                      />
                      )}
                      {titleErr && (
                        <p
                          id={titleErrorId}
                          className={`${ui.errorText} mt-1`}
                        >
                          <WarningTriangleIcon />
                          <span>{titleErr}</span>
                        </p>
                      )}
                    </div>

                    <div>
                      {locks.artist !== null ? (
                        <LockedValue
                          label={`${index + 1}. şarkının sanatçısı`}
                          value={locks.artist}
                        />
                      ) : (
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
                        data-confidence={isLow ? "low" : undefined}
                        aria-invalid={Boolean(artistErr) || undefined}
                        aria-describedby={
                          artistErr
                            ? artistErrorId
                            : needsArtist || isUnread || isLow
                              ? trackHintId
                              : undefined
                        }
                        onChange={(event) =>
                          onTrackArtistChange(track.id, event.target.value)
                        }
                        className={`${ui.field(
                          artistErr || needsArtist
                            ? "error"
                            : isUnread
                              ? "unread"
                              : isLow
                                ? "low"
                                : "default",
                          "h-10",
                        )} px-3!`}
                      />
                      )}
                      {artistErr && (
                        <p
                          id={artistErrorId}
                          className={`${ui.errorText} mt-1`}
                        >
                          <WarningTriangleIcon />
                          <span>{artistErr}</span>
                        </p>
                      )}
                    </div>
                  </div>
                    </div>
                  </div>

                  {(needsArtist || isUnread || isLow) && !artistErr && !titleErr && (
                    <p
                      id={trackHintId}
                      className={`${ui.hint} sm:pl-19`}
                    >
                      {isUnread
                        ? mustFill
                          ? "Bu sıra görsellerden okunamadı; Wrapped kartından bakıp şarkı adını ve sanatçısını yaz. Sonraki sıralar kaymasın diye bu satır silinemez."
                          : "Bu sıra görsellerden okunamadı; Wrapped kartından bakıp şarkı adını ve sanatçısını yaz ya da satırı sil."
                        : needsArtist
                          ? removable
                            ? "Sanatçı okunamadı; doldur veya bu şarkıyı sil."
                            : "Sanatçı okunamadı; Wrapped kartından bakıp doldur."
                          : "Okuma kesin değil — görselle karşılaştır."}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Gönderim için taze, tek kullanımlık bot doğrulaması (ALTCHA, kendi sunucumuz) */}
      <div className={`space-y-2 ${ui.divider}`}>
        <BotCheckWidget resetKey={botCheckResetKey} onPayload={onBotCheckPayload} />
      </div>

      {/* KVKK onay kutusu (baştan işaretsiz) */}
      <div className={ui.subPanel}>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            id="kvkk-consent"
            name="kvkkConsent"
            type="checkbox"
            checked={kvkkConsent}
            disabled={submitting}
            onChange={(event) => onKvkkChange(event.target.checked)}
            className="mt-0.5 size-5 shrink-0 accent-salmon [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-salmon"
          />
          <span className="text-xs leading-relaxed text-cream sm:text-sm">
            Bu formda onayladığım sanatçı ve şarkı adlarının, dakikanın, türün,
            fakültemin ve sınıfımın{" "}
            <Link
              href="/kvkk"
              target="_blank"
              rel="noopener noreferrer"
              className={ui.textLink}
            >
              KVKK Aydınlatma Metni
            </Link>{" "}
            kapsamında işlenmesini onaylıyorum.
          </span>
        </label>
        {/* Gönderim başka nedenle engelliyken kutu tek başına bir şey açmaz: ipucu gizlenir. */}
        {!kvkkConsent && blockedNoticeId === null && (
          <p
            data-testid="kvkk-consent-hint"
            className="mt-2 pl-8 text-xs font-medium text-cream/75"
          >
            Göndermek için KVKK onay kutusunu işaretle.
          </p>
        )}
      </div>

      {/* Site güncellendi: eski sekmenin gönderimi tanınmaz, yalnız yenileme düzeltir */}
      {staleDeploy && (
        <StaleDeployNotice
          id="review-stale-deploy"
          ref={staleNoticeRef}
          buttonRef={staleButtonRef}
          tabIndex={-1}
          className={`${ui.noticeTone.danger} space-y-2.5 p-4! text-sm`}
          messageClassName="font-semibold"
          detail={UPLOAD_RELOAD_NOTE}
          detailClassName="text-xs font-medium text-cream/85"
          buttonClassName={ui.smallPrimaryButton}
        />
      )}

      {/* Gönderim hatası */}
      {submitError && !staleDeploy && (
        <div
          role="alert"
          className={`${ui.noticeTone.danger} space-y-2.5 p-4! text-sm`}
        >
          <p className="flex items-start gap-2 font-semibold">
            <span className="mt-0.5 text-danger">
              <WarningTriangleIcon />
            </span>
            <span>{submitError.message}</span>
          </p>
          {submitError.code === "rate_limited" &&
            submitError.retryAfterSeconds !== undefined && (
              <p className="pl-5 text-xs font-medium text-cream/85">
                {formatRetryWait(submitError.retryAfterSeconds)}
              </p>
            )}
          {submitError.code === "already_submitted" && submitError.cardPath && (
            <Link
              href={submitError.cardPath}
              className={ui.smallPrimaryButton}
            >
              Kartını gör →
            </Link>
          )}
        </div>
      )}

      {/* Okunmayan zorunlu bölüm yazılarak tamamlanamaz: gönderim kapalı, kısa nedeni burada;
          ayrıntı bölümün kendi notunda. Yol: üstteki “Görselleri değiştir” ya da “← Geri”
          (ikisi de 2. adıma döner). Gönder'e basınca odak buraya taşınır. */}
      {submitBlocked && (
        <div
          ref={blockedNoticeRef}
          id="review-submit-blocked"
          tabIndex={-1}
          role="status"
          data-testid="submit-blocked-notice"
          className={`${ui.noticeTone.danger} space-y-2.5 p-4! text-sm`}
        >
          <p className="flex items-start gap-2 font-semibold">
            <span className="mt-0.5 text-danger">
              <WarningTriangleIcon />
            </span>
            <span>Gönderemezsin: zorunlu bilgiler okunamadı ya da görseller birbirini tutmuyor.</span>
          </p>
          <ul className="list-disc space-y-1 pl-9 text-xs font-medium text-cream/85">
            {blockingReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}

      <div className={`flex flex-wrap items-center justify-between gap-3 ${ui.divider}`}>
        <button
          type="button"
          disabled={submitting}
          onClick={onBack}
          className={ui.secondaryButton}
        >
          ← Geri
        </button>
        <button
          type="submit"
          disabled={blockedNoticeId === null && (submitting || !botCheckPayload || !kvkkConsent)}
          aria-disabled={blockedNoticeId !== null || undefined}
          aria-describedby={blockedNoticeId ?? undefined}
          className={ui.primaryButton}
        >
          {submitting ? "Kaydediliyor…" : "Gönder ve kartımı oluştur"}
        </button>
      </div>
    </form>
  );
}
