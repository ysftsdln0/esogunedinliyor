"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatNumber } from "@/lib/format";
import { isStaleDeployError } from "@/lib/stale-deploy";
import {
  CLASS_YEARS,
  MAX_SUBMISSION_QUERY_LENGTH,
  SUBMISSION_PAGE_SIZE,
  type DashboardDepartment,
  type DashboardFaculty,
  type ListSubmissionsInput,
  type SubmissionFlagFilter,
  type SubmissionListItem,
  type SubmissionListPage,
} from "@/lib/upload-contract";
import { listSubmissions } from "@/server/actions/admin";
import type { DeleteTarget } from "./DeleteSubmissionDialog";

const CLASS_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  CLASS_YEARS.map((item) => [item.value, item.label]),
);

const timeFormatter = new Intl.DateTimeFormat("tr-TR", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Istanbul",
});

const ENTRY_LABELS = { ocr: "Görselden okuma", manual: "Elle" } as const;

interface Filters {
  query: string;
  facultyId: string;
  departmentId: string;
  from: string;
  to: string;
  flagged: SubmissionFlagFilter;
}

const EMPTY_FILTERS: Filters = { query: "", facultyId: "", departmentId: "", from: "", to: "", flagged: "all" };

function toInput(filters: Filters, page: number): ListSubmissionsInput {
  return {
    page,
    pageSize: SUBMISSION_PAGE_SIZE,
    query: filters.query.trim() || null,
    facultyId: filters.facultyId || null,
    departmentId: filters.departmentId || null,
    from: filters.from || null,
    to: filters.to || null,
    flagged: filters.flagged,
  };
}

/** "Ad Soyad"; ikisi de boşsa `null` (arayüzde "—"). */
export function submitterFullName(item: Pick<SubmissionListItem, "firstName" | "lastName">): string | null {
  const parts = [item.firstName, item.lastName].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" ") : null;
}

function submitterName(item: SubmissionListItem): string {
  return submitterFullName(item) ?? "—";
}

export function toDeleteTarget(item: SubmissionListItem): DeleteTarget {
  return {
    id: item.id,
    createdAt: item.createdAt,
    name: submitterFullName(item),
    facultyShortName: item.facultyShortName,
    departmentShortName: item.departmentShortName,
    classYear: item.classYear,
    minutes: item.minutes,
    artists: item.topArtists,
  };
}

type ListState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  /**
   * Action sunucuda tanınmadı (site güncellendi); yalnız sayfayı yenilemek düzeltir.
   * Uyarı panelin başlığında tektir (`onStaleDeploy`); burada yalnız kısa not durur.
   */
  | { kind: "stale" }
  | { kind: "ready"; page: SubmissionListPage };

interface SubmissionsPanelProps {
  faculties: readonly DashboardFaculty[];
  departments: readonly DashboardDepartment[];
  /** Silinen gönderimler; liste yeniden yüklenmeden hemen gizlenir. */
  deletedIds: ReadonlySet<string>;
  /** Değiştiğinde (ör. silme sonrası) geçerli sayfa yeniden yüklenir. */
  version: number;
  onUnauthorized: () => void;
  /**
   * Liste action'ı sunucuda tanınmadı. `fromAction`: istek yöneticinin bir işleminden
   * (filtre, sayfa, tekrar deneme, silme/işaretleme sonrası yenileme) geldi.
   */
  onStaleDeploy: (fromAction: boolean) => void;
  onRequestDelete: (target: DeleteTarget) => void;
}

/**
 * Panelin "Gönderimler" bölümü: filtreli, sayfalı liste; satır açılınca ilk 5 sanatçı
 * ve şarkı. Arama kutusu bir `/sen/<token>` linkini de kabul eder (KVKK talebi).
 */
