import "server-only";

import { cookies } from "next/headers";
import { connection } from "next/server";
import type { PersonalStats } from "../lib/types";
import type { UploadStatus } from "../lib/upload-contract";
import { getKvkkController, getTurnstileConfig } from "./config";
import { CARD_COOKIE } from "./cookies";
import { isWellFormedToken } from "./crypto";
import { getDb } from "./db";
import { findSubmissionIdByToken, lookupCard } from "./card-lookup";
import { computePersonalStats } from "./stats";

/** Yükleme formunun açık olup olmadığı ve `/kvkk` için veri sorumlusu bilgisi. */
export async function getUploadStatus(): Promise<UploadStatus> {
  await connection();
  const controller = getKvkkController();
  return { open: controller !== null, turnstileSiteKey: getTurnstileConfig().siteKey, controller };
}

/** `/sen/[token]` sayfası için. Geçersiz veya bilinmeyen token `null` döner (sayfa 404 göstermeli). */
export async function getCardByToken(token: string): Promise<PersonalStats | null> {
  await connection();
  if (!isWellFormedToken(token)) return null;
  return lookupCard(getDb(), token, new Date());
}

async function ownToken(): Promise<string | null> {
  const token = (await cookies()).get(CARD_COOKIE)?.value ?? "";
  return isWellFormedToken(token) ? token : null;
}

/** Bu cihaz daha önce gönderdiyse kart yolu (`/sen/<token>`); ana sayfadaki "Kartını gör" için. */
export async function getOwnCardPath(): Promise<string | null> {
  const token = await ownToken();
  if (!token) return null;
  return (await findSubmissionIdByToken(getDb(), token)) ? `/sen/${token}` : null;
}

/** Çerezdeki gönderimin kişisel kartı (ör. `/hikaye`); yoksa `null`. */
export async function getViewerPersonalStats(): Promise<PersonalStats | null> {
  const token = await ownToken();
  if (!token) return null;
  const db = getDb();
  const submissionId = await findSubmissionIdByToken(db, token);
  return submissionId ? computePersonalStats(db, submissionId, new Date()) : null;
}
