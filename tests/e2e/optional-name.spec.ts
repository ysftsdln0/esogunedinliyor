import { expect, test, type Browser, type Page, type Response } from "@playwright/test";

/**
 * İsteğe bağlı ad / soyad: yükleme formunda girilir, yalnızca yönetici panelinde
 * görünür. Kişisel kartta, kart sayfasının HTML/RSC yükünde, paylaşım kartında
 * ve gönderim yanıtında yer almamalı.
 */

// Hiçbir sanatçı, şarkı, fakülte veya bölüm adıyla çakışmayan ayırt edici değerler.
const FIRST_NAME = "Nehirsu";
const LAST_NAME = "Taşkınoğlu-Varol";
const NAME_PATTERN = /Nehirsu|Taşkınoğlu|Taskinoglu/i;
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "e2e-admin-pass-2026";

/** Her bağlam kendi `X-Real-IP`'siyle ayrı hız sınırı kovası kullanır. */
function uploadContext(browser: Browser, ip: string) {
  return browser.newContext({ extraHTTPHeaders: { "x-real-ip": ip } });
}

async function chooseFaculty(page: Page) {
  await page.locator("#faculty-select").selectOption("fen");
  const department = page.locator("#department-select");
  await expect(department).toBeEnabled();
  await department.selectOption("kimya");
}

async function startManualEntry(page: Page) {
  await page.getByRole("button", { name: "Elle gireceğim" }).click();
  await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible();
}

/** Kontrol ekranında tek sanatçılık benzersiz bir Wrapped gönderir; kart yolunu döner. */
async function submitManualWrapped(page: Page, artist: string, minutes: string) {
  await page.getByLabel("1. sanatçı", { exact: true }).fill(artist);
  await page.locator("#review-minutes").fill(minutes);
  await page.locator("#kvkk-consent").check();
  await expect(page.getByTestId("bot-check")).toHaveAttribute("data-state", "verified", { timeout: 15_000 });
  await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();
  await expect(page.getByRole("heading", { name: "Wrapped’ın eklendi" })).toBeVisible();
  const cardPath = await page.getByLabel("Kişisel kart bağlantısı").inputValue();
  expect(cardPath).toMatch(/^\/sen\/[A-Za-z0-9_-]{43}$/);
  return cardPath;
}

/** Sayfadaki tüm POST (Server Action) istek ve yanıt gövdelerini toplar. */
function recordActions(page: Page) {
  const requests: string[] = [];
  const responses: Promise<string>[] = [];
  page.on("response", (response: Response) => {
    if (response.request().method() !== "POST") return;
    requests.push(response.request().postData() ?? "");
    responses.push(response.text().catch(() => ""));
  });
  return { requests, responses };
}

