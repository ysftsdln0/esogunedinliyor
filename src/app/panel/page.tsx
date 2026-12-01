import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AdminDashboard } from "@/components/panel/AdminDashboard";
import { getAdminDashboard } from "@/server/admin-session";

export const metadata: Metadata = {
  title: "Özet",
  robots: { index: false, follow: false },
};

async function PanelGate() {
  const dashboard = await getAdminDashboard();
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
