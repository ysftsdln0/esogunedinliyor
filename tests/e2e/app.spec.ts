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
} from "./fixtures";
import { PERSONAL_CARD_PATH } from "./reveal-fixture";
import {
  expectRecordedShareValid,
  expectShareProducesPng,
  getRecordedShareCalls,
  installMobileShareStub,
  setMobileShareStubMode,
} from "./share-helpers";
import {
  MOCK_READ_ARTISTS,
  expectNoManualEntry,
  fillUnreadTrackArtists,
  readMockSummary,
} from "./upload-helpers";

const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "e2e-admin-pass-2026";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const OCR_FIXTURES_DIR = resolve(process.cwd(), "tests", "fixtures", "ocr");
const ocrFixture = (name: string) => resolve(OCR_FIXTURES_DIR, name);

/**
 * Sunucu e2e'de `TRUST_PROXY=1` ile çalışır; her bağlam kendi `X-Real-IP`'siyle
 * ayrı hız sınırı kovası kullanır (Nginx'in yazdığı başlığı taklit eder).
 */
function uploadContext(browser: Browser, ip: string, options: BrowserContextOptions = {}) {
  return browser.newContext({ ...options, extraHTTPHeaders: { "x-real-ip": ip } });
}

/**
 * Sahte okuyucuyla okunan, şarkı sanatçıları teste özgü bir Wrapped doldurup gönderim
 * düğmesini döner (kopya içerik reddine takılmamak için `tag` her testte farklı olmalı).
 */
