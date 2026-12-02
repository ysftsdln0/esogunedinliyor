import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_OCR_DIR = join(ROOT, "public", "ocr");
const PUBLIC_CORE_DIR = join(PUBLIC_OCR_DIR, "core");
const PUBLIC_LANG_DIR = join(PUBLIC_OCR_DIR, "lang");

const ESLINT_DISABLE_BANNER = "/* eslint-disable */\n";

/**
 * Worker ve LSTM WASM çekirdek dosyaları node_modules'tan kopyalanır; böylece
 * `tesseract.js` sürümüyle birebir eşleşir ve git deposunda şişkinlik yaratmaz.
 */
const RUNTIME_ASSETS = [
  {
    src: join(ROOT, "node_modules", "tesseract.js", "dist", "worker.min.js"),
    dest: join(PUBLIC_OCR_DIR, "worker.min.js"),
  },
  {
    src: join(ROOT, "node_modules", "tesseract.js-core", "tesseract-core-lstm.wasm.js"),
    dest: join(PUBLIC_CORE_DIR, "tesseract-core-lstm.wasm.js"),
  },
  {
    src: join(ROOT, "node_modules", "tesseract.js-core", "tesseract-core-simd-lstm.wasm.js"),
    dest: join(PUBLIC_CORE_DIR, "tesseract-core-simd-lstm.wasm.js"),
  },
  {
    src: join(ROOT, "node_modules", "tesseract.js-core", "tesseract-core-relaxedsimd-lstm.wasm.js"),
    dest: join(PUBLIC_CORE_DIR, "tesseract-core-relaxedsimd-lstm.wasm.js"),
  },
];

/**
 * tessdata_fast 4.1.0 (Apache-2.0) gzip'lenmiş dil modelleri.
 * Çevrimdışı Docker/CI derlemelerinin ağa bağımlı olmaması için repoda tutulur
 * ve burada bütünlük doğrulamasından geçer.
 */
const EXPECTED_LANG_FILES = [
  {
    name: "tur.traineddata.gz",
    sha256: "b0fcddd2ccd681db7a3a138cfc92c088054c7018a9e9878685bfee40c165a7a2",
  },
  {
    name: "eng.traineddata.gz",
    sha256: "f1c22599ed6fd3eb821d87fdb43e09f98b61179a4abe38c43cfca2cdcb9f5ec2",
  },
];

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function copyWithBanner(src, dest) {
  if (!existsSync(src)) {
    throw new Error(`OCR kaynağı bulunamadı: ${src}. Önce \`npm install\` çalıştırın.`);
  }
  mkdirSync(dirname(dest), { recursive: true });
  const content = Buffer.concat([Buffer.from(ESLINT_DISABLE_BANNER, "utf8"), readFileSync(src)]);
  if (existsSync(dest)) {
    const existing = readFileSync(dest);
    if (existing.equals(content)) {
      return false;
    }
  }
  writeFileSync(dest, content);
  return true;
}

function verifyLangFiles() {
  for (const { name, sha256 } of EXPECTED_LANG_FILES) {
    const filePath = join(PUBLIC_LANG_DIR, name);
    if (!existsSync(filePath)) {
      throw new Error(`OCR dil verisi eksik: ${filePath}`);
    }
    const actual = sha256File(filePath);
    if (actual !== sha256) {
      throw new Error(
        `OCR dil verisi SHA-256 uyuşmuyor (${name}): beklenen ${sha256}, bulunan ${actual}`,
      );
    }
  }
}

function main() {
  const tessPkg = JSON.parse(
    readFileSync(join(ROOT, "node_modules", "tesseract.js", "package.json"), "utf8"),
  );
  const corePkg = JSON.parse(
    readFileSync(join(ROOT, "node_modules", "tesseract.js-core", "package.json"), "utf8"),
  );

  let copiedCount = 0;
  for (const asset of RUNTIME_ASSETS) {
    if (copyWithBanner(asset.src, asset.dest)) {
      copiedCount += 1;
    }
  }

  verifyLangFiles();

  console.log(
    `[ocr-assets] tesseract.js@${tessPkg.version} + core@${corePkg.version}: ${copiedCount} dosya güncellendi, ${EXPECTED_LANG_FILES.length} dil modeli doğrulandı.`,
  );
}

main();
