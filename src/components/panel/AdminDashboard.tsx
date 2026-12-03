"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { StaleDeployNotice } from "@/components/StaleDeployNotice";
import type { DepartmentVisibility } from "@/lib/departments";
import { formatNumber } from "@/lib/format";
import { isStaleDeployError } from "@/lib/stale-deploy";
import { submitAdminLogout } from "./stale-guarded-actions";
import {
  CLASS_YEARS,
  type Dashboard,
  type HourlyBucket,
} from "@/lib/upload-contract";
import {
  deleteSubmission,
  fetchDashboard,
  setFlagged,
} from "@/server/actions/admin";
import { DeleteSubmissionDialog, type DeleteTarget } from "./DeleteSubmissionDialog";
import { SubmissionsPanel } from "./SubmissionsPanel";

const REFRESH_INTERVAL_MS = 30_000;

const CLASS_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  CLASS_YEARS.map((item) => [item.value, item.label]),
);

const timeFormatter = new Intl.DateTimeFormat("tr-TR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Istanbul",
});

const clockFormatter = new Intl.DateTimeFormat("tr-TR", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "Europe/Istanbul",
});

const hourLabelFormatter = new Intl.DateTimeFormat("tr-TR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  timeZone: "Europe/Istanbul",
});

/** Bölüm tablosundaki hikâye rozeti; kural `departmentVisibility` (sunucu). */
const DEPARTMENT_BADGES: Readonly<Record<DepartmentVisibility, { label: string; className: string }>> = {
  visible: { label: "Görünür", className: "bg-emerald-100 text-emerald-800" },
  "below-threshold": { label: "< 10 (gizli)", className: "bg-amber-100 text-amber-800" },
  complementary: { label: "Hikâyede yok (gizlilik)", className: "bg-amber-100 text-amber-800" },
  other: { label: "Hikâyede yok", className: "bg-neutral-100 text-neutral-700" },
};

