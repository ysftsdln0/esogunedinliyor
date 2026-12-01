"use client";

import type { ChangeEvent, DragEvent, RefObject } from "react";
import { EqualizerBars } from "@/components/story/StoryDecor";
import { WrappedCardExamples } from "@/components/upload/WrappedCardExamples";
import { ACCEPTED_IMAGE_TYPES, MAX_IMAGES } from "@/lib/upload-contract";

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
  progress: number;
}

export interface OcrStepError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface OcrProgressSummary {
  stage: "loading_engine" | "reading";
  currentIndex: number;
  totalReadable: number;
  overallPercent: number;
}

interface OcrStepProps {
  headingRef: RefObject<HTMLHeadingElement | null>;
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
  onStartManual: () => void;
  onBack: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function ShieldIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      className="size-4 shrink-0"
    >
      <path
        d="M10 2.5L4 5v4.6c0 3.7 2.55 7.12 6 7.9 3.45-.78 6-4.2 6-7.9V5l-6-2.5z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 10.2l1.7 1.7 3.5-3.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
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
        label: `Okunuyor · %${Math.round(item.progress * 100)}`,
        toneClass: "bg-lime text-ink",
      };
    case "done":
      return {
        label: "Okundu ✓",
        toneClass: "bg-ink text-lime",
      };
    case "heic":
      return {
        label: "HEIC desteklenmez",
        toneClass: "bg-orange text-ink",
      };
    case "unreadable":
      return {
        label: "Okunamadı",
        toneClass: "bg-orange text-ink",
      };
    default:
      return {
        label: "Bekliyor",
        toneClass: "bg-paper text-ink",
      };
  }
}

