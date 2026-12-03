import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/**
 * Nonce'suz CSP: `cacheComponents` / kısmi ön işleme statik kabuk ürettiği için
 * istek başına nonce kullanılamaz (Next CSP rehberi). Satır içi Next betikleri
 * için `'unsafe-inline'` gerekir; diğer tüm kaynaklar kısıtlıdır.
 *
 * Tarayıcı yalnızca kendi sunucumuzla konuşur: hiçbir direktifte üçüncü taraf
 * host yoktur. Ekran görüntüleri tarayıcıda küçültülüp aynı origin'deki
 * `/api/gorsel-oku` yoluna gönderilir; Gemini'ye tarayıcıdan değil sunucumuzdan
 * gidilir. Tarayıcıda OCR, WASM motoru veya `public/ocr/` varlığı yoktur.
 *
 * Bot doğrulaması kendi sunucumuzda çalışan ALTCHA'dır; widget betiği paketle aynı
 * origin'den gelir, proof-of-work `blob:` worker'larında çözülür, meydan okuma bir
 * Server Action ile alınır. Meydan okuma `PBKDF2/SHA-256`'dır ve tarayıcıda WebCrypto
 * (`crypto.subtle`) ile çözülür; WebAssembly derlenmez. Bu yüzden `script-src`
 * `'wasm-unsafe-eval'` içermez (bot doğrulamasını çözüp gönderen e2e testleri bunu
 * doğrular). Algoritma argon2id / scrypt gibi WASM kullanan bir türe çevrilirse
 * yeniden eklenmesi gerekir.
 *
 * Kapak görselleri Spotify'dan değil, aynı origin'deki `/kapak/<id>` (kontrol ekranı
 * önizlemesinde `/kapak/onizleme/<id>`) yolundan gelir (sunucu indirip saklar); `html-to-image` paylaşım görseli için onları da aynı
 * origin'den `fetch` eder. Bu yüzden `img-src` / `connect-src` Spotify alanı içermez.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "frame-src 'none'",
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
      // Ekran görüntüleri Server Action ile değil `/api/gorsel-oku` yoluyla gelir
      // (görsel başına en fazla 900 KB); action gövdeleri yalnızca form metnidir
      // (bir gönderim birkaç KB). Nginx `client_max_body_size 1m` ikisinin de üstündedir.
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