function formatRemaining(ms: number): string {
  if (ms <= 0) return "Açıldı";
  const totalMinutes = Math.floor(ms / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}g ${hours}s ${minutes}dk`;
  if (hours > 0) return `${hours}s ${minutes}dk`;
  return `${minutes}dk`;
}

function formatRate(rate: number | null): string {
  if (rate === null) return "—";
  return `%${Math.round(rate * 100)}`;
}

const averageFormatter = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });

function formatAverage(value: number | null): string {
  return value === null ? "—" : averageFormatter.format(value);
}

function HourlyBarChart({ buckets }: { buckets: HourlyBucket[] }) {
  const max = Math.max(...buckets.map((b) => b.count), 0);
  if (buckets.length === 0 || max === 0) {
    return (
      <p className="py-10 text-center text-sm text-neutral-500">
        Son 72 saatte henüz gönderim yok.
      </p>
    );
  }

  const width = 720;
  const height = 160;
  const padTop = 12;
  const padBottom = 6;
  const chartHeight = height - padTop - padBottom;
  const slotWidth = width / buckets.length;
  const barWidth = Math.max(3, slotWidth - 2.5);

  const first = buckets[0];
  const middle = buckets[Math.floor(buckets.length / 2)];
  const last = buckets[buckets.length - 1];

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-neutral-500">
        <span>En yüksek saat: {formatNumber(max)} gönderim</span>
        <span>Toplam {buckets.length} saat</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Son 72 saatin saatlik gönderim grafiği"
        className="h-40 w-full overflow-visible"
      >
        <line
          x1="0"
          y1={height - padBottom}
          x2={width}
          y2={height - padBottom}
          stroke="#e5e5e5"
          strokeWidth="1"
        />
        <line
          x1="0"
          y1={padTop}
          x2={width}
          y2={padTop}
          stroke="#f5f5f5"
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        {buckets.map((bucket, index) => {
          const barHeight =
            bucket.count > 0
              ? Math.max(2, (bucket.count / max) * chartHeight)
              : 0;
          const x = index * slotWidth + (slotWidth - barWidth) / 2;
          const y = height - padBottom - barHeight;
          const label = `${hourLabelFormatter.format(new Date(bucket.hour))}:00 · ${bucket.count} gönderim`;
          return (
            <rect
              key={bucket.hour}
              x={x}
              y={y}
              width={barWidth}
              height={barHeight}
              rx="1.5"
              fill={bucket.count > 0 ? "#171717" : "#e5e5e5"}
            >
              <title>{label}</title>
            </rect>
          );
        })}
      </svg>
      <div className="flex items-center justify-between text-[11px] text-neutral-500 tabular-nums">
        <span>{hourLabelFormatter.format(new Date(first.hour))}:00</span>
        <span>{hourLabelFormatter.format(new Date(middle.hour))}:00</span>
        <span>{hourLabelFormatter.format(new Date(last.hour))}:00</span>
      </div>
    </div>
  );
}

export function AdminDashboard({ initial }: { initial: Dashboard }) {
  const router = useRouter();
  const [data, setData] = useState<Dashboard>(initial);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [flaggingIds, setFlaggingIds] = useState<Record<string, boolean>>({});
  const [flagError, setFlagError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set());
  const [listVersion, setListVersion] = useState(0);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  // Panel action'ları sunucuda tanınmadı (sekme eski sürümden): yalnız sayfayı yenilemek
  // düzeltir. Tek durum: hem bu panel hem gönderim listesi buraya bildirir; tek uyarı
  // başlığın altında yapışık durur ve otomatik yenileme ilk bildirimde durur.
  const [staleDeploy, setStaleDeploy] = useState(false);
  // Yöneticinin bir işlemi eski sekme yüzünden başarısız olunca artar; odak "Sayfayı yenile"ye taşınır.
  const [staleFocusKey, setStaleFocusKey] = useState(0);
  const staleButtonRef = useRef<HTMLButtonElement>(null);

  /** Eski sekme bildirimi; `fromAction` yöneticinin bir işleminden geliyorsa odak uyarıya taşınır. */
  const markStale = useCallback((fromAction: boolean) => {
    setStaleDeploy(true);
    if (fromAction) setStaleFocusKey((key) => key + 1);
  }, []);

  // Diyalog kapanıp odağı açan öğeye geri verdikten sonra çalışır (çocuk efektleri önce).
  useEffect(() => {
    if (staleFocusKey > 0) staleButtonRef.current?.focus();
  }, [staleFocusKey]);

  /** `fromAction`: yönetici başlattı (otomatik yenileme değil). */
  const refresh = useCallback(async (fromAction = true) => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const result = await fetchDashboard();
      if (!result.ok) {
        if (result.error.code === "unauthorized") {
          router.replace("/panel/giris");
          return;
        }
        setRefreshError(result.error.message);
        return;
      }
      setData(result.data);
    } catch (error) {
      if (isStaleDeployError(error)) {
        markStale(fromAction);
        return;
      }
      setRefreshError("Panel verisi yenilenemedi. Bağlantıyı kontrol edin.");
    } finally {
      setRefreshing(false);
    }
  }, [router, markStale]);

  useEffect(() => {
    // Eski sekmede otomatik yenileme her seferinde aynı hatayı verir; durur.
    if (staleDeploy) return;
    const id = window.setInterval(() => {
      void refresh(false);
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [refresh, staleDeploy]);

  async function handleToggleFlag(submissionId: string, nextFlagged: boolean) {
    setFlagError(null);
    setFlaggingIds((prev) => ({ ...prev, [submissionId]: true }));
    try {
      const result = await setFlagged({ submissionId, flagged: nextFlagged });
      if (!result.ok) {
        if (result.error.code === "unauthorized") {
          router.replace("/panel/giris");
          return;
        }
        setFlagError(result.error.message);
        return;
      }
      setData((prev) => ({
        ...prev,
        recent: prev.recent.map((row) =>
          row.id === submissionId ? { ...row, flagged: nextFlagged } : row,
        ),
      }));
      setListVersion((value) => value + 1);
      await refresh();
    } catch (error) {
      if (isStaleDeployError(error)) {
        markStale(true);
        return;
      }
      setFlagError("İşaretleme güncellenemedi. Tekrar deneyin.");
    } finally {
      setFlaggingIds((prev) => {
        const next = { ...prev };
        delete next[submissionId];
        return next;
      });
    }
  }

  const goToLogin = useCallback(() => router.replace("/panel/giris"), [router]);

  const requestDelete = useCallback((target: DeleteTarget) => {
    setDeleteError(null);
    setDeleteNotice(null);
    setDeleteTarget(target);
  }, []);

  const cancelDelete = useCallback(() => {
    setDeleteTarget(null);
    setDeleteError(null);
  }, []);

  async function confirmDelete() {
    if (!deleteTarget) return;
    const submissionId = deleteTarget.id;
    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await deleteSubmission({ submissionId, confirm: true });
      if (!result.ok) {
        if (result.error.code === "unauthorized") {
          goToLogin();
          return;
        }
        setDeleteError(result.error.message);
        if (result.error.code === "not_found") setListVersion((value) => value + 1);
        return;
      }
      setDeletedIds((prev) => new Set(prev).add(submissionId));
      setData((prev) => ({ ...prev, recent: prev.recent.filter((row) => row.id !== submissionId) }));
      setDeleteTarget(null);
      setDeleteNotice("Gönderim kalıcı olarak silindi.");
      setListVersion((value) => value + 1);
      await refresh();
    } catch (error) {
      if (isStaleDeployError(error)) {
        // Diyalog kapanır; başlığın altındaki uyarı sayfayı yenilemeyi söyler.
        setDeleteTarget(null);
        markStale(true);
        return;
      }
      setDeleteError("Gönderim silinemedi. Bağlantıyı kontrol edip tekrar dene.");
    } finally {
      setDeleting(false);
    }
  }

  const handleLogout = useCallback(() => submitAdminLogout(() => markStale(true)), [markStale]);

  const totalClassCount = data.classYears.reduce((sum, item) => sum + item.count, 0);

  return (
    <div className="min-h-dvh bg-neutral-50 text-neutral-950">
      <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-semibold text-neutral-950 sm:text-lg">
              ESOGÜ Wrapped · Yönetim Paneli
            </h1>
            <span className="hidden rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs text-neutral-600 tabular-nums sm:inline-block">
              Son güncelleme: {clockFormatter.format(new Date(data.generatedAt))} · 30 sn otomatik
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="inline-flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Site
            </Link>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void refresh()}
              className="inline-flex h-9 items-center rounded-lg border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-60"
            >
              {refreshing ? "Yenileniyor…" : "Yenile"}
            </button>
            <form action={handleLogout}>
              <button
                type="submit"
                className="inline-flex h-9 items-center rounded-lg bg-neutral-900 px-3 text-xs font-medium text-white hover:bg-neutral-800"
              >
                Çıkış yap
              </button>
            </form>
          </div>
        </div>
        {/* Başlıkla birlikte yapışık: yönetici sayfanın neresindeyse görünür. */}
        {staleDeploy && (
          <div className="mx-auto max-w-7xl px-4 pb-3 sm:px-6">
            <StaleDeployNotice
              buttonRef={staleButtonRef}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              buttonClassName="rounded-md bg-red-800 px-3 py-1 text-xs font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-800"
            />
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">

        {refreshError && !staleDeploy && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <span>{refreshError}</span>
            <button
              type="button"
              onClick={() => void refresh()}
              className="rounded-md bg-red-800 px-3 py-1 text-xs font-medium text-white"
            >
              Tekrar dene
            </button>
          </div>
        )}

        {/* Üst sayılar */}
        <section aria-label="Özet sayılar" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <p className="text-xs font-medium text-neutral-500">Toplam gönderim</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-neutral-950">
              {formatNumber(data.counters.total)}
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <p className="text-xs font-medium text-neutral-500">Son 24 saat</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-neutral-950">
              {formatNumber(data.counters.last24h)}
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <p className="text-xs font-medium text-neutral-500">Son 1 saat</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-neutral-950">
              {formatNumber(data.counters.last1h)}
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-white p-4">
            <p className="text-xs font-medium text-neutral-500">İşaretli (flagged)</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-amber-700">
              {formatNumber(data.counters.flagged)}
            </p>
          </div>
          <div className="col-span-2 rounded-xl border border-neutral-200 bg-white p-4 sm:col-span-1">
            <p className="text-xs font-medium text-neutral-500">Açılışa kalan</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums text-neutral-950">
              {formatRemaining(data.counters.msUntilReveal)}
            </p>
            <p className="mt-0.5 text-[11px] text-neutral-500">
              {timeFormatter.format(new Date(data.counters.revealAt))}
            </p>
          </div>
        </section>

        {/* Saatlik grafik + Hat sağlığı */}
        <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          <section className="rounded-xl border border-neutral-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-neutral-900">
              Saatlik gönderim (son 72 saat)
            </h2>
            <div className="mt-4">
              <HourlyBarChart buckets={data.hourly} />
            </div>
          </section>

          <section className="rounded-xl border border-neutral-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-neutral-900">
              Hat sağlığı (son 24 saat)
            </h2>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg bg-neutral-50 p-3">
                <dt className="text-xs text-neutral-500">Görselden okuma / elle</dt>
                <dd className="mt-1 font-semibold tabular-nums text-neutral-950">
                  {formatRate(data.pipeline.ocrShare)} görselden
                </dd>
                <dd className="text-[11px] text-neutral-500 tabular-nums">
                  {data.pipeline.ocrSubmissions} görselden / {data.pipeline.manualSubmissions} elle
                </dd>
              </div>
              <div className="rounded-lg bg-neutral-50 p-3">
                <dt className="text-xs text-neutral-500">Görsel okuma (Gemini)</dt>
                <dd
                  data-testid="pipeline-image-reads"
                  className="mt-1 font-semibold tabular-nums text-neutral-950"
                >
                  {formatNumber(data.pipeline.imageReads)} okundu · {formatNumber(data.pipeline.imageReadFailures)} hata
                </dd>
              </div>
              <div className="rounded-lg bg-neutral-50 p-3">
                <dt className="text-xs text-neutral-500">Ort. elle tamamlanan alan</dt>
                <dd className="mt-1 font-semibold tabular-nums text-neutral-950">
                  {formatAverage(data.pipeline.avgOcrCorrections)}
                </dd>
                <dd className="text-[11px] text-neutral-500">
                  görselden okunan gönderim başına
                </dd>
              </div>
              <div className="rounded-lg bg-neutral-50 p-3">
                <dt className="text-xs text-neutral-500">Spotify eşleşme</dt>
                <dd className="mt-1 font-semibold tabular-nums text-neutral-950">
                  {formatRate(data.pipeline.spotifyMatchRate)}
                </dd>
                <dd className="text-[11px] text-neutral-500 tabular-nums">
                  {data.pipeline.spotifyLookups} arama / {data.pipeline.spotifyMisses} eksik
                </dd>
              </div>
              <div className="rounded-lg bg-neutral-50 p-3">
                <dt className="text-xs text-neutral-500">Kopya içerik reddi</dt>
                <dd className="mt-1 font-semibold tabular-nums text-neutral-950">
                  {formatNumber(data.pipeline.duplicateRejected)}
                </dd>
              </div>
              <div className="rounded-lg bg-neutral-50 p-3">
                <dt className="text-xs text-neutral-500">Hız sınırı</dt>
                <dd className="mt-1 font-semibold tabular-nums text-neutral-950">
                  {formatNumber(data.pipeline.rateLimited)}
                </dd>
              </div>
              <div className="rounded-lg bg-neutral-50 p-3">
                <dt className="text-xs text-neutral-500">Bot doğrulaması reddi</dt>
                <dd className="mt-1 font-semibold tabular-nums text-neutral-950">
                  {formatNumber(data.pipeline.botCheckFail)}
                </dd>
              </div>
              <div className="rounded-lg bg-neutral-50 p-3">
                <dt className="text-xs text-neutral-500">Gönderim</dt>
                <dd className="mt-1 font-semibold tabular-nums text-neutral-950">
                  {formatNumber(data.pipeline.submissions)}
                </dd>
              </div>
            </dl>
          </section>
        </div>

        {/* Fakülte tablosu + Sınıf dağılımı */}
        <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          <section className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-neutral-900">
                Fakülte dağılımı
              </h2>
              <span className="text-xs text-neutral-500">
                İşaretliler hariç · 10 altı gizlilik eşiği altında
              </span>
            </div>
            {data.faculties.length === 0 ? (
              <p className="py-8 text-center text-sm text-neutral-500">
                Fakülte verisi bulunamadı.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                      <th className="pb-2 pr-3 font-medium">Fakülte</th>
                      <th className="pb-2 pr-3 text-right font-medium">Katılımcı</th>
                      <th className="pb-2 pr-3 text-right font-medium">Ort. dakika</th>
                      <th className="pb-2 text-right font-medium">Eşik</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {data.faculties.map((faculty) => (
                      <tr key={faculty.id}>
                        <td className="py-2 pr-3 font-medium text-neutral-900">
                          {faculty.name}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums text-neutral-800">
                          {formatNumber(faculty.participants)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums text-neutral-700">
                          {faculty.avgMinutes !== null
                            ? `${formatNumber(faculty.avgMinutes)} dk`
                            : "—"}
                        </td>
                        <td className="py-2 text-right">
                          {faculty.belowThreshold ? (
                            <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                              &lt; 10 (gizli)
                            </span>
                          ) : (
                            <span className="inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
                              Görünür
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-neutral-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-neutral-900">
              Sınıf dağılımı
            </h2>
            {data.classYears.length === 0 ? (
              <p className="py-8 text-center text-sm text-neutral-500">
                Henüz gönderim yok.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {data.classYears.map((row) => {
                  const label =
                    row.classYear === null
                      ? "Belirtilmemiş"
                      : (CLASS_LABELS[row.classYear] ?? row.classYear);
                  const share =
                    totalClassCount > 0 ? (row.count / totalClassCount) * 100 : 0;
                  return (
                    <li key={row.classYear ?? "none"} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-neutral-800">{label}</span>
                        <span className="tabular-nums text-neutral-600">
                          {formatNumber(row.count)} (%{Math.round(share)})
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-neutral-100">
                        <div
                          className="h-full rounded-full bg-neutral-800"
                          style={{ width: `${Math.max(2, share)}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* Bölüm tablosu */}
        <section className="rounded-xl border border-neutral-200 bg-white p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-neutral-900">
              Bölüm dağılımı
            </h2>
            <span className="text-xs text-neutral-500">
              İşaretliler hariç · 10 altı gizlilik eşiği altında · “Diğer” hikâyede gösterilmez ·
              fakülte farkı 10 kişiden az bir grubu açığa çıkaracaksa en küçük bölüm gizlenir
            </span>
          </div>
          <p className="mt-2 text-xs text-neutral-600">
            Bölümü belirtilmemiş (eski) gönderim:{" "}
            <span className="font-semibold tabular-nums text-neutral-900">
              {formatNumber(data.departmentUnspecified)}
            </span>
          </p>
          {data.departments.length === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-500">
              Bölüm verisi bulunamadı.
            </p>
          ) : (
            <div className="mt-4 max-h-[28rem] overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                    <th className="pb-2 pr-3 font-medium">Bölüm</th>
                    <th className="pb-2 pr-3 font-medium">Fakülte</th>
                    <th className="pb-2 pr-3 text-right font-medium">Katılımcı</th>
                    <th className="pb-2 pr-3 text-right font-medium">Ort. dakika</th>
                    <th className="pb-2 text-right font-medium">Eşik</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {data.departments.map((department) => (
                    <tr key={department.id} data-department-id={department.id}>
                      <td className="py-2 pr-3 font-medium text-neutral-900">
                        {department.name}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 text-neutral-600">
                        {department.facultyShortName}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-neutral-800">
                        {formatNumber(department.participants)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-neutral-700">
                        {department.avgMinutes !== null
                          ? `${formatNumber(department.avgMinutes)} dk`
                          : "—"}
                      </td>
                      <td className="py-2 text-right">
                        <span
                          className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${DEPARTMENT_BADGES[department.storyVisibility].className}`}
                        >
                          {DEPARTMENT_BADGES[department.storyVisibility].label}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Canlı Top 10 Sanatçı ve Şarkı */}
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-neutral-900">
                Canlı Top 10 Sanatçı
              </h2>
              <span className="text-xs text-neutral-500">Yalnızca panelde görünür</span>
            </div>
            {data.topArtists.length === 0 ? (
              <p className="py-8 text-center text-sm text-neutral-500">
                Henüz sanatçı verisi yok.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                      <th className="w-8 pb-2 font-medium">#</th>
                      <th className="pb-2 pr-3 font-medium">Sanatçı</th>
                      <th className="pb-2 pr-3 text-right font-medium">Dinleyici</th>
                      <th className="pb-2 text-right font-medium">#1</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {data.topArtists.map((artist) => (
                      <tr key={`${artist.rank}-${artist.name}`}>
                        <td className="py-2 text-xs font-medium text-neutral-500 tabular-nums">
                          {artist.rank}
                        </td>
                        <td className="py-2 pr-3 font-medium text-neutral-900">
                          {artist.name}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums text-neutral-700">
                          {formatNumber(artist.listeners)}
                        </td>
                        <td className="py-2 text-right tabular-nums text-neutral-500">
                          {formatNumber(artist.firstPlaceCount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold text-neutral-900">
                Canlı Top 10 Şarkı
              </h2>
              <span className="text-xs text-neutral-500">Yalnızca panelde görünür</span>
            </div>
            {data.topTracks.length === 0 ? (
              <p className="py-8 text-center text-sm text-neutral-500">
                Henüz şarkı verisi yok.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                      <th className="w-8 pb-2 font-medium">#</th>
                      <th className="pb-2 pr-3 font-medium">Şarkı</th>
                      <th className="pb-2 pr-3 text-right font-medium">Dinleyici</th>
                      <th className="pb-2 text-right font-medium">#1</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {data.topTracks.map((track) => (
                      <tr key={`${track.rank}-${track.title}-${track.artist}`}>
                        <td className="py-2 text-xs font-medium text-neutral-500 tabular-nums">
                          {track.rank}
                        </td>
                        <td className="py-2 pr-3">
                          <p className="font-medium text-neutral-900">{track.title}</p>
                          <p className="text-xs text-neutral-500">{track.artist}</p>
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums text-neutral-700">
                          {formatNumber(track.listeners)}
                        </td>
                        <td className="py-2 text-right tabular-nums text-neutral-500">
                          {formatNumber(track.firstPlaceCount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {deleteNotice && (
          <p
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          >
            {deleteNotice}
          </p>
        )}

        <SubmissionsPanel
          faculties={data.faculties}
          departments={data.departments}
          deletedIds={deletedIds}
          version={listVersion}
          onUnauthorized={goToLogin}
          onStaleDeploy={markStale}
          onRequestDelete={requestDelete}
        />

        {/* Son 50 gönderim */}
        <section className="rounded-xl border border-neutral-200 bg-white p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-neutral-900">
              Son 50 gönderim
            </h2>
            <span className="text-xs text-neutral-500">
              İşaretli gönderimler kampüs istatistiklerine girmez
            </span>
          </div>

          {flagError && (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-800"
            >
              {flagError}
            </p>
          )}

          {data.recent.length === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-500">
              Henüz gönderim yok.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                    <th className="pb-2 pr-3 font-medium">Tarih</th>
                    <th className="pb-2 pr-3 font-medium">Fakülte</th>
                    <th className="pb-2 pr-3 font-medium">Bölüm</th>
                    <th className="pb-2 pr-3 font-medium">Sınıf</th>
                    <th className="pb-2 pr-3 text-right font-medium">Dakika</th>
                    <th className="pb-2 pr-3 font-medium">#1 Sanatçı</th>
                    <th className="pb-2 pr-3 font-medium">Durum</th>
                    <th className="pb-2 text-right font-medium">İşlem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {data.recent.map((row) => {
                    const busy = Boolean(flaggingIds[row.id]);
                    const classLabel =
                      row.classYear === null
                        ? "—"
                        : (CLASS_LABELS[row.classYear] ?? row.classYear);
                    return (
                      <tr
                        key={row.id}
                        data-submission-id={row.id}
                        className={row.flagged ? "bg-amber-50/60" : undefined}
                      >
                        <td className="whitespace-nowrap py-2.5 pr-3 text-xs text-neutral-600 tabular-nums">
                          {timeFormatter.format(new Date(row.createdAt))}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 font-medium text-neutral-900">
                          {row.facultyShortName}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-neutral-700">
                          {row.departmentShortName ?? "—"}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-neutral-700">
                          {classLabel}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums text-neutral-800">
                          {formatNumber(row.minutes)} dk
                        </td>
                        <td className="max-w-[200px] truncate py-2.5 pr-3 text-neutral-800">
                          {row.topArtist ?? "—"}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3">
                          {row.flagged ? (
                            <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                              İşaretli
                            </span>
                          ) : (
                            <span className="inline-block rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-600">
                              Normal
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap py-2.5 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleToggleFlag(row.id, !row.flagged)
                              }
                              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                                row.flagged
                                  ? "border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50"
                                  : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                              }`}
                            >
                              {busy
                                ? "Kaydediliyor…"
                                : row.flagged
                                  ? "İşareti kaldır"
                                  : "İşaretle"}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                requestDelete({
                                  id: row.id,
                                  createdAt: row.createdAt,
                                  facultyShortName: row.facultyShortName,
                                  departmentShortName: row.departmentShortName,
                                  classYear: row.classYear,
                                  minutes: row.minutes,
                                  artists: row.topArtist ? [row.topArtist] : [],
                                })
                              }
                              className="rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-50"
                            >
                              Sil
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      <DeleteSubmissionDialog
        target={deleteTarget}
        deleting={deleting}
        error={deleteError}
        onCancel={cancelDelete}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
