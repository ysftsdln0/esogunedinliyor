// Intro'nun kendisi sınanıyor: ortak `./fixtures` (intro'yu atlar) yerine doğrudan Playwright.
import { expect, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";

type ShiftWindow = Window & { __layoutShifts?: { value: number; hadRecentInput: boolean }[] };

/** `mobile-layout.spec.ts` ile aynı yaklaşım: Chromium `layout-shift` girdilerini baştan topla. */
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

async function unexpectedShift(page: Page): Promise<number> {
  return page.evaluate(() =>
    ((window as ShiftWindow).__layoutShifts ?? [])
      .filter((shift) => !shift.hadRecentInput)
      .reduce((sum, shift) => sum + shift.value, 0),
  );
}

/** Hidrasyon / React uyarılarını toplar. */
function collectConsoleProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" || (message.type() === "warning" && /hydrat|react/i.test(message.text()))) {
      problems.push(message.text());
    }
  });
  page.on("pageerror", (error) => problems.push(error.message));
  return problems;
}

async function mobileContext(browser: Browser, width: number, options: BrowserContextOptions = {}) {
  return browser.newContext({
    viewport: { width, height: 844 },
    isMobile: true,
    hasTouch: true,
    ...options,
  });
}

const introState = (page: Page) =>
  page.evaluate(() => document.documentElement.getAttribute("data-intro"));

