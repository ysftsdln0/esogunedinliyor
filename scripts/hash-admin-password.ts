/**
 * Panel parolası için `ADMIN_PASSWORD_HASH` değeri üretir.
 *
 *   npm run admin:hash            # parolayı gizli olarak sorar
 *   printf '%s' "$P" | npm run admin:hash --silent   # stdin'den okur
 *
 * Parola komut satırı argümanı olarak alınmaz (kabuk geçmişine düşmesin diye).
 */
import { stdin, stdout, stderr } from "node:process";
import { MAX_PASSWORD_LENGTH, hashPassword } from "../src/server/password";

const MIN_LENGTH = 12;

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    stderr.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stderr.write("\n");
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          stdin.setRawMode(false);
          reject(new Error("İptal edildi."));
          return;
        }
        if (char === "\u007f") value = value.slice(0, -1);
        else value += char;
      }
    };
    stdin.on("data", onData);
  });
}

async function readPiped(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function main() {
  let password: string;
  if (stdin.isTTY) {
    password = await readHidden("Panel parolası: ");
    const again = await readHidden("Tekrar: ");
    if (password !== again) throw new Error("Parolalar eşleşmiyor.");
  } else {
    password = await readPiped();
  }
  if (password.length < MIN_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Parola ${MIN_LENGTH}–${MAX_PASSWORD_LENGTH} karakter olmalı.`);
  }
  stdout.write(`${await hashPassword(password)}\n`);
  stderr.write("Bu değeri .env içinde ADMIN_PASSWORD_HASH olarak sakla.\n");
}

main().catch((error: unknown) => {
  stderr.write(`${error instanceof Error ? error.message : "Parola özeti üretilemedi."}\n`);
  process.exitCode = 1;
});
