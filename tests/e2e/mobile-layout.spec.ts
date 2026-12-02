import { expect, test, type Page } from "@playwright/test";

type ShiftWindow = Window & { __layoutShifts?: { value: number; hadRecentInput: boolean }[] };

/** Chromium `layout-shift` girdilerini sayfa açılmadan önce toplamaya başlar. */
async function recordLayoutShifts(page: Page) {
  await page.addInitScript(() => {
    const shifts: { value: number; hadRecentInput: boolean }[] = [];
    (window as ShiftWindow).__layoutShifts = shifts;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        shifts.push({ value: shift.value, hadRecentInput: shift.hadRecentInput });
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
}

/** Kullanıcı girdisi olmadan biriken düzen kayması (CLS'e sayılan kısım). */
async function unexpectedShift(page: Page): Promise<number> {
  return page.evaluate(() =>
    ((window as ShiftWindow).__layoutShifts ?? [])
      .filter((shift) => !shift.hadRecentInput)
      .reduce((sum, shift) => sum + shift.value, 0),
  );
}

test.describe("mobil düzen ve hareket", () => {
  test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });

  test("ana sayfa ilk yüklemede ve sayfa ortasında yenilemede zıplamaz, CTA yuvaları eşit", async ({
    page,
  }) => {
    await recordLayoutShifts(page);
    // Mobil ağdaki gibi fontlar ilk boyamadan sonra gelsin: geç gelen font düzeni yeniden akıtmamalı.
    await page.route("**/_next/static/media/*.woff2", async (route) => {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 900));
      await route.continue();
    });
    await page.goto("/");

    const startStory = page.getByRole("button", { name: "Hikâyeyi gör" });
    const upload = page.getByRole("link", { name: "Wrapped’ını yükle" });
    await expect(upload).toBeVisible();
    // Fontlar, akış ve telefonun 3B gövdesi otursun.
    await page.waitForTimeout(2500);
    expect(await unexpectedShift(page)).toBeLessThan(0.01);

    // Mobilde iki düğme aynı satırda, aynı ölçüde (akışla gelen düğme yuvayı değiştirmez).
    const [startBox, uploadBox] = await Promise.all([startStory.boundingBox(), upload.boundingBox()]);
    expect(startBox).not.toBeNull();
    expect(uploadBox).not.toBeNull();
    expect(Math.abs(startBox!.y - uploadBox!.y)).toBeLessThan(1);
    expect(Math.abs(startBox!.height - uploadBox!.height)).toBeLessThan(1);
    expect(Math.abs(startBox!.width - uploadBox!.width)).toBeLessThan(1);
    expect(startBox!.height).toBeGreaterThanOrEqual(44);

    // Genel yumuşak kaydırma yok: yenilemede kaydırma geri yüklemesi ekranda kaymaz.
    expect(
      await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior),
    ).toBe("auto");

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
    await page.reload();
    await expect(page.getByTestId("campus-pulse")).toBeVisible();
    await page.waitForTimeout(2500);
    expect(await unexpectedShift(page)).toBeLessThan(0.01);
    await expect(page.getByTestId("participation-skeleton")).toHaveCount(0);
  });

  test("hareket azaltılmışsa ana sayfada animasyon oynamaz", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Wrapped’ını yükle" })).toBeVisible();
    await page.waitForTimeout(500);

    const running = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((animation) => animation.playState === "running")
        .map((animation) => (animation as CSSAnimation).animationName ?? "js"),
    );
    expect(running).toEqual([]);
    await context.close();
  });
});