test.describe("ana sayfa açılış perdesi (intro)", () => {
  test("ilk ziyarette oynar, ~2.5 sn içinde kalkar, hero bir kez oynar ve yenilemede gösterilmez", async ({
    browser,
  }) => {
    const context = await mobileContext(browser, 390);
    const page = await context.newPage();
    const problems = collectConsoleProblems(page);
    await page.goto("/");

    const intro = page.getByTestId("intro");
    await expect(intro).toBeVisible({ timeout: 2_000 });
    await expect(intro).toHaveAttribute("aria-hidden", "true");
    expect(await introState(page)).toBe("play");

    // Perde oynarken hero giriş animasyonları ilk karede bekler (sonra bir kez oynar).
    const heroPlayStates = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((animation) => (animation as CSSAnimation).animationName === "hero-line")
        .map((animation) => animation.playState),
    );
    expect(heroPlayStates.length).toBeGreaterThan(0);
    expect(new Set(heroPlayStates)).toEqual(new Set(["paused"]));

    // Perde kendiliğinden kalkar: önce görünmez olur, sonra DOM'dan çıkar.
    await expect(intro).toBeHidden({ timeout: 2_500 });
    await expect(intro).toHaveCount(0);
    expect(await introState(page)).toBe("done");

    // Hero animasyonları perdeden sonra tek seferde bitti; tekrar başlamadı.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document
              .getAnimations()
              .filter((animation) => (animation as CSSAnimation).animationName?.startsWith("hero-")).length,
        ),
      )
      .toBe(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Aynı sekmede yenileme: perde ne görünür ne DOM'da kalır.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByTestId("intro")).toBeHidden();
    await expect(page.getByTestId("intro")).toHaveCount(0);
    expect(await introState(page)).toBeNull();

    expect(problems).toEqual([]);
    await context.close();
  });

  test("dokunma ve tuş ile anında atlanır, alttaki sayfa kullanılabilir kalır", async ({ browser }) => {
    const context = await mobileContext(browser, 390);
    const page = await context.newPage();
    await page.goto("/");
    const intro = page.getByTestId("intro");
    await expect(intro).toBeVisible({ timeout: 2_000 });
    await page.mouse.click(195, 420);
    await expect(intro).toBeHidden({ timeout: 300 });
    await expect(intro).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hikâyeyi gör" })).toBeVisible();
    await context.close();

    const keyboardContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const keyboardPage = await keyboardContext.newPage();
    await keyboardPage.goto("/");
    const keyboardIntro = keyboardPage.getByTestId("intro");
    await expect(keyboardIntro).toBeVisible({ timeout: 2_000 });
    await keyboardPage.keyboard.press("Tab");
    await expect(keyboardIntro).toBeHidden({ timeout: 300 });
    // Odak tuzağı yok: Tab doğrudan sayfadaki ilk odaklanabilir öğeye gider.
    expect(
      await keyboardPage.evaluate(() => document.activeElement?.closest("[data-testid='intro']") ?? null),
    ).toBeNull();
    await keyboardContext.close();
  });

  test("intro boyunca ve sonrasında hero zıplamaz (CLS ~0), satırlar ekrana sığar", async ({ browser }) => {
    for (const width of [320, 390]) {
      const context = await mobileContext(browser, width);
      const page = await context.newPage();
      await recordLayoutShifts(page);
      await page.goto("/");

      const intro = page.getByTestId("intro");
      await expect(intro).toBeVisible({ timeout: 2_000 });
      const heading = page.getByRole("heading", { level: 1 });
      const before = await heading.boundingBox();

      // Satırlar girdikten sonra: hiçbir intro satırı ekran dışına taşmaz, sayfa yatay kaymaz.
      await page.waitForTimeout(1_000);
      const overflow = await page.evaluate(() => ({
        lines: [...document.querySelectorAll(".intro-line, .intro-tag")].map(
          (line) => line.getBoundingClientRect().right,
        ),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.lines.length, `${width}px: intro satırları`).toBe(3);
      for (const right of overflow.lines) {
        expect(right, `${width}px: intro satırı sağ kenar`).toBeLessThanOrEqual(width);
      }
      expect(overflow.scrollWidth, `${width}px: yatay taşma`).toBeLessThanOrEqual(overflow.innerWidth);

      await expect(intro).toHaveCount(0, { timeout: 5_000 });
      await page.waitForTimeout(1_000);
      const after = await heading.boundingBox();
      expect(before).not.toBeNull();
      expect(after).not.toBeNull();
      expect(Math.abs(after!.y - before!.y), `${width}px: başlık dikey konum`).toBeLessThan(1);
      expect(Math.abs(after!.height - before!.height), `${width}px: başlık yükseklik`).toBeLessThan(1);
      expect(await unexpectedShift(page), `${width}px: CLS`).toBeLessThan(0.01);
      await context.close();
    }
  });

  test("hareket azaltılmışsa, JS kapalıysa ve diğer sayfalarda gösterilmez", async ({ browser }) => {
    const reduced = await mobileContext(browser, 390, { reducedMotion: "reduce" });
    const reducedPage = await reduced.newPage();
    await reducedPage.goto("/");
    await expect(reducedPage.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(reducedPage.getByTestId("intro")).toBeHidden();
    expect(await introState(reducedPage)).toBeNull();
    await expect(reducedPage.getByTestId("intro")).toHaveCount(0);
    await reduced.close();

    const noJs = await mobileContext(browser, 390, { javaScriptEnabled: false });
    const noJsPage = await noJs.newPage();
    await noJsPage.goto("/");
    await expect(noJsPage.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(noJsPage.getByTestId("intro")).toBeHidden();
    await noJs.close();

    // Başka bir sayfadan giriş: intro yok; sonra aynı sekmede ana sayfaya istemci geçişi de oynatmaz.
    const other = await mobileContext(browser, 390);
    const otherPage = await other.newPage();
    await otherPage.goto("/kvkk");
    expect(await introState(otherPage)).toBeNull();
    await otherPage.goto("/");
    await expect(otherPage.getByTestId("intro")).toBeVisible({ timeout: 2_000 });
    await expect(otherPage.getByTestId("intro")).toHaveCount(0, { timeout: 5_000 });
    await otherPage.getByRole("link", { name: "KVKK" }).click();
    await otherPage.waitForURL("**/kvkk");
    await otherPage.goBack();
    await expect(otherPage.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(otherPage.getByTestId("intro")).toBeHidden();
    await other.close();
  });
});
