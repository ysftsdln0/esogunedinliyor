import { expect, test, type Browser, type Page, type Request } from "@playwright/test";

const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "e2e-admin-pass-2026";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const WRAPPED = {
  artists: ["E2E Grup Bir", "E2E Grup İki", "E2E Grup Üç"],
  tracks: [
    { title: "E2E Şarkı Bir", artist: "E2E Grup Bir" },
    { title: "E2E Şarkı İki", artist: "E2E Grup İki" },
  ],
  minutes: "31415",
};

/**
 * Sunucu e2e'de `TRUST_PROXY=1` ile çalışır; her bağlam kendi `X-Real-IP`'siyle
 * ayrı hız sınırı kovası kullanır (Nginx'in yazdığı başlığı taklit eder).
 */
function uploadContext(browser: Browser, ip: string) {
  return browser.newContext({ extraHTTPHeaders: { "x-real-ip": ip } });
}

async function goToManualEntry(page: Page, facultyId: string) {
  await page.goto("/yukle");
  await page.locator("#faculty-select").selectOption(facultyId);
  await page.getByRole("button", { name: "Devam et" }).click();
  await page.getByRole("button", { name: "Elle gireceğim" }).click();
  await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible();
}

async function fillWrapped(page: Page) {
  for (const [index, artist] of WRAPPED.artists.entries()) {
    if (index > 0) await page.getByRole("button", { name: "+ Sanatçı ekle" }).click();
    await page.getByLabel(`${index + 1}. sanatçı`, { exact: true }).fill(artist);
  }
  for (const [index, track] of WRAPPED.tracks.entries()) {
    await page.getByRole("button", { name: "+ Şarkı ekle" }).click();
    await page.getByLabel(`${index + 1}. şarkı adı`).fill(track.title);
    await page.getByLabel(`${index + 1}. şarkının sanatçısı`).fill(track.artist);
  }
  await page.locator("#review-minutes").fill(WRAPPED.minutes);
  await page.locator("#kvkk-consent").check();
}

/** Server Action gövdeleri yalnızca metin taşımalı: görsel baytı ve büyük gövde yok. */
function recordPostBodies(page: Page): Buffer[] {
  const bodies: Buffer[] = [];
  page.on("request", (request: Request) => {
    if (request.method() === "POST") bodies.push(request.postDataBuffer() ?? Buffer.alloc(0));
  });
  return bodies;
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
    await expect(page.getByText(/Anthropic/)).toHaveCount(0);
    await expect(
      page.getByText(/Ekran görüntülerin cihazından çıkmaz; tarayıcında okunur ve sunucuya\s+gönderilmez\./),
    ).toBeVisible();
    await expect(page.getByText(/Spotify katalog araması/)).toBeVisible();
    await expect(page.getByText(/Okuma taslakları|algısal/)).toHaveCount(0);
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

    const step2Heading = page.getByRole("heading", { name: "Wrapped’ın" });
    await expect(step2Heading).toBeFocused();
    await expect(step2Heading).toHaveAttribute("tabindex", "-1");
    await expect(page.locator('[aria-live="polite"]').first()).toHaveText(
      "Adım 2 / 3: Wrapped’ın",
    );
    await expect(page.getByText(/Ekran görüntülerin cihazından çıkmaz/)).toBeVisible();
    await page.getByRole("button", { name: "Elle gireceğim" }).click();

    const step3Heading = page.getByRole("heading", { name: "Kontrol et" });
    await expect(step3Heading).toBeFocused();
    await expect(step3Heading).toHaveAttribute("tabindex", "-1");
    await expect(page.locator('[aria-live="polite"]').first()).toHaveText(
      "Adım 3 / 3: Kontrol et",
    );
    const turnstile = page.getByTestId("turnstile-mock");
    await expect(turnstile).toHaveAttribute("data-size", "compact");
    await expect(async () => {
      const turnstileBox = await turnstile.boundingBox();
      expect(turnstileBox).not.toBeNull();
      expect(turnstileBox!.width).toBeLessThan(300);
      const pageOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(pageOverflow).toBe(false);
    }).toPass();
  });

  test("/yukle KVKK onayı olmadan gönder düğmesi kapalı kalır", async ({ page }) => {
    await goToManualEntry(page, "muhendislik-mimarlik");
    await expect(page.getByTestId("turnstile-mock")).toBeVisible();

    const consentCheckbox = page.locator("#kvkk-consent");
    const submitButton = page.getByRole("button", { name: "Gönder ve kartımı oluştur" });
    await expect(consentCheckbox).not.toBeChecked();
    await expect(submitButton).toBeDisabled();

    await consentCheckbox.check();
    await expect(submitButton).toBeEnabled();
  });

  test("/yukle elle giriş mutlu yolu, /sen/[token], tekrar gönderim ve kopya içerik reddi", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.61");
    const page = await context.newPage();
    const postBodies = recordPostBodies(page);

    // 1. Mutlu yol: Adım 1 → Adım 2 (elle) → Adım 3 → Kişisel kart
    await page.goto("/yukle");
    await page.locator("#faculty-select").selectOption("muhendislik-mimarlik");
    await page.getByRole("button", { name: "3. sınıf" }).click();
    await page.getByRole("button", { name: "Devam et" }).click();
    await page.getByRole("button", { name: "Elle gireceğim" }).click();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible();
    await expect(page.locator("#review-minutes")).toHaveValue("");
    await fillWrapped(page);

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

    // Gönderim yalnızca onaylanan metni taşır: görsel imzası yok, gövdeler küçük.
    expect(postBodies.length).toBeGreaterThan(0);
    for (const body of postBodies) {
      expect(body.length).toBeLessThan(20 * 1024);
      expect(body.includes(PNG_SIGNATURE)).toBe(false);
    }

    await page.getByRole("button", { name: "Linki kopyala" }).click();
    await expect(page.getByRole("button", { name: "Kopyalandı" })).toBeVisible();

    // 2. /sen/[token] sayfası
    await page.getByRole("link", { name: "Kart sayfana git" }).click();
    await expect(page).toHaveURL(new RegExp(`${cardPath}$`));
    const personalCard = page.getByRole("region", { name: "Kişisel ESOGÜ Wrapped kartın" });
    await expect(personalCard.getByText(WRAPPED.artists[0]).first()).toBeVisible();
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
    await goToManualEntry(page, "tip");
    await expect(page.getByText("Bu cihazdan zaten gönderim yaptın.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Kartını gör" })).toHaveAttribute(
      "href",
      cardPath,
    );
    await page.getByLabel("1. sanatçı", { exact: true }).fill("E2E Başka Grup");
    await page.locator("#review-minutes").fill("100");
    await page.locator("#kvkk-consent").check();
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    await expect(
      page.getByText("Bu cihazdan zaten gönderim yaptın. Kartın burada."),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Kartını gör →" })).toHaveAttribute(
      "href",
      cardPath,
    );

    await context.close();

    // 5. Yeni cihazda (çerezsiz) aynı sıralı içerik → duplicate_submission reddi
    const freshContext = await uploadContext(browser, "203.0.113.62");
    const freshPage = await freshContext.newPage();
    await goToManualEntry(freshPage, "fen");
    await fillWrapped(freshPage);
    await freshPage.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    await expect(
      freshPage.getByRole("alert").getByText("Bu Wrapped daha önce gönderilmiş."),
    ).toBeVisible();
    await expect(freshPage.getByRole("heading", { name: "Wrapped’ın eklendi" })).toHaveCount(0);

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