test.describe("isteğe bağlı ad soyad", () => {
  // Panel testi önceki iki testin gönderimlerini arar.
  test.describe.configure({ mode: "serial" });

  test("geçersiz ad 1. adımda engellenir; isimli gönderimde ad kartta, kart sayfasında ve yanıtlarda yer almaz", async ({
    browser,
    request,
  }) => {
    const context = await uploadContext(browser, "203.0.113.81");
    const page = await context.newPage();
    const actions = recordActions(page);

    await page.goto("/yukle");
    const firstName = page.locator("#step1-firstName");
    const lastName = page.locator("#step1-lastName");
    await expect(page.getByText("(isteğe bağlı)").first()).toBeVisible();
    await expect(firstName).toHaveAttribute("autocomplete", "given-name");
    await expect(lastName).toHaveAttribute("autocomplete", "family-name");
    await expect(page.getByText("Adın ve soyadın yalnızca yönetici panelinde görünür")).toBeVisible();

    // Geçersiz değer: alan bazlı Türkçe hata, adım ilerlemez, odak hatalı alana gider.
    await chooseFaculty(page);
    await firstName.fill("https://ornek.com");
    await page.getByRole("button", { name: "Devam et" }).click();
    await expect(page.getByText("Ad bağlantı veya e-posta içeremez.")).toBeVisible();
    await expect(firstName).toHaveAttribute("aria-invalid", "true");
    await expect(firstName).toBeFocused();
    await expect(page.getByRole("heading", { name: "Seni tanıyalım" })).toBeVisible();

    // Düzeltince hata kalkar; boşluklar sunucuya gitmeden kırpılır.
    await firstName.fill(`  ${FIRST_NAME} `);
    await expect(page.getByText("Ad bağlantı veya e-posta içeremez.")).toHaveCount(0);
    await lastName.fill(LAST_NAME);
    await page.getByRole("button", { name: "Devam et" }).click();

    await startManualEntry(page);
    // Kontrol ekranında ad / soyad düzenlenebilir olarak görünür.
    await expect(page.locator("#review-firstName")).toHaveValue(`  ${FIRST_NAME} `);
    await expect(page.locator("#review-lastName")).toHaveValue(LAST_NAME);
    const cardPath = await submitManualWrapped(page, "E2E İsimli Grup", "16180");

    // Başarı ekranındaki kart ve paylaşım kartı DOM'u isim içermez.
    await expect(page.getByTestId("submitted-card")).toBeVisible();
    expect(await page.locator("body").innerText()).not.toMatch(NAME_PATTERN);
    expect(await page.content()).not.toMatch(NAME_PATTERN);
    // Ad sunucuya gitti (kırpılmış) ama hiçbir yanıtta geri dönmedi.
    expect(actions.requests.some((body) => body.includes(`"firstName":"${FIRST_NAME}"`))).toBe(true);
    for (const body of await Promise.all(actions.responses)) expect(body).not.toMatch(NAME_PATTERN);

    // Kart sayfası: görünen metin, HTML ve RSC yükü (paylaşım kartı aynı veriden çizilir).
    await page.goto(cardPath);
    await expect(page.getByRole("region", { name: "Kişisel ESOGÜ Wrapped kartın" })).toBeVisible();
    await expect(page.getByText("E2E İsimli Grup").first()).toBeVisible();
    expect(await page.content()).not.toMatch(NAME_PATTERN);
    const headerSets: Record<string, string>[] = [{}, { RSC: "1" }];
    for (const headers of headerSets) {
      const response = await request.get(cardPath, { headers });
      expect(response.status()).toBe(200);
      expect((await response.body()).toString("utf8").normalize()).not.toMatch(NAME_PATTERN);
    }
    // Kampüs hikâyesi ve ana sayfa da isim taşımaz.
    for (const path of ["/", "/hikaye"]) {
      const response = await request.get(path);
      expect((await response.body()).toString("utf8").normalize()).not.toMatch(NAME_PATTERN);
    }

    await context.close();
  });

  test("ad soyad boş bırakılarak da gönderim yapılır", async ({ browser }) => {
    const context = await uploadContext(browser, "203.0.113.82");
    const page = await context.newPage();
    await page.goto("/yukle");
    await chooseFaculty(page);
    await page.getByRole("button", { name: "Devam et" }).click();
    await startManualEntry(page);
    await submitManualWrapped(page, "E2E İsimsiz Grup", "14142");
    await context.close();
  });

  test("panel ad soyadı gösterir, adla arar; isimsiz gönderimde — gösterir", async ({ page }) => {
    await page.goto("/panel/giris");
    await page.locator("#admin-password").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page).toHaveURL(/\/panel$/);

    const submissions = page.getByRole("region", { name: "Gönderimler" });
    await expect(submissions.getByRole("columnheader", { name: "Ad soyad" })).toBeVisible();
    const search = submissions.getByRole("search", { name: "Gönderim ara" });
    const query = search.getByLabel("Ad, sanatçı, şarkı veya /sen/ linki");
    const rows = submissions.locator("tr[data-list-submission-id]");

    // Büyük/küçük harf, Türkçe harf ve tire farkı önemsiz.
    for (const term of [FIRST_NAME, "TASKINOGLU varol"]) {
      await query.fill(term);
      await search.getByRole("button", { name: "Ara" }).click();
      await expect(rows).toHaveCount(1);
      await expect(rows.first().getByTestId("submission-name")).toHaveText(`${FIRST_NAME} ${LAST_NAME}`);
      await expect(rows.first()).toContainText("Fen");
    }

    // Silme onayında ad soyad görünür (KVKK talebinde doğru kişiyi seçmek için).
    await rows.first().getByRole("button", { name: "Sil" }).click();
    const dialog = page.getByRole("dialog", { name: "Gönderim kalıcı olarak silinsin mi?" });
    await expect(dialog).toContainText(`${FIRST_NAME} ${LAST_NAME}`);
    await dialog.getByRole("button", { name: "Vazgeç" }).click();
    await expect(dialog).toBeHidden();

    await query.fill("E2E İsimsiz Grup");
    await search.getByRole("button", { name: "Ara" }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByTestId("submission-name")).toHaveText("—");
  });
});
