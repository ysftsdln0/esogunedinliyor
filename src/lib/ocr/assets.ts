/**
 * Aynı kökenli (same-origin) OCR varlık yolları.
 * Çalışma anında hiçbir CDN veya dış kaynağa istek yapılmaz.
 */
export const OCR_ASSET_PATHS = {
  workerPath: "/ocr/worker.min.js",
  corePath: "/ocr/core",
  langPath: "/ocr/lang",
  paddlePath: "/ocr/paddle",
} as const;

export const OCR_LANGS = "tur+eng" as const;

export const OCR_LIMITS = {
  maxListItems: 5,
  maxNameLength: 120,
  maxGenreLength: 60,
  maxMinutes: 525_600,
  maxImageWidth: 1600,
} as const;
