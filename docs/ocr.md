# Tarayıcıda OCR (Wrapped ekran görüntüleri)

Görseller cihazdan çıkmaz: okuma tamamen tarayıcıda, aynı origin'den sunulan varlıklarla yapılır.
Sunucuya yalnızca kullanıcının "Kontrol et" ekranında onayladığı metin gider.

## Amaç ve güven kuralı

- Her değer ekran görüntüsündekiyle **harfi harfine** aynı olmalı; otomatik düzeltme yok
  (`SARI LALE`, `GECE GÜNDÜZ`, `VOLT!`, `KANAT7` gibi yazımlar olduğu gibi kalır).
- Emin olunmayan alan **düşük güvenli** (`low`, formda işaretli) ya da boş gelir.
- **Yüksek güven** (`high`) "insan bakmadan saklanabilir" demektir. Kurallar bu yüzden tutucudur:
  yanlış bir değer hiçbir zaman `high` olamaz.

## Akış (`src/lib/ocr/`)

1. **Sayfa okuması** (`run-ocr.ts`, `pipeline.ts`, `scoring.ts`): Tesseract (`tur+eng`, LSTM) ön
   işlenmiş görseli okur. Taslak puanı düşükse renk kanalı varyantıyla ikinci geçiş yapılır, puanı
   yüksek olan sayfa seçilir.
2. **Kart sınıflama ve düzen** (`wrapped-parser.ts`, `card-rules.ts`): başlıklardan kart türü
   (özet ızgarası, sanatçı/şarkı listesi, tek sanatçı, tek şarkı, dakika, tür) bulunur.
   - Albüm, podcast, Spotify for Artists, dinleme yaşı gibi kartlar hiçbir değer üretmez.
   - Uygulama içi arayüz yazıları (saat, "Özetine tekrar göz at", "Diğer hikaye"…) ve görselin sağ/sol
     kenarına değen komşu kart parçaları değer sayılmaz.
   - Sıra rakamı satır konumundan doğrulanır; çıkarılan sıra düşük güvenlidir ve rakam ayrıca
     yeniden okunur.
   - Dakika yalnız dakika bağlamından alınır (sanatçıya özel dakika, dinleyici sayısı vb. alınmaz).
     Türkçe binlik ayracı `.` desteklenir.
   - Akla yatkınlık kapısı (`namePlausibility`, `genrePlausibility`) güveni düşürür ya da alanı
     boşaltır; değeri asla değiştirmez. Sonu `…`/`...` ile biten değer `...` biçiminde ve düşük
     güvenli tutulur.
3. **Alan yeniden okuması** (`refine.ts`, `line-image.ts`, `line-engines.ts`, `line-merge.ts`): her
   alanın kutusu **özgün** görselden kırpılır ve iki motorla okunur:
   - Tesseract, tek satır kipi (PSM 7),
   - PaddleOCR PP-OCRv5 latin tanıyıcı (`paddle-runtime.ts`, onnxruntime-web wasm, tek iş parçacığı).

   İki okuma karakter düzeyinde hizalanır ve piksel kanıtıyla birleştirilir:
   - `i/ı/I/İ/l` anlaşmazlığı nokta ve boy testiyle çözülür. İki motorun kutusu farklı harf
     gövdelerine düşüyorsa karar verilmez (düşük güven).
   - `ç/ş/ğ/ö/ü` işaretleri pikselde aranır. İki motor aynı harfi okusa da piksel çelişirse değer
     düşük güvenlidir.
   - Boşluk, mürekkep aralığı ölçülerek korunur ya da atılır. Çelişen bloklar her zaman düşük
     güvenlidir.

   `high` yalnız iki motor (ve pikseller) uzlaşırsa ve düzen kesinse verilir. Kırpma başka bir satırı
   gösteriyorsa ya da kenarda sayfa değerinde olmayan bir rakam/simge varsa (ör. sıra rakamına
   taşma) sayfa değeri düşük güvenle korunur. Dakikada iki motorun da aynı tek sayıyı okuması
   gerekir.
