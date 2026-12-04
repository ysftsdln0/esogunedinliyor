"use client";

import Link from "next/link";
import type { ChangeEvent, DragEvent, RefObject } from "react";
import { EqualizerBars } from "@/components/story/StoryDecor";
import * as ui from "@/components/upload/ui";
import { WrappedCardExamples } from "@/components/upload/WrappedCardExamples";
import { ACCEPTED_IMAGE_TYPES, ERROR_MESSAGES, MAX_IMAGES } from "@/lib/upload-contract";

export type SelectedImageStatus =
  | "pending"
  | "reading"
  | "done"
  | "unreadable"
  | "heic";

export interface SelectedImageItem {
  id: string;
  file: File;
  previewUrl: string;
  status: SelectedImageStatus;
}

export interface OcrStepError {
  code: string;
  message: string;
  retryable: boolean;
}

/** Okuma ilerlemesi: biten (okunan ya da okunamayan) görsel / toplam okunabilir görsel. */
export interface OcrProgressSummary {
  finished: number;
  total: number;
}

interface OcrStepProps {
  headingRef: RefObject<HTMLHeadingElement | null>;
  /**
   * Sunucuda görsel okuma yapılandırılmış mı? Değilse "okuma kullanılamıyor"
   * durumu gösterilir; elle giriş yoktur.
   */
  imageReadEnabled: boolean;
  /** Okumanın yeniden açılıp açılmadığı sunucudan yeniden soruluyor. */
  readAvailabilityChecking: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  images: SelectedImageItem[];
  dragActive: boolean;
  ocrRunning: boolean;
  ocrProgress: OcrProgressSummary | null;
  ocrCancelled: boolean;
  ocrError: OcrStepError | null;
  selectionNotice: string | null;
  onDragActiveChange: (active: boolean) => void;
  onFileInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onDropFiles: (event: DragEvent<HTMLDivElement>) => void;
  onPickAppend: () => void;
  onPickReplace: () => void;
  onRemoveImage: (id: string) => void;
  onClearImages: () => void;
  onRunOcr: () => void;
  onCancelOcr: () => void;
  /** Görsel okumanın açılıp açılmadığını sunucudan yeniden sorar. */
  onRetryReadAvailability: () => void;
  onBack: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function WarningIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      className="size-4 shrink-0"
    >
      <path
        d="M10 3.2L2.5 16.5h15L10 3.2z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M10 8v4M10 14.3h.01"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function statusBadgeMeta(item: SelectedImageItem): {
  label: string;
  toneClass: string;
} {
  switch (item.status) {
    case "reading":
      return {
        label: "Okunuyor…",
        toneClass: "bg-lilac text-night",
      };
    case "done":
      return {
        label: "Okundu ✓",
        toneClass: "bg-mint text-night",
      };
    case "heic":
      return {
        label: "HEIC desteklenmez",
        toneClass: "bg-danger text-night",
      };
    case "unreadable":
      return {
        label: "Okunamadı",
        toneClass: "bg-danger text-night",
      };
    default:
      return {
        label: "Bekliyor",
        toneClass: "bg-cream text-night",
      };
  }
}

export function OcrStep({
  headingRef,
  imageReadEnabled,
  readAvailabilityChecking,
  fileInputRef,
  images,
  dragActive,
  ocrRunning,
  ocrProgress,
  ocrCancelled,
  ocrError,
  selectionNotice,
  onDragActiveChange,
  onFileInputChange,
  onDropFiles,
  onPickAppend,
  onPickReplace,
  onRemoveImage,
  onClearImages,
  onRunOcr,
  onCancelOcr,
  onRetryReadAvailability,
  onBack,
}: OcrStepProps) {
  const hasReadableImages = images.some((item) => item.status !== "heic");

  if (!imageReadEnabled) {
    return (
      <div className={ui.panel}>
        <div>
          <p className={ui.eyebrow}>
            Adım 2 / 3
          </p>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className={ui.stepHeading}
          >
            Wrapped’ın
          </h1>
        </div>

        <div
          role="alert"
          data-testid="read-unavailable-notice"
          className={`${ui.noticeTone.warn} flex items-start gap-2.5 p-4! text-sm`}
        >
          <span className="mt-0.5 text-warn">
            <WarningIcon />
          </span>
          <p className="font-semibold leading-snug">{ERROR_MESSAGES.read_unavailable}</p>
        </div>

        <div className={`flex flex-wrap items-center justify-between gap-3 ${ui.divider}`}>
          <button
            type="button"
            onClick={onBack}
            className={ui.secondaryButton}
          >
            ← Geri
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/"
              className={ui.secondaryButton}
            >
              Ana sayfaya dön
            </Link>
            <button
              type="button"
              disabled={readAvailabilityChecking}
              onClick={onRetryReadAvailability}
              className={ui.primaryButton}
            >
              {readAvailabilityChecking ? "Kontrol ediliyor…" : "Tekrar dene"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const progressPercent = ocrProgress && ocrProgress.total > 0
    ? Math.round((ocrProgress.finished / ocrProgress.total) * 100)
    : 0;

  return (
    <div className={ui.panel}>
      <div>
        <p className={ui.eyebrow}>
          Adım 2 / 3
        </p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className={ui.stepHeading}
        >
          Wrapped’ın
        </h1>
        <p className={ui.lead}>
          Spotify Wrapped, YouTube Music Recap ya da Apple Music Replay özet
          kartının ekran görüntüsünü seç; okunan bilgiler bir sonraki adıma
          doldurulur. Okunan listelerdeki boşlukları orada
          doldurabilirsin; hiç okunmayan bölüm yazılamaz. Sanatçı ya da dakika
          okunmazsa ilgili kartı ekleyip yeniden okutman gerekir.
        </p>
      </div>

      <WrappedCardExamples />

      {/* Görsel seçme / sürükle-bırak alanı */}
      <div className="space-y-3">
        <div
          onDragOver={(event) => {
            event.preventDefault();
            if (!ocrRunning) onDragActiveChange(true);
          }}
          onDragLeave={() => onDragActiveChange(false)}
          onDrop={(event) => {
            event.preventDefault();
            onDragActiveChange(false);
            if (!ocrRunning) onDropFiles(event);
          }}
          className={`flex flex-col items-center justify-center rounded-3xl border-2 border-dashed p-5 text-center transition-colors sm:p-7 ${
            ocrRunning
              ? "border-cream/25 bg-night-deep/40 opacity-65"
              : dragActive
                ? "border-lilac bg-lilac/10"
                : "border-cream/40 bg-night-deep/50 hover:border-cream/70"
          }`}
        >
          <input
            ref={fileInputRef}
            id="wrapped-images-input"
            type="file"
            multiple
            disabled={ocrRunning}
            accept={ACCEPTED_IMAGE_TYPES.join(",")}
            onChange={onFileInputChange}
            className="sr-only"
          />
          <p className="headline-x text-base text-salmon sm:text-lg">
            Görselleri buraya bırak veya seç
          </p>
          <p className="mt-1.5 text-xs text-cream/75">
            JPEG, PNG veya WebP · 1–{MAX_IMAGES} görsel (HEIC desteklenmez)
            {images.length > 0 ? ` · ${images.length}/${MAX_IMAGES} seçildi` : ""}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={images.length >= MAX_IMAGES || ocrRunning}
              onClick={onPickAppend}
              className={`${ui.primaryButton} h-11!`}
            >
              {images.length === 0 ? "Ekran görüntüsü seç" : "Görsel ekle"}
            </button>
            {images.length > 0 && !ocrRunning && (
              <button
                type="button"
                onClick={onClearImages}
                className={`${ui.secondaryButton} h-11! text-xs!`}
              >
                Temizle
              </button>
            )}
          </div>
        </div>

        {selectionNotice && (
          <p
            role="status"
            className={`${ui.noticeTone.warn} flex items-start gap-2 py-2.5! text-xs font-semibold`}
          >
            <span className="text-warn"><WarningIcon /></span>
            <span>{selectionNotice}</span>
          </p>
        )}
      </div>

      {/* Seçilen görsel ön izlemeleri */}
      {images.length > 0 && (
        <ul
          aria-label="Seçilen ekran görüntüleri"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5"
        >
          {images.map((item, index) => {
            const badge = statusBadgeMeta(item);
            const isErrored =
              item.status === "unreadable" || item.status === "heic";
            return (
              <li
                key={item.id}
                data-testid={`ocr-thumb-${index}`}
                data-status={item.status}
                className={`relative flex flex-col overflow-hidden rounded-2xl bg-night-deep text-cream ${
                  isErrored
                    ? "ring-2 ring-danger"
                    : item.status === "reading"
                      ? "ring-2 ring-lilac"
                      : "ring-1 ring-cream/20"
                }`}
              >
                <div className="relative aspect-[3/4] w-full overflow-hidden bg-night-deep">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.previewUrl}
                    alt={`${index + 1}. ekran görüntüsü: ${item.file.name}`}
                    className="size-full object-cover"
                  />
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-night/90 px-2 py-0.5 text-[10px] font-bold text-cream tabular-nums">
                    #{index + 1}
                  </span>
                  {!ocrRunning && (
                    <button
                      type="button"
                      aria-label={`${index + 1}. görseli kaldır`}
                      onClick={() => onRemoveImage(item.id)}
                      className="touch-target absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-full bg-night/90 text-xs font-bold text-cream transition-colors hover:bg-danger hover:text-night focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-salmon"
                    >
                      ✕
                    </button>
                  )}
                  <span
                    className={`absolute inset-x-1.5 bottom-1.5 truncate rounded-full px-1.5 py-0.5 text-center text-[10px] font-bold tabular-nums ${badge.toneClass}`}
                  >
                    {badge.label}
                  </span>
                </div>

                {/* Görsel bazlı durum çubuğu (okunurken belirsiz ilerleme) */}
                <div className="h-1.5 w-full bg-cream/15">
                  <div
                    className={`h-full ${
                      isErrored
                        ? "w-full bg-danger"
                        : item.status === "reading"
                          ? "w-full animate-pulse bg-lilac/70 motion-reduce:animate-none"
                          : item.status === "done"
                            ? "w-full bg-lilac"
                            : "w-0"
                    }`}
                  />
                </div>

                <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[10px] text-cream/80">
                  <span className="min-w-0 truncate font-medium">
                    {item.file.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-cream/65">
                    {formatFileSize(item.file.size)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Okuma ilerleme durumu + İptal */}
      {ocrRunning && ocrProgress && (
        <div
          role="status"
          aria-live="polite"
          data-testid="ocr-progress-panel"
          className="grain relative isolate space-y-3 overflow-hidden rounded-2xl bg-indigo p-4 text-cream ring-1 ring-lilac/45"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <EqualizerBars
                count={4}
                colors={["#f5a69a", "#aea8f8", "#a8e8bf", "#f4abdb"]}
                className="h-4 shrink-0"
                barClassName="w-[3px] rounded-full"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-snug text-lilac">
                  Görseller okunuyor ({ocrProgress.finished} / {ocrProgress.total})
                </p>
                <p className="text-xs text-cream/80">
                  Genellikle birkaç saniye sürer.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelOcr}
              className={`${ui.smallSecondaryButton} shrink-0`}
            >
              İptal et
            </button>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums text-cream/80">
              <span>İlerleme</span>
              <span>{ocrProgress.finished} / {ocrProgress.total}</span>
            </div>
            <div
              role="progressbar"
              aria-label="Görsel okuma ilerlemesi"
              aria-valuemin={0}
              aria-valuemax={ocrProgress.total}
              aria-valuenow={ocrProgress.finished}
              className="h-2.5 w-full overflow-hidden rounded-full bg-cream/15"
            >
              <div
                className="h-full rounded-full bg-lilac transition-[width] duration-150"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* İptal edildi bilgisi */}
      {!ocrRunning && ocrCancelled && (
        <div
          role="status"
          className={`${ui.noticeTone.info} space-y-2.5 py-3.5! text-sm`}
        >
          <p className="font-semibold">Görsel okuma iptal edildi.</p>
          <p className="text-xs text-cream/80">
            Seçtiğin görselleri tekrar okuyabilir ya da farklı görsel seçebilirsin.
          </p>
          <div className="flex flex-wrap gap-2">
            {hasReadableImages && (
              <button
                type="button"
                onClick={onRunOcr}
                className={ui.smallPrimaryButton}
              >
                Tekrar oku
              </button>
            )}
            <button
              type="button"
              onClick={onPickReplace}
              className={ui.smallSecondaryButton}
            >
              Farklı görsel seç
            </button>
          </div>
        </div>
      )}

      {/* Okuma / HEIC / okunamadı hatası */}
      {!ocrRunning && ocrError && (
        <div
          role="alert"
          className={`${ui.noticeTone.danger} space-y-3 p-4! text-sm`}
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 text-danger">
              <WarningIcon />
            </span>
            <p className="font-semibold leading-snug">{ocrError.message}</p>
          </div>
          <div className="flex flex-wrap gap-2 pl-6">
            {ocrError.retryable && hasReadableImages && (
              <button
                type="button"
                onClick={onRunOcr}
                className={ui.smallPrimaryButton}
              >
                Tekrar dene
              </button>
            )}
            <button
              type="button"
              onClick={onPickReplace}
              className={ui.smallSecondaryButton}
            >
              Farklı görsel seç
            </button>
            {ocrError.code === "read_unavailable" && (
              <Link
                href="/"
                className={ui.smallSecondaryButton}
              >
                Ana sayfaya dön
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Alt gezinme */}
      <div className={`flex flex-wrap items-center justify-between gap-3 ${ui.divider}`}>
        <button
          type="button"
          onClick={onBack}
          className={ui.secondaryButton}
        >
          ← Geri
        </button>

        {images.length > 0 && hasReadableImages && !ocrRunning && (
          <button
            type="button"
            onClick={onRunOcr}
            className={ui.primaryButton}
          >
            Görselleri oku
          </button>
        )}
      </div>
    </div>
  );
}
