"use client";

import { useActionState, useEffect, useRef } from "react";
import { StaleDeployNotice } from "@/components/StaleDeployNotice";
import { ADMIN_FORM_FIELDS } from "@/lib/upload-contract";
import { submitAdminLogin, type LoginFormState } from "./stale-guarded-actions";

function formatRetryWait(seconds: number): string {
  if (seconds >= 120) {
    return `Yaklaşık ${Math.ceil(seconds / 60)} dakika sonra tekrar deneyin.`;
  }
  return `${seconds} saniye sonra tekrar deneyin.`;
}

export function AdminLoginForm() {
  const [state, formAction, pending] = useActionState<LoginFormState, FormData>(
    submitAdminLogin,
    null,
  );
  const staleButtonRef = useRef<HTMLButtonElement>(null);

  // Başarısız giriş eski sekmeyi gösterince odak "Sayfayı yenile"ye taşınır. `pending`
  // bağımlılığı: yeniden "Giriş yap"ta durum aynı kalır (`"stale_deploy"`), ama devre dışı
  // kalan düğme odağı düşürmüştür; her sonuçta yeniden taşınır.
  useEffect(() => {
    if (!pending && state === "stale_deploy") staleButtonRef.current?.focus();
  }, [state, pending]);

  return (
    <form
      action={formAction}
      className="w-full max-w-sm space-y-5 rounded-xl border border-neutral-200 bg-white p-6 shadow-xs"
    >
      <div>
        <p className="text-xs font-medium uppercase tracking-wider text-neutral-500">
          ESOGÜ Wrapped · Yönetim
        </p>
        <h1 className="mt-1 text-xl font-semibold text-neutral-950">
          Panel girişi
        </h1>
        <p className="mt-1 text-sm text-neutral-600">
          Devam etmek için yönetim parolasını girin.
        </p>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="admin-password"
          className="block text-sm font-medium text-neutral-800"
        >
          Parola
        </label>
        <input
          id="admin-password"
          name={ADMIN_FORM_FIELDS.password}
          type="password"
          autoComplete="current-password"
          required
          disabled={pending}
          className="h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-900 focus:outline-none disabled:bg-neutral-100"
        />
      </div>

      {state === "stale_deploy" && (
        <StaleDeployNotice
          buttonRef={staleButtonRef}
          className="space-y-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
          messageClassName="font-medium"
          buttonClassName="rounded-md bg-red-800 px-3 py-1 text-xs font-medium text-white"
        />
      )}

      {state !== null && state !== "stale_deploy" && !state.ok && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
        >
          <p className="font-medium">{state.error.message}</p>
          {state.error.code === "rate_limited" &&
            state.error.retryAfterSeconds !== undefined && (
              <p className="mt-1 text-xs text-red-700">
                {formatRetryWait(state.error.retryAfterSeconds)}
              </p>
            )}
        </div>
      )}

      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-neutral-900 px-4 text-sm font-medium text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Giriş yapılıyor…" : "Giriş yap"}
      </button>
    </form>
  );
}