export function SubmissionsPanel({
  faculties, departments, deletedIds, version, onUnauthorized, onStaleDeploy, onRequestDelete,
}: SubmissionsPanelProps) {
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  /** Uygulanan filtre ve sayfa; `nonce` aynı isteği yeniden göndermek içindir ("Tekrar dene"). */
  const [request, setRequest] = useState({ filters: EMPTY_FILTERS, page: 1, nonce: 0 });
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const requestSeq = useRef(0);

  /** Sonuç yalnızca en son isteğe aitse yazılır (yarış koşulu yok). */
  const fetchPage = useCallback(async (filters: Filters, targetPage: number, fromAction: boolean) => {
    const seq = ++requestSeq.current;
    let next: ListState;
    try {
      const result = await listSubmissions(toInput(filters, targetPage));
      if (!result.ok) {
        if (result.error.code === "unauthorized") {
          onUnauthorized();
          return;
        }
        next = { kind: "error", message: result.error.message };
      } else {
        next = { kind: "ready", page: result.data };
      }
    } catch (error) {
      if (isStaleDeployError(error)) {
        onStaleDeploy(fromAction);
        next = { kind: "stale" };
      } else {
        next = { kind: "error", message: "Gönderimler yüklenemedi. Bağlantıyı kontrol edip tekrar dene." };
      }
    }
    if (seq === requestSeq.current) setState(next);
  }, [onUnauthorized, onStaleDeploy]);

  // İlk yükleme, filtre/sayfa değişimi ve silme sonrası yeniden yükleme (`version`).
  // İlk yükleme dışındakiler yöneticinin bir işleminden gelir.
  useEffect(() => {
    void fetchPage(request.filters, request.page, request.nonce > 0 || version > 0);
  }, [fetchPage, request, version]);

  function load(filters: Filters, targetPage: number) {
    setRequest((prev) => ({ filters, page: targetPage, nonce: prev.nonce + 1 }));
    setExpanded(new Set());
    setState({ kind: "loading" });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    load(draft, 1);
  }

  function handleReset() {
    setDraft(EMPTY_FILTERS);
    load(EMPTY_FILTERS, 1);
  }

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const departmentOptions = departments
    .filter((department) => !draft.facultyId || department.facultyId === draft.facultyId)
    .sort((a, b) => a.facultyShortName.localeCompare(b.facultyShortName, "tr") || a.name.localeCompare(b.name, "tr"));
  const facultyOptions = [...faculties].sort((a, b) => a.name.localeCompare(b.name, "tr"));

  const ready = state.kind === "ready" ? state.page : null;
  const items = ready ? ready.items.filter(({ id }) => !deletedIds.has(id)) : [];
  const hiddenCount = ready ? ready.items.length - items.length : 0;
  const total = ready ? Math.max(0, ready.total - hiddenCount) : 0;
  const totalPages = ready ? Math.max(1, Math.ceil(ready.total / ready.pageSize)) : 1;
  const firstIndex = ready && items.length > 0 ? (ready.page - 1) * ready.pageSize + 1 : 0;
  const lastIndex = ready ? firstIndex + Math.max(0, items.length - 1) : 0;

  const inputClass = "h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-neutral-900";
  const labelClass = "block space-y-1 text-xs font-medium text-neutral-600";

  return (
    <section aria-labelledby="submissions-heading" className="rounded-xl border border-neutral-200 bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="submissions-heading" className="text-sm font-semibold text-neutral-900">
          Gönderimler
        </h2>
        <span className="text-xs text-neutral-500">
          Bul, incele ya da kalıcı olarak sil · KVKK talebi için kartın <code>/sen/…</code> linkini yapıştır
        </span>
      </div>

      <form role="search" aria-label="Gönderim ara" onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <label className={`${labelClass} sm:col-span-2 lg:col-span-2`}>
          <span>Ad, sanatçı, şarkı veya /sen/ linki</span>
          <input
            type="search"
            name="query"
            value={draft.query}
            maxLength={MAX_SUBMISSION_QUERY_LENGTH}
            autoComplete="off"
            spellCheck={false}
            placeholder="ör. Ayşe Yılmaz, Sezen Aksu ya da https://…/sen/…"
            onChange={(event) => setDraft((prev) => ({ ...prev, query: event.target.value }))}
            className={inputClass}
          />
        </label>
        <label className={labelClass}>
          <span>Fakülte</span>
          <select
            name="facultyId"
            value={draft.facultyId}
            onChange={(event) => setDraft((prev) => ({ ...prev, facultyId: event.target.value, departmentId: "" }))}
            className={inputClass}
          >
            <option value="">Tümü</option>
            {facultyOptions.map((faculty) => (
              <option key={faculty.id} value={faculty.id}>{faculty.name}</option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          <span>Bölüm</span>
          <select
            name="departmentId"
            value={draft.departmentId}
            onChange={(event) => setDraft((prev) => ({ ...prev, departmentId: event.target.value }))}
            className={inputClass}
          >
            <option value="">Tümü</option>
            {departmentOptions.map((department) => (
              <option key={department.id} value={department.id}>
                {draft.facultyId ? department.name : `${department.facultyShortName} · ${department.name}`}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          <span>Başlangıç</span>
          <input
            type="date"
            name="from"
            value={draft.from}
            max={draft.to || undefined}
            onChange={(event) => setDraft((prev) => ({ ...prev, from: event.target.value }))}
            className={inputClass}
          />
        </label>
        <label className={labelClass}>
          <span>Bitiş</span>
          <input
            type="date"
            name="to"
            value={draft.to}
            min={draft.from || undefined}
            onChange={(event) => setDraft((prev) => ({ ...prev, to: event.target.value }))}
            className={inputClass}
          />
        </label>
        <label className={labelClass}>
          <span>İşaret</span>
          <select
            name="flagged"
            value={draft.flagged}
            onChange={(event) => setDraft((prev) => ({ ...prev, flagged: event.target.value as SubmissionFlagFilter }))}
            className={inputClass}
          >
            <option value="all">Tümü</option>
            <option value="unflagged">İşaretsiz</option>
            <option value="flagged">İşaretli</option>
          </select>
        </label>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-5">
          <button
            type="submit"
            disabled={state.kind === "loading"}
            className="inline-flex h-9 items-center rounded-lg bg-neutral-900 px-3.5 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-60"
          >
            Ara
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
          >
            Temizle
          </button>
        </div>
      </form>

      <div className="mt-4" aria-live="polite" aria-busy={state.kind === "loading"}>
        {state.kind === "loading" && (
          <div className="space-y-2" aria-label="Gönderimler yükleniyor">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="h-9 animate-pulse rounded-lg bg-neutral-100" />
            ))}
          </div>
        )}

        {state.kind === "stale" && (
          <p data-testid="submissions-stale" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-800">
            Gönderimler yüklenemedi: site güncellendi. Üstteki uyarıdan sayfayı yenile.
          </p>
        )}

        {state.kind === "error" && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-800">
            <span>{state.message}</span>
            <button
              type="button"
              onClick={() => load(request.filters, request.page)}
              className="rounded-md bg-red-800 px-3 py-1 text-xs font-medium text-white"
            >
              Tekrar dene
            </button>
          </div>
        )}

        {ready && items.length === 0 && (
          <p className="py-8 text-center text-sm text-neutral-500">
            {ready.matchedByToken
              ? "Bu linke ait gönderim bulunamadı (silinmiş ya da hiç olmamış olabilir)."
              : "Filtreye uyan gönderim yok."}
          </p>
        )}

        {ready && items.length > 0 && (
          <>
            <p className="mb-2 text-xs text-neutral-500 tabular-nums" data-testid="submissions-summary">
              {ready.matchedByToken ? "Link ile bulunan gönderim · " : ""}
              {formatNumber(firstIndex)}–{formatNumber(lastIndex)} / {formatNumber(total)} gönderim
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                    <th className="pb-2 pr-3 font-medium">Tarih</th>
                    <th className="pb-2 pr-3 font-medium">Ad soyad</th>
                    <th className="pb-2 pr-3 font-medium">Fakülte</th>
                    <th className="pb-2 pr-3 font-medium">Bölüm</th>
                    <th className="pb-2 pr-3 font-medium">Sınıf</th>
                    <th className="pb-2 pr-3 text-right font-medium">Dakika</th>
                    <th className="pb-2 pr-3 font-medium">#1 Sanatçı</th>
                    <th className="pb-2 pr-3 font-medium">Giriş</th>
                    <th className="pb-2 pr-3 font-medium">Durum</th>
                    <th className="pb-2 text-right font-medium">İşlem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {items.map((item) => {
                    const open = expanded.has(item.id);
                    const detailsId = `submission-details-${item.id}`;
                    return (
                      <Fragment key={item.id}>
                        <tr data-list-submission-id={item.id} className={item.flagged ? "bg-amber-50/60" : undefined}>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-xs text-neutral-600 tabular-nums">
                            {timeFormatter.format(new Date(item.createdAt))}
                          </td>
                          <td data-testid="submission-name" className="max-w-[180px] truncate py-2.5 pr-3 text-neutral-900">
                            {submitterName(item)}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 font-medium text-neutral-900">{item.facultyShortName}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-neutral-700">{item.departmentShortName ?? "—"}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-neutral-700">
                            {item.classYear === null ? "—" : (CLASS_LABELS[item.classYear] ?? item.classYear)}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums text-neutral-800">
                            {formatNumber(item.minutes)} dk
                          </td>
                          <td className="max-w-[200px] truncate py-2.5 pr-3 text-neutral-800">{item.topArtists[0] ?? "—"}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3 text-neutral-700">{ENTRY_LABELS[item.entryMethod]}</td>
                          <td className="whitespace-nowrap py-2.5 pr-3">
                            {item.flagged ? (
                              <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">İşaretli</span>
                            ) : (
                              <span className="inline-block rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-600">Normal</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap py-2.5 text-right">
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                aria-expanded={open}
                                aria-controls={detailsId}
                                onClick={() => toggle(item.id)}
                                className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-50"
                              >
                                {open ? "Gizle" : "Ayrıntı"}
                              </button>
                              <button
                                type="button"
                                onClick={() => onRequestDelete(toDeleteTarget(item))}
                                className="rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100"
                              >
                                Sil
                              </button>
                            </div>
                          </td>
                        </tr>
                        {open && (
                          <tr id={detailsId} className="bg-neutral-50/70">
                            <td colSpan={10} className="px-3 py-3">
                              <div className="grid gap-4 sm:grid-cols-2">
                                <div>
                                  <p className="text-xs font-medium text-neutral-500">Top 5 sanatçı</p>
                                  {item.topArtists.length === 0 ? (
                                    <p className="mt-1 text-sm text-neutral-500">—</p>
                                  ) : (
                                    <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-neutral-900">
                                      {item.topArtists.map((name, index) => <li key={`${index}-${name}`}>{name}</li>)}
                                    </ol>
                                  )}
                                </div>
                                <div>
                                  <p className="text-xs font-medium text-neutral-500">Top 5 şarkı</p>
                                  {item.topTracks.length === 0 ? (
                                    <p className="mt-1 text-sm text-neutral-500">—</p>
                                  ) : (
                                    <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-neutral-900">
                                      {item.topTracks.map((track, index) => (
                                        <li key={`${index}-${track.title}`}>
                                          {track.title} <span className="text-neutral-500">· {track.artist}</span>
                                        </li>
                                      ))}
                                    </ol>
                                  )}
                                </div>
                              </div>
                              {item.topGenre && (
                                <p className="mt-3 text-xs text-neutral-600">Tür: <span className="text-neutral-900">{item.topGenre}</span></p>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {ready && ready.total > ready.pageSize && (
          <nav aria-label="Sayfalar" className="mt-4 flex items-center justify-between gap-3 text-sm">
            <button
              type="button"
              disabled={ready.page <= 1}
              onClick={() => load(request.filters, ready.page - 1)}
              className="inline-flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3 font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
            >
              ← Önceki
            </button>
            <span className="text-xs text-neutral-500 tabular-nums">
              Sayfa {formatNumber(ready.page)} / {formatNumber(totalPages)}
            </span>
            <button
              type="button"
              disabled={ready.page >= totalPages}
              onClick={() => load(request.filters, ready.page + 1)}
              className="inline-flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3 font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
            >
              Sonraki →
            </button>
          </nav>
        )}
      </div>
    </section>
  );
}