export function OcrStep({
  headingRef,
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
  onStartManual,
  onBack,
}: OcrStepProps) {
  const hasReadableImages = images.some((item) => item.status !== "heic");

  return (
    <div className="space-y-6 rounded-3xl border-2 border-ink bg-paper p-5 text-ink shadow-[6px_6px_0_#0b0b0b] sm:p-8">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-blue">
          Adım 2 / 3
        </p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="headline mt-1 text-[clamp(2.2rem,8vw,3.75rem)] uppercase focus:outline-none"
        >
          Wrapped’ın
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink/80">
          Spotify Wrapped ekran görüntülerini seç (1–{MAX_IMAGES} görsel) —
          tarayıcında otomatik okunup bir sonraki adıma doldurulur. İstersen
          görsel seçmeden doğrudan elle de girebilirsin.
        </p>
      </div>

      {/* Gizlilik güvencesi */}
      <div className="flex items-start gap-3 rounded-2xl border-2 border-ink bg-lime/45 px-4 py-3.5 text-ink shadow-[3px_3px_0_#0b0b0b]">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border-2 border-ink bg-ink text-lime">
          <ShieldIcon />
        </span>
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-bold leading-snug">
            Görsellerin telefonundan çıkmaz
          </p>
          <p className="text-xs leading-relaxed text-ink/80">
            Ekran görüntülerin cihazından çıkmaz; yalnızca tarayıcında okunur ve
            sunucuya hiç gönderilmez.
          </p>
        </div>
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
          className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-5 text-center transition-colors sm:p-7 ${
            ocrRunning
              ? "border-ink/25 bg-ink/[0.02] opacity-65"
              : dragActive
                ? "border-blue bg-blue/10"
                : "border-ink/45 bg-ink/[0.03] hover:border-ink"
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
          <p className="headline-wide text-base uppercase text-ink">
            Görselleri buraya bırak veya seç
          </p>
          <p className="mt-1 text-xs text-ink/75">
            JPEG, PNG veya WebP · 1–{MAX_IMAGES} görsel (HEIC desteklenmez)
            {images.length > 0 ? ` · ${images.length}/${MAX_IMAGES} seçildi` : ""}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={images.length >= MAX_IMAGES || ocrRunning}
              onClick={onPickAppend}
              className="inline-flex h-11 items-center rounded-xl border-2 border-ink bg-lime px-5 text-sm font-bold text-ink shadow-[3px_3px_0_#0b0b0b] transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
            >
              {images.length === 0 ? "Ekran görüntüsü seç" : "Görsel ekle"}
            </button>
            {images.length > 0 && !ocrRunning && (
              <button
                type="button"
                onClick={onClearImages}
                className="inline-flex h-11 items-center rounded-xl border-2 border-ink bg-paper px-4 text-xs font-bold text-ink hover:bg-ink/5"
              >
                Temizle
              </button>
            )}
          </div>
        </div>

        {selectionNotice && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-xl border-2 border-ink bg-orange/20 px-4 py-2.5 text-xs font-semibold text-ink"
          >
            <WarningIcon />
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
                className={`relative flex flex-col overflow-hidden rounded-xl border-2 bg-ink text-paper ${
                  isErrored
                    ? "border-orange ring-2 ring-orange"
                    : item.status === "reading"
                      ? "border-blue ring-2 ring-blue"
                      : "border-ink"
                }`}
              >
                <div className="relative aspect-[3/4] w-full overflow-hidden bg-ink">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.previewUrl}
                    alt={`${index + 1}. ekran görüntüsü: ${item.file.name}`}
                    className="size-full object-cover"
                  />
                  <span className="absolute left-1.5 top-1.5 rounded-md border border-ink bg-paper/95 px-1.5 py-0.5 text-[10px] font-bold text-ink tabular-nums">
                    #{index + 1}
                  </span>
                  {!ocrRunning && (
                    <button
                      type="button"
                      aria-label={`${index + 1}. görseli kaldır`}
                      onClick={() => onRemoveImage(item.id)}
                      className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-md border border-ink bg-paper/95 text-xs font-bold text-ink hover:bg-orange hover:text-ink"
                    >
                      ✕
                    </button>
                  )}
                  <span
                    className={`absolute inset-x-1.5 bottom-1.5 truncate rounded-md border border-ink px-1.5 py-0.5 text-center text-[10px] font-bold tabular-nums ${badge.toneClass}`}
                  >
                    {badge.label}
                  </span>
                </div>

                {/* Görsel bazlı ilerleme çubuğu */}
                <div className="h-1.5 w-full bg-paper/20">
                  <div
                    className={`h-full transition-[width] duration-150 ${
                      isErrored ? "bg-orange" : "bg-lime"
                    }`}
                    style={{ width: `${Math.round(item.progress * 100)}%` }}
                  />
                </div>

                <div className="flex items-center justify-between gap-1 bg-ink px-2 py-1.5 text-[10px] text-paper/80">
                  <span className="min-w-0 truncate font-medium">
                    {item.file.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-paper/60">
                    {formatFileSize(item.file.size)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* OCR ilerleme durumu + İptal */}
      {ocrRunning && ocrProgress && (
        <div
          role="status"
          aria-live="polite"
          data-testid="ocr-progress-panel"
          className="space-y-3 rounded-2xl border-2 border-ink bg-ink p-4 text-paper shadow-[4px_4px_0_#ff4fb6]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <EqualizerBars
                count={4}
                colors={["#c6f432", "#ff4fb6", "#3d2bff", "#ff7a1a"]}
                className="h-4 shrink-0"
                barClassName="w-[3px] rounded-full"
              />
              <div className="min-w-0">
                <p className="text-sm font-bold leading-snug text-lime">
                  {ocrProgress.stage === "loading_engine"
                    ? "Okuma motoru hazırlanıyor…"
                    : `Görsel okunuyor (${Math.min(ocrProgress.currentIndex + 1, ocrProgress.totalReadable)} / ${ocrProgress.totalReadable})`}
                </p>
                <p className="text-xs text-paper/75">
                  {ocrProgress.stage === "loading_engine"
                    ? "İlk okumada dil dosyaları bu cihaza yüklenir."
                    : "İşlem tamamen tarayıcında yapılıyor; görsellerin sunucuya gitmez."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelOcr}
              className="inline-flex h-9 shrink-0 items-center rounded-lg border-2 border-paper/40 bg-paper/10 px-3.5 text-xs font-bold text-paper transition-colors hover:border-lime hover:bg-lime hover:text-ink"
            >
              İptal et
            </button>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums text-paper/80">
              <span>İlerleme</span>
              <span>%{ocrProgress.overallPercent}</span>
            </div>
            <div
              role="progressbar"
              aria-label="Görsel okuma ilerlemesi"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={ocrProgress.overallPercent}
              className="h-2.5 w-full overflow-hidden rounded-full border border-paper/30 bg-paper/15"
            >
              <div
                className="h-full bg-lime transition-[width] duration-150"
                style={{ width: `${ocrProgress.overallPercent}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* İptal edildi bilgisi */}
      {!ocrRunning && ocrCancelled && (
        <div
          role="status"
          className="space-y-2.5 rounded-2xl border-2 border-ink bg-paper px-4 py-3.5 text-sm text-ink"
        >
          <p className="font-bold">Görsel okuma iptal edildi.</p>
          <p className="text-xs text-ink/75">
            Seçtiğin görselleri tekrar okuyabilir, farklı görsel seçebilir veya
            bilgilerini elle girebilirsin.
          </p>
          <div className="flex flex-wrap gap-2">
            {hasReadableImages && (
              <button
                type="button"
                onClick={onRunOcr}
                className="inline-flex h-9 items-center rounded-lg border-2 border-ink bg-ink px-3.5 text-xs font-bold text-lime"
              >
                Tekrar oku
              </button>
            )}
            <button
              type="button"
              onClick={onStartManual}
              className="inline-flex h-9 items-center rounded-lg border-2 border-ink bg-paper px-3.5 text-xs font-bold text-ink hover:bg-ink/5"
            >
              Elle gir
            </button>
          </div>
        </div>
      )}

      {/* OCR / HEIC / okunamadı hatası */}
      {!ocrRunning && ocrError && (
        <div
          role="alert"
          className="space-y-3 rounded-2xl border-2 border-ink bg-orange/25 p-4 text-sm text-ink"
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 text-ink">
              <WarningIcon />
            </span>
            <p className="font-bold leading-snug">{ocrError.message}</p>
          </div>
          <div className="flex flex-wrap gap-2 pl-6">
            {ocrError.retryable && hasReadableImages && (
              <button
                type="button"
                onClick={onRunOcr}
                className="inline-flex h-9 items-center rounded-lg border-2 border-ink bg-ink px-3.5 text-xs font-bold text-lime"
              >
                Tekrar dene
              </button>
            )}
            <button
              type="button"
              onClick={onPickReplace}
              className="inline-flex h-9 items-center rounded-lg border-2 border-ink bg-paper px-3.5 text-xs font-bold text-ink hover:bg-ink/5"
            >
              Farklı görsel seç
            </button>
            <button
              type="button"
              onClick={onStartManual}
              className="inline-flex h-9 items-center rounded-lg border-2 border-ink bg-lime px-3.5 text-xs font-bold text-ink"
            >
              Bilgileri elle gir
            </button>
          </div>
        </div>
      )}

      {/* Alt gezinme */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-ink/10 pt-5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-12 items-center rounded-xl border-2 border-ink bg-paper px-5 text-sm font-semibold text-ink hover:bg-ink/5"
        >
          ← Geri
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          {images.length > 0 && hasReadableImages && !ocrRunning && (
            <button
              type="button"
              onClick={onRunOcr}
              className="inline-flex h-12 items-center gap-2 rounded-xl border-2 border-ink bg-lime px-5 text-sm font-bold text-ink shadow-[3px_3px_0_#0b0b0b] transition-transform hover:-translate-y-0.5"
            >
              Görselleri oku
            </button>
          )}
          <button
            type="button"
            disabled={ocrRunning}
            onClick={onStartManual}
            className="inline-flex h-12 items-center gap-2 rounded-xl border-2 border-ink bg-ink px-6 text-sm font-bold text-lime shadow-[4px_4px_0_#ff4fb6] transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[6px_6px_0_#3d2bff] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
          >
            Elle gireceğim
          </button>
        </div>
      </div>
    </div>
  );
}
