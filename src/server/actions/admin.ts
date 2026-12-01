"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  ADMIN_FORM_FIELDS, actionError,
  type DashboardResult, type LoginResult, type SetFlaggedResult,
} from "../../lib/upload-contract";
import { getDashboard, setSubmissionFlagged } from "../admin";
import { attemptLogin, verifySessionValue } from "../admin-auth";
import { getClientIp } from "../client-ip";
import { ConfigError } from "../config";
import { ADMIN_COOKIE, adminCookieOptions } from "../cookies";
import { getDb } from "../db";
import { logError } from "../log";
import { isSameOriginRequest } from "../request-guard";

async function hasSession(): Promise<boolean> {
  return verifySessionValue((await cookies()).get(ADMIN_COOKIE)?.value, new Date());
}

/** Next yakalanmamış hatayı mesajıyla günlüğe yazar; ayrıntısız bir hata fırlatılır. */
class PanelActionError extends Error {
  constructor() {
    super("Panel işlemi tamamlanamadı.");
    this.name = "PanelActionError";
  }
}

/** `/panel/giris` formu (`useActionState`). Başarıda `/panel`'e yönlendirir. */
export async function loginAdmin(_previous: LoginResult, formData: FormData): Promise<LoginResult> {
  const requestHeaders = await headers();
  if (!isSameOriginRequest(requestHeaders)) return actionError("origin_rejected");
  const password = formData.get(ADMIN_FORM_FIELDS.password);

  let outcome;
  try {
    outcome = await attemptLogin(
      { db: getDb(), now: new Date(), ip: getClientIp(requestHeaders) },
      typeof password === "string" ? password : "",
    );
  } catch (error) {
    logError("login_failed", error);
    return actionError("server_misconfigured");
  }
  if (!outcome.ok) {
    return actionError(outcome.code, outcome.retryAfterSeconds ? { retryAfterSeconds: outcome.retryAfterSeconds } : {});
  }

  (await cookies()).set(ADMIN_COOKIE, outcome.sessionValue, adminCookieOptions);
  redirect("/panel");
}

export async function logoutAdmin(): Promise<void> {
  if (!isSameOriginRequest(await headers())) return;
  (await cookies()).set(ADMIN_COOKIE, "", { ...adminCookieOptions, maxAge: 0 });
  redirect("/panel/giris");
}

const setFlaggedInput = z.object({ submissionId: z.string().uuid(), flagged: z.boolean() });

/** Gönderimi işaretler (istatistikten çıkarır) veya işareti kaldırır. Oturum + Origin zorunlu. */
export async function setFlagged(input: unknown): Promise<SetFlaggedResult> {
  if (!isSameOriginRequest(await headers())) return actionError("origin_rejected");
  try {
    if (!(await hasSession())) return actionError("unauthorized");
    const parsed = setFlaggedInput.safeParse(input);
    if (!parsed.success) return actionError("invalid_input");
    const { submissionId, flagged } = parsed.data;
    if (!(await setSubmissionFlagged(getDb(), submissionId, flagged))) return actionError("not_found");
    return { ok: true, data: { submissionId, flagged } };
  } catch (error) {
    logError("flag_failed", error);
    if (error instanceof ConfigError) return actionError("server_misconfigured");
    throw new PanelActionError();
  }
}

/** Panelin 30 sn'lik otomatik yenilemesi için. Oturum + Origin zorunlu. */
export async function fetchDashboard(): Promise<DashboardResult> {
  if (!isSameOriginRequest(await headers())) return actionError("origin_rejected");
  try {
    if (!(await hasSession())) return actionError("unauthorized");
    return { ok: true, data: await getDashboard(getDb(), new Date()) };
  } catch (error) {
    logError("dashboard_failed", error);
    if (error instanceof ConfigError) return actionError("server_misconfigured");
    throw new PanelActionError();
  }
}