async function fillMinimalReadWrapped(page: Page, tag: string) {
  await goToImageStep(page, "fen", "kimya");
  await readMockSummary(page);
  await fillUnreadTrackArtists(page, tag);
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

/** Adım 1'i geçip görsel seçme adımına (2. adım) gelir. */
async function goToImageStep(page: Page, facultyId: string, departmentId: string) {
  await page.goto("/yukle");
  await chooseFacultyAndDepartment(page, facultyId, departmentId);
  await page.getByRole("button", { name: "Devam et" }).click();
  await expect(page.getByRole("heading", { name: "Wrapped’ın" })).toBeVisible();
}

/**
 * Görselden 1 sanatçının, 1 şarkı adının (sanatçısı okunamadı), dakikanın ve türün
 * okunduğu kontrol ekranına gelir (okuma yanıtı taklit edilir). Okunmayan bölüm
 * yazılamaz; okunan listelerde boş alan doldurulur ve eksik son sıralar eklenir.
 * Düzenlenebilir alan gerektiren testler bu yoldan gelir.
 */
async function goToPartialListRead(
  page: Page,
  facultyId: string,
  departmentId: string,
  read: Partial<ReadPageJson> = {},
) {
  await routeImageReads(page, () => ({
    page: {
      topArtists: ["E2E Okunan Sanatçı"],
      topTracks: [{ title: "E2E Okunan Şarkı", artist: null }],
      minutes: 27_182,
      topGenre: "E2E Tür",
      ...read,
    },
  }));
  await selectWrappedImages(page, facultyId, departmentId, ["tr-top-artists.png"]);
  await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#review-genre")).toHaveText(read.topGenre ?? "E2E Tür");
}

/**
 * Kontrol ekranındaki bir alanın değeri: görselden okunan alan salt okunur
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

/**
 * Server Action gövdeleri yalnızca metin taşımalı: görsel baytı ve büyük gövde yok.
 * Görsel yalnızca okuma yoluna (`/api/gorsel-oku`) gider; o istek burada sayılmaz.
 */
function recordPostBodies(page: Page): Buffer[] {
  const bodies: Buffer[] = [];
  page.on("request", (request: Request) => {
    if (request.method() !== "POST" || new URL(request.url()).pathname === "/api/gorsel-oku") return;
    bodies.push(request.postDataBuffer() ?? Buffer.alloc(0));
  });
  return bodies;
}

/** Sunucunun döndürdüğü tek görsel okuması (`ReadPage`). */
interface ReadPageJson {
  isWrapped: boolean;
  cardKinds: string[];
  year: number | null;
  topArtists: string[];
  topTracks: { title: string; artist: string | null }[];
  minutes: number | null;
  topGenre: string | null;
}

type ReadReply =
  | { page: Partial<ReadPageJson> }
  | {
      error: "invalid_image" | "read_unavailable" | "read_failed" | "rate_limited" | "read_busy";
      status: number;
      retryAfterSeconds?: number;
    };

const READ_PAGE_BASE: ReadPageJson = {
  isWrapped: true,
  cardKinds: ["summary"],
  year: 2026,
  topArtists: [],
  topTracks: [],
  minutes: null,
  topGenre: null,
};

interface ReadRequestRecord {
  url: string;
  contentType: string;
  size: number;
  startsWithJpeg: boolean;
  hasExif: boolean;
  /** Tarayıcının yeniden kodladığı JPEG'in yüksekliği (görseli tanımak için). */
  height: number | null;
}

/** JPEG SOF başlığından görsel yüksekliği; bulunamazsa `null`. */
function jpegHeight(body: Buffer): number | null {
  let offset = 2;
  while (offset + 9 < body.length) {
    if (body[offset] !== 0xff) return null;
    const marker = body[offset + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return body.readUInt16BE(offset + 5);
    }
    offset += 2 + body.readUInt16BE(offset + 2);
  }
  return null;
}

function readRequestRecord(request: Request): ReadRequestRecord {
  const body = request.postDataBuffer() ?? Buffer.alloc(0);
  return {
    url: request.url(),
    contentType: request.headers()["content-type"] ?? "",
    size: body.length,
    startsWithJpeg: body.subarray(0, 3).equals(JPEG_SIGNATURE),
    hasExif: body.includes(Buffer.from("Exif\0\0", "latin1")),
    height: jpegHeight(body),
  };
}

/**
 * `/api/gorsel-oku` yanıtlarını taklit eder. Görseller eşzamanlı okunur, istek sırası
 * garanti değildir; `reply` bu yüzden görseli JPEG yüksekliğinden tanır.
 */
async function routeImageReads(
  page: Page,
  reply: (height: number | null) => ReadReply | Promise<ReadReply>,
): Promise<ReadRequestRecord[]> {
  const records: ReadRequestRecord[] = [];
  await page.route("**/api/gorsel-oku", async (route) => {
    const record = readRequestRecord(route.request());
    records.push(record);
    const result = await reply(record.height);
    const body = "page" in result
      ? { ok: true, data: { page: { ...READ_PAGE_BASE, ...result.page } } }
      : {
          ok: false,
          error: {
            code: result.error,
            message: "sunucu metni",
            ...(result.retryAfterSeconds !== undefined ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
          },
        };
    // İptal edilen istek için yanıt verilemez; bu beklenen bir durumdur.
    await route.fulfill({ status: "page" in result ? 200 : result.status, json: body }).catch(() => undefined);
  });
  return records;
}

/** Adım 2'ye gelir ve görselleri seçer (seçim okumayı hemen başlatır). */
async function selectWrappedImages(page: Page, facultyId: string, departmentId: string, files: string[]) {
  await page.goto("/yukle");
  await chooseFacultyAndDepartment(page, facultyId, departmentId);
  await page.getByRole("button", { name: "Devam et" }).click();
  await page.locator("#wrapped-images-input").setInputFiles(files.map(ocrFixture));
}

/** Gönderim Server Action gövdelerini toplar (ALTCHA meydan okuması da bir action'dır). */
function recordSubmitBodies(page: Page): string[] {
  const bodies: string[] = [];
  page.on("request", (request: Request) => {
    const body = request.postData() ?? "";
    if (request.method() === "POST" && request.headers()["next-action"] && body.includes("botCheckPayload")) {
      bodies.push(body);
    }
  });
  return bodies;
}

test.describe("ESOGÜ Wrapped E2E (açılış öncesi)", () => {
  test("ana sayfa CTA görünür ve telefona tıklayınca hikâye başlar", async ({ page }) => {
    await page.goto("/");

    const uploadLink = page.getByRole("link", { name: "Wrapped’ını yükle" });
    await expect(uploadLink).toBeVisible();
    await expect(uploadLink).toHaveAttribute("href", "/yukle");
    await expect(
      page.getByText("Spotify Wrapped, YouTube Music Recap ve Apple Music Replay ile çalışır."),
    ).toBeVisible();

    // Açılış öncesi katılım panelinde 0 dk / 0 yıl yerine bekleme metni görünmeli.
    // Hero telefonunun vitrin modu da aynı kartı gösterebildiği için panele odaklan.
    // Panel akış (Suspense) ile gelir: iskelet aynı metni taşır (`aria-hidden`, ekran okuyucu
    // okumaz) ve akış bitene kadar gerçek panel gizli kopyasıyla yan yana durur. Önce iskeletin
    // kalkmasını bekle, sonra gerçek paragrafa bak; yoksa metin iki öğeyle eşleşir.
    const pulse = page.getByTestId("campus-pulse");
    await expect(pulse.getByTestId("participation-skeleton")).toHaveCount(0);
    await expect(pulse.getByText("ESOGÜ’lü katıldı")).toBeVisible();
    await expect(
      pulse.getByText("Toplam dinleme süresi ve kampüs sıralaması açılışta açıklanacak."),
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
    // Görseller sunucuda Google Gemini ile okunur: açıklama yalnız bu sayfada.
    await expect(page.getByText(/cihazından çıkmaz|sunucuya\s+gönderilmez/)).toHaveCount(0);
    await expect(page.getByTestId("kvkk-screenshots")).toContainText("Ekran görüntüleri:");
    await expect(page.getByTestId("kvkk-screenshots")).not.toContainText("seçersen");
    const imageRead = page.getByTestId("kvkk-image-read");
    await expect(imageRead).toContainText("konum (EXIF)");
    await expect(imageRead).toContainText("Gemini API");
    await expect(imageRead).toContainText("diske veya veritabanına yazılmaz");
    // Elle giriş kapalı: görselsiz giriş vaadi yok; yalnız okunan listelerdeki boş alanlar tamamlanır.
    await expect(imageRead).not.toContainText("hiç görsel seçmeden");
    await expect(imageRead).not.toContainText("okunamayan alanları");
    await expect(imageRead).toContainText("yalnızca okunan listelerdeki boş alanları (eksik sıra, şarkı adı ya da sanatçısı) sen tamamlarsın");
    await expect(page.getByText(/elle girebilirsin/)).toHaveCount(0);
    await expect(page.getByTestId("kvkk-gemini")).toContainText("Google Gemini API (sunucudan, yurt dışı)");
    await expect(page.getByTestId("kvkk-gemini")).toContainText("yurt dışına aktarılmış olur");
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
    // Görsel okuma isteği istemci IP'si ister (Nginx'in yazdığı başlık taklit edilir).
    await page.setExtraHTTPHeaders({ "x-real-ip": "203.0.113.67" });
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
    // Gizlilik kutusu ve onay yok; açıklama yalnız /kvkk sayfasında.
    await expect(page.getByText(/cihazından çıkmaz|telefonundan çıkmaz/)).toHaveCount(0);
    // Yönerge: önerilen yol tek özet kartı, nasıl çekileceği numaralı adımlarla.
    const guide = page.getByTestId("wrapped-card-guide");
    await expect(guide.getByRole("heading", { name: "Sadece özet kartını eklemen yeterli" })).toBeVisible();
    await expect(
      guide.getByRole("list", { name: "Özet kartının ekran görüntüsü nasıl alınır" }).getByRole("listitem"),
    ).toHaveCount(4);
    await expect(guide.getByText("iPhone: yan tuş + sesi aç. Android: güç + sesi kıs.")).toBeVisible();
    await expect(guide.getByText("Özet kartı yok mu? Ayrı kartlar da olur")).toBeVisible();
    // YouTube Music / Apple Music kullananlar için kısa not.
    const otherServices = guide.getByTestId("other-services-note");
    await expect(otherServices).toContainText("YouTube Music Recap ya da Apple Music Replay özetini aç");
    await expect(otherServices).toContainText("Özette tür yoksa top tür boş kalır; yine de gönderebilirsin.");
    await expect(otherServices).toContainText("Sanatçılar ve dinleme dakikası zorunlu");
    await expect(guide.getByTestId("wrapped-required-fields")).toContainText("Spotify özet kartında dördü de vardır.");
    // Elle giriş kapalı: ilk ekranda ne düğme ne de metin elle girişe çağırır.
    await expectNoManualEntry(page);
    await readMockSummary(page);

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
    // Görsel okuma isteği istemci IP'si ister (Nginx'in yazdığı başlık taklit edilir).
    await page.setExtraHTTPHeaders({ "x-real-ip": "203.0.113.66" });
    await goToImageStep(page, "muhendislik-mimarlik", "yazilim-muhendisligi");
    await readMockSummary(page);
    await expectBotCheckVerified(page);

    // Okunan alanlar kilitli, yalnız okunamayan şarkı sanatçıları yazılabilir; "Elle giriş" yok.
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveAttribute("data-locked", "true");
    await expect(page.getByLabel("1. şarkının sanatçısı")).toBeEditable();
    await expect(page.getByRole("button", { name: /taşı$/ })).toHaveCount(0);
    await expect(page.getByTestId("ocr-locked-notice")).toBeVisible();
    await expect(page.getByText("Elle giriş", { exact: true })).toHaveCount(0);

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

    await goToPartialListRead(page, "muhendislik-mimarlik", "bilgisayar-muhendisligi");
    const artistCovers = page.getByTestId("review-artist-cover");
    const trackCovers = page.getByTestId("review-track-cover");

    // Ad yokken desenli kapak; ad yazılınca (debounce sonrası) gerçek kapak.
    await page.getByRole("button", { name: "+ Sanatçı ekle" }).click();
    await expect(artistCovers.nth(1)).toHaveAttribute("data-cover", "pattern");
    await page.getByLabel("2. sanatçı", { exact: true }).fill("E2E Kapak Bir");
    await page.getByRole("button", { name: "+ Sanatçı ekle" }).click();
    await page.getByLabel("3. sanatçı", { exact: true }).fill("E2E Kapak İki");
    await page.getByRole("button", { name: "+ Şarkı ekle" }).click();
    await page.getByLabel("2. şarkı adı").fill("E2E Kapak Şarkısı");
    await page.getByLabel("2. şarkının sanatçısı").fill("E2E Kapak Bir");

    for (const cover of [artistCovers.nth(1), artistCovers.nth(2), trackCovers.nth(1)]) {
      await expect(cover).toHaveAttribute("data-cover", "real");
      await expect(cover).toHaveAttribute("aria-hidden", "true");
      const image = cover.locator("img");
      await expect(image).toHaveAttribute("src", coverPath);
      await expect(image).toHaveAttribute("alt", "");
      expect(await image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    }
    const firstArtistSrc = await artistCovers.nth(1).locator("img").getAttribute("src");
    const secondArtistSrc = await artistCovers.nth(2).locator("img").getAttribute("src");
    expect(firstArtistSrc).not.toBe(secondArtistSrc);
    // Gövde yalnızca ad taşır; adres yok.
    for (const body of previewRequests) expect(body).not.toMatch(/https?:|scdn/);

    // 390 px: şarkı kapağı alanların solunda kalır, alanlar alt alta dizilir.
    const trackCoverBox = await trackCovers.nth(1).boundingBox();
    const titleBox = await page.getByLabel("2. şarkı adı").boundingBox();
    const artistBox = await page.getByLabel("2. şarkının sanatçısı").boundingBox();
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
    // "E2E Yeniden"in ilk isteği sunucu meşgul/hız sınırı gibi başarısız; ikinci denemede
    // bulunur. "E2E Hiç Yok" her seferinde `null` döner. Okunan (kilitli) sanatçının
    // isteği etkilenmez.
    await page.route("**/api/kapak-onizleme", async (route) => {
      const body = JSON.parse(route.request().postData() ?? "{}") as { artists?: string[] };
      calls.push({ at: Date.now(), artists: body.artists ?? [] });
      if (calls.filter(({ artists }) => artists.includes("E2E Yeniden")).length === 1 && body.artists?.includes("E2E Yeniden")) {
        await route.fulfill({ status: 503, json: { artists: [], tracks: [] } });
        return;
      }
      const response = await route.fetch();
      const json = (await response.json()) as { artists: (string | null)[]; tracks: (string | null)[] };
      const artists = (body.artists ?? []).map((name, index) => (name === "E2E Hiç Yok" ? null : json.artists[index] ?? null));
      await route.fulfill({ response, json: { ...json, artists } });
    });

    await goToPartialListRead(page, "muhendislik-mimarlik", "bilgisayar-muhendisligi");
    const artistCovers = page.getByTestId("review-artist-cover");
    await page.getByRole("button", { name: "+ Sanatçı ekle" }).click();
    await page.getByLabel("2. sanatçı", { exact: true }).fill("E2E Yeniden");
    await page.getByRole("button", { name: "+ Sanatçı ekle" }).click();
    await page.getByLabel("3. sanatçı", { exact: true }).fill("E2E Hiç Yok");

    await expect(artistCovers.nth(1)).toHaveAttribute("data-cover", "real", { timeout: 10_000 });
    await expect(artistCovers.nth(1).locator("img")).toHaveAttribute("src", /^\/kapak\/onizleme\//);
    // İlk deneme 503 aldı; yeniden deneme ~3 sn geri çekilmeyle gelir.
    const retried = calls.filter(({ artists }) => artists.includes("E2E Yeniden"));
    expect(retried).toHaveLength(2);
    expect(retried[1].at - retried[0].at).toBeGreaterThanOrEqual(2_500);

    // "E2E Hiç Yok": ilk deneme + bir yeniden deneme; sonra ad değişene kadar sorulmaz.
    await expect.poll(() => calls.filter(({ artists }) => artists.includes("E2E Hiç Yok")).length, { timeout: 10_000 }).toBe(2);
    await page.waitForTimeout(4_500);
    expect(calls.filter(({ artists }) => artists.includes("E2E Hiç Yok"))).toHaveLength(2);
    await expect(artistCovers.nth(2)).toHaveAttribute("data-cover", "pattern");

    // Ad değişince yeni ad yeniden sorulur.
    await page.getByLabel("3. sanatçı", { exact: true }).fill("E2E Artık Var");
    await expect(artistCovers.nth(2)).toHaveAttribute("data-cover", "real", { timeout: 10_000 });
    await context.close();
  });

  test("/yukle görsel okuma mutlu yolu, /sen/[token], tekrar gönderim ve kopya içerik reddi", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.61");
    const page = await context.newPage();
    const postBodies = recordPostBodies(page);

    // 1. Mutlu yol: Adım 1 → Adım 2 (görsel sunucuda okunur) → Adım 3 → Kişisel kart
    const happyTag = "E2E Mutlu Sanatçı";
    await page.goto("/yukle");
    await chooseFacultyAndDepartment(page, "muhendislik-mimarlik", "bilgisayar-muhendisligi");
    await page.getByRole("button", { name: "3. sınıf" }).click();
    await page.getByRole("button", { name: "Devam et" }).click();
    await expectNoManualEntry(page);
    await readMockSummary(page);
    // Kontrol ekranında fakülte değişirse bölüm sıfırlanır; gönderimden önce yeniden seçilir.
    const reviewDepartment = page.locator("#review-department");
    await expect(reviewDepartment).toHaveValue("bilgisayar-muhendisligi");
    await page.locator("#review-faculty").selectOption("fen");
    await expect(reviewDepartment).toHaveValue("");
    await page.locator("#review-faculty").selectOption("muhendislik-mimarlik");
    await reviewDepartment.selectOption("bilgisayar-muhendisligi");
    await expect(page.locator("#review-minutes")).toHaveAttribute("data-locked", "true");
    await fillUnreadTrackArtists(page, happyTag);
    await page.locator("#kvkk-consent").check();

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
    await expect(personalCard.getByText(MOCK_READ_ARTISTS[0]).first()).toBeVisible();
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
    await goToImageStep(page, "tip", "tip");
    await readMockSummary(page);
    await expect(page.getByText("Bu cihazdan zaten gönderim yaptın.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Kartını gör" })).toHaveAttribute(
      "href",
      cardPath,
    );
    await fillUnreadTrackArtists(page, "E2E Başka Grup");
    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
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
    // Aynı görsel aynı okumayı verir; şarkı sanatçıları da aynı yazılır.
    await goToImageStep(freshPage, "fen", "fizik");
    await readMockSummary(freshPage);
    await fillUnreadTrackArtists(freshPage, happyTag);
    await freshPage.locator("#kvkk-consent").check();
    await expectBotCheckVerified(freshPage);
    await freshPage.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    await expect(
      freshPage.getByRole("alert").getByText("Bu Wrapped daha önce gönderilmiş."),
    ).toBeVisible();
    await expect(freshPage.getByRole("heading", { name: "Wrapped’ın eklendi" })).toHaveCount(0);

    await freshContext.close();
  });

  test("/yukle sunucuda görsel okuma: gerçek yol + sahte okuyucu, okunan alanlar kilitli, eksik şarkı sanatçıları doldurulur, ağ gizliliği", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.71");
    const page = await context.newPage();

    const networkUrls: string[] = [];
    const readRequests: ReadRequestRecord[] = [];
    const otherBodies: Buffer[] = [];
    page.on("request", (request: Request) => {
      const url = request.url();
      if (url.startsWith("http://") || url.startsWith("https://")) networkUrls.push(url);
      if (request.method() !== "POST") return;
      if (new URL(url).pathname !== "/api/gorsel-oku") otherBodies.push(request.postDataBuffer() ?? Buffer.alloc(0));
    });
    // Blob gövdesi yalnız yakalanan istekte okunabilir; istek değiştirilmeden gerçek yola devam eder.
    await page.route("**/api/gorsel-oku", async (route) => {
      readRequests.push(readRequestRecord(route.request()));
      await route.continue();
    });
    const submitBodies = recordSubmitBodies(page);

    await page.goto("/yukle");
    const expectedOrigin = new URL(page.url()).origin;
    await chooseFacultyAndDepartment(page, "muhendislik-mimarlik", "makine-muhendisligi");
    await page.getByRole("button", { name: "Devam et" }).click();

    // Görseller sunucuda okunur: "cihazından çıkmaz" gibi bir söz ve onay kutusu yok.
    await expect(page.getByText(/cihazından çıkmaz|telefonundan çıkmaz|sunucuya\s+gönderilmez/)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Wrapped’ın" }).locator("..").getByRole("checkbox")).toHaveCount(0);

    // E2E sunucusu MOCK_EXTERNAL=1 ile çalışır: istek gerçek `/api/gorsel-oku` yolundan
    // geçer, Gemini yerine sabit sahte okuyucu yanıt verir (özet kartı, şarkı sanatçıları yok).
    await page.locator("#wrapped-images-input").setInputFiles(ocrFixture("tr-inapp-summary.png"));
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Görselden okundu", { exact: true })).toBeVisible();

    // Okunan her değer kilitli: düzenleme, silme ve sıralama kontrolü yok.
    const mockArtists = ["Mock Fener Kolektif", "Mock Kum Saati", "Mock Pusula Dörtlü", "Mock Lacivert Ses", "Mock Zeytin Bandosu"];
    const mockTracks = ["Mock Sabah Rüzgarı", "Mock Taş Merdiven", "Mock Kıyı Feneri", "Mock Ayva Çiçeği", "Mock Bulut Postası"];
    for (const [index, name] of mockArtists.entries()) {
      const artist = page.getByLabel(`${index + 1}. sanatçı`, { exact: true });
      await expect(artist).toHaveAttribute("data-locked", "true");
      await expect(artist).toHaveText(name);
      await expect(page.getByRole("button", { name: `${index + 1}. sanatçıyı sil` })).toHaveCount(0);
    }
    for (const [index, title] of mockTracks.entries()) {
      const field = page.getByLabel(`${index + 1}. şarkı adı`);
      await expect(field).toHaveAttribute("data-locked", "true");
      await expect(field).toHaveText(title);
      // Yalnız adı okunan (sanatçısı okunamayan) satır da silinemez.
      await expect(page.getByRole("button", { name: `${index + 1}. şarkıyı sil` })).toHaveCount(0);
    }
    await expect(page.locator("#review-minutes")).toHaveAttribute("data-locked", "true");
    await expect(page.locator("#review-minutes")).toHaveText(/^[\d.]+ dakika$/);
    await expect(page.locator("#review-genre")).toHaveText("Mock Indie Pop");
    await expect(page.getByRole("button", { name: /taşı$/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+ Sanatçı ekle" })).toHaveCount(0);
    // "Kesin değil" ayrımı yok: okunan alan ya kilitli ya da okunamadığı için boş.
    await expect(page.locator('input[data-confidence="low"]')).toHaveCount(0);
    await expect(page.getByTestId("low-confidence-badge")).toHaveCount(0);
    await expect(page.getByTestId("ocr-locked-notice")).toContainText("görselleri değiştir");

    // Okunmayan şarkı sanatçıları doldurulabilir ve "Sanatçı eksik" ile işaretli.
    await expect(page.getByTestId("missing-required-badge")).toHaveCount(5);
    // Hiçbir işaretli satır silinemediği için ne uyarı bandı ne de satır ipucu silme önerir.
    await expect(page.getByTestId("ocr-attention-banner")).toContainText("İşaretli boş alanları tamamla;");
    await expect(page.getByTestId("ocr-attention-banner")).not.toContainText("satırı sil");
    for (const [index, name] of mockArtists.entries()) {
      const trackArtist = page.getByLabel(`${index + 1}. şarkının sanatçısı`);
      await expect(trackArtist).toBeEditable();
      await expect(trackArtist).toHaveValue("");
      const hintId = await trackArtist.getAttribute("aria-describedby");
      expect(hintId).toBeTruthy();
      const hint = page.locator(`[id="${hintId}"]`);
      await expect(hint).toHaveText("Sanatçı okunamadı; Wrapped kartından bakıp doldur.");
      await expect(hint).not.toContainText("sil");
      await trackArtist.fill(name);
    }
    await expect(page.getByTestId("missing-required-badge")).toHaveCount(0);

    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();
    await expectSuccessFromTop(page);
    expect(await page.getByLabel("Kişisel kart bağlantısı").inputValue()).toMatch(/^\/sen\/[A-Za-z0-9_-]{32,}$/);

    // Gönderim: görselden okundu, yalnız 5 boş şarkı sanatçısı dolduruldu.
    expect(submitBodies).toHaveLength(1);
    expect(submitBodies[0]).toContain('"entryMethod":"ocr"');
    expect(submitBodies[0]).toContain('"ocrCorrections":5');
    expect(submitBodies[0]).toContain(`"topArtists":${JSON.stringify(mockArtists)}`);
    expect(submitBodies[0]).toContain('"topGenre":"Mock Indie Pop"');

    // Görsel yalnızca aynı origin okuma yoluna, küçültülmüş JPEG olarak ve EXIF'siz gider.
    expect(readRequests).toHaveLength(1);
    expect(new URL(readRequests[0].url).origin).toBe(expectedOrigin);
    expect(readRequests[0]).toMatchObject({ contentType: "image/jpeg", startsWithJpeg: true, hasExif: false, height: 1920 });
    expect(readRequests[0].size).toBeLessThanOrEqual(900 * 1024);
    // Diğer POST gövdeleri (Server Action'lar) görsel taşımaz.
    for (const body of otherBodies) {
      expect(body.length).toBeLessThan(20 * 1024);
      expect(body.includes(PNG_SIGNATURE)).toBe(false);
      expect(body.includes(JPEG_SIGNATURE)).toBe(false);
    }
    for (const url of networkUrls) {
      expect(new URL(url).origin).toBe(expectedOrigin);
    }

    await context.close();
  });

  test("/yukle okunamayan dakika yazılamaz, gönderim nedeniyle birlikte kapalı kalır", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.72");
    const page = await context.newPage();
    await routeImageReads(page, () => ({
      page: {
        topArtists: ["Kuzey Rüzgarı", "Mavi İstasyon"],
        topTracks: [{ title: "Gece Feneri", artist: null }],
        minutes: null,
      },
    }));
    const submitBodies = recordSubmitBodies(page);

    await selectWrappedImages(page, "fen", "fen-diger", ["tr-top-artists.png"]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });

    await expect(page.getByTestId("ocr-attention-banner")).toContainText("zorunlu alan eksik");
    await expect(page.getByTestId("ocr-attention-banner")).not.toContainText("kesin değil");
    const missingBadges = page.getByTestId("missing-required-badge");
    await expect(missingBadges.first()).toBeVisible();
    await expect(page.getByTestId("missing-required-badge").filter({ hasText: "Sanatçı eksik" })).toHaveCount(1);
    await expect(page.getByTestId("low-confidence-badge")).toHaveCount(0);

    // Okunan değerler kilitli; okunan listedeki boş şarkı sanatçısı yazılabilir.
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveAttribute("data-locked", "true");
    await expect(page.getByLabel("1. şarkı adı")).toHaveAttribute("data-locked", "true");
    await expect(page.getByLabel("1. şarkının sanatçısı")).toBeEditable();
    await expect(page.getByRole("button", { name: /taşı$/ })).toHaveCount(0);

    // Okunamayan dakika hiçbir koşulda yazılamaz: alan yok, yeniden okutma mesajı var.
    const minutes = page.locator("#review-minutes");
    await expect(minutes).toHaveAttribute("data-unread-section", "true");
    await expect(minutes).toHaveJSProperty("tagName", "OUTPUT");
    await expect(page.locator('input[name="minutes"]')).toHaveCount(0);
    await expect(page.getByTestId("minutes-unread")).toContainText("“Görselleri değiştir” ile ekleyip yeniden okut");

    // Gönderim istemcide kapalı kalır; nedeni düğmenin yanında yazar (sunucuya istek yok).
    await page.getByLabel("1. şarkının sanatçısı").fill("E2E Doldurulan");
    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    const submitButton = page.getByRole("button", { name: "Gönder ve kartımı oluştur" });
    // Düğme `aria-disabled`: klavye ve ekran okuyucu kullanıcısı odaklanıp nedeni duyar.
    await expect(submitButton).toHaveAttribute("aria-disabled", "true");
    await expect(submitButton).not.toHaveAttribute("disabled");
    const blocked = page.getByTestId("submit-blocked-notice");
    await expect(blocked).toContainText("Gönderemezsin");
    await expect(blocked).toContainText("Dakika okunamadı");
    await expect(submitButton).toHaveAttribute("aria-describedby", "review-submit-blocked");
    // Basmak ya da formda Enter göndermez; odak nedeni yazan uyarıya taşınır.
    await submitButton.focus();
    await expect(submitButton).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(blocked).toBeFocused();
    await page.getByLabel("1. şarkının sanatçısı").press("Enter");
    await expect(blocked).toBeFocused();
    expect(submitBodies).toHaveLength(0);

    // Yanlış okuma için yol: görselleri değiştirmek üzere 2. adıma dönülür, sayfa başa kayar.
    await page.getByRole("button", { name: "Görselleri değiştir" }).click();
    const step2Heading = page.getByRole("heading", { name: "Wrapped’ın" });
    await expect(step2Heading).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByTestId("ocr-thumb-0")).toBeVisible();

    await context.close();
  });

  test("/yukle okunmayan bölüm yazılamaz: sanatçı kartı eklenip yeniden okutulunca gönderim açılır, şarkısız ve türsüz gider", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.83");
    const page = await context.newPage();
    // Görseller JPEG yüksekliğinden tanınır: 839 → yalnız dakika kartı, 1920 → sanatçı kartı.
    await routeImageReads(page, (height) =>
      height === 839
        ? { page: { cardKinds: ["minutes"], minutes: 41_017 } }
        : { page: { cardKinds: ["top_artists"], topArtists: ["E2E Bölüm Bir", "E2E Bölüm İki"] } },
    );
    const submitBodies = recordSubmitBodies(page);

    await selectWrappedImages(page, "fen", "kimya", ["en-agreed-pixel-lines.png"]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#review-minutes")).toHaveText("41.017 dakika");

    // Sanatçı okunmadı: satır, ekleme düğmesi ve yazılabilir alan yok; yeniden okutma mesajı var.
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+ Sanatçı ekle" })).toHaveCount(0);
    await expect(page.getByTestId("artists-unread")).toContainText("Top 5 sanatçı kartının ekran görüntüsünü “Görselleri değiştir” ile ekleyip yeniden okut");
    // Şarkı ve tür okunmadı: yazılamaz, gönderimi engellemez.
    await expect(page.getByLabel("1. şarkı adı")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+ Şarkı ekle" })).toHaveCount(0);
    await expect(page.getByTestId("tracks-unread")).toContainText("şarkısız da gönderebilirsin");
    await expect(page.locator("#review-genre")).toHaveAttribute("data-unread-section", "true");
    await expect(page.locator("#review-genre")).toHaveJSProperty("tagName", "OUTPUT");
    await expect(page.locator('main input[type="text"]:not([id^="review-"])')).toHaveCount(0);

    // Gönderim kapalı ve nedeni yazılı; KVKK ve bot doğrulaması bunu açmaz.
    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    const submitButton = page.getByRole("button", { name: "Gönder ve kartımı oluştur" });
    await expect(submitButton).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("submit-blocked-notice")).toContainText("Sanatçılar okunamadı");
    expect(submitBodies).toHaveLength(0);

    // Yol: sanatçı kartını ekleyip yeniden okut → bölüm açılır, gönderim geçer.
    await page.getByRole("button", { name: "Görselleri değiştir" }).click();
    await page.locator("#wrapped-images-input").setInputFiles([ocrFixture("tr-top-artists.png")]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveText("E2E Bölüm Bir");
    await expect(page.getByRole("button", { name: "+ Sanatçı ekle" })).toBeVisible();
    await expect(page.getByTestId("artists-unread")).toHaveCount(0);
    await expect(page.getByTestId("submit-blocked-notice")).toHaveCount(0);
    await expect(page.getByTestId("tracks-unread")).toBeVisible();

    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    await submitButton.click();
    await expectSuccessFromTop(page);
    expect(submitBodies).toHaveLength(1);
    expect(submitBodies[0]).toContain('"topArtists":["E2E Bölüm Bir","E2E Bölüm İki"]');
    expect(submitBodies[0]).toContain('"topTracks":[]');
    expect(submitBodies[0]).toContain('"minutes":41017');
    expect(submitBodies[0]).toContain('"topGenre":null');

    await context.close();
  });

  test("/yukle okunamayan sıra rozetle işaretlenir, doldurulmadan gönderilemez ve sıralar kaymaz", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.74");
    const page = await context.newPage();
    // 2. sanatçı ve 2. şarkı okunamadı: sunucu bu sıraları boş yuva olarak döndürür.
    await routeImageReads(page, () => ({
      page: {
        topArtists: ["Kuzey Rüzgarı", "", "Gölge Atölyesi", "Mavi İstasyon"],
        topTracks: [
          { title: "Gece Feneri", artist: "Kuzey Rüzgarı" },
          { title: "", artist: null },
          { title: "Yağmur Şarkısı", artist: "Mavi İstasyon" },
        ],
        minutes: 34_820,
      },
    }));
    const submitBodies = recordSubmitBodies(page);

    await selectWrappedImages(page, "tip", "tip", ["tr-top-artists.png"]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });

    // Okunan sıralar yerinde ve kilitli, okunamayan 2. sıralar boş ve metin + ikon rozetiyle işaretli.
    const artist1 = page.getByLabel("1. sanatçı", { exact: true });
    const artist2 = page.getByLabel("2. sanatçı", { exact: true });
    await expect(artist1).toHaveAttribute("data-locked", "true");
    await expectFieldValue(artist1, "Kuzey Rüzgarı");
    await expect(artist2).toHaveValue("");
    await expectFieldValue(page.getByLabel("3. sanatçı", { exact: true }), "Gölge Atölyesi");
    await expect(page.getByLabel("2. şarkı adı")).toHaveValue("");
    await expectFieldValue(page.getByLabel("3. şarkı adı"), "Yağmur Şarkısı");
    await expect(page.locator("#review-minutes")).toHaveText("34.820 dakika");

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

  test("/yukle aynı şarkı iki sırada okunursa iki sıra da okunamadı sayılır; eksik son sıralar elle eklenir", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.75");
    const page = await context.newPage();
    // 2. ve 3. şarkı "(feat. …)" eki dışında aynı: `normalizeName` ikisini aynı şarkı sayar.
    // Hangisinin doğru olduğu bilinemez; ikisi de kilitlenmez, okunamadı olarak boş gelir.
    // 1. şarkı okunduğu için şarkı bölümü açıktır (okunmayan bölüm yazılamaz).
    await routeImageReads(page, () => ({
      page: {
        topArtists: ["North Wind", "Blue Station", "Shadow Works"],
        topTracks: [
          { title: "Sis", artist: "Shadow Works" },
          { title: "Gece (feat. Ada)", artist: "North Wind" },
          { title: "Gece", artist: "North Wind" },
        ],
        minutes: 27_182,
      },
    }));
    const submitBodies = recordSubmitBodies(page);

    await selectWrappedImages(page, "fen", "kimya", ["tr-top-artists.png"]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });

    // Okunan 1–3. sanatçı kilitli ve silinemez; eksik son sıralar sona elle eklenir.
    for (const rank of [1, 2, 3]) {
      await expect(page.getByLabel(`${rank}. sanatçı`, { exact: true })).toHaveAttribute("data-locked", "true");
      await expect(page.getByRole("button", { name: `${rank}. sanatçıyı sil` })).toHaveCount(0);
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

    // Çakışan iki şarkı sırası okunamadı: boş, rozetli ve düzenlenebilir.
    await expect(page.getByTestId("unread-slot-badge")).toHaveCount(2);
    // Sondaki okunamayan satırlar silinebilir: uyarı bandı silmeyi de önerir.
    await expect(page.getByTestId("ocr-attention-banner")).toContainText("ya da gereksiz satırı sil");
    await expect(page.getByLabel("1. şarkı adı")).toHaveAttribute("data-locked", "true");
    for (const rank of [2, 3]) {
      await expect(page.getByLabel(`${rank}. şarkı adı`)).toBeEditable();
      await expect(page.getByLabel(`${rank}. şarkı adı`)).toHaveValue("");
    }
    await page.getByLabel("2. şarkı adı").fill("Gece (feat. Ada)");
    await page.getByLabel("2. şarkının sanatçısı").fill("North Wind");
    await page.getByLabel("3. şarkı adı").fill("Gece Yarısı");
    await page.getByLabel("3. şarkının sanatçısı").fill("North Wind");

    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    await expectSuccessFromTop(page);
    expect(submitBodies).toHaveLength(1);
    const submitBody = submitBodies[0];
    expect(submitBody).toContain('"topArtists":["North Wind","Blue Station","Shadow Works","E2E Ek Dördüncü"]');
    expect(submitBody).toContain(
      '"topTracks":[{"title":"Sis","artist":"Shadow Works"},{"title":"Gece (feat. Ada)","artist":"North Wind"},{"title":"Gece Yarısı","artist":"North Wind"}]',
    );
    // Düzeltme: eklenen sanatçı (1) + doldurulan iki şarkı yuvası (2 × 2).
    expect(submitBody).toContain('"ocrCorrections":5');

    await context.close();
  });

  test("/yukle okunamayan ve Wrapped olmayan görseller listelenir, diğer görselin okuması kullanılır", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.79");
    const page = await context.newPage();
    // Görseller JPEG yüksekliğinden tanınır: 1920 → özet kartı, 839 → geçersiz, 430 → Wrapped değil.
    const requests = await routeImageReads(page, (height) => {
      if (height === 839) return { error: "invalid_image", status: 400 };
      if (height === 430) return { page: { isWrapped: false, cardKinds: [], year: null } };
      return { page: { topArtists: ["Kuzey Rüzgarı"], minutes: 12_345 } };
    });

    await selectWrappedImages(page, "fen", "kimya", [
      "tr-top-artists.png",
      "en-agreed-pixel-lines.png",
      "en-minutes-genre-spoof.png",
    ]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });

    expect(requests.map((request) => request.height).sort()).toEqual([1920, 430, 839].sort());
    await expect(page.getByText("Bazı görseller okunamadı")).toBeVisible();
    await expect(page.getByText("#2 (en-agreed-pixel-lines.png) — görsel okunamadı")).toBeVisible();
    await expect(page.getByText("#3 (en-minutes-genre-spoof.png) — Wrapped / Recap / Replay kartı algılanamadı")).toBeVisible();
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveText("Kuzey Rüzgarı");
    await expect(page.locator("#review-minutes")).toHaveText("12.345 dakika");

    await context.close();
  });

  test("/yukle okuma kullanılamıyorsa elle giriş sunmaz; geçici hatada önce kendiliğinden sonra düğmeyle tekrar denemeye yönlendirir", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.80");
    const page = await context.newPage();
    const replies: ReadReply[] = [
      { error: "read_unavailable", status: 503 },
      // `read_failed` bir kez kendiliğinden yeniden denenir; ikincisi panele düşer.
      { error: "read_failed", status: 502 },
      { error: "read_failed", status: 502 },
      // `read_busy` iki kez kendiliğinden yeniden denenir; üçüncüsü panele düşer.
      { error: "read_busy", status: 503, retryAfterSeconds: 1 },
      { error: "read_busy", status: 503, retryAfterSeconds: 1 },
      { error: "read_busy", status: 503, retryAfterSeconds: 1 },
      { page: { topArtists: ["Kuzey Rüzgarı"], minutes: 23_456 } },
    ];
    const requests = await routeImageReads(page, () => replies.shift() ?? { error: "read_failed", status: 502 });

    await selectWrappedImages(page, "fen", "kimya", ["tr-top-artists.png"]);

    // Kullanılamıyor (bütçe/kesinti): elle giriş yok; biraz sonra tekrar dene, farklı görsel
    // seç ya da ana sayfaya dön. Sunucu metni değil yerel metin gösterilir.
    const alert = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Farklı görsel seç" }) });
    await expect(alert).toContainText("Görsel okuma şu an kullanılamıyor. Biraz sonra tekrar dene.");
    await expect(alert).not.toContainText("sunucu metni");
    await expect(alert.getByRole("button", { name: "Tekrar dene" })).toBeVisible();
    await expect(alert.getByRole("link", { name: "Ana sayfaya dön" })).toHaveAttribute("href", "/");
    await expectNoManualEntry(page);
    expect(requests).toHaveLength(1);

    // Görseli yeniden okut: geçici hata bir kez kendiliğinden denenir, sonra "Tekrar dene" görünür.
    await page.getByRole("button", { name: "Görselleri oku" }).click();
    await expect(alert).toContainText("Görsel okunurken bir sorun oluştu.");
    await expect(alert.getByRole("link", { name: "Ana sayfaya dön" })).toHaveCount(0);
    await expectNoManualEntry(page);
    expect(requests).toHaveLength(3);

    // Sunucu meşgul: iki otomatik deneme (Retry-After kadar beklenir), sonra "Tekrar dene".
    await alert.getByRole("button", { name: "Tekrar dene" }).click();
    await expect(alert).toContainText("Şu an çok yoğun. Birkaç saniye sonra tekrar dene.", { timeout: 15_000 });
    expect(requests).toHaveLength(6);
    await alert.getByRole("button", { name: "Tekrar dene" }).click();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveText("Kuzey Rüzgarı");
    expect(requests).toHaveLength(7);

    // Elle giriş yedeği yok: 2. adıma dönünce yalnız görsel seçme ve okuma yolu var.
    await page.getByRole("button", { name: "Görselleri değiştir" }).click();
    await expect(page.getByRole("heading", { name: "Wrapped’ın" })).toBeVisible();
    await expectNoManualEntry(page);

    await context.close();
  });

  test("/yukle okunan görsel yeniden okunmaz: ikinci görsel eklenince yalnızca o gönderilir", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.81");
    const page = await context.newPage();
    // Görseller JPEG yüksekliğinden tanınır: 1920 → sanatçı kartı, 839 → dakika kartı.
    const requests = await routeImageReads(page, (height) =>
      height === 839
        ? { page: { cardKinds: ["minutes"], minutes: 54_321 } }
        : { page: { cardKinds: ["top_artists"], topArtists: ["Kuzey Rüzgarı", "Mavi İstasyon"] } },
    );

    await selectWrappedImages(page, "fen", "kimya", ["tr-top-artists.png"]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    expect(requests.map((request) => request.height)).toEqual([1920]);

    // 3. adımdan dön: görsel listesi korunur; ikinci görseli ekle → yalnızca o okunur.
    await page.getByRole("button", { name: "Görselleri değiştir" }).click();
    await page.locator("#wrapped-images-input").setInputFiles([ocrFixture("en-agreed-pixel-lines.png")]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    expect(requests.map((request) => request.height)).toEqual([1920, 839]);
    // Önbellekteki ilk görselin değerleri ikinci okumayla birleşir.
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveText("Kuzey Rüzgarı");
    await expect(page.locator("#review-minutes")).toHaveText("54.321 dakika");

    // Yeniden okut (3. adımdan dönüş): ikisi de önbellekte, yeni istek yok.
    await page.getByRole("button", { name: "Görselleri değiştir" }).click();
    await page.getByRole("button", { name: "Görselleri oku" }).click();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    expect(requests).toHaveLength(2);

    await context.close();
  });

  test("/yukle kart tanınıp hiçbir değer okunmazsa 2. adımda kalır; “Tekrar dene” görseli yeniden okutur", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.84");
    const page = await context.newPage();
    // İlk okuma: kart tanındı (bulanık görsel) ama hiçbir değer okunamadı. İkincisi okunur.
    const replies: ReadReply[] = [
      { page: { topArtists: ["", ""], topTracks: [{ title: "", artist: null }] } },
      { page: { topArtists: ["Kuzey Rüzgarı"], minutes: 23_456 } },
    ];
    const requests = await routeImageReads(page, () => replies.shift() ?? { error: "read_failed", status: 502 });

    await selectWrappedImages(page, "fen", "kimya", ["tr-top-artists.png"]);
    const alert = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Farklı görsel seç" }) });
    await expect(alert).toContainText("Seçilen görsellerde Wrapped / Recap / Replay kartı okunamadı.");
    await expect(page.getByRole("heading", { name: "Wrapped’ın" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toHaveCount(0);
    expect(requests).toHaveLength(1);

    // Boş okuma önbelleğe girmez: "Tekrar dene" aynı görseli sunucuya yeniden gönderir.
    await alert.getByRole("button", { name: "Tekrar dene" }).click();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    expect(requests.map((request) => request.height)).toEqual([1920, 1920]);
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveText("Kuzey Rüzgarı");

    await context.close();
  });

  test("/yukle okunan değerlerin hepsi çelişkiyle düşerse 2. adımda çelişkiyi söyler; yanlış görsel kaldırılınca yeni istek olmadan 3. adım açılır", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.85");
    const page = await context.newPage();
    // Görseller JPEG yüksekliğinden tanınır: 1920 → #1, 839 → #2. İkisi yalnız farklı dakika okur.
    const requests = await routeImageReads(page, (height) => ({
      page: { cardKinds: ["minutes"], minutes: height === 839 ? 12_346 : 12_345 },
    }));

    await selectWrappedImages(page, "fen", "kimya", ["tr-top-artists.png", "en-agreed-pixel-lines.png"]);
    const alert = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Farklı görsel seç" }) });
    await expect(alert).toContainText("Görseller birbirini tutmadığı için hiçbir bilgi alınamadı.");
    await expect(alert).toContainText("Görsellerde farklı dakika okundu: #1’de 12.345, #2’de 12.346.");
    await expect(alert).toContainText("yanlış görseli ✕ ile kaldırıp “Görselleri oku”ya bas");
    await expect(alert).not.toContainText("Wrapped / Recap / Replay kartı okunamadı");
    // Yeniden denemek aynı sayfaları birleştirirdi: düğme yok.
    await expect(alert.getByRole("button", { name: "Tekrar dene" })).toHaveCount(0);
    await expect(page.getByTestId("ocr-thumb-0")).toHaveAttribute("data-status", "done");
    await expect(page.getByTestId("ocr-thumb-1")).toHaveAttribute("data-status", "done");
    await expect(page.getByRole("heading", { name: "Wrapped’ın" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toHaveCount(0);
    expect(requests).toHaveLength(2);

    // Yanlış görseli kaldırıp yeniden okut: kalan sayfa önbellekte, Gemini'ye yeni istek gitmez.
    await page.getByRole("button", { name: "2. görseli kaldır" }).click();
    await page.getByRole("button", { name: "Görselleri oku" }).click();
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("#review-minutes")).toHaveText("12.345 dakika");
    expect(requests).toHaveLength(2);

    await context.close();
  });

  test("/yukle görseller farklı dakika okursa kontrol ekranı iki görseli de değeriyle sayar, gönderim kapalı kalır", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.86");
    const page = await context.newPage();
    // Görseller JPEG yüksekliğinden tanınır: 1920 → #1, 839 → #2. Sanatçılar uzlaşır, dakika çelişir.
    await routeImageReads(page, (height) => ({
      page: { topArtists: ["Kuzey Rüzgarı"], minutes: height === 839 ? 12_346 : 12_345 },
    }));
    const submitBodies = recordSubmitBodies(page);

    await selectWrappedImages(page, "fen", "kimya", ["tr-top-artists.png", "en-agreed-pixel-lines.png"]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });

    const conflict =
      "Görsellerde farklı dakika okundu: #1’de 12.345, #2’de 12.346. Yanlış olan görseli “Görselleri değiştir” ile çıkarıp yeniden okut.";
    await expect(page.getByTestId("minutes-unread")).toHaveText(conflict);
    await expect(page.getByTestId("minutes-unread")).not.toContainText("Dakika okunamadı");
    await expect(page.getByLabel("1. sanatçı", { exact: true })).toHaveText("Kuzey Rüzgarı");

    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    await expect(page.getByRole("button", { name: "Gönder ve kartımı oluştur" })).toHaveAttribute("aria-disabled", "true");
    // Uzun mesaj dakika alanında; düğmenin yanında yalnız kısa neden.
    await expect(page.getByTestId("submit-blocked-notice")).toContainText("Dakika görsellerde farklı okundu");
    await expect(page.getByTestId("submit-blocked-notice")).not.toContainText(conflict);
    expect(submitBodies).toHaveLength(0);

    await context.close();
  });

  test("/yukle site güncellendikten sonra eski sekmenin gönderimi yenileme ister", async ({ browser }) => {
    const context = await uploadContext(browser, "203.0.113.87");
    const page = await context.newPage();
    // Yayından sonra sunucu eski action kimliğini tanımaz: Next `409` + `x-nextjs-action-not-found: 1`
    // döndürür (`action-handler.js` → `handleUnrecognizedAction`). Yalnız gönderim action'ı taklit edilir.
    let staleSubmits = 0;
    await page.route("**/yukle", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.headers()["next-action"] || !(request.postData() ?? "").includes("botCheckPayload")) {
        await route.fallback();
        return;
      }
      staleSubmits += 1;
      await route.fulfill({
        status: 409,
        headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" },
        body: "Server Action unavailable.",
      });
    });

    const submitButton = await fillMinimalReadWrapped(page, "E2E Eski Sekme");
    await submitButton.click();

    const notice = page.getByTestId("stale-deploy-notice");
    await expect(notice).toHaveText(/Site güncellendi\. Devam etmek için sayfayı yenile\./);
    await expect(notice).toContainText("Yenileyince seçtiğin görselleri yeniden eklemen gerekecek.");
    // Başarısız gönderimden sonra odak yenileme düğmesine taşınır.
    await expect(notice.getByRole("button", { name: "Sayfayı yenile" })).toBeFocused();
    await expect(page.getByText("Gönderim sırasında bağlantı koptu")).toHaveCount(0);
    await expect(submitButton).toHaveAttribute("aria-disabled", "true");
    await expect(submitButton).toHaveAttribute("aria-describedby", "review-stale-deploy");
    await submitButton.focus();
    await page.keyboard.press("Enter");
    await expect(notice).toBeFocused();
    expect(staleSubmits).toBe(1);

    // "Sayfayı yenile" sayfayı yeniden yükler: akış baştan, yeni sürümle başlar.
    await notice.getByRole("button", { name: "Sayfayı yenile" }).click();
    await expect(page.getByRole("heading", { name: "Seni tanıyalım" })).toBeVisible();
    await expect(page.getByTestId("stale-deploy-notice")).toHaveCount(0);

    await context.close();
  });

  test("/yukle bot doğrulaması odağı yalnız \"Tekrar dene\"nin sonucunda taşır, sonraki yenilemede taşımaz", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.88");
    const page = await context.newPage();
    // Meydan okuma action'ı (gövdesi boş argüman listesi) sırayla: geçici hata, gerçek yanıt, eski sekme.
    let mode: "fail" | "pass" | "stale" = "fail";
    await page.route("**/yukle", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.headers()["next-action"] || request.postData() !== "[]" || mode === "pass") {
        await route.fallback();
        return;
      }
      await route.fulfill(
        mode === "fail"
          ? { status: 500, headers: { "content-type": "text/plain" }, body: "geçici hata" }
          : { status: 409, headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" }, body: "Server Action unavailable." },
      );
    });

    await goToPartialListRead(page, "fen", "kimya", { topArtists: ["Kuzey Rüzgarı"] });
    const botCheck = page.getByTestId("bot-check");
    const retry = botCheck.getByRole("button", { name: "Tekrar dene" });
    await expect(retry).toBeVisible();

    // "Tekrar dene" başarılı: tek kullanımlık odak isteği bu sonuçla biter.
    mode = "pass";
    await retry.click();
    await expectBotCheckVerified(page);

    // Öğrenci yazarken süre dolar ve yenileme eski sekmeye düşer: odak alanda kalır.
    mode = "stale";
    const name = page.getByRole("textbox", { name: "Adın", exact: true });
    await name.fill("Deniz");
    await expect(name).toBeFocused();
    await botCheck.locator("altcha-widget").evaluate((widget) => {
      widget.dispatchEvent(new CustomEvent("statechange", { detail: { state: "expired" } }));
    });
    await expect(botCheck.getByTestId("stale-deploy-notice")).toBeVisible();
    await expect(name).toBeFocused();

    // "Tekrar dene"nin kendisi eski sekmeye düşerse odak yenileme düğmesine gider.
    await page.reload();
    mode = "fail";
    await goToPartialListRead(page, "fen", "kimya", { topArtists: ["Kuzey Rüzgarı"] });
    await expect(retry).toBeVisible();
    mode = "stale";
    await retry.click();
    await expect(botCheck.getByRole("button", { name: "Sayfayı yenile" })).toBeFocused();

    await context.close();
  });

  test("/yukle yavaş bot doğrulaması süre sınırına takılmaz: yavaşlık notu çıkar, geç gelen yanıt widget'ı kurar", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.96");
    const page = await context.newPage();
    // İlk meydan okuma action'ı (gövdesi boş argüman listesi) eski 15 sn sınırından da geç
    // yanıtlanır. Next action'ları sırayla yürütür: arkasındakiler (dev'de çift efekt) de bekler.
    let delayed = false;
    await page.route("**/yukle", async (route) => {
      const request = route.request();
      if (!delayed && request.method() === "POST" && request.headers()["next-action"] && request.postData() === "[]") {
        delayed = true;
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 17_000));
      }
      await route.fallback();
    });

    await goToPartialListRead(page, "fen", "kimya", { topArtists: ["Kuzey Rüzgarı"] });
    const botCheck = page.getByTestId("bot-check");
    const slowNote = botCheck.getByTestId("bot-check-slow");
    await expect(slowNote).toContainText("Doğrulama yavaş yükleniyor; bağlantın yavaşsa biraz bekle.", { timeout: 14_000 });
    await expect(slowNote).toContainText("Yenileyince seçtiğin görselleri yeniden eklemen gerekecek.");
    await expect(slowNote.getByRole("button", { name: "Sayfayı yenile" })).toBeVisible();
    await expect(botCheck.getByRole("alert")).toHaveCount(0);
    const name = page.getByRole("textbox", { name: "Adın", exact: true });
    await name.fill("Deniz");

    await expectBotCheckVerified(page);
    // Paralel yüklenen Türkçe metinler kutuya uygulanır.
    await expect(botCheck.locator("altcha-widget")).toContainText("Doğrulandı");
    await expect(slowNote).toHaveCount(0);
    await expect(botCheck.getByTestId("stale-deploy-notice")).toHaveCount(0);
    await expect(name).toBeFocused();

    await context.close();
  });

  test("/yukle okuma sürerken “← Geri” yarım kalan görselleri \"Okunuyor…\"da bırakmaz", async ({ browser }) => {
    const context = await uploadContext(browser, "203.0.113.97");
    const page = await context.newPage();
    await routeImageReads(page, async () => {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 5_000));
      return { page: { topArtists: ["Kuzey Rüzgarı"] } };
    });

    await selectWrappedImages(page, "tip", "tip", ["tr-top-artists.png", "tr-top-songs.png", "tr-minutes-genre.png"]);

    const thumbs = page.getByRole("list", { name: "Seçilen ekran görüntüleri" }).getByRole("listitem");
    await expect(thumbs.filter({ hasText: "Okunuyor…" })).toHaveCount(3);
    await page.getByRole("button", { name: "← Geri" }).click();
    await page.getByRole("button", { name: "Devam et" }).click();

    await expect(thumbs).toHaveCount(3);
    await expect(thumbs.filter({ hasText: "Okunuyor…" })).toHaveCount(0);
    await expect(thumbs.filter({ hasText: "Bekliyor" })).toHaveCount(3);

    await context.close();
  });

  test("/yukle okunamayan yuvaya kilitli sanatçının adı yazılırsa hata düzenlenen satırda, kilitli satır açılmaz", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.82");
    const page = await context.newPage();
    await routeImageReads(page, () => ({
      page: { topArtists: ["", "Mavi İstasyon", "Gölge Atölyesi"], minutes: 19_283 },
    }));
    const submitBodies = recordSubmitBodies(page);

    await selectWrappedImages(page, "fen", "kimya", ["tr-top-artists.png"]);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toBeVisible({ timeout: 30_000 });

    const artist1 = page.getByLabel("1. sanatçı", { exact: true });
    const artist2 = page.getByLabel("2. sanatçı", { exact: true });
    await expect(artist1).toBeEditable();
    await expect(artist2).toHaveAttribute("data-locked", "true");
    await artist1.fill("mavi istasyon");

    await page.locator("#kvkk-consent").check();
    await expectBotCheckVerified(page);
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();

    // Hata düzenlenen (okunamayan) satırda; kilitli 2. satır kilitli ve hatasız kalır.
    await expect(artist1).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Bu sanatçı listede zaten var.")).toHaveCount(1);
    await expect(artist2).toHaveAttribute("data-locked", "true");
    await expect(artist2).toHaveText("Mavi İstasyon");
    await expect(artist2).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: "2. sanatçıyı sil" })).toHaveCount(0);
    expect(submitBodies).toHaveLength(0);

    // Düzenlenen satırı düzeltince gönderim geçer; kilitli değer aynen gider.
    await artist1.fill("E2E Kilit Dışı");
    await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();
    await expectSuccessFromTop(page);
    expect(submitBodies).toHaveLength(1);
    expect(submitBodies[0]).toContain('"topArtists":["E2E Kilit Dışı","Mavi İstasyon","Gölge Atölyesi"]');

    await context.close();
  });

  test("/yukle başarı kutlaması kartı bekletir; atlanınca kart hemen gelir ve odak başlıkta kalır", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.76");
    const page = await context.newPage();
    const submitButton = await fillMinimalReadWrapped(page, "E2E Kutlama Atla");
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
    const submitButton = await fillMinimalReadWrapped(page, "E2E Kutlama Süre");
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
    const submitButton = await fillMinimalReadWrapped(page, "E2E Kutlama Yok");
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

  test("/yukle okumayı durduran hatada yarım kalan görseller \"Okunuyor…\"da kalmaz", async ({ browser }) => {
    const context = await uploadContext(browser, "203.0.113.89");
    const page = await context.newPage();
    // İlk istek hemen okumayı durdurur; diğer ikisi uçuşta kalır.
    let reads = 0;
    await routeImageReads(page, async () => {
      reads += 1;
      if (reads === 1) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
        return { error: "read_unavailable", status: 503 };
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 5_000));
      return { page: { topArtists: ["Kuzey Rüzgarı"] } };
    });

    await selectWrappedImages(page, "tip", "tip", ["tr-top-artists.png", "tr-top-songs.png", "tr-minutes-genre.png"]);

    await expect(page.getByRole("alert").getByRole("button", { name: "Tekrar dene" })).toBeVisible();
    const thumbs = page.getByRole("list", { name: "Seçilen ekran görüntüleri" }).getByRole("listitem");
    await expect(thumbs.filter({ hasText: "Okunuyor…" })).toHaveCount(0);
    await expect(thumbs.filter({ hasText: "Bekliyor" })).toHaveCount(3);

    await context.close();
  });

  test("/yukle görsel okuma sırasında iptal çalışır ve HEIC dosyası Türkçe uyarıyla reddedilir", async ({
    browser,
  }) => {
    const context = await uploadContext(browser, "203.0.113.73");
    const page = await context.newPage();

    // Okuma yanıtını geciktirerek ilerleme ve iptal düğmesini kararlı biçimde yakala.
    await routeImageReads(page, async () => {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 5_000));
      return { page: { topArtists: ["Kuzey Rüzgarı"] } };
    });

    await selectWrappedImages(page, "tip", "tip", ["tr-top-artists.png", "tr-top-songs.png", "tr-minutes-genre.png"]);

    const progressPanel = page.getByTestId("ocr-progress-panel");
    await expect(progressPanel).toBeVisible();
    await expect(progressPanel).toContainText("Görseller okunuyor");
    const thumbs = page.getByRole("list", { name: "Seçilen ekran görüntüleri" }).getByRole("listitem");
    await expect(thumbs.filter({ hasText: "Okunuyor…" })).toHaveCount(3);
    await page.getByRole("button", { name: "İptal et" }).click();

    await expect(progressPanel).toBeHidden();
    // Yarım kalan okumalar "Okunuyor…"da kalmaz.
    await expect(thumbs.filter({ hasText: "Okunuyor…" })).toHaveCount(0);
    await expect(thumbs.filter({ hasText: "Bekliyor" })).toHaveCount(3);
    await expect(page.getByRole("heading", { name: "Wrapped’ın" })).toBeVisible();
    await expect(page.getByText("Görsel okuma iptal edildi.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Tekrar oku" })).toBeVisible();
    await expect(page.getByRole("status").getByRole("button", { name: "Farklı görsel seç" })).toBeVisible();
    await expectNoManualEntry(page);

    // Temizle ve HEIC dosya seç → Türkçe uyarı, yalnız farklı görsel seçme yolu (sunucuya istek yok).
    await page.getByRole("button", { name: "Temizle" }).click();
    await page.locator("#wrapped-images-input").setInputFiles({
      name: "wrapped-foto.heic",
      mimeType: "image/heic",
      buffer: Buffer.from("fake-heic-content"),
    });

    await expect(page.getByRole("alert").getByText(/HEIC\/HEIF biçimi desteklenmiyor/)).toBeVisible();
    await expect(page.getByRole("alert").getByRole("button", { name: "Farklı görsel seç" })).toBeVisible();
    await expect(page.getByRole("alert").getByRole("button", { name: "Tekrar dene" })).toHaveCount(0);
    await expectNoManualEntry(page);
    await expect(page.getByRole("heading", { name: "Kontrol et" })).toHaveCount(0);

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

  test("/panel/giris eski sekmede her giriş denemesinden sonra odak yenileme düğmesine gider", async ({ page }) => {
    await page.goto("/panel/giris");
    let staleLogins = 0;
    await page.route("**/panel/giris", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.headers()["next-action"]) {
        await route.fallback();
        return;
      }
      staleLogins += 1;
      // Yanıt gecikir: bekleyen durum (devre dışı düğme) ekrana yazılır ve odak düşer.
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 300));
      await route.fulfill({
        status: 409,
        headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" },
        body: "Server Action unavailable.",
      });
    });

    const reload = page.getByTestId("stale-deploy-notice").getByRole("button", { name: "Sayfayı yenile" });
    const submit = page.getByRole("button", { name: "Giriş yap" });
    for (const attempt of [1, 2, 3]) {
      await page.locator("#admin-password").fill(ADMIN_PASSWORD);
      await submit.click();
      await expect.poll(() => staleLogins).toBe(attempt);
      await expect(submit).toBeEnabled();
      await expect(reload).toBeFocused();
    }
  });

  test("/panel eski sekmede işaretleme yapılırsa tek yenileme uyarısı görünür kalır ve odağı alır", async ({
    page,
  }) => {
    await page.goto("/panel/giris");
    await page.locator("#admin-password").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page).toHaveURL(/\/panel$/);
    // İlk liste yüklemesi taklitten önce biter (yalnız yöneticinin işlemleri eski sekmeye düşer).
    await expect(page.locator('section[aria-labelledby="submissions-heading"] [aria-busy="false"]')).toBeVisible();

    // Yayından sonra sunucu eski action kimliğini tanımaz: Next `409` + `x-nextjs-action-not-found: 1`
    // döndürür. İşaretleme (`setFlagged`: submissionId + flagged) ve gönderim listesi
    // (`listSubmissions`: pageSize) action'ları taklit edilir.
    let staleFlags = 0;
    let staleLists = 0;
    await page.route("**/panel", async (route) => {
      const request = route.request();
      const body = request.postData() ?? "";
      const isFlag = body.includes('"submissionId"') && body.includes('"flagged"');
      const isList = body.includes('"pageSize"');
      if (request.method() !== "POST" || !request.headers()["next-action"] || !(isFlag || isList)) {
        await route.fallback();
        return;
      }
      if (isFlag) staleFlags += 1;
      else staleLists += 1;
      await route.fulfill({
        status: 409,
        headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" },
        body: "Server Action unavailable.",
      });
    });

    // "Son 50 gönderim" sayfanın altında; uyarı yine de görünür olmalı.
    const row = page.locator("tbody tr[data-submission-id]").filter({ hasText: "Normal" }).first();
    await row.scrollIntoViewIfNeeded();
    await row.getByRole("button", { name: "İşaretle" }).click();

    const notice = page.getByTestId("stale-deploy-notice");
    await expect(notice).toHaveCount(1);
    await expect(notice).toHaveText(/Site güncellendi\. Devam etmek için sayfayı yenile\./);
    await expect(notice).toBeInViewport();
    await expect(notice.getByRole("button", { name: "Sayfayı yenile" })).toBeFocused();
    await expect(row.getByText("Normal")).toBeVisible();
    expect(staleFlags).toBe(1);

    // Uyarı başlıkla birlikte yapışık: sayfanın en altında da görünür.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(notice).toBeInViewport();

    // Gönderim listesi de eski sekmeyi bildirir: ikinci uyarı çıkmaz, liste kısa not gösterir.
    await page.getByRole("search", { name: "Gönderim ara" }).getByRole("button", { name: "Ara" }).click();
    await expect(page.getByTestId("submissions-stale")).toBeVisible();
    await expect(page.getByTestId("stale-deploy-notice")).toHaveCount(1);
    await expect(notice.getByRole("button", { name: "Sayfayı yenile" })).toBeFocused();
    expect(staleLists).toBe(1);

    // "Sayfayı yenile" sayfayı yeniden yükler; uyarı kalkar.
    await page.unroute("**/panel");
    await notice.getByRole("button", { name: "Sayfayı yenile" }).click();
    await expect(page.getByText("Toplam gönderim")).toBeVisible();
    await expect(page.getByTestId("stale-deploy-notice")).toHaveCount(0);
  });

  test("/panel eski sekmede otomatik yenileme uyarı gösterir, odağı taşımaz ve istek göndermeyi bırakır", async ({
    page,
  }) => {
    // Ayrı IP: bu girişin hız sınırı kovası diğer panel testleriyle paylaşılmaz.
    await page.setExtraHTTPHeaders({ "x-real-ip": "203.0.113.90" });
    // 30 sn'lik otomatik yenileme sahte saatle ilerletilir.
    await page.clock.install();
    await page.goto("/panel/giris");
    await page.locator("#admin-password").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Giriş yap" }).click();
    await expect(page).toHaveURL(/\/panel$/);
    await expect(page.locator('section[aria-labelledby="submissions-heading"] [aria-busy="false"]')).toBeVisible();

    let staleCalls = 0;
    await page.route("**/panel", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.headers()["next-action"]) {
        await route.fallback();
        return;
      }
      staleCalls += 1;
      await route.fulfill({
        status: 409,
        headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" },
        body: "Server Action unavailable.",
      });
    });

    const searchBox = page.getByLabel("Ad, sanatçı, şarkı veya /sen/ linki");
    await searchBox.focus();
    await page.clock.runFor(30_000);

    const notice = page.getByTestId("stale-deploy-notice");
    await expect(notice).toHaveText(/Site güncellendi\. Devam etmek için sayfayı yenile\./);
    // Yönetici bir şey yapmadı: odak yazdığı alanda kalır.
    await expect(searchBox).toBeFocused();
    expect(staleCalls).toBe(1);

    // Sonraki dört yenileme zamanı geçer: hiçbir action isteği daha gitmez.
    await page.clock.runFor(120_000);
    // Tarayıcının (varsa) yeni isteği göndermesi için gerçek zamanda kısa bekleme.
    await page.waitForTimeout(1_000);
    expect(staleCalls).toBe(1);
    await expect(searchBox).toBeFocused();
  });

  test("/panel gönderimi /sen linkiyle bulur, onay diyaloğuyla kalıcı siler ve kart 404 olur", async ({
    browser,
    page,
    baseURL,
  }) => {
    // Bu teste özel gönderim: diğer testlerin kartlarına dokunmaz.
    const uploader = await uploadContext(browser, "203.0.113.71");
    const uploadPage = await uploader.newPage();
    await goToPartialListRead(uploadPage, "hukuk", "hukuk", {
      topArtists: ["E2E Silinecek Grup"],
      topTracks: [{ title: "E2E Silinecek Şarkı", artist: "E2E Silinecek Grup" }],
    });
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
    await expect(row).toContainText("Görselden okuma");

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
