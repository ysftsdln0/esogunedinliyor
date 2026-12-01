import { expect, test } from "@playwright/test";

test.describe("ESOGÜ Wrapped E2E (açılış sonrası)", () => {
  test("/hikaye açılış sonrasında toplam dakikayı ve kampüs #1 sanatçısını gösterir", async ({
    page,
  }) => {
    await page.goto("/hikaye");

    await expect(page.getByText("ESOGÜ’lü katıldı")).toBeVisible();
    await expect(page.getByText("Açılışta açıklanacak")).toHaveCount(0);
    await expect(page.getByText("Toplam dinleme")).toBeVisible();
    await expect(page.getByText(/[\d.]+\s*dk/)).toBeVisible();
    await expect(page.getByText(/[\d,]+\s*yıl/)).toBeVisible();

    // İkinci kart: Kampüsün bir numarası
    await page.keyboard.press("ArrowRight");
    await expect(page.getByText("Kampüsün bir numarası")).toBeVisible();
  });
});
