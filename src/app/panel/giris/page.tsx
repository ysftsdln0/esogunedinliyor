import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AdminLoginForm } from "@/components/panel/AdminLoginForm";
import { isAdminAuthenticated } from "@/server/admin-session";

export const metadata: Metadata = {
  title: "Giriş",
  robots: { index: false, follow: false },
};

async function LoginGate() {
  if (await isAdminAuthenticated()) {
    redirect("/panel");
  }
  return <AdminLoginForm />;
}

function LoginFallback() {
  return (
    <div
      aria-hidden="true"
      className="h-64 w-full max-w-sm rounded-xl border border-neutral-200 bg-white p-6"
    />
  );
}

export default function AdminLoginPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-12">
      <Suspense fallback={<LoginFallback />}>
        <LoginGate />
      </Suspense>
      <Link
        href="/"
        className="mt-6 text-xs text-neutral-500 underline underline-offset-4 hover:text-neutral-800"
      >
        Ana sayfaya dön
      </Link>
    </main>
  );
}
