import { solveChallenge } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { MOCK_BOT_CHECK_DIFFICULTY, createBotChallenge, type CreateBotChallengeOptions } from "../../src/server/bot-check";
import type { BotChallenge } from "../../src/lib/upload-contract";

/** Widget'ın ürettiği biçimde çözüm yükü: base64(JSON `{ challenge, solution }`). */
export async function solvePayload(challenge: BotChallenge): Promise<string> {
  const solution = await solveChallenge({ challenge, deriveKey });
  if (!solution) throw new Error("ALTCHA çözülemedi.");
  return encodePayload({ challenge, solution });
}

export function encodePayload(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64");
}

/** Kolay zorlukta yeni bir meydan okuma alıp çözer (testler için). */
export async function freshPayload(options: CreateBotChallengeOptions = {}): Promise<string> {
  return solvePayload(await createBotChallenge({ difficulty: MOCK_BOT_CHECK_DIFFICULTY, ...options }));
}
