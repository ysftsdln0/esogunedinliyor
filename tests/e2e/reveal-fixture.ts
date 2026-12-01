import type { Page } from "@playwright/test";

export const CAMPUS_LEADER = "Sızıntı Testi Sanatçı";
export const PERSONAL_ARTIST = "Paylaşım Testi Sanatçı";
export const PERSONAL_TOKEN = "t".repeat(43);
export const PERSONAL_CARD_PATH = `/sen/${PERSONAL_TOKEN}`;

export function personalShareCard(page: Page) {
  // ShareButton mounts the canvas source in an aria-hidden portal for PNG export.
  return page.locator('body > div[aria-hidden="true"]').filter({ hasText: "Top sanatçılar" });
}
