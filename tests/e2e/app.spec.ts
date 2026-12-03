import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  devices,
  expect,
  test,
  webkit,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";
import { PERSONAL_CARD_PATH } from "./reveal-fixture";
import {
  expectRecordedShareValid,
  expectShareProducesPng,
  getRecordedShareCalls,
  installMobileShareStub,
  setMobileShareStubMode,
} from "./share-helpers";

const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "e2e-admin-pass-2026";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const OCR_FIXTURES_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const ocrFixture = (name: string) => resolve(OCR_FIXTURES_DIR, name);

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
function uploadContext(browser: Browser, ip: string, options: BrowserContextOptions = {}) {
  return browser.newContext({ ...options, extraHTTPHeaders: { "x-real-ip": ip } });
}

/**
 * Elle girişle tek sanatçılık, benzersiz bir Wrapped doldurup gönderim düğmesini
 * döner (kopya içerik reddine takılmamak için içerik her testte farklı olmalı).
 */
async function fillMinimalManualWrapped(page: Page, artist: string, minutes: string) {
  await goToManualEntry(page, "fen", "kimya");
  await page.getByLabel("1. sanatçı", { exact: true }).fill(artist);
  await page.locator("#review-minutes").fill(minutes);
  await page.locator("#kvkk-consent").check();
  await expectBotCheckVerified(page);
  return page.getByRole("button", { name: "Gönder ve kartımı oluştur" });
}

/** Adım 1: fakülte ve bölüm seçer. Tek bölümlü fakültede bölüm kendiliğinden seçilmiş olmalı. */
async function chooseFacultyAndDepartment(page: Page, facultyId: string, departmentId: string) {
  await page.locator("#faculty-select").selectOption(facultyId);
  const department = page.locator("#department-select");
  await expect(department).toBeEnabled();
  if ((await department.inputValue()) !== departmentId) await department.selectOption(departmentId);
  await expect(department).toHaveValue(departmentId);
}

async function goToManualEntry(page: Page, facultyId: string, departmentId: string) {
  await page.goto("/yukle");
  await chooseFacultyAndDepartment(page, facultyId, departmentId);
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

/**
 * Kontrol ekranındaki bir alanın değeri: OCR'nin güvenle okuduğu alan salt okunur
 * `<output>`, düzenlenebilir alan `<input>` olarak gelir.
 */
async function expectFieldValue(field: Locator, value: string) {
  if ((await field.evaluate((el) => el.tagName)) === "OUTPUT") {
    await expect(field).toHaveText(value);
  } else {
    await expect(field).toHaveValue(value);
  }
}

/** Başarı geçişi: sayfa en üstte, kısa kutlama, ardından kişisel kart. */
async function expectSuccessFromTop(page: Page) {
  await expect(page.getByRole("heading", { name: "Wrapped’ın eklendi" })).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByTestId("submitted-card")).toBeVisible();
  await expect(page.getByTestId("submit-success")).not.toHaveAttribute("data-celebrating", "true");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
}

