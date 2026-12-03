import { SITE } from "../../src/config/site";
import { expect, test } from "./fixtures";
import { PERSONAL_CARD_PATH, PERSONAL_TOKEN } from "./reveal-fixture";

const MAX_IMAGE_BYTES = 300 * 1024;

/** `<head>` içindeki `property`/`name` → `content` eşlemesi (ilk değer). */
function metaTags(html: string): Map<string, string> {
  const head = html.slice(0, html.indexOf("</head>"));
  const tags = new Map<string, string>();
  for (const [tag] of head.matchAll(/<meta\b[^>]*>/g)) {
    const key = tag.match(/\b(?:property|name)="([^"]+)"/)?.[1];
    const content = tag.match(/\bcontent="([^"]*)"/)?.[1];
    if (key && content !== undefined && !tags.has(key)) tags.set(key, content.replaceAll("&amp;", "&"));
  }
  return tags;
}

test("the home page head carries a complete link preview with a fetchable image", async ({ request }) => {
  const response = await request.get("/");
  expect(response.status()).toBe(200);
  const meta = metaTags(await response.text());

  expect(meta.get("og:type")).toBe("website");
  expect(meta.get("og:locale")).toBe("tr_TR");
  expect(meta.get("og:site_name")).toBe(SITE.name);
  expect(meta.get("og:title")).toBeTruthy();
  expect(meta.get("og:description")).toBe(SITE.shareDescription);
  expect(meta.get("og:url")).toBe(SITE.url);

  const image = meta.get("og:image") ?? "";
  // Mesajlaşma uygulamaları yalnızca mutlak URL'yi çözer.
  expect(image).toMatch(/^https?:\/\//);
  expect(new URL(image).pathname).toBe("/opengraph-image.jpg");
  expect(meta.get("og:image:type")).toBe("image/jpeg");
  expect(meta.get("og:image:width")).toBe("1200");
  expect(meta.get("og:image:height")).toBe("630");
  expect(meta.get("og:image:alt")).toBeTruthy();

  expect(meta.get("twitter:card")).toBe("summary_large_image");
  expect(meta.get("twitter:image")).toBe(image);

  // Görsel bu sunucudan aynı yol ve sorguyla gelir; üretimde host metadataBase'tir.
  const imageUrl = new URL(image);
  const imageResponse = await request.get(`${imageUrl.pathname}${imageUrl.search}`);
  expect(imageResponse.status()).toBe(200);
  expect(imageResponse.headers()["content-type"]).toBe("image/jpeg");
  const bytes = await imageResponse.body();
  expect(bytes.byteLength).toBeGreaterThan(0);
  expect(bytes.byteLength).toBeLessThan(MAX_IMAGE_BYTES);
});

for (const path of [PERSONAL_CARD_PATH, "/panel/giris"]) {
  test(`${path} shares only the generic preview and never its own URL`, async ({ request }) => {
    const home = metaTags(await (await request.get("/")).text());
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    const meta = metaTags(await response.text());

    expect(meta.get("og:url")).toBe(SITE.url);
    expect(meta.get("og:image")).toBe(home.get("og:image"));
    expect(meta.get("twitter:image")).toBe(home.get("twitter:image"));
    for (const [key, value] of meta) {
      if (key.startsWith("og:") || key.startsWith("twitter:")) {
        expect(value, key).not.toContain(PERSONAL_TOKEN);
        expect(value, key).not.toContain("/sen/");
        expect(value, key).not.toContain("/panel");
      }
    }
  });
}
