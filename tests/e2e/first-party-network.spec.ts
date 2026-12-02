import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const WRAPPED = {
  artists: ["Ağ Testi Grup Bir", "Ağ Testi Grup İki"],
  track: { title: "Ağ Testi Şarkı", artist: "Ağ Testi Grup Bir" },
  minutes: "27182",
};

interface NetworkLog {
  /** Ağa çıkan her istek (http/https/ws/wss), sayfa ve worker'lar dahil. */
  urls: string[];
  failed: string[];
  cspViolations: string[];
}

/**
 * Tüm bağlamın ağ trafiğini kaydeder. `blob:` ve `data:` ağa çıkmaz, sayılmaz;
 * WebSocket'ler (geliştirme sunucusunun HMR'ı) da kaydedilir.
 */
function recordNetwork(context: BrowserContext, page: Page): NetworkLog {
  const log: NetworkLog = { urls: [], failed: [], cspViolations: [] };
  const isNetwork = (url: string) => /^(https?|wss?):/.test(url);
  context.on("request", (request) => {
    if (isNetwork(request.url())) log.urls.push(request.url());
  });
  context.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText ?? "";
    // Gezinme sırasında iptal edilen RSC/prefetch istekleri hata değildir.
    if (isNetwork(request.url()) && !failure.includes("ERR_ABORTED")) log.failed.push(`${request.url()} ${failure}`);
  });
  page.on("websocket", (socket) => log.urls.push(socket.url()));
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to (load|connect|frame|execute)/i.test(message.text())) {
      log.cspViolations.push(message.text());
    }
  });
  return log;
}

function thirdParty(log: NetworkLog, appOrigin: string): string[] {
  const app = new URL(appOrigin);
  return log.urls.filter((url) => new URL(url).host !== app.host);
}

test("the browser talks only to our own origin on /, /hikaye, a full /yukle submit and /sen, and the share image embeds same-origin covers", async ({
  browser,
}) => {
  const context = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": "203.0.113.91" } });
  const page = await context.newPage();
  const log = recordNetwork(context, page);

  await page.goto("/");
  const appOrigin = new URL(page.url()).origin;
  await expect(page.getByRole("link", { name: "Wrapped’ını yükle" })).toBeVisible();
  await page.waitForLoadState("networkidle");

  await page.goto("/hikaye");
  await expect(page.getByText("ESOGÜ’lü katıldı")).toBeVisible();
  await page.waitForLoadState("networkidle");

  // Tam gönderim: ALTCHA meydan okuması Server Action ile gelir, tarayıcıda çözülür.
  await page.goto("/yukle");
  await page.locator("#faculty-select").selectOption("fen");
  await page.getByRole("button", { name: "Devam et" }).click();
  await page.getByRole("button", { name: "Elle gireceğim" }).click();
  await page.getByLabel("1. sanatçı", { exact: true }).fill(WRAPPED.artists[0]);
  await page.getByRole("button", { name: "+ Sanatçı ekle" }).click();
  await page.getByLabel("2. sanatçı", { exact: true }).fill(WRAPPED.artists[1]);
  await page.getByRole("button", { name: "+ Şarkı ekle" }).click();
  await page.getByLabel("1. şarkı adı").fill(WRAPPED.track.title);
  await page.getByLabel("1. şarkının sanatçısı").fill(WRAPPED.track.artist);
  await page.locator("#review-minutes").fill(WRAPPED.minutes);
  await page.locator("#kvkk-consent").check();
  await expect(page.getByTestId("bot-check")).toHaveAttribute("data-state", "verified", { timeout: 15_000 });
  await expect(page.locator("altcha-widget")).toHaveCount(1);
  await page.getByRole("button", { name: "Gönder ve kartımı oluştur" }).click();
  await expect(page.getByRole("heading", { name: "Wrapped’ın eklendi" })).toBeVisible();

  // Kişisel kart: kapaklar sunucumuzdan (`/kapak/<id>`) gelir.
  await page.getByRole("link", { name: "Kart sayfana git" }).click();
  await expect(page).toHaveURL(/\/sen\/[A-Za-z0-9_-]{43}$/);
  const personalCard = page.getByRole("region", { name: "Kişisel ESOGÜ Wrapped kartın" });
  await expect(personalCard.getByText(WRAPPED.artists[0]).first()).toBeVisible();
  const coverImages = page.locator('img[src^="/kapak/"]');
  await expect(coverImages.first()).toBeVisible();
  const coverSrc = await coverImages.first().getAttribute("src");
  expect(coverSrc).toMatch(/^\/kapak\/[0-9a-f-]{36}$/);
  await expect.poll(() => coverImages.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  expect(await page.locator("img[src^='http']").count()).toBe(0);

  const coverResponse = await page.request.get(coverSrc ?? "");
  expect(coverResponse.status()).toBe(200);
  expect(coverResponse.headers()["content-type"]).toBe("image/png");
  expect(coverResponse.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  const etag = coverResponse.headers()["etag"];
  expect(etag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
  const revalidated = await page.request.get(coverSrc ?? "", { headers: { "If-None-Match": etag } });
  expect(revalidated.status()).toBe(304);
  expect((await page.request.get("/kapak/00000000-0000-4000-8000-000000000000")).status()).toBe(404);

  // Paylaşım görseli: html-to-image, kapakları PNG'ye gömmek için aynı origin'den `fetch` eder
  // (eskiden i.scdn.co'dan çekiyordu). Gömme adımını, yani bu fetch'lerin başarılı
  // döndüğünü doğrularız. Not: başsız Chromium'da PNG üretiminin son adımı bu
  // değişiklikten önce de (d0c8c7a) bitmiyor; indirme beklenmez.
  const shareCoverFetches: { path: string; status: number; type: string }[] = [];
  page.on("response", (response) => {
    const request = response.request();
    const path = new URL(response.url()).pathname;
    if (request.resourceType() === "fetch" && path.startsWith("/kapak/")) {
      shareCoverFetches.push({ path, status: response.status(), type: response.headers()["content-type"] ?? "" });
    }
  });
  const sharedCovers = page.locator('body > div[aria-hidden="true"] img[src^="/kapak/"]');
  await expect(sharedCovers.first()).toBeAttached();
  const sharedPaths = new Set(await sharedCovers.evaluateAll((images) => images.map((image) => image.getAttribute("src") ?? "")));
  expect(sharedPaths.size).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Story’de paylaş" }).first().click();
  await expect.poll(() => new Set(shareCoverFetches.map(({ path }) => path)).size, { timeout: 20_000 })
    .toBe(sharedPaths.size);
  expect(shareCoverFetches.every(({ status, type }) => status === 200 && type === "image/png")).toBe(true);
  expect([...new Set(shareCoverFetches.map(({ path }) => path))].sort()).toEqual([...sharedPaths].sort());
  await page.waitForLoadState("networkidle");

  expect(log.urls.length).toBeGreaterThan(0);
  expect(thirdParty(log, appOrigin)).toEqual([]);
  expect(log.urls.some((url) => /scdn|spotify|cloudflare|challenges/.test(url))).toBe(false);
  expect(log.failed).toEqual([]);
  expect(log.cspViolations).toEqual([]);

  await context.close();
});
