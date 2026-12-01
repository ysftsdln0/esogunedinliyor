import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const TURNSTILE = "https://challenges.cloudflare.com";
/** Spotify kapak/sanatçı görselleri (katalog `image_url`). */
const SPOTIFY_IMAGES = "https://i.scdn.co https://*.scdn.co https://*.spotifycdn.com";

/**
 * Nonce'suz CSP: `cacheComponents` / kısmi ön işleme statik kabuk ürettiği için
 * istek başına nonce kullanılamaz (Next CSP rehberi). Satır içi Next betikleri
 * için `'unsafe-inline'` gerekir; diğer tüm kaynaklar kısıtlıdır.
 *
 * Tarayıcıda OCR: tesseract worker'ı `blob:` olarak başlar, çekirdek (WASM) ve dil
 * verisi `public/ocr/` altından aynı origin'den gelir; CDN'e izin yoktur.
 * `'wasm-unsafe-eval'` yalnızca WebAssembly derlemesine izin verir, `eval`'e değil.
 *
 * `connect-src`'deki Spotify görsel alanları OCR için değil, paylaşım görselidir:
 * `html-to-image` kapakları gömmek için `fetch` ile indirir.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ${TURNSTILE}${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${SPOTIFY_IMAGES}`,
  "font-src 'self' data:",
  `connect-src 'self' ${TURNSTILE} ${SPOTIFY_IMAGES}${isDev ? " ws:" : ""}`,
  `frame-src ${TURNSTILE}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  experimental: {
    serverActions: {
      // Ekran görüntüleri sunucuya gelmez; action gövdeleri yalnızca form metnidir
      // (bir gönderim birkaç KB). Nginx `client_max_body_size 1m` bunun üstündedir.
      bodySizeLimit: "100kb",
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
