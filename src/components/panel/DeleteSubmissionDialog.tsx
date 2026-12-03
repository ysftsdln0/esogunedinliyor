"use client";

import { useEffect, useId, useRef } from "react";
import { formatNumber } from "@/lib/format";
import { CLASS_YEARS } from "@/lib/upload-contract";

const CLASS_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  CLASS_YEARS.map((item) => [item.value, item.label]),
);

const dateFormatter = new Intl.DateTimeFormat("tr-TR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Istanbul",
});

/** Onay diyaloğunda gösterilen özet; hem son gönderimlerden hem listeden gelir. */
export interface DeleteTarget {
  id: string;
  createdAt: string;
  /**
   * Gönderenin isteğe bağlı adı soyadı (gönderim listesinden). Boşsa `null`;
   * bilinmiyorsa (son gönderimler tablosu) alan yoktur ve satır gösterilmez.
   */
  name?: string | null;
  facultyShortName: string;
  departmentShortName: string | null;
  classYear: string | null;
  minutes: number;
  /** Sırayla bilinen sanatçılar (son gönderimler tablosunda yalnızca 1. sıradaki). */
  artists: string[];
}

interface DeleteSubmissionDialogProps {
  target: DeleteTarget | null;
  deleting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Kalıcı silme onayı. Yerel `<dialog>` modal açılır: arka plan etkisizleşir, odak
 * diyalog içinde kalır, Esc kapatır (silme sürerken kapatmaz). Açılınca odak
 * "Vazgeç" düğmesine gider (yıkıcı işlem varsayılan değil); kapanınca odak
 * diyaloğu açan öğeye döner.
 */
export function DeleteSubmissionDialog({ target, deleting, error, onCancel, onConfirm }: DeleteSubmissionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const open = target !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      cancelRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      const returnTo = returnFocusRef.current;
      returnFocusRef.current = null;
      if (returnTo?.isConnected) returnTo.focus();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // Esc: tarayıcı `cancel` olayını tetikler; kapanmayı durumla yönetiriz.
    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (!deleting) onCancel();
    };
    dialog.addEventListener("cancel", handleCancel);
    return () => dialog.removeEventListener("cancel", handleCancel);
  }, [deleting, onCancel]);

  const classLabel = target?.classYear ? (CLASS_LABELS[target.classYear] ?? target.classYear) : "Belirtilmemiş";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-testid="delete-submission-dialog"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-neutral-200 bg-white p-0 text-neutral-950 shadow-xl backdrop:bg-neutral-950/40"
    >
      {target && (
        <div className="space-y-4 p-5 sm:p-6">
          <div className="space-y-1.5">
            <h2 id={titleId} className="text-base font-semibold text-neutral-950">
              Gönderim kalıcı olarak silinsin mi?
            </h2>
            <p id={descriptionId} className="text-sm leading-relaxed text-neutral-600">
              Bu işlem geri alınamaz. Gönderim, sıraları ve kartı (<code className="text-xs">/sen/…</code> linki)
              silinir; istatistiklerden de düşer. Yalnızca istatistikten çıkarmak için “İşaretle”yi kullan.
            </p>
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-xl bg-neutral-50 p-4 text-sm">
            <dt className="text-neutral-500">Tarih</dt>
            <dd className="tabular-nums text-neutral-900">{dateFormatter.format(new Date(target.createdAt))}</dd>
            {target.name !== undefined && (
              <>
                <dt className="text-neutral-500">Ad soyad</dt>
                <dd className="break-words text-neutral-900">{target.name ?? "—"}</dd>
              </>
            )}
            <dt className="text-neutral-500">Fakülte</dt>
            <dd className="text-neutral-900">{target.facultyShortName}</dd>
            <dt className="text-neutral-500">Bölüm</dt>
            <dd className="text-neutral-900">{target.departmentShortName ?? "Belirtilmemiş"}</dd>
            <dt className="text-neutral-500">Sınıf</dt>
            <dd className="text-neutral-900">{classLabel}</dd>
            <dt className="text-neutral-500">Dakika</dt>
            <dd className="tabular-nums text-neutral-900">{formatNumber(target.minutes)} dk</dd>
            <dt className="text-neutral-500">Sanatçılar</dt>
            <dd className="text-neutral-900">{target.artists.length > 0 ? target.artists.join(", ") : "—"}</dd>
          </dl>

          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-800">
              {error}
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <button
              ref={cancelRef}
              type="button"
              disabled={deleting}
              onClick={onCancel}
              className="inline-flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-60"
            >
              Vazgeç
            </button>
            <button
              type="button"
              disabled={deleting}
              aria-busy={deleting}
              onClick={onConfirm}
              className="inline-flex h-9 items-center rounded-lg bg-red-700 px-3.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
            >
              {deleting ? "Siliniyor…" : "Kalıcı olarak sil"}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
