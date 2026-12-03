# OCR tanıyıcı varlıkları — kaynak ve lisans

## rec.onnx — PaddleOCR PP-OCRv5 latin metin tanıyıcı (mobile)

- Model: PaddleOCR PP-OCRv5 `latin_PP-OCRv5_rec_mobile` (PaddlePaddle, Apache License 2.0).
- ONNX dönüşümü: RapidOCR v3.10.0 (RapidAI, Apache License 2.0).
- Kaynak: https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/latin_PP-OCRv5_rec_mobile.onnx
- SHA-256: `b20bd37c168a570f583afbc8cd7925603890efbcdc000a59e22c269d160b5f5a`
  (RapidOCR `default_models.yaml` içindeki değerle aynı).
- Girdi `x` [1, 3, 48, W] (BGR, (x/255 − 0,5) / 0,5); çıktı [1, T, 504]: sınıf 0 CTC boş,
  1–502 sözlük, 503 boşluk.

## dict.txt — model sözlüğü

- `rec.onnx` dosyasının gömülü ONNX üst verisindeki `character` anahtarından olduğu gibi çıkarıldı
  (502 satır). PaddleOCR deposundaki `ppocrv5_latin_dict.txt` (836 satır) bu modelle eşleşmez.
- SHA-256: `3c0a8a79b612653c25f765271714f71281e4e955962c153e272b7b8c1d2b13ff`

## ort.wasm.min.mjs, ort-wasm-simd-threaded.mjs, ort-wasm-simd-threaded.wasm

- onnxruntime-web 1.31.1 (Microsoft, MIT License); `npm install` sonrası
  `scripts/copy-ocr-assets.mjs` tarafından `node_modules/onnxruntime-web/dist/` altından kopyalanır,
  depoya girmez. Kaynak dosyalar SHA-256 ile doğrulanır.

Tüm dosyalar aynı kökenden (`/ocr/paddle/`) sunulur; çalışma anında CDN veya üçüncü taraf isteği
yapılmaz.
