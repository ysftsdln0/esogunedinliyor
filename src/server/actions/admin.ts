"use server";

import { updateTag } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  ADMIN_FORM_FIELDS, MAX_SUBMISSION_PAGE, MAX_SUBMISSION_PAGE_SIZE, MAX_SUBMISSION_QUERY_LENGTH,
  SUBMISSION_FLAG_FILTERS, SUBMISSION_PAGE_SIZE, actionError,
  type DashboardResult, type DeleteSubmissionResult, type ListSubmissionsResult, type LoginResult, type SetFlaggedResult,
} from "../../lib/upload-contract";
import { deleteSubmissionById, getDashboard, listSubmissionsPage, setSubmissionFlagged } from "../admin";
import { attemptLogin, verifySessionValue } from "../admin-auth";
import { ConfigError, getNow } from "../config";
import { ADMIN_COOKIE, adminCookieOptions } from "../cookies";
import { getDb } from "../db";
import { logError } from "../log";
import { guardRequest } from "../request-guard";
import { CAMPUS_STATS_CACHE_TAG } from "../stats";

async function hasSession(): Promise<boolean> {
  return verifySessionValue((await cookies()).get(ADMIN_COOKIE)?.value, getNow());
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
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  const password = formData.get(ADMIN_FORM_FIELDS.password);

  let outcome;
  try {
    outcome = await attemptLogin(
      { db: getDb(), now: getNow(), ip: guard.ip },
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
  if (!(await guardRequest(await headers())).ok) return;
  (await cookies()).set(ADMIN_COOKIE, "", { ...adminCookieOptions, maxAge: 0 });
  redirect("/panel/giris");
}

const setFlaggedInput = z.object({ submissionId: z.string().uuid(), flagged: z.boolean() });

/** Gönderimi işaretler (istatistikten çıkarır) veya işareti kaldırır. Oturum + Origin zorunlu. */
export async function setFlagged(input: unknown): Promise<SetFlaggedResult> {
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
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
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  try {
    if (!(await hasSession())) return actionError("unauthorized");
    return { ok: true, data: await getDashboard(getDb(), getNow()) };
  } catch (error) {
    logError("dashboard_failed", error);
    if (error instanceof ConfigError) return actionError("server_misconfigured");
    throw new PanelActionError();
  }
}

/** Fakülte/bölüm kimliği (`muhendislik-mimarlik`, `bilgisayar-muhendisligi`). */
const catalogId = z.string().max(64).regex(/^[a-z0-9-]+$/);
/** `YYYY-MM-DD`, gerçek bir takvim günü. */
const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  });

const listSubmissionsInput = z.strictObject({
  page: z.number().int().min(1).max(MAX_SUBMISSION_PAGE).default(1),
  pageSize: z.number().int().min(1).max(MAX_SUBMISSION_PAGE_SIZE).default(SUBMISSION_PAGE_SIZE),
  facultyId: catalogId.nullish(),
  departmentId: catalogId.nullish(),
  query: z.string().max(MAX_SUBMISSION_QUERY_LENGTH).nullish(),
  from: calendarDay.nullish(),
  to: calendarDay.nullish(),
  flagged: z.enum(SUBMISSION_FLAG_FILTERS).default("all"),
});

/**
 * Panelin sayfalı gönderim listesi ve araması (sanatçı/şarkı adı veya `/sen/<token>`).
 * Oturum + Origin zorunlu. Token özeti, IP ve içerik parmak izi dönmez; arama metni
 * (token olabilir) günlüğe veya olaylara yazılmaz.
 */
export async function listSubmissions(input: unknown): Promise<ListSubmissionsResult> {
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  try {
    if (!(await hasSession())) return actionError("unauthorized");
    const parsed = listSubmissionsInput.safeParse(input ?? {});
    if (!parsed.success) return actionError("invalid_input");
    return { ok: true, data: await listSubmissionsPage(getDb(), getNow(), parsed.data) };
  } catch (error) {
    logError("submission_list_failed", error);
    if (error instanceof ConfigError) return actionError("server_misconfigured");
    throw new PanelActionError();
  }
}

const deleteSubmissionInput = z.strictObject({ submissionId: z.string().uuid(), confirm: z.literal(true) });

/**
 * Gönderimi KALICI olarak siler (geri alınamaz; KVKK silme talepleri için). Oturum +
 * Origin zorunlu, `confirm: true` şart. Tek transaction; ikinci istek `not_found` döner.
 * Kampüs istatistiği önbelleği hemen düşürülür.
 */
export async function deleteSubmission(input: unknown): Promise<DeleteSubmissionResult> {
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  try {
    if (!(await hasSession())) return actionError("unauthorized");
    const parsed = deleteSubmissionInput.safeParse(input);
    if (!parsed.success) return actionError("invalid_input");
    const { submissionId } = parsed.data;
    if (!(await deleteSubmissionById(getDb(), submissionId))) return actionError("not_found");
    updateTag(CAMPUS_STATS_CACHE_TAG);
    return { ok: true, data: { submissionId } };
  } catch (error) {
    logError("submission_delete_failed", error);
    if (error instanceof ConfigError) return actionError("server_misconfigured");
    throw new PanelActionError();
  }
}