/** ALTCHA kutusu kendi sunucumuzdan meydan okumayı alıp tarayıcıda çözene kadar bekler. */
async function expectBotCheckVerified(page: Page) {
  await expect(page.getByTestId("bot-check")).toHaveAttribute("data-state", "verified", { timeout: 15_000 });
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
    // Hero telefonunun vitrin modu da aynı kartı gösterebildiği için panele odaklan.
    await expect(page.getByTestId("campus-pulse").getByText("ESOGÜ’lü katıldı")).toBeVisible();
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
    await expect(page.getByText(/Tarayıcın yalnızca bu sitenin kendi sunucusuyla konuşur/)).toBeVisible();
    await expect(page.getByText(/kendi\s+sunucumuzda çalışan ALTCHA/)).toBeVisible();
    await expect(page.getByText(/Turnstile|\(ABD\)/)).toHaveCount(0);
    await expect(page.getByText(/Okuma taslakları|algısal/)).toHaveCount(0);
    await expect(page.getByText(/KVKK Madde 11/)).toBeVisible();
    // İsteğe bağlı ad-soyad: amaç, görünürlük ve saklama süresi.
    const personName = page.getByTestId("kvkk-person-name");
    await expect(personName).toContainText("Ad ve soyad (isteğe bağlı)");
    await expect(personName).toContainText("yalnızca yönetim panelinde");
    await expect(page.getByText(/gönderimi\s+yöneticinin tanıyabilmesi için/)).toBeVisible();
    await expect(page.getByText(/isteğe bağlı ad ve soyad, giriş yöntemi/)).toBeVisible();
    await expect(page.getByText(/Ad-soyad, e-posta adresi/)).toHaveCount(0);
  });

  test("/yukle 360px mobilde adım etiketlerini kesmez, doğrulama kutusu taşmaz ve odak taşır", async ({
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

    // Bölüm, fakülte seçilmeden kapalı; fakülte değişince sıfırlanır ve zorunludur.
    const departmentSelect = page.locator("#department-select");
    await expect(departmentSelect).toBeDisabled();
    await expect(departmentSelect.locator("option").first()).toHaveText("Önce fakülte seç…");
    await page.getByRole("button", { name: "Devam et" }).click();
    await expect(page.getByText("Devam etmek için fakülteni seç.")).toBeVisible();
    await expect(page.locator("#faculty-select")).toHaveAttribute("aria-invalid", "true");

    await page.locator("#faculty-select").selectOption("tip");
    await expect(departmentSelect).toHaveValue("tip");
    await page.locator("#faculty-select").selectOption("muhendislik-mimarlik");
    await expect(departmentSelect).toBeEnabled();
    await expect(departmentSelect).toHaveValue("");
    await expect(departmentSelect.locator("option").last()).toHaveText("Diğer bölüm");
    await page.getByRole("button", { name: "Devam et" }).click();
    await expect(page.getByText("Devam etmek için bölümünü seç.")).toBeVisible();
    await expect(departmentSelect).toHaveAttribute("aria-invalid", "true");
    await expect(departmentSelect).toHaveAttribute("aria-describedby", "department-select-error");

    await departmentSelect.selectOption("bilgisayar-muhendisligi");
    await page.getByRole("button", { name: "Devam et" }).click();

    const step2Heading = page.getByRole("heading", { name: "Wrapped’ın" });
    await expect(step2Heading).toBeFocused();
    await expect(step2Heading).toHaveAttribute("tabindex", "-1");
    await expect(page.locator('[aria-live="polite"]').first()).toHaveText(
      "Adım 2 / 3: Wrapped’ın",
    );
    await expect(page.getByText(/Ekran görüntülerin cihazından çıkmaz/)).toBeVisible();
    // Yönerge: önerilen yol tek özet kartı, nasıl çekileceği numaralı adımlarla.
    const guide = page.getByTestId("wrapped-card-guide");
    await expect(guide.getByRole("heading", { name: "Sadece özet kartını eklemen yeterli" })).toBeVisible();
    await expect(
      guide.getByRole("list", { name: "Özet kartının ekran görüntüsü nasıl alınır" }).getByRole("listitem"),
    ).toHaveCount(4);
    await expect(guide.getByText("iPhone: yan tuş + sesi aç. Android: güç + sesi kıs.")).toBeVisible();
    await expect(guide.getByText("Özet kartı yok mu? Ayrı kartlar da olur")).toBeVisible();
    await page.getByRole("button", { name: "Elle gireceğim" }).click();

    const step3Heading = page.getByRole("heading", { name: "Kontrol et" });
    await expect(step3Heading).toBeFocused();
    await expect(step3Heading).toHaveAttribute("tabindex", "-1");
    await expect(page.locator('[aria-live="polite"]').first()).toHaveText(
      "Adım 3 / 3: Kontrol et",
    );
    await expectBotCheckVerified(page);
    const botCheck = page.getByTestId("bot-check");
    await expect(async () => {
      const box = await botCheck.boundingBox();
      const widgetBox = await botCheck.locator("altcha-widget").boundingBox();
      expect(box).not.toBeNull();
      expect(widgetBox).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(360);
      expect(widgetBox!.x + widgetBox!.width).toBeLessThanOrEqual(box!.x + box!.width + 0.5);
      const pageOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(pageOverflow).toBe(false);
    }).toPass();
  });

  test("/yukle KVKK onayı olmadan gönder düğmesi kapalı kalır", async ({ page }) => {
    await goToManualEntry(page, "muhendislik-mimarlik", "yazilim-muhendisligi");
    await expectBotCheckVerified(page);

    // Elle girişte alanlar yazılabilir ve satır eklenebilir; sıralama düğmesi yoktur.
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toBeEditable();
    await expect(page.locator("#review-minutes")).toBeEditable();
    await expect(page.getByRole("button", { name: "+ Sanatçı ekle" })).toBeVisible();
    await expect(page.getByRole("button", { name: /taşı$/ })).toHaveCount(0);
    await expect(page.getByTestId("ocr-locked-notice")).toHaveCount(0);

    const consentCheckbox = page.locator("#kvkk-consent");
    const submitButton = page.getByRole("button", { name: "Gönder ve kartımı oluştur" });
    await expect(consentCheckbox).not.toBeChecked();
    await expect(submitButton).toBeDisabled();

    await consentCheckbox.check();
    await expect(submitButton).toBeEnabled();
  });

  test("/yukle kontrol ekranı sanatçı ve şarkı satırlarında aynı origin /kapak/onizleme/ kapaklarını gösterir", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      extraHTTPHeaders: { "x-real-ip": "203.0.113.70" },
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    // Yerel katalogda olmayan adlar: kalıcı satır yaratılmaz, 24 saatlik önizleme kapağı döner.
    const coverPath = /^\/kapak\/onizleme\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const previewRequests: string[] = [];
    const foreignHosts = new Set<string>();
    const appOrigin = new URL(test.info().project.use.baseURL ?? "http://127.0.0.1:3100").origin;
    page.on("request", (request: Request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith("http") && url.origin !== appOrigin) foreignHosts.add(url.host);
      if (url.pathname === "/api/kapak-onizleme") previewRequests.push(request.postData() ?? "");
    });

    await goToManualEntry(page, "muhendislik-mimarlik", "bilgisayar-muhendisligi");
    const artistCovers = page.getByTestId("review-artist-cover");
    const trackCovers = page.getByTestId("review-track-cover");

    // Ad yokken desenli kapak; ad yazılınca (debounce sonrası) gerçek kapak.
    await expect(artistCovers.first()).toHaveAttribute("data-cover", "pattern");
    await page.getByLabel("1. sanatçı", { exact: true }).fill("E2E Kapak Bir");
    await page.getByRole("button", { name: "+ Sanatçı ekle" }).click();
    await page.getByLabel("2. sanatçı", { exact: true }).fill("E2E Kapak İki");
    await page.getByRole("button", { name: "+ Şarkı ekle" }).click();
    await page.getByLabel("1. şarkı adı").fill("E2E Kapak Şarkısı");
    await page.getByLabel("1. şarkının sanatçısı").fill("E2E Kapak Bir");

    for (const cover of [artistCovers.nth(0), artistCovers.nth(1), trackCovers.nth(0)]) {
      await expect(cover).toHaveAttribute("data-cover", "real");
      await expect(cover).toHaveAttribute("aria-hidden", "true");
      const image = cover.locator("img");
      await expect(image).toHaveAttribute("src", coverPath);
      await expect(image).toHaveAttribute("alt", "");
      expect(await image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    }
    const firstArtistSrc = await artistCovers.nth(0).locator("img").getAttribute("src");
    const secondArtistSrc = await artistCovers.nth(1).locator("img").getAttribute("src");
    expect(firstArtistSrc).not.toBe(secondArtistSrc);
    // Gövde yalnızca ad taşır; adres yok.
    for (const body of previewRequests) expect(body).not.toMatch(/https?:|scdn/);

    // Sıra değişince yeni istek gitmez, kapaklar satırla birlikte taşınır.
    const requestsBeforeMove = previewRequests.length;
    await page.getByRole("button", { name: "1. sanatçıyı aşağı taşı" }).click();
    await expect(artistCovers.nth(0).locator("img")).toHaveAttribute("src", secondArtistSrc ?? "");
    await expect(artistCovers.nth(1).locator("img")).toHaveAttribute("src", firstArtistSrc ?? "");
    await page.waitForTimeout(900);
    expect(previewRequests.length).toBe(requestsBeforeMove);

    // 390 px: şarkı kapağı alanların solunda kalır, alanlar alt alta dizilir.
    const trackCoverBox = await trackCovers.nth(0).boundingBox();
    const titleBox = await page.getByLabel("1. şarkı adı").boundingBox();
    const artistBox = await page.getByLabel("1. şarkının sanatçısı").boundingBox();
    if (!trackCoverBox || !titleBox || !artistBox) throw new Error("kapak veya alan görünmüyor");
    expect(trackCoverBox.x + trackCoverBox.width).toBeLessThanOrEqual(titleBox.x);
    expect(artistBox.y).toBeGreaterThan(titleBox.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    expect([...foreignHosts]).toEqual([]);
    await context.close();
  });

  test("/yukle kontrol ekranı başarısız kapak önizlemesini bir kez yeniden dener, sonra vazgeçer", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      extraHTTPHeaders: { "x-real-ip": "203.0.113.71" },
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    const calls: { at: number; artists: string[] }[] = [];
    // İlk istek sunucu meşgul/hız sınırı gibi başarısız; "E2E Yeniden" ikinci denemede bulunur,
    // "E2E Hiç Yok" her seferinde `null` döner.
    await page.route("**/api/kapak-onizleme", async (route) => {
      const body = JSON.parse(route.request().postData() ?? "{}") as { artists?: string[] };
      calls.push({ at: Date.now(), artists: body.artists ?? [] });
      if (calls.length === 1) {
        await route.fulfill({ status: 503, json: { artists: [], tracks: [] } });
        return;
      }
      const response = await route.fetch();
      const json = (await response.json()) as { artists: (string | null)[]; tracks: (string | null)[] };
      const artists = (body.artists ?? []).map((name, index) => (name === "E2E Hiç Yok" ? null : json.artists[index] ?? null));
      await route.fulfill({ response, json: { ...json, artists } });
    });

    await goToManualEntry(page, "muhendislik-mimarlik", "bilgisayar-muhendisligi");
    const artistCovers = page.getByTestId("review-artist-cover");
    await page.getByLabel("1. sanatçı", { exact: true }).fill("E2E Yeniden");
    await page.getByRole("button", { name: "+ Sanatçı ekle" }).click();
    await page.getByLabel("2. sanatçı", { exact: true }).fill("E2E Hiç Yok");

    await expect(artistCovers.nth(0)).toHaveAttribute("data-cover", "real", { timeout: 10_000 });
    await expect(artistCovers.nth(0).locator("img")).toHaveAttribute("src", /^\/kapak\/onizleme\//);
    // İlk deneme 503 aldı; yeniden deneme ~3 sn geri çekilmeyle gelir.
    const retried = calls.filter(({ artists }) => artists.includes("E2E Yeniden"));
    expect(retried).toHaveLength(2);
    expect(retried[1].at - retried[0].at).toBeGreaterThanOrEqual(2_500);

    // "E2E Hiç Yok": ilk deneme + bir yeniden deneme; sonra ad değişene kadar sorulmaz.
    await expect.poll(() => calls.filter(({ artists }) => artists.includes("E2E Hiç Yok")).length, { timeout: 10_000 }).toBe(2);
    await page.waitForTimeout(4_500);
    expect(calls.filter(({ artists }) => artists.includes("E2E Hiç Yok"))).toHaveLength(2);
    await expect(artistCovers.nth(1)).toHaveAttribute("data-cover", "pattern");

    // Ad değişince yeni ad yeniden sorulur.
    await page.getByLabel("2. sanatçı", { exact: true }).fill("E2E Artık Var");
    await expect(artistCovers.nth(1)).toHaveAttribute("data-cover", "real", { timeout: 10_000 });
    await context.close();
  });

  test("/yukle elle giriş mutlu yolu, /sen/[token], tekrar gönderim ve kopya içerik reddi", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.61");
    const page = await context.newPage();
    const postBodies = recordPostBodies(page);

    // 1. Mutlu yol: Adım 1 → Adım 2 (elle) → Adım 3 → Kişisel kart
    await page.goto("/yukle");
    await chooseFacultyAndDepartment(page, "muhendislik-mimarlik", "bilgisayar-muhendisligi");
    await page.getByRole("button", { name: "3. sınıf" }).click();
    await page.getByRole("button", { name: "Devam et" }).click();
    await page.getByRole("button", { name: "Elle gireceğim" }).click();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible();
    // Kontrol ekranında fakülte değişirse bölüm sıfırlanır; gönderimden önce yeniden seçilir.
    const reviewDepartment = page.locator("#review-department");
    await expect(reviewDepartment).toHaveValue("bilgisayar-muhendisligi");
    await page.locator("#review-faculty").selectOption("fen");
    await expect(reviewDepartment).toHaveValue("");
    await page.locator("#review-faculty").selectOption("muhendislik-mimarlik");
    await reviewDepartment.selectOption("bilgisayar-muhendisligi");
    await expect(page.locator("#review-minutes")).toHaveValue("");
    await fillWrapped(page);

    await expectBotCheckVerified(page);
    const submitButton = page.getByRole("button", { name: "Gönder ve kartımı oluştur" });
    await submitButton.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await submitButton.click();

    // Başarı ekranı: kaydırılmış formdan sonra sayfa en üstten başlar, kart kutlamadan sonra gelir.
    await expectSuccessFromTop(page);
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
    await goToManualEntry(page, "tip", "tip");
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
    await goToManualEntry(freshPage, "fen", "fizik");
    await fillWrapped(freshPage);
    await freshPage.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    await expect(
      freshPage.getByRole("alert").getByText("Bu Wrapped daha önce gönderilmiş."),
    ).toBeVisible();
    await expect(freshPage.getByRole("heading", { name: "Wrapped’ın eklendi" })).toHaveCount(0);

    await freshContext.close();
  });

  test("/yukle tarayıcıda OCR yolu: sentetik fixture okuma, kilitli alanlar, başarı geçişi, ocrCorrections ve ağ gizliliği", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.71");
    const page = await context.newPage();

    const networkUrls: string[] = [];
    const requestBodies: Buffer[] = [];
    const actionBodies: string[] = [];

    page.on("request", (request: Request) => {
      const url = request.url();
      if (url.startsWith("http://") || url.startsWith("https://")) {
        networkUrls.push(url);
      }
      const body = request.postDataBuffer();
      if (body && body.length > 0) {
        requestBodies.push(body);
      }
      if (request.method() === "POST" && request.headers()["next-action"]) {
        actionBodies.push((body ?? Buffer.alloc(0)).toString("utf8"));
      }
    });
    // PaddleOCR modeli ve onnxruntime-web çalışma zamanı yanıtları (dosya adı → HTTP durumu)
    const paddleResponses = new Map<string, number>();
    page.on("response", (response) => {
      const { pathname } = new URL(response.url());
      if (pathname.startsWith("/ocr/paddle/")) paddleResponses.set(pathname.slice("/ocr/paddle/".length), response.status());
    });

    await page.goto("/yukle");
    const expectedOrigin = new URL(page.url()).origin;

    // Sayfa ilk yüklenirken OCR varlıkları indirilmemeli (dinamik import).
    expect(networkUrls.some((url) => url.includes("/ocr/"))).toBe(false);

    await chooseFacultyAndDepartment(page, "muhendislik-mimarlik", "makine-muhendisligi");
    await page.getByRole("button", { name: "Devam et" }).click();

    await expect(page.getByText("Görsellerin telefonundan çıkmaz")).toBeVisible();
    expect(networkUrls.some((url) => url.includes("/ocr/"))).toBe(false);

    // Gerçek tesseract.js ile tarayıcıda 3 sentetik Wrapped kartını oku.
    await page
      .locator("#wrapped-images-input")
      .setInputFiles([
        ocrFixture("tr-top-artists.png"),
        ocrFixture("tr-top-songs.png"),
        ocrFixture("tr-minutes-genre.png"),
      ]);

    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByText("Görselden okundu", { exact: true })).toBeVisible();

    // OCR varlıkları aynı origin'den yüklendi.
    expect(networkUrls.some((url) => url.includes("/ocr/"))).toBe(true);

    // Net okunan alanlar salt okunur: düzenleme, silme, ekleme ve sıralama kontrolü yok.
    await expect(page.locator("#review-minutes")).toHaveText("48.275 dakika");
    await expect(page.locator("#review-genre")).toHaveText("Anadolu Rock");
    // Kilit güvene bağlıdır: yüksek güvenli alan salt okunur, düşük güvenli alan (ör. Türkçe
    // harf içeren ad; OCR bunları kesin saymaz) düzenlenebilir input olarak kalır.
    for (const [label, text] of [
      ["1. sanatçı", "Kuzey Rüzgarı"],
      ["1. şarkı adı", "Gece Feneri"],
      ["1. şarkının sanatçısı", "Kuzey Rüzgarı"],
    ] as const) {
      const field = page.getByLabel(label, { exact: true });
      const isInput = await field.evaluate((el) => el.tagName === "INPUT");
      if (isInput) {
        await expect(field).toHaveAttribute("data-confidence", "low");
        await expect(field).toBeEditable();
        await expect(field).toHaveValue(text);
      } else {
        await expect(field).toHaveAttribute("data-locked", "true");
        await expect(field).toHaveText(text);
      }
    }
    // Düzenlenebilir her Wrapped input'u düşük güvenlidir; net okunan hiçbir alan input değildir.
    // İsteğe bağlı ad / soyad OCR'den gelmez, sayıma girmez.
    const editable = page.locator(
      'input[type="text"]:not([name="firstName"]):not([name="lastName"]), input[type="number"]',
    );
    await expect(editable).toHaveCount(await page.locator('input[data-confidence="low"]').count());
    await expect(page.getByRole("button", { name: /taşı$/ })).toHaveCount(0);
    // Silme düğmesi yalnız kilitsiz satırlarda: tamamen net okunan satır silinemez.
    for (let rank = 1; rank <= 5; rank += 1) {
      const artist = page.getByLabel(`${rank}. sanatçı`, { exact: true });
      if ((await artist.count()) === 1 && (await artist.getAttribute("data-locked")) === "true") {
        await expect(page.getByRole("button", { name: `${rank}. sanatçıyı sil` })).toHaveCount(0);
      }
      const title = page.getByLabel(`${rank}. şarkı adı`);
      const trackArtist = page.getByLabel(`${rank}. şarkının sanatçısı`);
      if (
        (await title.count()) === 1 &&
        (await title.getAttribute("data-locked")) === "true" &&
        (await trackArtist.getAttribute("data-locked")) === "true"
      ) {
        await expect(page.getByRole("button", { name: `${rank}. şarkıyı sil` })).toHaveCount(0);
      }
    }
    await expect(page.getByTestId("ocr-locked-notice")).toContainText("görselleri değiştir");

    // İki motorlu birleştirme tarayıcıda çalıştı: Paddle modeli ve ORT wasm'ı aynı kökenden
    // yüklendi, ORT oturumu kuruldu ve en az bir alan yüksek güvenli geldi. Paddle yüklenemezse
    // OCR yalnız Tesseract'la sürer ve hiçbir alan yüksek güvenli olmaz (birim testi:
    // ocr-runner-paddle-fallback); yüksek güvenli alanlar salt okunur kilitlendiği için
    // kilitli bir alan ORT'nin çalıştığını gösterir.
    expect(paddleResponses.get("rec.onnx")).toBe(200);
    expect(paddleResponses.get("dict.txt")).toBe(200);
    expect(paddleResponses.get("ort-wasm-simd-threaded.wasm")).toBe(200);
    expect(await page.locator('[data-locked="true"]').count()).toBeGreaterThan(0);

    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    await expectSuccessFromTop(page);
    const cardPath = await page.getByLabel("Kişisel kart bağlantısı").inputValue();
    expect(cardPath).toMatch(/^\/sen\/[A-Za-z0-9_-]{32,}$/);

    // Sunucu isteği entryMethod:"ocr" içermeli; kilitli taslak düzeltilmeden gönderildi.
    expect(actionBodies.length).toBeGreaterThan(0);
    const submitBody = actionBodies.find((body) => body.includes('"entryMethod":"ocr"'));
    expect(submitBody).toBeDefined();
    expect(submitBody).toContain('"ocrCorrections":0');
    expect(submitBody).toContain('"topArtists":["Kuzey Rüzgarı"');

    // Ağ gizliliği: tüm HTTP(S) istekleri aynı origin'e, PNG/JPEG imzası yok, < 20 KB.
    for (const url of networkUrls) {
      expect(new URL(url).origin).toBe(expectedOrigin);
    }
    for (const body of requestBodies) {
      expect(body.length).toBeLessThan(20 * 1024);
      expect(body.includes(PNG_SIGNATURE)).toBe(false);
      expect(body.includes(JPEG_SIGNATURE)).toBe(false);
    }

    await context.close();
  });

  test("/yukle düşük güven ve eksik zorunlu alan işaretlerini gösterir, istemci doğrulaması geçersiz formu engeller", async ({
    browser,
  }) => {
    // Gerçek tesseract.js ile tarayıcıda kesin olarak `confidence: "low"` üreten
    // ve eksik şarkı sanatçısı içeren sentetik bir kart üret.
    const cardPage = await browser.newPage({ viewport: { width: 900, height: 1500 } });
    await cardPage.setContent(`<!doctype html>
      <html><body style="margin:0;background:#101418;color:#fff;font-family:Georgia,serif;padding:88px 72px;">
        <div style="font-size:28px;font-weight:700;color:#1ED760;margin-bottom:18px;font-family:Arial,sans-serif;">2026 WRAPPED</div>
        <h1 style="font-size:48px;font-weight:800;margin:0 0 36px;font-family:Arial,sans-serif;">En çok dinlediğin sanatçılar</h1>
        <div style="font-size:42px;font-weight:700;line-height:1.65;">
          <div>!. Kuzey Rüzgarı</div>
          <div>2. Mavi İstasyon</div>
        </div>
        <h2 style="font-size:44px;font-weight:800;margin:56px 0 28px;font-family:Arial,sans-serif;">En çok dinlediğin şarkılar</h2>
        <div style="font-size:42px;font-weight:700;line-height:1.65;">
          <div>1. Gece Feneri</div>
        </div>
        <div style="margin-top:64px;font-size:34px;font-weight:700;color:#B3B3B3;font-family:Arial,sans-serif;">Dinleme dakikası</div>
        <div style="font-size:70px;font-weight:900;color:#1ED760;">34.82O dakika</div>
      </body></html>`);
    const lowConfidencePng = await cardPage.screenshot({ type: "png" });
    await cardPage.close();

    const context = await uploadContext(browser, "203.0.113.72");
    const page = await context.newPage();

    // Yalnızca gönderim action'ı sayılır; ALTCHA meydan okuması da bir Server Action'dır.
    let submitActionCalls = 0;
    page.on("request", (request: Request) => {
      if (request.method() === "POST" && request.headers()["next-action"]
        && (request.postData() ?? "").includes("botCheckPayload")) {
        submitActionCalls += 1;
      }
    });

    await page.goto("/yukle");
    await chooseFacultyAndDepartment(page, "fen", "fen-diger");
    await page.getByRole("button", { name: "Devam et" }).click();

    await page.locator("#wrapped-images-input").setInputFiles({
      name: "noisy-card.png",
      mimeType: "image/png",
      buffer: lowConfidencePng,
    });

    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({
      timeout: 45_000,
    });

    // Renk dışında metin/ikon ve aria-describedby ile düşük güven + eksik alan işaretleri görünür.
    await expect(page.getByTestId("ocr-attention-banner")).toBeVisible();
    const lowBadges = page.getByTestId("low-confidence-badge");
    await expect(lowBadges.first()).toBeVisible();
    await expect(lowBadges.first()).toContainText("Kontrol et");

    const lowInput = page.locator('input[data-confidence="low"]').first();
    await expect(lowInput).toBeVisible();
    const describedBy = await lowInput.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();

    const missingBadges = page.getByTestId("missing-required-badge");
    await expect(missingBadges.first()).toBeVisible();
    await expect(missingBadges.first()).toContainText("Sanatçı eksik");

    // Sıra görselden okunduğu gibidir: taşıma düğmesi yok; düşük güvenli alan düzenlenebilir.
    await expect(page.getByRole("button", { name: /taşı$/ })).toHaveCount(0);
    await expect(lowInput).toBeEditable();

    // Eksik şarkı sanatçıları varken gönderime basılınca istemci doğrulaması durdurmalı (sunucuya istek yok).
    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    await expect(page.getByText("Bu alan boş olamaz.").first()).toBeVisible();
    expect(submitActionCalls).toBe(0);

    // Yanlış okuma için yol: görselleri değiştirmek üzere 2. adıma dönülür, sayfa başa kayar.
    await page.getByRole("button", { name: "Görselleri değiştir" }).click();
    const step2Heading = page.getByRole("heading", { name: "Wrapped’ın" });
    await expect(step2Heading).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByTestId("ocr-thumb-0")).toBeVisible();

    await context.close();
  });

  test("/yukle OCR'nin okuyamadığı sıra rozetle işaretlenir, doldurulmadan gönderilemez ve sıralar kaymaz", async ({
    browser,
  }) => {
    // 2. sanatçı ve 2. şarkı satırı olmayan sentetik kart: gerçek tesseract.js ile
    // parser bu sıraları boş, düşük güvenli yuva olarak bırakır (dizi indeksi = sıra).
    const cardPage = await browser.newPage({ viewport: { width: 900, height: 1500 } });
    await cardPage.setContent(`<!doctype html>
      <html><body style="margin:0;background:#101418;color:#fff;font-family:Arial,sans-serif;padding:88px 72px;">
        <div style="font-size:28px;font-weight:700;color:#1ED760;margin-bottom:18px;">2026 WRAPPED</div>
        <h1 style="font-size:48px;font-weight:800;margin:0 0 36px;">En çok dinlediğin sanatçılar</h1>
        <div style="font-size:42px;font-weight:700;line-height:1.65;">
          <div>1. Kuzey Rüzgarı</div>
          <div>3. Gölge Atölyesi</div>
          <div>4. Mavi İstasyon</div>
        </div>
        <h2 style="font-size:44px;font-weight:800;margin:56px 0 28px;">En çok dinlediğin şarkılar</h2>
        <div style="font-size:42px;font-weight:700;line-height:1.65;">
          <div>1. Gece Feneri - Kuzey Rüzgarı</div>
          <div>3. Yağmur Şarkısı - Mavi İstasyon</div>
        </div>
        <div style="margin-top:64px;font-size:34px;font-weight:700;color:#B3B3B3;">Dinleme dakikası</div>
        <div style="font-size:70px;font-weight:900;color:#1ED760;">34.820 dakika</div>
      </body></html>`);
    const gapCardPng = await cardPage.screenshot({ type: "png" });
    await cardPage.close();

    const context = await uploadContext(browser, "203.0.113.74");
    const page = await context.newPage();

    const submitBodies: string[] = [];
    page.on("request", (request: Request) => {
      const body = request.postData() ?? "";
      if (request.method() === "POST" && request.headers()["next-action"] && body.includes("botCheckPayload")) {
        submitBodies.push(body);
      }
    });

    await page.goto("/yukle");
    await page.locator("#faculty-select").selectOption("tip");
    await page.getByRole("button", { name: "Devam et" }).click();
    await page.locator("#wrapped-images-input").setInputFiles({
      name: "gap-card.png",
      mimeType: "image/png",
      buffer: gapCardPng,
    });
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({
      timeout: 45_000,
    });

    // Okunan sıralar yerinde, okunamayan 2. sıralar boş ve metin + ikon rozetiyle işaretli.
    const artist1 = page.getByLabel("1. sanatçı", { exact: true });
    const artist2 = page.getByLabel("2. sanatçı", { exact: true });
    await expectFieldValue(artist1, "Kuzey Rüzgarı");
    await expect(artist2).toHaveValue("");
    await expectFieldValue(page.getByLabel("3. sanatçı", { exact: true }), "Gölge Atölyesi");
    await expect(page.getByLabel("2. şarkı adı")).toHaveValue("");
    await expectFieldValue(page.getByLabel("3. şarkı adı"), "Yağmur Şarkısı");

    // Ardından görselden okunan sıralar gelen okunamayan satır silinemez, doldurulur.
    const unreadBadges = page.getByTestId("unread-slot-badge");
    await expect(unreadBadges).toHaveCount(2);
    for (const badge of await unreadBadges.all()) {
      await expect(badge).toHaveText("Okunamadı — doldur");
    }
    await expect(unreadBadges.first().locator("svg")).toHaveCount(1);
    await expect(page.getByTestId("ocr-attention-banner")).toContainText("2 sıra görsellerden okunamadı");
    await expect(page.getByRole("button", { name: "2. sanatçıyı sil" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "2. şarkıyı sil" })).toHaveCount(0);

    await expect(artist2).toHaveAttribute("aria-required", "true");
    const hintId = await artist2.getAttribute("aria-describedby");
    expect(hintId).toBeTruthy();
    const hint = page.locator(`[id="${hintId}"]`);
    await expect(hint).toContainText("Okunamadı — doldur");
    await expect(hint).toContainText("bu satır silinemez");

    // Boş okunamayan sıralar varken gönderim istemcide durur, ilk hatalı alana odaklanılır.
    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    const submitButton = page.getByRole("button", { name: "Gönder ve kartımı oluştur" });
    await submitButton.click();
    await expect(page.getByText("Bu sıra okunamadı. Wrapped kartından bakıp doldur.")).toHaveCount(2);
    await expect(artist2).toHaveAttribute("aria-invalid", "true");
    await expect(artist2).toBeFocused();
    expect(submitBodies).toHaveLength(0);

    // Okunamayan 2. sıraları doldur → rozetler kalkar, gönderim geçer, sıralar kaymaz.
    await artist2.fill("E2E Boş Yuva");
    await page.getByLabel("2. şarkı adı").fill("E2E Boş Şarkı");
    await page.getByLabel("2. şarkının sanatçısı").fill("E2E Boş Sanatçı");
    await expect(unreadBadges).toHaveCount(0);
    await expectFieldValue(page.getByLabel("3. şarkı adı"), "Yağmur Şarkısı");
    await submitButton.click();

    await expectSuccessFromTop(page);
    expect(submitBodies).toHaveLength(1);
    const submitBody = submitBodies[0];
    // Sıralar korunur: doldurulan 2. sıra yerinde, 3. ve 4. sıra kaymadı.
    expect(submitBody).toContain('"topArtists":["Kuzey Rüzgarı","E2E Boş Yuva","Gölge Atölyesi","Mavi İstasyon"]');
    expect(submitBody).toContain(
      '"topTracks":[{"title":"Gece Feneri","artist":"Kuzey Rüzgarı"},{"title":"E2E Boş Şarkı","artist":"E2E Boş Sanatçı"},{"title":"Yağmur Şarkısı","artist":"Mavi İstasyon"}]',
    );
    // Düzeltme: doldurulan sanatçı yuvası (1) + doldurulan şarkı yuvası (ad + sanatçı = 2).
    expect(submitBody).toContain('"ocrCorrections":3');

    await context.close();
  });

  test("/yukle kilitli satır doğrulamadan geçemezse açılır; OCR'nin kaçırdığı son sıralar elle eklenir", async ({
    browser,
  }) => {
    // Gerçek OCR ile: yalnız 1–3. sanatçı okunur (adlar ASCII; Türkçe harfli adlar
    // düşük güvenli gelir ve kilitlenmez); 1. ve 2. şarkı "(feat. …)"
    // eki dışında aynıdır, `normalizeName` ikisini aynı şarkı sayar.
    const cardPage = await browser.newPage({ viewport: { width: 900, height: 1500 } });
    await cardPage.setContent(`<!doctype html>
      <html><body style="margin:0;background:#101418;color:#fff;font-family:Arial,sans-serif;padding:88px 72px;">
        <div style="font-size:28px;font-weight:700;color:#1ED760;margin-bottom:18px;">2026 WRAPPED</div>
        <h1 style="font-size:48px;font-weight:800;margin:0 0 36px;">En çok dinlediğin sanatçılar</h1>
        <div style="font-size:42px;font-weight:700;line-height:1.65;">
          <div>1. North Wind</div>
          <div>2. Blue Station</div>
          <div>3. Shadow Works</div>
        </div>
        <h2 style="font-size:44px;font-weight:800;margin:56px 0 28px;">En çok dinlediğin şarkılar</h2>
        <div style="font-size:42px;font-weight:700;line-height:1.65;">
          <div>1. Gece (feat. Ada) - North Wind</div>
          <div>2. Gece - North Wind</div>
        </div>
        <div style="margin-top:64px;font-size:34px;font-weight:700;color:#B3B3B3;">Dinleme dakikası</div>
        <div style="font-size:70px;font-weight:900;color:#1ED760;">27.182 dakika</div>
      </body></html>`);
    const duplicateCardPng = await cardPage.screenshot({ type: "png" });
    await cardPage.close();

    const context = await uploadContext(browser, "203.0.113.75");
    const page = await context.newPage();

    const submitBodies: string[] = [];
    page.on("request", (request: Request) => {
      const body = request.postData() ?? "";
      if (request.method() === "POST" && request.headers()["next-action"] && body.includes("botCheckPayload")) {
        submitBodies.push(body);
      }
    });

    await page.goto("/yukle");
    await chooseFacultyAndDepartment(page, "fen", "kimya");
    await page.getByRole("button", { name: "Devam et" }).click();
    await page.locator("#wrapped-images-input").setInputFiles({
      name: "duplicate-card.png",
      mimeType: "image/png",
      buffer: duplicateCardPng,
    });
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({
      timeout: 45_000,
    });

    // OCR yalnız 1–3. sanatçıyı okudu: okunanlar kilitli, eksik son sıralar sona eklenir.
    // Kilit güvene bağlı: net okunan sanatçı kilitli ve silinemez, düşük güvenli olan düzenlenebilir.
    for (const rank of [1, 2, 3]) {
      const artist = page.getByLabel(`${rank}. sanatçı`, { exact: true });
      if ((await artist.getAttribute("data-locked")) === "true") {
        await expect(page.getByRole("button", { name: `${rank}. sanatçıyı sil` })).toHaveCount(0);
      } else {
        await expect(artist).toHaveAttribute("data-confidence", "low");
        await expect(artist).toBeEditable();
      }
    }
    const addArtist = page.getByRole("button", { name: "+ Sanatçı ekle" });
    await addArtist.click();
    const artist4 = page.getByLabel("4. sanatçı", { exact: true });
    await expect(artist4).toBeEditable();
    await artist4.fill("E2E Ek Dördüncü");
    await addArtist.click();
    await page.getByLabel("5. sanatçı", { exact: true }).fill("E2E Ek Beşinci");
    await expect(addArtist).toHaveCount(0);
    // Eklenen satır kilitsizdir: silinebilir, liste dolunca ekleme düğmesi yeniden gelir.
    await page.getByRole("button", { name: "5. sanatçıyı sil" }).click();
    await expect(page.getByLabel("5. sanatçı", { exact: true })).toHaveCount(0);
    await expect(addArtist).toBeVisible();
    await expect(page.getByRole("button", { name: "4. sanatçıyı sil" })).toBeVisible();

    // 1. ve 2. şarkı aynı şarkı sayılır. Net okunduysa 2. satır kilitlidir; doğrulama hatası
    // kilitli satırı açar. Düşük güvenle okunduysa satır zaten düzenlenebilir.
    const track2Title = page.getByLabel("2. şarkı adı");
    const track2Locked = (await track2Title.getAttribute("data-locked")) === "true";
    const lockedBefore = await page.locator('[data-locked="true"]').evaluateAll((els) =>
      els.map((el) => el.getAttribute("aria-label")).filter((label) => label !== "2. şarkı adı" && label !== "2. şarkının sanatçısı"),
    );
    if (track2Locked) {
      await expect(track2Title).toHaveText("Gece");
      await expect(page.getByRole("button", { name: "2. şarkıyı sil" })).toHaveCount(0);
    } else {
      await expect(track2Title).toHaveValue("Gece");
    }

    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    const submitButton = page.getByRole("button", { name: "Gönder ve kartımı oluştur" });
    await submitButton.click();

    // Hatalı satır düzenlenebilir, hatalı alan odaklanır, satır silinebilir.
    await expect(page.getByText("Bu şarkı listede zaten var.")).toBeVisible();
    expect(submitBodies).toHaveLength(0);
    await expect(track2Title).toBeEditable();
    await expect(track2Title).toHaveValue("Gece");
    await expect(track2Title).toHaveAttribute("aria-invalid", "true");
    await expect(track2Title).toBeFocused();
    await expect(page.getByLabel("2. şarkının sanatçısı")).toBeEditable();
    await expect(page.getByRole("button", { name: "2. şarkıyı sil" })).toBeVisible();
    // Hatayla ilgisiz kilitli alanlar kilitli kalır.
    for (const label of lockedBefore) {
      if (label) await expect(page.getByLabel(label, { exact: true })).toHaveAttribute("data-locked", "true");
    }

    await track2Title.fill("Gece Yarısı");
    await expect(track2Title).not.toHaveAttribute("aria-invalid", "true");
    await submitButton.click();

    await expectSuccessFromTop(page);
    expect(submitBodies).toHaveLength(1);
    const submitBody = submitBodies[0];
    expect(submitBody).toContain(
      '"topArtists":["North Wind","Blue Station","Shadow Works","E2E Ek Dördüncü"]',
    );
    expect(submitBody).toContain(
      '"topTracks":[{"title":"Gece (feat. Ada)","artist":"North Wind"},{"title":"Gece Yarısı","artist":"North Wind"}]',
    );
    // Düzeltme: eklenen sanatçı (1) + açılıp düzeltilen şarkı adı (1).
    expect(submitBody).toContain('"ocrCorrections":2');

    await context.close();
  });

  test("/yukle başarı kutlaması kartı bekletir; atlanınca kart hemen gelir ve odak başlıkta kalır", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.76");
    const page = await context.newPage();
    const submitButton = await fillMinimalManualWrapped(page, "E2E Kutlama Atla", "2718");
    await submitButton.click();

    const success = page.getByTestId("submit-success");
    const card = page.getByTestId("submitted-card");
    const heading = page.getByRole("heading", { name: "Wrapped’ın eklendi" });
    await expect(success).toHaveAttribute("data-celebrating", "true");
    await expect(card).toHaveCount(0);

    // Atla: kutlama süresi (1,3 sn) dolmadan kart gelir; odak kalkan düğmeyle kaybolmaz.
    const skip = page.getByRole("button", { name: "Kartımı hemen göster" });
    await skip.click();
    await expect(card).toBeVisible({ timeout: 500 });
    await expect(success).not.toHaveAttribute("data-celebrating", "true");
    await expect(skip).toHaveCount(0);
    await expect(heading).toBeFocused();

    await context.close();
  });

  test("/yukle kutlama süresi dolarken odak atla düğmesindeyse başlığa taşınır", async ({ browser }) => {
    const context = await uploadContext(browser, "203.0.113.77");
    const page = await context.newPage();
    const submitButton = await fillMinimalManualWrapped(page, "E2E Kutlama Süre", "1618");
    await submitButton.click();

    await expect(page.getByTestId("submit-success")).toHaveAttribute("data-celebrating", "true");
    await page.getByRole("button", { name: "Kartımı hemen göster" }).focus();
    await expect(page.getByTestId("submitted-card")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Wrapped’ın eklendi" })).toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H1");

    await context.close();
  });

  test("/yukle hareket azaltılmışsa kutlama oynamaz, kart hemen çizilir ve sayfa en üstte başlar", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.78", {
      reducedMotion: "reduce",
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    const submitButton = await fillMinimalManualWrapped(page, "E2E Kutlama Yok", "1414");
    await submitButton.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await submitButton.click();

    await expect(page.getByRole("heading", { name: "Wrapped’ın eklendi" })).toBeVisible();
    // Başlıkla aynı karede: kutlama yok, kart zaten çizili, sayfa en üstte.
    expect(await page.getByTestId("submitted-card").count()).toBe(1);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByTestId("submit-success")).not.toHaveAttribute("data-celebrating", "true");
    await expect(page.getByRole("button", { name: "Kartımı hemen göster" })).toHaveCount(0);
    await expect(page.getByTestId("submitted-card")).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await context.close();
  });

  test("/yukle OCR sırasında iptal çalışır ve HEIC dosyası Türkçe uyarıyla reddedilir", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.73");
    const page = await context.newPage();

    // Dil dosyasını kısa süre geciktirerek ilerleme ve iptal düğmesini kararlı biçimde yakala.
    await page.route("**/ocr/lang/**", async (route) => {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 1200));
      await route.continue();
    });

    await page.goto("/yukle");
    await chooseFacultyAndDepartment(page, "tip", "tip");
    await page.getByRole("button", { name: "Devam et" }).click();

    await page
      .locator("#wrapped-images-input")
      .setInputFiles([
        ocrFixture("tr-top-artists.png"),
        ocrFixture("tr-top-songs.png"),
        ocrFixture("tr-minutes-genre.png"),
      ]);

    const progressPanel = page.getByTestId("ocr-progress-panel");
    await expect(progressPanel).toBeVisible();
    await page.getByRole("button", { name: "İptal et" }).click();

    await expect(progressPanel).toBeHidden();
    await expect(page.getByRole("heading", { name: "Wrapped’ın" })).toBeVisible();
    await expect(page.getByText("Görsel okuma iptal edildi.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Tekrar oku" })).toBeVisible();

    // Temizle ve HEIC dosya seç → Türkçe uyarı + elle giriş yedek düğmesi.
    await page.getByRole("button", { name: "Temizle" }).click();
    await page.locator("#wrapped-images-input").setInputFiles({
      name: "wrapped-foto.heic",
      mimeType: "image/heic",
      buffer: Buffer.from("fake-heic-content"),
    });

    await expect(
      page.getByRole("alert").getByText(/HEIC\/HEIF biçimi tarayıcıda okunamıyor/),
    ).toBeVisible();
    await page.getByRole("button", { name: "Bilgileri elle gir" }).click();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible();
    await expect(page.locator("#review-minutes")).toHaveValue("");

    await context.close();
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
    await expect(page.getByRole("heading", { name: "Bölüm dağılımı" })).toBeVisible();
    await expect(page.locator('tr[data-department-id="bilgisayar-muhendisligi"]')).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Bölüm", exact: true }).first()).toBeVisible();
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

  test("/panel gönderimi /sen linkiyle bulur, onay diyaloğuyla kalıcı siler ve kart 404 olur", async ({
    browser,
    page,
    baseURL,
  }) => {
    // Bu teste özel gönderim: diğer testlerin kartlarına dokunmaz.
    const uploader = await uploadContext(browser, "203.0.113.71");
    const uploadPage = await uploader.newPage();
    await goToManualEntry(uploadPage, "hukuk", "hukuk");
    await uploadPage.getByLabel("1. sanatçı", { exact: true }).fill("E2E Silinecek Grup");
    await uploadPage.getByRole("button", { name: "+ Şarkı ekle" }).click();
    await uploadPage.getByLabel("1. şarkı adı").fill("E2E Silinecek Şarkı");
    await uploadPage.getByLabel("1. şarkının sanatçısı").fill("E2E Silinecek Grup");
    await uploadPage.locator("#review-minutes").fill("27182");
    await uploadPage.locator("#kvkk-consent").check();
    await expectBotCheckVerified(uploadPage);
    await uploadPage.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();
    await expect(uploadPage.getByRole("heading", { name: "Wrapped’ın eklendi" })).toBeVisible();
    const cardPath = await uploadPage.getByLabel("Kişisel kart bağlantısı").inputValue();
    expect(cardPath).toMatch(/^\/sen\/[A-Za-z0-9_-]{43}$/);
    expect((await uploadPage.goto(cardPath))?.status()).toBe(200);
    await uploader.close();

    // Giriş
    await page.goto("/panel/giris");
    await page.locator("#admin-password").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page).toHaveURL(/\/panel$/);

    const totalCard = page.getByText("Toplam gönderim").locator("xpath=..");
    const readTotal = async () => Number((await totalCard.locator("p").nth(1).innerText()).replace(/\D/g, ""));
    const totalBefore = await readTotal();
    expect(totalBefore).toBeGreaterThan(0);

    const submissions = page.getByRole("region", { name: "Gönderimler" });
    const search = submissions.getByRole("search", { name: "Gönderim ara" });
    // İlk yüklemede liste dolu gelir.
    await expect(submissions.locator("tr[data-list-submission-id]").first()).toBeVisible();

    // Ad araması (normalize: büyük harf ve aksan farkı önemsiz)
    await search.getByLabel("Ad, sanatçı, şarkı veya /sen/ linki").fill("SİLİNECEK grup");
    await search.getByRole("button", { name: "Ara" }).click();
    const rows = submissions.locator("tr[data-list-submission-id]");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("E2E Silinecek Grup");

    // KVKK talebi: kartın tam linki yapıştırılır.
    await search.getByLabel("Ad, sanatçı, şarkı veya /sen/ linki").fill(`${baseURL}${cardPath}`);
    await search.getByRole("button", { name: "Ara" }).click();
    await expect(submissions.getByTestId("submissions-summary")).toContainText("Link ile bulunan gönderim");
    await expect(rows).toHaveCount(1);
    const row = rows.first();
    const submissionId = await row.getAttribute("data-list-submission-id");
    expect(submissionId).toBeTruthy();
    await expect(row).toContainText("Hukuk");
    await expect(row).toContainText("27.182 dk");
    await expect(row).toContainText("Elle");

    // Satır açılınca sanatçı ve şarkı görünür.
    await row.getByRole("button", { name: "Ayrıntı" }).click();
    await expect(submissions.getByText("Top 5 şarkı")).toBeVisible();
    await expect(submissions.getByText("E2E Silinecek Şarkı")).toBeVisible();

    // Onay diyaloğu: odak "Vazgeç"te, Esc kapatır ve odak düğmeye döner.
    const deleteButton = row.getByRole("button", { name: "Sil" });
    await deleteButton.click();
    const dialog = page.getByRole("dialog", { name: "Gönderim kalıcı olarak silinsin mi?" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Bu işlem geri alınamaz.");
    await expect(dialog).toContainText("E2E Silinecek Grup");
    await expect(dialog.getByRole("button", { name: "Vazgeç" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(deleteButton).toBeFocused();
    await expect(rows).toHaveCount(1);

    // Kalıcı olarak sil
    await deleteButton.click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Kalıcı olarak sil" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").getByText("Gönderim kalıcı olarak silindi.")).toBeVisible();
    await expect(page.locator(`[data-list-submission-id="${submissionId}"]`)).toHaveCount(0);
    await expect(submissions.getByText("Bu linke ait gönderim bulunamadı")).toBeVisible();
    await expect(page.locator(`tr[data-submission-id="${submissionId}"]`)).toHaveCount(0);
    await expect.poll(readTotal).toBe(totalBefore - 1);

    // Kart artık yok.
    const response = await page.goto(cardPath);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Bu kart bulunamadı" })).toBeVisible();
  });

  test("/sen/<token> ve /hikaye paylaşım düğmeleri geçerli PNG indirir", async ({ page }) => {
    await page.goto(PERSONAL_CARD_PATH);
    await expectShareProducesPng(page);

    await page.goto("/hikaye");
    await expect(page.getByText("ESOGÜ’lü katıldı")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expectShareProducesPng(page);
  });

  test("paylaşım görseli zaman aşımında Türkçe hata gösterir ve tekrar dene ile kurtarır", async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto(PERSONAL_CARD_PATH);
    await page.waitForLoadState("networkidle");

    let releaseBlocked: () => void = () => {};
    const blocked = new Promise<void>((resolveBlocked) => {
      releaseBlocked = resolveBlocked;
    });
    await page.route("**/_next/static/media/*.woff2", async (route) => {
      await blocked;
      await route.continue().catch(() => undefined);
    });

    const fontFetchPromise = page.waitForRequest("**/_next/static/media/*.woff2");
    const shareButton = page.getByRole("button", { name: "Story’de paylaş" });
    await shareButton.click();
    await expect(page.getByRole("button", { name: "Hazırlanıyor" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    await fontFetchPromise;

    await page.clock.fastForward(15_100);

    const retryButton = page.getByRole("button", {
      name: "Görsel hazırlanamadı. Tekrar dene.",
    });
    await expect(retryButton).toBeVisible();
    await expect(page.getByText("Görsel hazırlama zaman aşımına uğradı.")).toBeVisible();

    releaseBlocked();
    await page.unroute("**/_next/static/media/*.woff2");
    await page.clock.resume();

    await expectShareProducesPng(page, "Görsel hazırlanamadı. Tekrar dene.");
  });

  test("WebKit üzerinde /sen/<token> ve /hikaye paylaşım düğmeleri geçerli PNG indirir", async ({
    baseURL,
  }) => {
    test.skip(!existsSync(webkit.executablePath()), "Playwright WebKit ikilisi kurulu değil.");
    const browser = await webkit.launch({ headless: true, channel: undefined });
    try {
      const context = await browser.newContext({
        baseURL,
        acceptDownloads: true,
        locale: "tr-TR",
        timezoneId: "Europe/Istanbul",
      });
      const page = await context.newPage();

      await page.goto(PERSONAL_CARD_PATH);
      await expectShareProducesPng(page);

      await page.goto("/hikaye");
      await expect(page.getByText("ESOGÜ’lü katıldı")).toBeVisible();
      await page.keyboard.press("ArrowRight");
      await expectShareProducesPng(page);

      await context.close();
    } finally {
      await browser.close();
    }
  });

  test("mobil dokunmatik paylaşım ön-render sonrası tek dokunuşta aktif kullanıcı aktivasyonuyla paylaşır, iptal ve NotAllowedError durumlarını yönetir", async ({
    browser,
  }) => {
    const iphone = devices["iPhone 13"];
    const context = await browser.newContext({
      viewport: iphone.viewport,
      userAgent: iphone.userAgent,
      deviceScaleFactor: iphone.deviceScaleFactor,
      isMobile: iphone.isMobile,
      hasTouch: iphone.hasTouch,
    });
    await installMobileShareStub(context);
    const page = await context.newPage();

    try {
      await page.goto(PERSONAL_CARD_PATH);
      const shareButton = page.getByRole("button", { name: "Story’de paylaş" });
      await expect(shareButton).toBeVisible();
      await expect(shareButton).toHaveAttribute("data-share-ready", "true", {
        timeout: 20_000,
      });

      // İptal (AbortError) → sessizce bekleme durumuna döner
      await setMobileShareStubMode(page, "abort-once");
      await shareButton.tap();
      await expect(page.getByRole("button", { name: "Story’de paylaş" })).toBeVisible();
      await expect(page.locator("[data-share-helper]")).toHaveCount(0);
      expect(await getRecordedShareCalls(page)).toHaveLength(0);

      // Tek dokunuş → etkin kullanıcı aktivasyonuyla PNG paylaşılır
      await shareButton.tap();
      await expect(page.getByRole("button", { name: "Paylaşıldı" })).toBeVisible();
      const firstCalls = await getRecordedShareCalls(page);
      expect(firstCalls).toHaveLength(1);
      expectRecordedShareValid(firstCalls[0]);

      // NotAllowedError → açıklayıcı ikinci adım durumu açılır, sonraki dokunuşta paylaşır
      await setMobileShareStubMode(page, "not-allowed-once");
      await page.getByRole("button", { name: "Paylaşıldı" }).tap();
      await expect(
        page.getByRole("button", { name: "Görsel hazır — paylaş" }),
      ).toBeVisible();
      await expect(
        page.getByText("Paylaşım menüsünü açmak için bir kez daha dokun."),
      ).toBeVisible();

      await page.getByRole("button", { name: "Görsel hazır — paylaş" }).tap();
      await expect(page.getByRole("button", { name: "Paylaşıldı" })).toBeVisible();
      await expect(page.locator("[data-share-helper]")).toHaveCount(0);
      const allCalls = await getRecordedShareCalls(page);
      expect(allCalls).toHaveLength(2);
      expectRecordedShareValid(allCalls[1]);
    } finally {
      await context.close();
    }
  });

  test("mobil dokunmatik paylaşımda ön-render bitmeden dokunulursa ilerleme ve açıklama metni gösterilir", async ({
    browser,
  }) => {
    const iphone = devices["iPhone 13"];
    const context = await browser.newContext({
      viewport: iphone.viewport,
      userAgent: iphone.userAgent,
      deviceScaleFactor: iphone.deviceScaleFactor,
      isMobile: iphone.isMobile,
      hasTouch: iphone.hasTouch,
    });
    await installMobileShareStub(context);
    const page = await context.newPage();

    let releaseBlocked: () => void = () => {};
    const blocked = new Promise<void>((resolveBlocked) => {
      releaseBlocked = resolveBlocked;
    });

    await page.route("**/_next/static/media/*.woff2", async (route) => {
      // Yalnızca html-to-image'in fetch() ile çektiği fontu beklet; sayfanın kendi CSS font yüklemesi geçsin.
      if (route.request().resourceType() !== "fetch") {
        await route.continue();
        return;
      }
      await blocked;
      await route.continue().catch(() => undefined);
    });

    try {
      const fontFetchPromise = page.waitForRequest(
        (request) =>
          request.resourceType() === "fetch" &&
          /\/_next\/static\/media\/.*\.woff2/.test(request.url()),
      );
      await page.goto(PERSONAL_CARD_PATH);
      await fontFetchPromise;

      const shareButton = page.getByRole("button", { name: "Story’de paylaş" });
      await expect(shareButton).toBeVisible();
      await expect(shareButton).not.toHaveAttribute("data-share-ready", "true");

      await shareButton.tap();
      await expect(page.getByRole("button", { name: "Hazırlanıyor" })).toHaveAttribute(
        "aria-busy",
        "true",
      );

      releaseBlocked();
      await page.unroute("**/_next/static/media/*.woff2");

      await expect(
        page.getByRole("button", { name: "Görsel hazır — paylaş" }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(
        page.getByText("Paylaşım menüsünü açmak için bir kez daha dokun."),
      ).toBeVisible();
      expect(await getRecordedShareCalls(page)).toHaveLength(0);

      await page.getByRole("button", { name: "Görsel hazır — paylaş" }).tap();
      await expect(page.getByRole("button", { name: "Paylaşıldı" })).toBeVisible();
      await expect(page.locator("[data-share-helper]")).toHaveCount(0);
      const calls = await getRecordedShareCalls(page);
      expect(calls).toHaveLength(1);
      expectRecordedShareValid(calls[0]);
    } finally {
      releaseBlocked();
      await context.close();
    }
  });
});
