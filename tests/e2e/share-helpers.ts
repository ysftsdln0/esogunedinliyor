import { readFile } from "node:fs/promises";
import { expect, type BrowserContext, type Download, type Page } from "@playwright/test";

export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const MIN_SHARE_PNG_BYTES = 10 * 1024;

export interface RecordedShareCall {
  isActive: boolean;
  fileName: string;
  fileType: string;
  size: number;
  headerBytes: number[];
  text: string;
}

export type MobileShareStubMode = "share" | "abort-once" | "not-allowed-once";

interface MobileShareWindow extends Window {
  __shareCalls?: RecordedShareCall[];
  __shareStubMode?: MobileShareStubMode;
}

/**
 * Mobil Web Share API davranışını taklit eder: `navigator.share` çağrıldığı
 * anda `navigator.userActivation.isActive` durumunu kaydeder ve etkin değilse
 * Safari'deki gibi `NotAllowedError` fırlatır.
 */
export async function installMobileShareStub(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const win = window as MobileShareWindow;
    win.__shareCalls = [];
    win.__shareStubMode = "share";

    const canShareImpl = (data?: ShareData): boolean => {
      const files = data?.files;
      if (!Array.isArray(files) || files.length === 0) return false;
      return files.every(
        (file) => file instanceof File && file.type === "image/png" && file.size > 0,
      );
    };

    const shareImpl = async (data?: ShareData): Promise<void> => {
      const isActive = navigator.userActivation?.isActive ?? false;
      if (!isActive) {
        throw new DOMException("User activation is required for Web Share.", "NotAllowedError");
      }
      const mode = win.__shareStubMode ?? "share";
      if (mode === "abort-once") {
        win.__shareStubMode = "share";
        throw new DOMException("Share cancelled.", "AbortError");
      }
      if (mode === "not-allowed-once") {
        win.__shareStubMode = "share";
        throw new DOMException("Share activation lost.", "NotAllowedError");
      }

      const file = data?.files?.[0];
      if (!(file instanceof File)) {
        throw new TypeError("Expected a File in navigator.share({ files })");
      }
      const buffer = await file.arrayBuffer();
      const headerBytes = Array.from(new Uint8Array(buffer.slice(0, 8)));
      win.__shareCalls?.push({
        isActive,
        fileName: file.name,
        fileType: file.type,
        size: file.size,
        headerBytes,
        text: data?.text ?? "",
      });
    };

    Object.defineProperty(Navigator.prototype, "canShare", {
      configurable: true,
      value: canShareImpl,
    });
    Object.defineProperty(Navigator.prototype, "share", {
      configurable: true,
      value: shareImpl,
    });
  });
}

export async function getRecordedShareCalls(page: Page): Promise<RecordedShareCall[]> {
  return page.evaluate(() => {
    const win = window as MobileShareWindow;
    return win.__shareCalls ?? [];
  });
}

export async function setMobileShareStubMode(
  page: Page,
  mode: MobileShareStubMode,
): Promise<void> {
  await page.evaluate((nextMode) => {
    const win = window as MobileShareWindow;
    win.__shareStubMode = nextMode;
  }, mode);
}

export function expectRecordedShareValid(call: RecordedShareCall): void {
  expect(call.isActive).toBe(true);
  expect(call.fileName).toMatch(/^esogu-wrapped-\d{4}\.png$/);
  expect(call.fileType).toBe("image/png");
  expect(call.size).toBeGreaterThan(MIN_SHARE_PNG_BYTES);
  expect(Buffer.from(call.headerBytes).equals(PNG_MAGIC)).toBe(true);
}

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
