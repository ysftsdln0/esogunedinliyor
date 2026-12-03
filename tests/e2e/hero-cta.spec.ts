import { expect, test, type Page } from "@playwright/test";

const VIEWPORTS = [
  { name: "dar mobil", width: 320, height: 740, mobile: true },
  { name: "mobil", width: 390, height: 844, mobile: true },
  { name: "masaüstü (üç çeyrek poz)", width: 1280, height: 800, mobile: false },
] as const;

/** Vitrin kartının görünen her metin satırını telefondaki "Dokun, başlat" kutusuyla karşılaştırır. */
async function measureCta(page: Page) {
  return page.evaluate(() => {
    const cta = document.querySelector(".story-phone-cta")!.getBoundingClientRect();
    const attract = document.querySelector('[data-testid="story-attract"]')!;
    const walker = document.createTreeWalker(attract, NodeFilter.SHOW_TEXT);
    const overlaps: string[] = [];
    let lines = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      if (!text || node.parentElement?.closest(".sr-only")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        if (box.width < 2) continue;
        lines += 1;
        if (box.left < cta.right && box.right > cta.left && box.top < cta.bottom && box.bottom > cta.top) {
          overlaps.push(text);
        }
      }
    }
    return { overlaps, lines, top: cta.top, bottom: cta.bottom, left: cta.left, right: cta.right };
  });
}

test.describe("hero telefonu: oynat çipi", () => {
  for (const viewport of VIEWPORTS) {
    test(`${viewport.name}: hiçbir vitrin kartının metniyle çakışmaz`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.mobile,
        hasTouch: viewport.mobile,
      });
      const page = await context.newPage();
      await page.goto("/");

      const attract = page.getByTestId("story-attract");
      await expect(attract).toBeVisible({ timeout: 30_000 });
      const cards = await page.getByTestId("story-attract-segment").count();
      expect(cards).toBeGreaterThan(0);

      for (let index = 0; index < cards; index += 1) {
        const progress = page.locator(".story-attract-progress");
        // Kartı ekranda tut, giriş animasyonları ve önceki kartın çıkışı bitsin.
        await progress.evaluate((node) => node.getAnimations().forEach((animation) => animation.pause()));
        await page.waitForTimeout(1800);

        const card = await attract.getAttribute("data-card");
        const result = await measureCta(page);
        expect(result.lines, `${card}: ölçülen metin`).toBeGreaterThan(1);
        expect(result.overlaps, `${card}: çipin altında kalan metin`).toEqual([]);
        // Kaydırmadan görünür.
        expect(result.top).toBeGreaterThanOrEqual(0);
        expect(result.left).toBeGreaterThanOrEqual(0);
        expect(result.right).toBeLessThanOrEqual(viewport.width);
        expect(result.bottom).toBeLessThanOrEqual(viewport.height);

        if (index === cards - 1) break;
        await progress.evaluate((node) => node.getAnimations().forEach((animation) => animation.finish()));
        await expect(attract).not.toHaveAttribute("data-card", card!);
      }

      await context.close();
    });
  }
});
