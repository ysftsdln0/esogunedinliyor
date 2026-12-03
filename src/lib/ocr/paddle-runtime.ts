import type * as OrtNamespace from "onnxruntime-web";
import { OCR_ASSET_PATHS } from "./assets";
import type { PaddleRecognizer } from "./line-engines";

/**
 * PaddleOCR PP-OCRv5 latin tanıyıcısını tarayıcıda onnxruntime-web (wasm, tek iş parçacığı) ile
 * çalıştırır. Çalışma zamanı ve model aynı kökenli `/ocr/paddle/` altından gelir; paketlenmez
 * (`turbopackIgnore`), CDN veya üçüncü taraf isteği yoktur. Proxy worker kapalıdır (blob: worker
 * gerekmez), iş parçacığı yoktur (COOP/COEP gerekmez).
 */

type OrtModule = typeof OrtNamespace;

/** Sözlük dosyası: satır başına bir karakter. Sınıf 0 CTC boş, son sınıf boşluktur. */
export function parsePaddleCharset(dictText: string): string[] {
  const lines = dictText.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return ["", ...lines.map((line) => line.replace(/\r$/, "")), " "];
}

function isOrtModule(value: unknown): value is OrtModule {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { InferenceSession?: unknown; Tensor?: unknown; env?: unknown };
  return (
    typeof candidate.InferenceSession === "function" &&
    typeof candidate.Tensor === "function" &&
    typeof candidate.env === "object"
  );
}

async function fetchOk(url: string, signal: AbortSignal): Promise<Response> {
  const res = await fetch(url, { signal, credentials: "same-origin" });
  if (!res.ok) throw new Error(`OCR varlığı alınamadı: ${url} (${res.status})`);
  return res;
}

/**
 * Tarayıcıda Paddle tanıyıcısını yükler. Hata fırlatabilir; çağıran yakalayıp Tesseract-tek
 * moduna düşer (kullanıcıya yeni hata gösterilmez).
 */
export async function loadBrowserPaddle(signal: AbortSignal): Promise<PaddleRecognizer> {
  const base = OCR_ASSET_PATHS.paddlePath;
  const [imported, modelBytes, dictText] = await Promise.all([
    import(/* webpackIgnore: true */ /* turbopackIgnore: true */ `${base}/ort.wasm.min.mjs`) as Promise<unknown>,
    fetchOk(`${base}/rec.onnx`, signal).then((res) => res.arrayBuffer()),
    fetchOk(`${base}/dict.txt`, signal).then((res) => res.text()),
  ]);
  const ort = isOrtModule(imported)
    ? imported
    : isOrtModule((imported as { default?: unknown }).default)
      ? ((imported as { default: unknown }).default as OrtModule)
      : null;
  if (!ort) throw new Error("onnxruntime-web modülü beklenen biçimde değil.");

  ort.env.wasm.wasmPaths = `${base}/`;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = "error";

  const session = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const charset = parsePaddleCharset(dictText);

  return {
    charset,
    async run(input) {
      const tensor = new ort.Tensor("float32", input.data, [1, 3, input.height, input.width]);
      const out = await session.run({ [inputName]: tensor });
      const result = out[outputName];
      const data = result.data;
      if (!(data instanceof Float32Array)) throw new Error("Paddle çıktısı float32 değil.");
      tensor.dispose();
      return { data, steps: result.dims[1], classes: result.dims[2] };
    },
    release: () => session.release(),
  };
}
