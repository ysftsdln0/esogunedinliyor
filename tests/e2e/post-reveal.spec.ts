import { expect, test } from "@playwright/test";
import { CAMPUS_LEADER, PERSONAL_ARTIST, PERSONAL_CARD_PATH, personalShareCard } from "./reveal-fixture";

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
    await expect(page.getByText(CAMPUS_LEADER, { exact: true })).toBeVisible();
  });

  test("the seeded personal share graphic shows its campus rank after reveal", async ({ page }) => {
    await page.goto(PERSONAL_CARD_PATH);

    const shareCard = personalShareCard(page);
    await expect(shareCard).toHaveCount(1);
    await expect(shareCard).toContainText(PERSONAL_ARTIST);
    await expect(shareCard).toContainText(/kampüsün\s*#2/u);
  });
});
