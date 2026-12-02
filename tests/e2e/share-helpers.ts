import { readFile } from "node:fs/promises";
import { expect, type Download, type Page } from "@playwright/test";

export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const MIN_SHARE_PNG_BYTES = 10 * 1024;

export async function expectPngDownloadValid(download: Download): Promise<Buffer> {
  expect(download.suggestedFilename()).toMatch(/^esogu-wrapped-\d{4}\.png$/);
  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  const bytes = await readFile(filePath!);
  expect(bytes.byteLength).toBeGreaterThan(MIN_SHARE_PNG_BYTES);
  expect(bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)).toBe(true);
  return bytes;
}

/**
 * Paylaş düğmesine basar, PNG indirmesinin tamamlanmasını bekler ve üretilen
 * dosyanın boyut ile PNG sihirli baytlarını doğrular.
 */
export async function expectShareProducesPng(
  page: Page,
  buttonName = "Story’de paylaş",
): Promise<Buffer> {
  const shareButton = page.getByRole("button", { name: buttonName }).first();
  await expect(shareButton).toBeVisible();

  const downloadPromise = page.waitForEvent("download", { timeout: 20_000 });
  await shareButton.click();

  const download = await downloadPromise;
  await expect(page.getByRole("button", { name: "İndirildi" }).first()).toBeVisible();
  return expectPngDownloadValid(download);
}
