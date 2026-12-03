import { resolve } from "node:path";
import { expect, type Page } from "./fixtures";

/**
 * Yükleme akışı için ortak e2e yardımcıları. Elle giriş kapalı: veri yalnızca görsel
 * okumasıyla forma gelir. E2E sunucusu `MOCK_EXTERNAL=1` ile çalışır; `/api/gorsel-oku`
 * gerçek yoldan geçer ve Gemini yerine sahte okuyucu (`createMockReader`) yanıt verir.
 */

/** Sahte okuyucunun döndürdüğü adlar (`src/server/gemini.ts` → `MOCK_READ`). */
export const MOCK_READ_ARTISTS = [
  "Mock Fener Kolektif", "Mock Kum Saati", "Mock Pusula Dörtlü", "Mock Lacivert Ses", "Mock Zeytin Bandosu",
] as const;
export const MOCK_READ_TRACKS = [
  "Mock Sabah Rüzgarı", "Mock Taş Merdiven", "Mock Kıyı Feneri", "Mock Ayva Çiçeği", "Mock Bulut Postası",
] as const;
export const MOCK_READ_GENRE = "Mock Indie Pop";

/** Özet kartı ekran görüntüsü; sahte okuyucu her görseli özet kartı olarak okur. */
export const SUMMARY_FIXTURE = resolve(process.cwd(), "tests", "fixtures", "ocr", "tr-inapp-summary.png");

/**
 * Adım 2'de özet kartı görselini seçer; seçim okumayı başlatır. Sahte okuyucu 5 sanatçı,
 * 5 şarkı adı, dakika ve türü okur (hepsi kilitli); şarkı sanatçıları okunamaz.
 */
export async function readMockSummary(page: Page) {
  await page.locator("#wrapped-images-input").setInputFiles(SUMMARY_FIXTURE);
  await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Görselden okundu", { exact: true })).toBeVisible();
}

/**
 * Sahte okumada boş kalan 5 şarkı sanatçısını doldurur. Kilitli değerler her testte
 * aynıdır; `tag` içeriği (ve içerik parmak izini) teste özgü kılar, böylece kopya içerik
 * reddine takılmaz.
 */
export async function fillUnreadTrackArtists(page: Page, tag: string) {
  for (let index = 0; index < MOCK_READ_TRACKS.length; index += 1) {
    await page.getByLabel(`${index + 1}. şarkının sanatçısı`).fill(`${tag} ${index + 1}`);
  }
}

/** Elle girişe çağıran düğme ya da metin yok (ör. "Elle gireceğim", "Bilgileri elle gir"). */
export async function expectNoManualEntry(page: Page) {
  await expect(page.getByRole("button", { name: /\belle\b|manuel/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /\belle\b|manuel/i })).toHaveCount(0);
  await expect(page.locator("main").getByText(/\belle\b|manuel/i)).toHaveCount(0);
}
