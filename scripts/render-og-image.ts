/**
 * Bağlantı önizleme görselini (Open Graph, 1200×630) üretir:
 *   npm run og:image
 *
 * Görsel ana sayfa hero'sunun kendisidir: aynı gece zemini, gren, holografik kemer
 * (gerçek `Iridescence` bileşeni sunucuda HTML'e çevrilir), aynı Archivo başlık fontu,
 * Figtree gövde fontu ve sitedeki metinler. Palet ve gren dokusu `globals.css`'ten
 * okunur; site tasarımı değişince komutu yeniden çalıştırmak yeterlidir.
 *
 * WhatsApp önizlemeyi sohbet içinde ~300 px genişlikte gösterir ve küçük kartta
 * ortadan kare kırpar. Bu yüzden marka ile başlık ortadaki 630×630 alanda tutulur;
 * betik bu alanın dışına taşan bir öğe görürse ya da dosya 300 KB'ı aşarsa hata verir.
 *
 * Tarayıcı yerel Playwright'tır; sayfa hiçbir ağ isteği yapamaz (tüm istekler
 * kesilir), fontlar data: URL olarak gömülür. Figtree dosyaları (OFL-1.1) next/font'un
 * Google Fonts'tan indirdiği latin ve latin-ext alt kümeleridir (`scripts/og-image/`).
 */
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Iridescence } from "@/components/wrapped/Iridescence";
import { SITE } from "@/config/site";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUTPUT = path.join(ROOT, "src/app/opengraph-image.jpg");
const ALT_OUTPUT = path.join(ROOT, "src/app/opengraph-image.alt.txt");

const WIDTH = 1200;
const HEIGHT = 630;
/** WhatsApp ağır görselleri önizlemeden düşürür. */
const MAX_BYTES = 300 * 1024;
const JPEG_QUALITIES = [88, 84, 80, 76, 72] as const;

/** Hero ile aynı başlık; ana sayfadaki `<h1>` iki satırı. */
const HEADLINE = ["ESOGÜ", "ne dinliyor?"] as const;
const CTA_LABEL = "Hikâyeyi gör";

const ALT_TEXT = `${SITE.name} ${SITE.year}: koyu, grenli zemin üzerinde holografik bir dalga ve somon renkli büyük harflerle “ESOGÜ ne dinliyor?” başlığı. Üstte ${SITE.handle} ${SITE.byline} imzası, altta “${CTA_LABEL}” düğmesi.`;

const PALETTE_KEYS = ["night", "night-deep", "salmon", "cream"] as const;
type Palette = Record<(typeof PALETTE_KEYS)[number], string>;

