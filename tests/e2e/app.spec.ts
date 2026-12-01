import { expect, test, type Page } from "@playwright/test";
import { makeScreenshot } from "../helpers/images";

/** Sahte vision modunda hata üreten yükseklik (`src/server/vision.ts` ile aynı). */
const MOCK_VISION_FAIL_HEIGHT = 77;
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "e2e-admin-pass-2026";

async function uploadImageFile(page: Page, name: string, buffer: Buffer) {
  await page.locator("#wrapped-images-input").setInputFiles({
    name,
    mimeType: "image/png",
    buffer,
  });
}

test.describe("ESOGÜ Wrapped E2E (açılış öncesi)", () => {
  test("ana sayfa CTA görünür ve telefona tıklayınca hikâye başlar", async ({ page }) => {
    await page.goto("/");

    const uploadLink = page.getByRole("link", { name: "Wrapped’ını yükle" });
    await expect(uploadLink).toBeVisible();
    await expect(uploadLink).toHaveAttribute("href", "/yukle");

    // Açılış öncesi katılım panelinde 0 dk / 0 yıl yerine bekleme metni görünmeli.
    await expect(page.getByText("ESOGÜ’lü katıldı")).toBeVisible();
    await expect(
      page.getByText("Toplam dinleme süresi ve kampüs sıralaması açılışta açıklanacak."),
    ).toBeVisible();
    await expect(page.getByText("Toplam 0 dakika")).toHaveCount(0);

    // Telefona tıkla ve hikâyeyi başlat.
    const phoneButton = page.getByRole("button", { name: "Hikâyeyi oynat" });
    await phoneButton.scrollIntoViewIfNeeded();
    await phoneButton.click();

    await expect(
      page.getByRole("region", { name: "ESOGÜ kampüs hikâyesi" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Hikâyeyi kapat" })).toBeVisible();
  });

  test("/kvkk sayfası veri sorumlusu ve aktarım bilgilerini gösterir", async ({ page }) => {
    await page.goto("/kvkk");

    await expect(
      page.getByRole("heading", { name: "Verilerini nasıl işliyoruz?" }),
    ).toBeVisible();
    await expect(page.getByText("ESOGÜ Müzik Kulübü").first()).toBeVisible();
    await expect(page.getByText("kvkk@example.com").first()).toBeVisible();
    await expect(page.getByText(/Anthropic/)).toBeVisible();
    await expect(page.getByText(/Spotify katalog araması/)).toBeVisible();
    await expect(page.getByText(/KVKK Madde 11/)).toBeVisible();
  });

  test("/yukle 360px mobilde adım etiketlerini kesmez, compact Turnstile kullanır ve odak taşır", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto("/yukle");

    const stepLabels = page.getByTestId("step-label");
    await expect(stepLabels).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) {
      await expect(stepLabels.nth(i)).toBeVisible();
    }
    await expect(async () => {
      const labelMetrics = await stepLabels.evaluateAll((elements) =>
        elements.map((el) => ({
          text: el.textContent?.trim() ?? "",
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        })),
      );
      for (const metric of labelMetrics) {
        expect(metric.clientWidth).toBeGreaterThan(0);
        expect(metric.scrollWidth).toBeLessThanOrEqual(metric.clientWidth);
      }
    }).toPass();

    await page.locator("#faculty-select").selectOption("muhendislik-mimarlik");
    await page.getByRole("button", { name: "Devam et" }).click();

    const step2Heading = page.getByRole("heading", { name: "Ekran görüntüleri" });
    await expect(step2Heading).toBeFocused();
    await expect(step2Heading).toHaveAttribute("tabindex", "-1");
    await expect(page.locator('[aria-live="polite"]').first()).toHaveText(
      "Adım 2 / 3: Ekran görüntüleri",
    );

    const turnstileStep2 = page.getByTestId("turnstile-mock");
    await expect(turnstileStep2).toBeVisible();
    await expect(turnstileStep2).toHaveAttribute("data-size", "compact");
    await expect(async () => {
      const turnstileBox = await turnstileStep2.boundingBox();
      expect(turnstileBox).not.toBeNull();
      expect(turnstileBox!.width).toBeLessThan(300);
      const pageOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(pageOverflow).toBe(false);
    }).toPass();

    const screenshot = await makeScreenshot(7099);
    await uploadImageFile(page, "wrapped-mobile.png", screenshot);
    await page.locator("#kvkk-consent").check();
    await page.getByRole("button", { name: "Görselleri oku" }).click();

    const step3Heading = page.getByRole("heading", { name: "Kontrol et" });
    await expect(step3Heading).toBeFocused();
    await expect(step3Heading).toHaveAttribute("tabindex", "-1");
    await expect(page.locator('[aria-live="polite"]').first()).toHaveText(
      "Adım 3 / 3: Kontrol et",
    );
    await expect(page.getByTestId("turnstile-mock")).toHaveAttribute(
      "data-size",
      "compact",
    );
  });

  test("/yukle adım 2'de KVKK onayı olmadan okuma düğmesi kapalı kalır", async ({ page }) => {
    await page.goto("/yukle");

    await page.locator("#faculty-select").selectOption("muhendislik-mimarlik");
    await page.getByRole("button", { name: "Devam et" }).click();

    await expect(page.getByTestId("turnstile-mock")).toBeVisible();

    const screenshot = await makeScreenshot(7001);
    await uploadImageFile(page, "wrapped-1.png", screenshot);

    const consentCheckbox = page.locator("#kvkk-consent");
    const parseButton = page.getByRole("button", { name: "Görselleri oku" });

    await expect(consentCheckbox).not.toBeChecked();
    await expect(parseButton).toBeDisabled();

    await consentCheckbox.check();
    await expect(parseButton).toBeEnabled();
  });

  test("/yukle yalnızca JPEG/PNG/WebP kabul eder, HEIC dosyasını Türkçe uyarıyla reddeder", async ({ page }) => {
    await page.goto("/yukle");

    await page.locator("#faculty-select").selectOption("muhendislik-mimarlik");
    await page.getByRole("button", { name: "Devam et" }).click();
    await expect(page.getByTestId("turnstile-mock")).toBeVisible();

    await expect(page.locator("#wrapped-images-input")).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp",
    );
    await expect(page.getByText("JPEG, PNG veya WebP (HEIC desteklenmez)")).toBeVisible();

    await page.locator("#wrapped-images-input").setInputFiles({
      name: "IMG_0001.HEIC",
      mimeType: "image/heic",
      buffer: Buffer.from("not-really-heic"),
    });
    await expect(
      page.getByRole("alert").getByText(
        "IMG_0001.HEIC: HEIC desteklenmiyor. Ekran görüntüsünü PNG ya da JPEG olarak yükle.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("list", { name: "Seçilen ekran görüntüleri" })).toHaveCount(0);
  });

  test("/yukle vision okuma hatası yolunu (77 px görsel) Türkçe gösterir", async ({ page }) => {
    await page.goto("/yukle");

    await page.locator("#faculty-select").selectOption("tip");
    await page.getByRole("button", { name: "Devam et" }).click();
    await expect(page.getByTestId("turnstile-mock")).toBeVisible();

    const failingImage = await makeScreenshot(7002, {
      width: 400,
      height: MOCK_VISION_FAIL_HEIGHT,
    });
    await uploadImageFile(page, "broken-height.png", failingImage);
    await page.locator("#kvkk-consent").check();
    await page.getByRole("button", { name: "Görselleri oku" }).click();

    await expect(
      page.getByText("Görseller şu an okunamadı. Birkaç saniye sonra tekrar dene."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Tekrar dene" })).toBeVisible();
  });

  test("/yukle 3 adım mutlu yol, /sen/[token], tekrar gönderim ve kopya görsel reddi", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    const primaryImage = await makeScreenshot(8101);
    const secondImage = await makeScreenshot(8102);

    // 1. Mutlu yol: Adım 1 → Adım 2 → Adım 3 → Kişisel kart
    await page.goto("/yukle");
    await page.locator("#faculty-select").selectOption("muhendislik-mimarlik");
    await page.getByRole("button", { name: "3. sınıf" }).click();
    await page.getByRole("button", { name: "Devam et" }).click();

    await expect(page.getByTestId("turnstile-mock")).toBeVisible();
    await uploadImageFile(page, "wrapped-summary.png", primaryImage);
    await page.locator("#kvkk-consent").check();
    await page.getByRole("button", { name: "Görselleri oku" }).click();

    // Adım 3: Kontrol et
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible();
    await expect(page.locator("#review-minutes")).toHaveValue("31415");
    // Mock vision 3. şarkıda sanatçıyı boş döndürür; kullanıcı doldurur.
    await page.getByLabel("3. şarkının sanatçısı").fill("Örnek Sanatçı 3");

    await expect(page.getByTestId("turnstile-mock")).toBeVisible();
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    // Başarı ekranı
    await expect(page.getByRole("heading", { name: "Wrapped’ın eklendi" })).toBeVisible();
    await expect(
      page.getByRole("status").getByText("Kampüs hikâyesi 12 Aralık 20:00'de açılıyor"),
    ).toBeVisible();

    const cardPathInput = page.getByLabel("Kişisel kart bağlantısı");
    const cardPath = await cardPathInput.inputValue();
    expect(cardPath).toMatch(/^\/sen\/[A-Za-z0-9_-]{32,}$/);

    await page.getByRole("button", { name: "Linki kopyala" }).click();
    await expect(page.getByRole("button", { name: "Kopyalandı" })).toBeVisible();

    // 2. /sen/[token] sayfası
    await page.getByRole("link", { name: "Kart sayfana git" }).click();
    await expect(page).toHaveURL(new RegExp(`${cardPath}$`));
    const personalCard = page.getByRole("region", { name: "Kişisel ESOGÜ Wrapped kartın" });
    await expect(personalCard.getByText("Örnek Sanatçı 1").first()).toBeVisible();
    await expect(
      personalCard.getByText("Kampüs sırası açılışta belli olacak"),
    ).toBeVisible();
    await expect(
      page.getByRole("status").getByText("Kampüs hikâyesi 12 Aralık 20:00'de açılıyor"),
    ).toBeVisible();

    // 3. Ana sayfada artık "Kartını gör" görünmeli
    await page.goto("/");
    const ownCardLink = page.getByRole("link", { name: "Kartını gör" });
    await expect(ownCardLink).toBeVisible();
    await expect(ownCardLink).toHaveAttribute("href", cardPath);

    // 4. Aynı cihazdan tekrar gönderim → already_submitted + kart bağlantısı
    await page.goto("/yukle");
    await expect(page.getByText("Bu cihazdan zaten gönderim yaptın.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Kartını gör" })).toHaveAttribute(
      "href",
      cardPath,
    );

    await page.locator("#faculty-select").selectOption("tip");
    await page.getByRole("button", { name: "Devam et" }).click();
    await uploadImageFile(page, "wrapped-second.png", secondImage);
    await page.locator("#kvkk-consent").check();
    await page.getByRole("button", { name: "Görselleri oku" }).click();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible();
    await page.getByLabel("3. şarkının sanatçısı").fill("Örnek Sanatçı 3");
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    await expect(
      page.getByText("Bu cihazdan zaten gönderim yaptın. Kartın burada."),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Kartını gör →" })).toHaveAttribute(
      "href",
      cardPath,
    );

    await context.close();

    // 5. Yeni cihazda (çerezsiz) aynı görseli yükleme → duplicate_image reddi
    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();
    await freshPage.goto("/yukle");
    await freshPage.locator("#faculty-select").selectOption("fen");
    await freshPage.getByRole("button", { name: "Devam et" }).click();
    await uploadImageFile(freshPage, "duplicate.png", primaryImage);
    await freshPage.locator("#kvkk-consent").check();
    await freshPage.getByRole("button", { name: "Görselleri oku" }).click();

    await expect(
      freshPage.getByText(/Bu ekran görüntüsü daha önce yüklenmiş\./),
    ).toBeVisible();

    await freshContext.close();
  });

  for (const token of ["gecersiz-token-ornek", "z".repeat(43)]) {
    test(`/sen returns HTTP 404 for ${token.length === 43 ? "unknown" : "malformed"} tokens`, async ({ page }) => {
      const response = await page.goto(`/sen/${token}`);
      expect(response?.status()).toBe(404);
      await expect(page.getByRole("heading", { name: "Bu kart bulunamadı" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Kampüs hikâyesi" })).toBeVisible();
      await expect(page.getByRole("link", { name: "KVKK Aydınlatma Metni" })).toBeVisible();
    });
  }

  test("/hikaye açılış öncesinde sıralama sızdırmaz ve 0 dk göstermez", async ({ page }) => {
    await page.goto("/hikaye");

    await expect(page.getByText("ESOGÜ’lü katıldı")).toBeVisible();
    await expect(page.getByText("Açılışta açıklanacak")).toBeVisible();
    await expect(page.getByText("0 dk")).toHaveCount(0);

    // Sonraki karta geçince kişisel kart gelir, kampüs #1 kartı görünmez.
    await page.keyboard.press("ArrowRight");
    await expect(page.getByText("Kampüsün bir numarası")).toHaveCount(0);
    await expect(page.getByText("Sen ve ESOGÜ · 2026")).toBeVisible();
    await expect(page.getByText("Kampüsün ilk 5 sanatçısı")).toHaveCount(0);
    await expect(page.getByText("Kampüs listesi 12 Aralık 20:00'de açılıyor")).toHaveCount(1);
  });

  test("/panel oturumsuz yönlendirir, giriş + veriler + flag değiştirme çalışır", async ({
    page,
  }) => {
    // Oturumsuz erişim → /panel/giris
    await page.goto("/panel");
    await expect(page).toHaveURL(/\/panel\/giris$/);

    // Yanlış parola reddi
    await page.locator("#admin-password").fill("yanlis-parola");
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page.getByText("Parola hatalı.")).toBeVisible();

    // Doğru parola ile giriş
    await page.locator("#admin-password").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page).toHaveURL(/\/panel$/);

    // Panel bölümleri
    await expect(page.getByText("Toplam gönderim")).toBeVisible();
    await expect(
      page.getByRole("img", { name: "Son 72 saatin saatlik gönderim grafiği" }),
    ).toBeVisible();
    await expect(page.getByText("Hat sağlığı (son 24 saat)")).toBeVisible();
    await expect(page.getByText("Fakülte dağılımı")).toBeVisible();
    await expect(page.getByText("< 10 (gizli)").first()).toBeVisible();
    await expect(page.getByText("Canlı Top 10 Sanatçı")).toBeVisible();
    await expect(page.getByText("Canlı Top 10 Şarkı")).toBeVisible();

    // Flag değiştirme + kalıcılık
    const firstNormalRow = page
      .locator("tbody tr[data-submission-id]")
      .filter({ hasText: "Normal" })
      .first();
    const submissionId = await firstNormalRow.getAttribute("data-submission-id");
    expect(submissionId).toBeTruthy();

    await firstNormalRow.getByRole("button", { name: "İşaretle" }).click();

    const targetRow = page.locator(`tr[data-submission-id="${submissionId}"]`);
    await expect(targetRow.getByText("İşaretli")).toBeVisible();
    await expect(
      targetRow.getByRole("button", { name: "İşareti kaldır" }),
    ).toBeVisible();

    // Yenileme sonrası kalıcı olmalı
    await page.reload();
    const reloadedRow = page.locator(`tr[data-submission-id="${submissionId}"]`);
    await expect(reloadedRow.getByText("İşaretli")).toBeVisible();

    // İşareti geri kaldır
    await reloadedRow.getByRole("button", { name: "İşareti kaldır" }).click();
    await expect(reloadedRow.getByText("Normal")).toBeVisible();

    // Çıkış yap → tekrar /panel erişimi yönlendirmeli
    await page.getByRole("button", { name: "Çıkış yap" }).click();
    await expect(page).toHaveURL(/\/panel\/giris$/);
    await page.goto("/panel");
    await expect(page).toHaveURL(/\/panel\/giris$/);
  });
});
