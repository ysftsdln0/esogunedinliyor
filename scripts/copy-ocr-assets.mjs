import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_OCR_DIR = join(ROOT, "public", "ocr");
const PUBLIC_CORE_DIR = join(PUBLIC_OCR_DIR, "core");
const PUBLIC_LANG_DIR = join(PUBLIC_OCR_DIR, "lang");
const PUBLIC_PADDLE_DIR = join(PUBLIC_OCR_DIR, "paddle");
const ORT_DIST_DIR = join(ROOT, "node_modules", "onnxruntime-web", "dist");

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

/**
 * onnxruntime-web (MIT) wasm çalışma zamanı: yalnız tek iş parçacıklı wasm yolu için gereken üç
 * dosya kopyalanır. Paket sürümü package.json'da tam sabitlenmiştir; kaynak dosyalar ayrıca
 * SHA-256 ile doğrulanır (sürüm değişirse burası da bilinçli olarak güncellenmelidir).
 */
const ORT_VERSION = "1.31.1";
const ORT_ASSETS = [
  {
    name: "ort.wasm.min.mjs",
    sha256: "c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234",
    banner: true,
  },
  {
    name: "ort-wasm-simd-threaded.mjs",
    sha256: "30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3",
    banner: true,
  },
  {
    name: "ort-wasm-simd-threaded.wasm",
    sha256: "4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d",
    banner: false,
  },
];

/**
 * PaddleOCR PP-OCRv5 latin tanıyıcı modeli (Apache-2.0, RapidOCR v3.10.0 ONNX dönüşümü) ve
 * modelin gömülü "character" üst verisinden çıkarılan sözlük. Repoda tutulur, burada doğrulanır.
 * Kaynak ve lisans: public/ocr/paddle/NOTICE.md
 */
const EXPECTED_PADDLE_FILES = [
  {
    name: "rec.onnx",
    sha256: "b20bd37c168a570f583afbc8cd7925603890efbcdc000a59e22c269d160b5f5a",
  },
  {
    name: "dict.txt",
    sha256: "3c0a8a79b612653c25f765271714f71281e4e955962c153e272b7b8c1d2b13ff",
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

function copyOrtAssets() {
  const pkg = JSON.parse(readFileSync(join(ROOT, "node_modules", "onnxruntime-web", "package.json"), "utf8"));
  if (pkg.version !== ORT_VERSION) {
    throw new Error(`onnxruntime-web sürümü ${pkg.version}; beklenen ${ORT_VERSION} (package.json sabitlemesi).`);
  }
  let copied = 0;
  for (const { name, sha256, banner } of ORT_ASSETS) {
    const src = join(ORT_DIST_DIR, name);
    if (!existsSync(src)) {
      throw new Error(`OCR kaynağı bulunamadı: ${src}. Önce \`npm install\` çalıştırın.`);
    }
    const actual = sha256File(src);
    if (actual !== sha256) {
      throw new Error(`onnxruntime-web dosyası SHA-256 uyuşmuyor (${name}): beklenen ${sha256}, bulunan ${actual}`);
    }
    const dest = join(PUBLIC_PADDLE_DIR, name);
    if (banner) {
      if (copyWithBanner(src, dest)) copied += 1;
    } else {
      mkdirSync(dirname(dest), { recursive: true });
      const content = readFileSync(src);
      if (!existsSync(dest) || !readFileSync(dest).equals(content)) {
        writeFileSync(dest, content);
        copied += 1;
      }
    }
  }
  return copied;
}

function verifyPaddleFiles() {
  for (const { name, sha256 } of EXPECTED_PADDLE_FILES) {
    const filePath = join(PUBLIC_PADDLE_DIR, name);
    if (!existsSync(filePath)) {
      throw new Error(`OCR tanıyıcı modeli eksik: ${filePath}`);
    }
    const actual = sha256File(filePath);
    if (actual !== sha256) {
      throw new Error(`OCR tanıyıcı modeli SHA-256 uyuşmuyor (${name}): beklenen ${sha256}, bulunan ${actual}`);
    }
  }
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
  const ortCopied = copyOrtAssets();
  verifyPaddleFiles();

  console.log(
    `[ocr-assets] tesseract.js@${tessPkg.version} + core@${corePkg.version}: ${copiedCount} dosya güncellendi, ${EXPECTED_LANG_FILES.length} dil modeli doğrulandı.`,
  );
  console.log(
    `[ocr-assets] onnxruntime-web@${ORT_VERSION}: ${ortCopied} dosya güncellendi, ${EXPECTED_PADDLE_FILES.length} tanıyıcı dosyası doğrulandı.`,
  );
}

main();