async function readDesignTokens(): Promise<{ palette: Palette; grainImage: string; grainOpacity: string }> {
  const css = await readFile(path.join(ROOT, "src/app/globals.css"), "utf8");

  const entries = PALETTE_KEYS.map((key) => {
    const match = css.match(new RegExp(`--color-${key}:\\s*(#[0-9a-fA-F]{3,8})\\s*;`));
    if (!match) throw new Error(`globals.css içinde --color-${key} bulunamadı.`);
    return [key, match[1]] as const;
  });

  const grainBlock = css.match(/@utility grain\s*\{[\s\S]*?\n\}/)?.[0];
  const grainImage = grainBlock?.match(/background-image:\s*(url\("[^"]+"\))/)?.[1];
  const grainOpacity = grainBlock?.match(/opacity:\s*var\(--grain-opacity,\s*([\d.]+)\)/)?.[1];
  if (!grainImage || !grainOpacity) throw new Error("globals.css içinde grain dokusu bulunamadı.");

  return { palette: Object.fromEntries(entries) as Palette, grainImage, grainOpacity };
}

async function fontDataUrl(relativePath: string): Promise<string> {
  const bytes = await readFile(path.join(ROOT, relativePath));
  return `data:font/woff2;base64,${bytes.toString("base64")}`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

async function composeHtml(): Promise<string> {
  const { palette, grainImage, grainOpacity } = await readDesignTokens();
  const [archivoExpanded, figtreeLatin, figtreeLatinExt] = await Promise.all([
    fontDataUrl("src/app/fonts/archivo-expanded-800.woff2"),
    fontDataUrl("scripts/og-image/figtree-latin.woff2"),
    fontDataUrl("scripts/og-image/figtree-latin-ext.woff2"),
  ]);

  // Hero'daki kemerin aynısı; sahnede biraz daha ortalanıp başlığın arkasına uzanır.
  const arc = renderToStaticMarkup(createElement(Iridescence, { variant: "arc", className: "iri" }));
  const lowArc = renderToStaticMarkup(createElement(Iridescence, { variant: "arc", className: "iri-low" }));
  const domain = new URL(SITE.url).host;

  return `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<style>
@font-face { font-family: "Archivo Expanded"; font-weight: 800; src: url(${archivoExpanded}) format("woff2"); }
@font-face {
  font-family: "Figtree"; font-weight: 300 900; src: url(${figtreeLatin}) format("woff2");
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: "Figtree"; font-weight: 300 900; src: url(${figtreeLatinExt}) format("woff2");
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: ${palette.night}; }
body {
  font-family: "Figtree", sans-serif;
  color: ${palette.salmon};
  -webkit-font-smoothing: antialiased;
}
.stage { position: relative; isolation: isolate; width: 100%; height: 100%; overflow: hidden; background: ${palette.night}; }
.stage::before {
  content: ""; position: absolute; inset: 0; z-index: 3; pointer-events: none;
  opacity: ${grainOpacity}; background-image: ${grainImage}; background-size: 160px 160px;
}
/* Iridescence bileşeninin Tailwind sınıfları. */
.pointer-events-none { pointer-events: none; }
.select-none { user-select: none; }
.block { display: block; }
.size-full { width: 100%; height: 100%; }
.iri { position: absolute; z-index: 0; left: -14%; top: -40%; width: 128%; height: 96%; }
/* Alt köşeden giren ikinci, sönük kemer: yalnızca dengeyi kurar, metnin altına girmez. */
.iri-low { position: absolute; z-index: 0; right: -24%; bottom: -50%; width: 92%; height: 84%; transform: rotate(180deg); opacity: 0.5; }
.top-fade { position: absolute; inset: 0 0 auto; z-index: 1; height: 112px; background: linear-gradient(to bottom, ${palette.night}99, transparent); }
.bottom-fade { position: absolute; inset: auto 0 0; z-index: 1; height: 180px; background: linear-gradient(to top, ${palette.night}, transparent); }

.content { position: absolute; inset: 0; z-index: 2; display: flex; flex-direction: column; align-items: center; }
.corner { position: absolute; top: 40px; font-family: "Archivo Expanded"; font-weight: 800; letter-spacing: -0.025em; font-size: 20px; color: ${palette.cream}; }
.corner.right { right: 48px; }

.wordmark { margin-top: 128px; display: inline-flex; align-items: baseline; gap: 0.4em; font-size: 30px; color: ${palette.cream}; }
.wordmark .handle { font-family: "Archivo Expanded"; font-weight: 800; letter-spacing: -0.025em; }
.wordmark .byline { font-size: 0.9em; font-weight: 600; opacity: 0.7; }

h1 {
  margin-top: 30px; text-align: center;
  font-family: "Archivo Expanded"; font-weight: 800; letter-spacing: -0.025em;
  font-size: 86px; line-height: 0.98;
  text-shadow: 0 2px 24px ${palette["night-deep"]}66;
}
h1 span { display: block; }

.cta {
  margin-top: 42px; display: inline-flex; align-items: center; gap: 10px; height: 60px; padding: 0 34px;
  border-radius: 999px; background: ${palette.salmon}; color: ${palette.night};
  font-size: 23px; font-weight: 600;
}
.cta svg { width: 17px; height: 17px; }

footer {
  position: absolute; left: 48px; right: 48px; bottom: 34px;
  display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 16px;
  font-size: 17px; color: ${palette.salmon}bf;
}
footer .domain { font-weight: 600; color: ${palette.cream}; }
footer :last-child { justify-self: end; }
</style>
</head>
<body>
<div class="stage">
  ${arc}
  ${lowArc}
  <div class="top-fade"></div>
  <div class="bottom-fade"></div>
  <div class="content">
    <span class="corner right">Wrapped ${SITE.year}</span>
    <p class="wordmark" data-safe><span class="handle">${escapeHtml(SITE.handle)}</span><span class="byline">${escapeHtml(SITE.byline)}</span></p>
    <h1 data-safe>${HEADLINE.map((line) => `<span>${escapeHtml(line)}</span>`).join("")}</h1>
    <span class="cta" data-safe><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.5v11L13 8z"/></svg>${escapeHtml(CTA_LABEL)}</span>
    <footer>
      <span>Eskişehir Osmangazi Üniversitesi · ${SITE.year}</span>
      <span class="domain">${escapeHtml(domain)}</span>
      <span>${escapeHtml(SITE.disclaimer)}</span>
    </footer>
  </div>
</div>
</body>
</html>`;
}

type Box = { label: string; x: number; y: number; width: number; height: number };

async function main(): Promise<void> {
  const html = await composeHtml();
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    // Görsel tamamen yerel: herhangi bir ağ isteği üretimi durdurur.
    const blocked: string[] = [];
    await page.route("**/*", (route) => {
      blocked.push(route.request().url());
      return route.abort();
    });
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);

    const fontsOk = await page.evaluate(() =>
      [`800 86px "Archivo Expanded"`, `600 23px "Figtree"`].every((font) => document.fonts.check(font, "ESOGÜ ğış")),
    );
    const loadedFaces = await page.evaluate(() =>
      [...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family.replace(/"/g, "")),
    );
    if (!fontsOk || !loadedFaces.includes("Archivo Expanded") || !loadedFaces.includes("Figtree")) {
      throw new Error(`Fontlar yüklenemedi: ${loadedFaces.join(", ") || "yok"}`);
    }
    if (blocked.length > 0) throw new Error(`Beklenmeyen ağ isteği: ${blocked.join(", ")}`);

    const boxes: Box[] = await page.$$eval("[data-safe]", (elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { label: element.tagName.toLowerCase(), x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }),
    );
    const safeLeft = (WIDTH - HEIGHT) / 2;
    const safeRight = safeLeft + HEIGHT;
    for (const box of boxes) {
      if (box.x < safeLeft || box.x + box.width > safeRight || box.y < 0 || box.y + box.height > HEIGHT) {
        throw new Error(`"${box.label}" ortadaki ${HEIGHT}×${HEIGHT} güvenli alanın dışına taşıyor: ${JSON.stringify(box)}`);
      }
    }

    let written = 0;
    for (const quality of JPEG_QUALITIES) {
      const image = await page.screenshot({ type: "jpeg", quality, clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
      if (image.byteLength <= MAX_BYTES) {
        await writeFile(OUTPUT, image);
        written = quality;
        break;
      }
    }
    if (!written) throw new Error(`En düşük kalitede bile görsel ${MAX_BYTES} baytı aşıyor.`);

    // Next dosyayı olduğu gibi `og:image:alt` içine koyar; sonda satır sonu bırakılmaz.
    await writeFile(ALT_OUTPUT, ALT_TEXT);
    const { size } = await stat(OUTPUT);
    console.log(`${path.relative(ROOT, OUTPUT)}: ${WIDTH}x${HEIGHT}, JPEG q${written}, ${(size / 1024).toFixed(1)} KB`);
    for (const box of boxes) {
      console.log(`  ${box.label}: x ${Math.round(box.x)}–${Math.round(box.x + box.width)} (güvenli alan ${safeLeft}–${safeRight})`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
