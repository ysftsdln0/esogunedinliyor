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
   - Düşük güven gerekçeleri alan kaynağında (`FieldSource`) ayrı tutulur:
     - `rankInferred`: sıra rakamı okunamadı ya da gürültülü, sıra satır aralığından çıkarıldı;
     - `layoutLow`: diğer tüm yerleşim belirsizlikleri (kapak sütunu örtüşmesi, aynı sıra için rakip
       aday ya da rakip liste, birden çok alt satır, tek kartta eş boy aday, gürültülü dakika rakamı).
   - Sıra rakamı satır konumundan doğrulanır; satır aralığından çıkarılan sıra düşük güvenlidir.
     Rakam kırpması beyaz listeli Tesseract (`12345`) ve Paddle ile okunur. Sıra yalnız beyaz listeli
     okuma beklenen rakamı verir **ve** bağımsız motor Paddle aynı tek rakamı okursa doğrulanır
     (`rankDigitVerdict` → `confirmed`). Beyaz listesiz Tesseract okuması (PSM 10) aynı motorun aynı
     görüntüsüdür, bağımsız kanıt sayılmaz: yalnız Paddle yüklenemediğinde yapılır ve en fazla `weak`
     verir; alan düşük güvenli kalır.
   - Doğrulama **yalnız** `rankInferred` gerekçesini kaldırır. `layoutLow` hiçbir okumayla kalkmaz: örneğin
     sırası çıkarılmış ve kapak kırıntısına değen satır, rakam doğrulansa da düşük güvenlidir.
   - Şarkı listesinde başlık ya da sanatçı satırı kapak sütununa değiyorsa (kapak kırıntısı kelimesi
     kırpıldıysa, metin sıra sütununa bir satır yüksekliğinden yakın başlıyorsa ya da kapak
     bölgesinde bir satır yüksekliği içinde biten bir parça varsa) satır `layoutLow` olur.
   - **Sütun sınırı.** İki sütunlu özet kartında (aynı bantta iki başlık) sol sütun alanlarının sağ
     sınırı, sağ sütunun sol kenarıdır (başlığın ya da satırlarının, ör. sıra rakamının, en soldaki x'i)
     eksi küçük bir pay (`max(3 px, 0,12 × satır yüksekliği)`); sağ sütun alanlarının sol sınırı da
     aynı kenardır. Yeniden okuma kırpması, yoklama bölgesi ve genişletme bu sınırı geçmez.
   - **Ortadaki sıra belirteci.** Değerin içinde, iki kelimenin arasında tek başına duran 1–5 rakamı
     (`2`, `2.`, `#2`) iki sütunun birleşmiş satırının izidir (`hasInteriorRankToken`): sayfa değerinde
     ya da kırpma okumasında olsun alan yüksek güvenli olamaz. Değer yeniden yazılmaz. Kenardaki rakam
     (`… 5`) bu kurala girmez.
   - Dakika yalnız dakika bağlamından alınır (sanatçıya özel dakika, dinleyici sayısı vb. alınmaz).
     Başlık satırının kendisi sanatçıya özel dakikaysa ("… birlikte … dakika") bölüm atlanır.
     Türkçe binlik ayracı `.` desteklenir.
   - Akla yatkınlık kapısı (`namePlausibility`, `genrePlausibility`) güveni düşürür ya da alanı
     boşaltır; değeri asla değiştirmez. Kesilmiş değer düşük güvenlidir. `canonicalTruncation`
     yalnız **sondaki** tek `…` (U+2026) karakterini `...` yapar; değerin içindeki `…` olduğu gibi
     kalır.
3. **Alan yeniden okuması** (`refine.ts`, `line-image.ts`, `line-engines.ts`, `line-merge.ts`): her
   alanın kutusu **özgün** görselden kırpılır ve iki motorla okunur:
   - Tesseract, tek satır kipi (PSM 7),
   - PaddleOCR PP-OCRv5 latin tanıyıcı (`paddle-runtime.ts`, onnxruntime-web wasm, tek iş parçacığı).

   İki okuma karakter düzeyinde hizalanır ve piksel kanıtıyla birleştirilir (aşağıda "Piksel
   kuralları"). `high` yalnız iki motor ve pikseller uzlaşırsa, kırpma satırdaki metnin tamamını
   kapsıyorsa ("Metin açıklığı") ve düzen kesinse (`rankInferred` ve `layoutLow` yok) verilir. Kırpma
   başka bir satırı gösteriyorsa ya da kenarda sayfa değerinde olmayan bir rakam/simge varsa (ör. sıra
   rakamına taşma) sayfa değeri düşük güvenle korunur. Dakikada iki motorun da aynı tek sayıyı okuması
   gerekir.
4. **Yedek:** onnxruntime-web ya da Paddle modeli yüklenemezse hata gösterilmez; yeniden okuma
   yalnız Tesseract ile yapılır ve tüm alanlar düşük güvenli kalır.

### Piksel kuralları (`line-merge.ts`)

- **Yerel taban çizgisi ve boy sınıfları.** Her karar, konumun ±3 satır yüksekliğindeki komşu harf
  gövdelerinden kurulur. Gövde alt uçlarına Siegel tekrarlı medyan doğrusu oturtulur (eğik satıra ve
  gövdelerin yarıya yakınının aykırı olmasına dayanıklı). Taban çizgisine oturan gövdelerden:
  - x-yüksekliği: en kısa öbeğin (en kısa boyun ≤ 1,15 katı) medyanı,
  - büyük harf boyu: x-yüksekliğinin ≥ 1,2 katı olan boyların medyanı.

  Bir gövde **kısa** sayılır: boyu ≤ 1,15 × x-yüksekliği ve ≤ 0,85 × büyük harf boyu. **Uzun**
  sayılır: ≥ 0,9 × büyük harf boyu ve ≥ 1,2 × x-yüksekliği. Arada kalan ya da sınıfları kurulamayan
  gövdenin boyu **belirsizdir** ve o harften çıkan değer düşük güvenlidir.
- **`i/ı/I/İ/l`.** Nokta ve boy birlikte karar verir (noktalı + kısa → `i`, noktalı + uzun → `İ`,
  noktasız + kısa → `ı`). Boy belirsizse harfi büyük/küçük harf düzeni seçer ama alan düşük
  güvenlidir; büyük/küçük harf kuralı tek başına `high` vermez. İki motorun karakter kutusu farklı
  gövdelere düşüyorsa karar verilmez.
- **`ç/ş/ğ/ö/ü` işaretleri.** İşaret pikselde aranır (`markTest`). İşaretin **yokluğu** yalnız kanıt
  açıksa kesindir: `ç/ş` için gövde yerel taban çizgisine oturur ve altında boşluk vardır; üstte
  işaretli harflerde gövde kendi boy sınıfına uyar ve üstünde boşluk vardır. Ayrıca iki motorun
  kutusu aynı gövdeye düşmelidir. Kesin olmayan yoklukta temel harf düşük güvenle, doğrulanamayan
  işarette işaretli harf düşük güvenle kalır.
- **Kaynaşmış gövde.** `c/s` gövdesi kendi boy sınıfının (küçük harfte x-yüksekliği, büyük harfte büyük
  harf boyu) 1,3 katından genişse birden çok harfin kaynaşmasıdır (ör. "sy"): taban çizgisinin altındaki
  mürekkep komşu harfin alt uzantısı olabilir, çengel bu harfe yüklenmez ve test karar vermez.
- **Boşluk** mürekkep aralığı ölçülerek korunur ya da atılır. Çelişen bloklar her zaman düşük
  güvenlidir.

### Metin açıklığı (`span-check.ts`, `refine.ts`)

Sayfa geçişi bir kelimeyi düşürmüş olabilir (ör. iki kelimelik bir addan yalnız ikincisi). Bu yüzden
kırpmanın iki yanında 1,5 satır yüksekliği genişliğinde bir **yoklama bölgesi** de mürekkep
bileşenlerine ayrılır. Yoklama, sıra sütunu, kapak ve iki sütunlu kartta yan sütun gibi komşu
sütunlara taşmaz (alanın yatay sınırları, `HorizontalBounds`).

- Değerin harflerinden başlayarak, aralığı ≤ 1,0 × **kararlı harf boyu** olan metin benzeri bileşenler
  zincirlenir. Kararlı harf boyu, gövde tepelerinin yerel taban çizgisinden yüksekliklerinden çıkan
  büyük harf boyudur (`stableTextHeight`); alt uzantılar (g, p, y) ve satır kutusunun dikey payı onu
  değiştirmez. Ölçülemezse 0,8 × satır kutusu yüksekliği kullanılır. Satırdan 1,25 kat uzun bileşenler
  (kapak kenarı) ve satır yüksekliğinin karesinin 1/150'sinden küçük kırıntılar zincire girmez.
- Zincirde iki motorun hiçbir harf kutusunun açıklamadığı mürekkep varsa ya da zincir yoklama
  bölgesinin kenarına dayanıyorsa açıklık **eksiktir**. Açık kenarda (görsel kenarı ya da yoklama
  genişliği) "dayanmak", kenara bir zincir aralığından yakın bitmektir: kenar bir harf ya da kelime
  arasına denk gelmiş olabilir. Bilinen sınırda (sıra sütunu, yan sütun) metin biter; orada yalnız
  kenara değmek sayılır.
- Eksik açıklıkta kırpma zincirin uçlarına genişletilip yeniden okunur (en çok 3 kez). Geniş okuma
  `high` değilse, dar okumayı içermiyorsa, dar okumaya **eklediği** metinde (konumu ne olursa olsun)
  salt rakam, sıra biçimli belirteç (`3`, `3.`, `#3`, `3Ef`) ya da tek başına simge varsa
  (`addsRankOrSymbolToken`: yan sütunun sıra rakamı, rozet) ya da içinde sıra biçimli belirteç varsa
  değer düşük güvenle kalır; aksi halde geniş okuma alınır.
- Sayfa satırının güveni 50'nin altındaysa açıklık tam görünse bile tüm yoklama bölgesini kapsayan
  ikinci bir okuma aynı değeri `high` olarak vermelidir; yoksa değer düşük güvenlidir.
- Dakika alanında eksik açıklık doğrudan düşük güven demektir (düşmüş bir rakam öbeği olabilir).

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
| `ocr-line-merge`, `ocr-refine`, `ocr-span-check`, `ocr-rank-digit`, `ocr-card-rules`, `ocr-parser-2026-layouts`, `ocr-parser-cover-column` | Kuralların birim testleri | Evet |
| `ocr-runner-paddle-fallback` | Tarayıcı yolu: ORT/Paddle yüklenemezse Tesseract'la devam eder, alanlar düşük güvenli | Evet |
| `ocr-synthetic-tr`, `ocr-e2e` | Uydurma adlı sentetik kartlar (`generate-fixtures.mjs`) | Evet |
| `ocr-column-bleed` | Uydurma adlı iki sütunlu özet ızgaraları (`summaryGrids`): sütun aralığı 10/18/26 px, sol değerin kırpması genişletilince yan sütunun "3 Ef"i yutulmaz; iki sütunun birleşmiş satırı yüksek güvenli olmaz | Evet |
| `ocr-real-replay` | Gerçek görsellerin kayıtlı motor okumalarını (`real-2026/recordings/`) yeniden oynatıp `real-2026/truth/` ile `===` karşılaştırır | Evet |
| `ocr-real-acceptance` | Yerel gerçek görselleri canlı okur; yanlış `high` sıfır, exact kipi %100 | Yalnız yerelde (klasör yoksa atlanır) |
| `ocr-real-metamorphic` | Yerel görsellerin bozulmuş kopyalarını canlı okur; yanlış `high` ve fazladan öğe sıfır | Yalnız yerelde, `npm run test:ocr-metamorphic` (5 varyant), `npm run test:ocr-metamorphic:full` (13 varyant) |
| `tests/e2e/app.spec.ts` | Tarayıcıda gerçek OCR: `rec.onnx` ve ORT wasm aynı origin'den yüklenir, iki motorlu birleştirme en az bir alanı `high` verir, düzenleme sayımı | Evet |

### Gerçek görseller ve gizlilik

- Gerçek ekran görüntüleri **asla depoya girmez**. Yalnız gitignore'daki
  `tests/fixtures/ocr/real-2026/local/{user,web,onedio,friends}/` altında durur.
- `user`, `web`, `onedio` için beklentiler (`truth/*.json`) ve motor kayıtları depodadır.
  Beklentiler görüntüden birebir yazılır ve test geçsin diye değiştirilmez.
- `friends` kümesi özeldir: görselleri, beklentisi ve kaydı yalnız yerel klasörde kalır. Düzeni
  uydurma adlı sentetik kartlarla (`tr-inapp-summary.png`) kapsanır.

### Metamorfik test

`npm run test:ocr-metamorphic` her yerel görselden sharp ile geçici klasörde beş bozulmuş kopya üretir
(JPEG kalite 70, genişlik %85, genişlik %70, parlaklık +%1 / karşıtlık +%3, her kenardan %3 kırpma)
ve tarayıcıdaki akışın aynısıyla okur. `npm run test:ocr-metamorphic:full` bunlara kurallar
ayarlanırken bakılmamış sekiz ayrılmış varyant ekler (JPEG kalite 50, genişlik %60, genişlik %125,
bulanıklık σ 0,6, WebP kalite 75, gama 1,3, soldan/sağdan %6 kırpma, 40 px kenarlık). Değer boş ya da düşük güvenli kalabilir; ama yanlış bir
değer `high` olursa ya da fazladan öğe çıkarsa test başarısız olur. Sonunda varyant başına bir tablo
yazar. Bütün yerel küme için birkaç dakika sürer; görseller yoksa atlanır.

### Kayıtlar ve yeniden kayıt

Kayıt piksel içermez. Her alan kırpması için şunları saklar: iki motorun metni, güveni ve harf
kutuları; kırpmadaki ve yoklama bölgesindeki mürekkep bileşenlerinin kutuları (`x0, y0, x1, y1`,
`area`, `neckY`). Anahtar alan kutusu ve yatay sınırlarıdır (`lineKey`). Ayrıştırma ya da birleştirme
değişince kayıtlar geçerliliğini korur. Yeni bir kırpma kutusu ya da sınır gerekirse replay testi
"kayıtta yok" der. O zaman yerel görsellerle:

```bash
npm run ocr:record
```

`OCR_TIMING=1` görsel başına süreyi yazar. `OCR_CACHE=1` var olan kayıtları yeniden kullanan bir
geliştirme kısayoludur; rapor sayıları bu kip olmadan alınmalıdır.

## Bilinen sınırlar ve sonraki iş

- ORT ana iş parçacığında çalışır (tek iş parçacığı, wasm). Alan başına ek okumalar (açıklık
  genişletme, düşük güvenli satırın tam açıklık okuması, sıra rakamının ikili okuması) süreyi
  uzatır. ORT'yi bir Web Worker'a taşımak ayrı bir iştir.
- İki sütunun satırı birleşmişse değer bölünmez; ortadaki sıra belirteci yüzünden düşük güvenli kalır
  (değer yanlış olabilir, insan onayı gerekir).
- Görsel küçüldükçe (ör. %70 genişlik) daha fazla alan boş ya da düşük güvenli kalır; bu bilinçli
  tutuculuktur.

## Açık ürün soruları

- Özet kartında şarkıların sanatçısı yok; sanatçı alanı boş kalır.
- Özet kartında uzun şarkı adları `...` ile kesilir; değer kesik ve düşük güvenli gelir.
- "En çok dinlenen şarkılar" kartı sanatçıları da gösterir; özet kartıyla birleştirme kuralı
  ürün kararıdır.
