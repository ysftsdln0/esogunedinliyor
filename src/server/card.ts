import "server-only";

import { cookies } from "next/headers";
import { connection } from "next/server";
import type { PersonalStats } from "../lib/types";
import { sortDepartments } from "../lib/departments";
import type { DepartmentOption, FacultyOption, UploadStatus } from "../lib/upload-contract";
import { getKvkkController, getNow } from "./config";
import { CARD_COOKIE } from "./cookies";
import { isWellFormedToken } from "./crypto";
import { getDb } from "./db";
import { findSubmissionIdByToken, lookupCard } from "./card-lookup";
import { departments, faculties } from "./schema";
import { computePersonalStats } from "./stats";
import { hasUploadEnded } from "./upload-window";

/** Yükleme formunun açık olup olmadığı ve `/kvkk` için veri sorumlusu bilgisi. */
export async function getUploadStatus(): Promise<UploadStatus> {
  await connection();
  const controller = getKvkkController();
  const ended = hasUploadEnded(getNow());
  return {
    open: controller !== null && !ended,
    ended,
    controller,
  };
}

/** Yükleme adım 1'de gösterilecek ESOGÜ fakülteleri ve bölümleri (DB'den). */
export async function getFaculties(): Promise<FacultyOption[]> {
  await connection();
  if (!process.env.DATABASE_URL) return [];
  const db = getDb();
  const [facultyRows, departmentRows] = await Promise.all([
    db.select({ id: faculties.id, name: faculties.name, shortName: faculties.shortName }).from(faculties),
    db.select({
      id: departments.id, facultyId: departments.facultyId, name: departments.name, shortName: departments.shortName,
    }).from(departments),
  ]);
  const byFaculty = new Map<string, DepartmentOption[]>();
  for (const { facultyId, ...department } of departmentRows) {
    const list = byFaculty.get(facultyId) ?? [];
    list.push(department);
    byFaculty.set(facultyId, list);
  }
  return facultyRows
    .map((faculty) => ({ ...faculty, departments: sortDepartments(byFaculty.get(faculty.id) ?? []) }))
    .sort((a, b) => a.name.localeCompare(b.name, "tr"));
}

/** `/sen/[token]` sayfası için. Geçersiz veya bilinmeyen token `null` döner (sayfa 404 göstermeli). */
export async function getCardByToken(token: string): Promise<PersonalStats | null> {
  await connection();
  if (!process.env.DATABASE_URL || !isWellFormedToken(token)) return null;
  return lookupCard(getDb(), token, getNow());
}

async function ownToken(): Promise<string | null> {
  const token = (await cookies()).get(CARD_COOKIE)?.value ?? "";
  return isWellFormedToken(token) ? token : null;
}

/** Bu cihaz daha önce gönderdiyse kart yolu (`/sen/<token>`); ana sayfadaki "Kartını gör" için. */
export async function getOwnCardPath(): Promise<string | null> {
  if (!process.env.DATABASE_URL) return null;
  const token = await ownToken();
  if (!token) return null;
  return (await findSubmissionIdByToken(getDb(), token)) ? `/sen/${token}` : null;
}

/** Çerezdeki gönderimin kişisel kartı (ör. `/hikaye`); yoksa `null`. */
export async function getViewerPersonalStats(): Promise<PersonalStats | null> {
  if (!process.env.DATABASE_URL) return null;
  const token = await ownToken();
  if (!token) return null;
  const db = getDb();
  const submissionId = await findSubmissionIdByToken(db, token);
  return submissionId ? computePersonalStats(db, submissionId, getNow()) : null;
}
