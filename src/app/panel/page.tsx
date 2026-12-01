import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AdminDashboard } from "@/components/panel/AdminDashboard";
import { getAdminDashboard } from "@/server/admin-session";
import { guardedRead } from "@/server/safe-read";

export const metadata: Metadata = {
  title: "Özet",
  robots: { index: false, follow: false },
};

async function PanelGate() {
  const result = await guardedRead("dashboard_failed", () => getAdminDashboard());
  if (!result.ok) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <section
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900"
        >
          <h1 className="text-base font-semibold">Panel verisi yüklenemedi</h1>
          <p className="mt-1">
            Veritabanına şu an ulaşılamıyor. Birkaç dakika sonra sayfayı yenile;
            sorun sürerse sunucu günlüğündeki <code>dashboard_failed</code> kaydına bak.
          </p>
          <a
            href="/panel"
            className="mt-4 inline-flex h-9 items-center rounded-lg bg-red-900 px-3.5 text-xs font-semibold text-white"
          >
            Tekrar dene
          </a>
        </section>
      </div>
    );
  }
  const dashboard = result.value;
  if (!dashboard) {
    redirect("/panel/giris");
  }
  return <AdminDashboard initial={dashboard} />;
}

function PanelFallback() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6" aria-hidden="true">
      <div className="h-10 w-64 rounded-lg bg-neutral-200" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="h-24 rounded-xl bg-neutral-200" />
        ))}
      </div>
      <div className="h-64 rounded-xl bg-neutral-200" />
    </div>
  );
}

export default function AdminPanelPage() {
  return (
    <Suspense fallback={<PanelFallback />}>
      <PanelGate />
    </Suspense>
  );
}