4. **Yedek:** Paddle yüklenemezse yeniden okuma yalnız Tesseract ile yapılır ve tüm alanlar düşük
   güvenli kalır.

## Varlıklar (`public/ocr/paddle/`)

| Dosya | Kaynak | Depoda |
| --- | --- | --- |
| `rec.onnx`, `dict.txt` | PaddleOCR PP-OCRv5 latin (RapidOCR dönüşümü), bkz. `NOTICE.md` | Evet (sha256 sabitli) |
| `ort.wasm.min.mjs`, `ort-wasm-simd-threaded.mjs`, `ort-wasm-simd-threaded.wasm` | `onnxruntime-web` (tam sürüm sabitli) | Hayır; `scripts/copy-ocr-assets.mjs` kopyalar |

`npm install`, `npm run dev` ve `npm run build` öncesinde `scripts/copy-ocr-assets.mjs` çalışır: ORT
sürümünü ve dosya özetlerini doğrular, model ile sözlüğün sha256 değerlerini denetler. Özet
uyuşmazsa derleme durur. CDN kullanılmaz; CSP ve `next.config.ts` değişmedi.

ORT, Tesseract ile paralel ve tembel yüklenir (yalnız görsel seçildiğinde). Sayfa ilk açıldığında
hiçbir OCR varlığı indirilmez.

## Testler

| Test | Ne yapar | CI'da |
| --- | --- | --- |
| `ocr-line-merge`, `ocr-refine`, `ocr-card-rules`, `ocr-parser-2026-layouts` | Kuralların birim testleri | Evet |
| `ocr-synthetic-tr`, `ocr-e2e` | Uydurma adlı sentetik kartlar (`generate-fixtures.mjs`) | Evet |
| `ocr-real-replay` | Gerçek görsellerin kayıtlı motor okumalarını (`real-2026/recordings/`) yeniden oynatıp `real-2026/truth/` ile `===` karşılaştırır | Evet |
| `ocr-real-acceptance` | Yerel gerçek görselleri canlı okur; yanlış `high` sıfır, exact kipi %100 | Yalnız yerelde (klasör yoksa atlanır) |
| `tests/e2e/app.spec.ts` | Tarayıcıda gerçek OCR, aynı origin, düzenleme sayımı | Evet |

### Gerçek görseller ve gizlilik

- Gerçek ekran görüntüleri **asla depoya girmez**. Yalnız gitignore'daki
  `tests/fixtures/ocr/real-2026/local/{user,web,onedio,friends}/` altında durur.
- `user`, `web`, `onedio` için beklentiler (`truth/*.json`) ve motor kayıtları depodadır.
  Beklentiler görüntüden birebir yazılır ve test geçsin diye değiştirilmez.
- `friends` kümesi özeldir: görselleri, beklentisi ve kaydı yalnız yerel klasörde kalır. Düzeni
  uydurma adlı sentetik kartlarla (`tr-inapp-summary.png`) kapsanır.

### Yeniden kayıt

Ayrıştırma ya da birleştirme değişince kayıtlar geçerliliğini korur (kayıt ham motor okumalarıdır).
Yeni bir kırpma kutusu gerekirse replay testi "kayıtta yok" der. O zaman yerel görsellerle:

```bash
npm run ocr:record
```

`OCR_TIMING=1` görsel başına süreyi yazar. `OCR_CACHE=1` var olan kayıtları yeniden kullanan bir
geliştirme kısayoludur; rapor sayıları bu kip olmadan alınmalıdır.

## Açık ürün soruları

- Özet kartında şarkıların sanatçısı yok; sanatçı alanı boş kalır.
- Özet kartında uzun şarkı adları `...` ile kesilir; değer kesik ve düşük güvenli gelir.
- "En çok dinlenen şarkılar" kartı sanatçıları da gösterir; özet kartıyla birleştirme kuralı
  ürün kararıdır.
