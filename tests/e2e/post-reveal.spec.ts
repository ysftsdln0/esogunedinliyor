import { expect, test } from "./fixtures";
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

  test("yükleme kapanır; ana sayfa ve /yukle bunu söyler", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Yüklemeler kapandı")).toBeVisible();
    await page.goto("/yukle");
    await expect(page.getByRole("heading", { name: "Yüklemeler kapandı" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Hikâyeyi izle" })).toBeVisible();
    await page.goto("/kvkk");
    await expect(page.getByText("Yüklemeler kapandı; yeni veri toplanmıyor.")).toBeVisible();
    await expect(page.getByText("ESOGÜ Müzik Kulübü").first()).toBeVisible();
  });

  test("the seeded personal share graphic shows its campus rank after reveal", async ({ page }) => {
    await page.goto(PERSONAL_CARD_PATH);

    const shareCard = personalShareCard(page);
    await expect(shareCard).toHaveCount(1);
    await expect(shareCard).toContainText(PERSONAL_ARTIST);
    await expect(shareCard).toContainText(/kampüsün\s*#2/u);
  });
});
