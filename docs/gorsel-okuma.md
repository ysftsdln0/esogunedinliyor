# Görselden okuma (sunucuda Google Gemini)

Öğrencinin seçtiği Wrapped ekran görüntüleri sunucumuzda Google Gemini API ile okunur. Okuma
kullanılamazsa ya da başarısız olursa öğrenci bilgilerini elle girer ("Elle gireceğim").
Tarayıcıdaki eski OCR (Tesseract + Paddle, `src/lib/ocr/`, `public/ocr/`) kaldırıldı.

## Akış

1. **Tarayıcı** (`src/lib/wrapped-read/prepare-image.ts`): HEIC/HEIF reddedilir. Görsel
   `createImageBitmap(file, { imageOrientation: "from-image" })` ile (olmazsa `<img>`) çözülür, uzun
   kenarı en fazla 2000 px olacak şekilde küçültülür (asla büyütülmez) ve JPEG olarak yeniden
   kodlanır. Kalite 0,9 → 0,82 → 0,74; yetmezse boyut 0,85 ile küçültülüp sınırlı sayıda yeniden
   denenir. Sınır `MAX_READ_IMAGE_BYTES` (900 KB). Yeniden kodlama EXIF ve konum bilgisini atar.
2. **İstek** (`src/lib/wrapped-read/client.ts`): `POST /api/gorsel-oku`, `Content-Type: image/jpeg`,
   aynı origin, `no-store`, 60 sn süre sınırı. Aynı anda en fazla 3 görsel okunur. İptal tüm
   uçuştaki istekleri durdurur.
3. **Rota** (`src/app/api/gorsel-oku/route.ts`): Origin ve IP kapısı (`guardRequest`), sıkı
   `Content-Type` (JPEG/PNG/WebP), `Content-Length` ve okurken bayt sınırı.
4. **Çekirdek** (`src/server/image-read.ts`): yükleme açık mı → okuyucu var mı → sihirli bayt
   (bildirilen türle aynı olmalı) → IP ani yük sınırı → IP saatlik sınırı → günlük site bütçesi →
   süreç eşzamanlılık yuvası → okuyucu → temizleme → olay.
5. **Okuyucu** (`src/server/gemini.ts`): model başına tek `generateContent` çağrısı (durumsuz uç
   nokta; sunucuda etkileşim saklayan Interactions API kullanılmaz). Yanıt JSON şemasıyla
   (`responseJsonSchema`) sınırlanır, `thinkingLevel: "low"`, görsel `MEDIA_RESOLUTION_HIGH`.
   Birincil model (`GEMINI_MODEL`, varsayılan `gemini-3.8-flash`) 503, 429, 500/502/504, deneme süresi
   aşımı ya da ağ hatası verirse hemen yedek model (`GEMINI_FALLBACK_MODEL`, varsayılan
   `gemini-3.5-flash-lite`; boş değer kapatır) denenir: 503'ten sonra bekleme yok, 429'dan sonra kısa
   rastgele bekleme. Birincil deneme en fazla 20 sn, yedek kalan bütçeyi alır (toplam 45 sn).
6. **Temizleme** (`src/server/wrapped-read-sanitize.ts`) ve **birleştirme**
   (`src/lib/wrapped-read/merge.ts`): aşağıda.
7. **Kontrol ekranı**: taslak (`OcrDraft`) eskisiyle aynı şekildedir; `src/lib/upload-form.ts`
   kilitleri uygular.

## Kilit kuralı

- Görselden okunan **her** değer kontrol ekranında kilitlidir: düzenlenemez, silinemez. Taslakta
  boş olmayan her değer `confidence: "high"` taşır; `"low"` hiç üretilmez.
- Öğrenci yalnızca okunamayanı doldurabilir: listenin içindeki okunamayan yuva, eksik dakika ya da
  tür, eksik şarkı sanatçısı ve listenin sonundaki eksik sıralar (`canAddListRows`).
- Elle giriş tamamen düzenlenebilir kalır.
- Belirsiz okuma kilitli tahmin değil, **boş yuva** olur: okunaksız, kısmen gizli, görsel kenarında
  kesik ya da "…"/"..." ile biten metin. Model bunu `legible: false` ile bildirir; temizleme ayrıca
  üç noktayla biten değeri boşaltır.
- Doğrulama hatası kilitli alana düşerse o alan açılır (`unlockKeysForFieldErrors`). Temizleme
  gönderimin reddedeceği değerleri (çok uzun, anahtarı boş, tekrar eden) zaten boşalttığı için bu
  emniyet ağı pratikte devreye girmez.

## Temizleme ve birleştirme

Temizleme (görsel başına):

- Metin Unicode NFC'ye çevrilir; kontrol ve sıfır genişlikli karakterler atılır, boşluklar katlanır.
- Sıra öneki yalnızca `<sıra>.`, `<sıra>)` ya da `#<sıra>` + boşluk biçimindeyse ve o yuvanın sırasıyla
  aynıysa atılır. Çıplak "5 " öneki atılmaz ("5 Seconds of Summer" korunur).
- Okunaksız ya da boş değer `""` (şarkı sanatçısı `null`) olur. `MAX_NAME_LENGTH` (tür:
  `MAX_GENRE_LENGTH`) aşan değer okunamadı sayılır.
- 1–5 dışındaki sıralar atılır; aynı sıra iki kez gelirse yuva okunamadı olur. Aynı `normalizeName`
  anahtarlı iki sanatçı (şarkıda başlık + sanatçı anahtarı) ikisi de okunamadı olur.
- Dakika okunaksızsa ya da 0..`MAX_MINUTES` dışında bir tam sayıysa `null`. Yıl 2000–2100 dışındaysa
  `null`.
- `isWrapped: false` ya da yalnızca `other` kartı boş sayfa verir.

Birleştirme (`mergeReadPages`, tüm görseller):

- Liste yuvası: o sıradaki boş olmayan adaylar aynı `normalizeName` anahtarındaysa en öncelikli
  sayfanın değeri alınır; iki farklı anahtar çelişkidir ve yuva okunamadı olur. Öncelik: alanın kendi
  kartı (`top_artists` / `top_tracks`), sonra `summary`, sonra diğerleri; eşitlikte önceki görsel.
- Dakika: tüm adaylar eşitse o değer, değilse `null`. Tür: boşluklar katlandıktan sonra eşitse en
  öncelikli sayfanın değeri (`top_genre`, sonra `summary`). Yıl: yılı olan en öncelikli sayfa.
- Birleşik listede aynı anahtara çıkan yuvalar okunamadı olur.
- Çözülemeyen ya da `invalid_image` dönen görsel boş sayfa olarak yer tutar; `unreadableImages`
  Wrapped olmayan ya da hiç değer taşımayan görselleri listeler.

## Kart türleri

Değer üreten kartlar: özet ızgarası (sanatçılar, şarkı başlıkları, dakika, tür; şarkı sanatçısı
yoktur), sanatçı listesi, şarkı listesi (başlık + sanatçı), tek sanatçı ("En Çok Dinlediğim
Sanatçı"), tek şarkı ("En Çok Dinlediğim Şarkı"), toplam dinleme dakikası, en çok dinlenen tür.
Hiçbir değer üretmeyenler: albüm listesi, podcast, Spotify for Artists / içerik üretici
istatistikleri, dinleme yaşı, dinleme yeri / sound kartları, diğer her kart ve Wrapped olmayan
görseller. Sanatçıya özel dakika, dinleyici ya da çalma sayısı dakika sayılmaz. Uygulama ve sosyal
medya arayüz yazıları (saat, "Takip et", "Spotify ile çal", hikâye gezinmesi) değer değildir.

## Sınırlar ve bütçe

| Sınır | Değer | Sonuç |
| --- | --- | --- |
| Görsel boyutu | en fazla 900 KB, JPEG/PNG/WebP, sihirli bayt türle aynı | `invalid_image` (400/413/415) |
| IP (IPv6'da /64) ani yük | dakikada 20 (süreç içi) | `rate_limited` (429) |
| IP saatlik | 1000 (`image_read`, veritabanı) | `rate_limited` (429) + `rate_limited` olayı |
| Günlük site bütçesi | `GEMINI_DAILY_IMAGE_LIMIT` (varsayılan 10 000, `image_read_daily`) | `read_unavailable` (503) + `parse_fail { reason: "daily_budget" }` |
| Eşzamanlılık | süreç başına 8 çağrı, en fazla 64 bekleyen, en fazla 20 sn bekleme | `read_unavailable` + `parse_fail { reason: "busy" }` |
| Okuma süresi | 45 sn (birincil en fazla 20 sn + yedek kalan süre) | `read_failed` (502) |

Model başına tek deneme; aynı model yeniden denenmez. Yedek yalnızca 429, 500, 502, 503, 504, deneme
süresi aşımı ya da ağ hatasından sonra ve en az birkaç saniye kaldıysa denenir. 429 gövdesi ücretsiz
katman kotası gösteriyorsa (`quotaId` / `quotaMetric` içinde "FreeTier" / "free_tier") süreç başına bir
kez `gemini_free_tier_key` kodu günlüğe yazılır (gövde ve anahtar yazılmaz); istek
`read_unavailable` olur. İstemci görsel başına 75 sn bekler. Hata eşlemesi: `quota`, `busy`, `config`,
`daily_budget` → `read_unavailable`; `timeout`, `upstream`, `blocked`, `invalid_response` →
`read_failed`. İstemci tarafında `invalid_image` ya da çözülemeyen görsel yalnız o görseli
"Okunamadı" yapar; diğer hatalar tüm okumayı durdurur ve 2. adımda hata paneli gösterilir.

Okuma kapalıysa (`GEMINI_API_KEY` boş) 2. adımda görsel seçici yoktur; yalnızca elle giriş vardır.

## Gizlilik

- API anahtarı yalnızca sunucu modüllerinde (`server-only`) okunur; istemciye, günlüğe, hata
  mesajına, teste ya da belgeye girmez. `GEMINI_MODEL` URL'ye girmeden önce karakter denetiminden
  geçer.
- Görsel yalnızca istek süresince bellekte tutulur; diske, veritabanına, günlüğe veya olaya yazılmaz.
  Gemini'ye görselle birlikte ad, fakülte, sınıf ya da IP gönderilmez.
- Olaylar (`parse_ok { model, fallback, ms, wrapped }`, `parse_fail { reason }`) ve günlükler yalnızca kod taşır;
  ad, değer, görsel baytı ya da model metni asla.
- İstem enjeksiyonu yapı gereği etkisizdir: çıktı şemayla sınırlanır, bizim kodumuzla doğrulanıp
  temizlenir, uzunluk sınırları uygulanır ve model metni yalnızca React metni olarak gösterilir.
  Görselin içindeki talimatlar veri sayılır.
- İstemci isteği iptal ederse (`request.signal`) Gemini çağrısı da iptal edilir.
- Açıklama yalnızca KVKK sayfasındadır (`src/app/kvkk/page.tsx`); yükleme akışında ayrıca onay kutusu
  ya da bilgi notu yoktur.

## Değerlendirme

`npm run read:eval` gerçek okuyucuyu ve temizlemeyi (veritabanı ve sınırlar olmadan) çalıştırır:

```bash
GEMINI_API_KEY=... npm run read:eval
GEMINI_API_KEY=... npm run read:eval -- --model gemini-3.8-flash --fallback-model gemini-3.5-flash-lite \
  --dir tests/fixtures/ocr/real-2026/local/user
```

- Girdiler: `tests/fixtures/ocr/*.png` + `expected.json` (uydurma adlı kartlar) ve isteğe bağlı
  `--dir <klasör>` ile `truth.json` (`[{ file, lang, card, topArtists, topTracks, minutes, topGenre }]`)
  içeren yerel klasörler.
- Yolunda `friends` parçası olan her şey, açıkça verilse bile **atlanır**: özel üçüncü kişi verisidir ve
  Google'a gönderilmez.
- Alan başına: kilitli-doğru (adlar `normalizeName` ile, tür ve dakika birebir), kilitli-YANLIŞ (ağır),
  okunamadı (kapsam), fazladan değer (ağır) ve bilgi amaçlı birebir (`===`) oranı.
- Sonuçlar yanıtı gerçekten veren modele göre ayrı raporlanır (`--fallback-model ""` yedeği kapatır).
- Ağır sonuç varsa çıkış kodu 1. `GEMINI_API_KEY` yoksa açıklama yazıp 0 ile çıkar. Beklenti dosyaları
  asla yazılmaz.

## Testler

| Test | Ne yapar |
| --- | --- |
| `tests/unit/wrapped-read-sanitize.test.ts` | Temizleme kuralları |
| `tests/unit/wrapped-read-merge.test.ts` | Birleştirme önceliği, çelişki → okunamadı, okunamayan görseller |
| `tests/unit/gemini-reader.test.ts` | İstek gövdesi, yanıt ayrıştırma, hata eşleme, yedek modele geçiş (503, süre aşımı), yedeğin kapanması, ücretsiz katman 429'u, iptal, anahtarın/gövdenin hata ve günlüğe girmemesi |
| `tests/unit/gemini-config.test.ts` | `GEMINI_*` ayarları |
| `tests/unit/wrapped-read-prepare.test.ts` | Boyut hesabı ve kodlama denemeleri |
| `tests/unit/wrapped-read-client.test.ts` | İstemci hata eşlemesi, zaman aşımı, iptal |
| `tests/integration/image-read.test.ts` | Çekirdek: sınırlar, bütçe, olaylar (içerik yok), hata eşleme |
| `tests/e2e/app.spec.ts` | Görsel okuma akışı (`page.route` ile hazır yanıtlar) ve sahte okuyucuyla gerçek rota |
| `tests/e2e/first-party-network.spec.ts` | Görsel okuma dahil tarayıcı yalnızca aynı origin'e istek atar |

## Gerçek görseller

Gerçek ekran görüntüleri depoya girmez; yalnızca gitignore'daki
`tests/fixtures/ocr/real-2026/local/` altında durur. `tests/fixtures/ocr/real-2026/truth/*.json`
beklentileri görüntüden birebir yazılmıştır ve test geçsin diye değiştirilmez.

## Ops kontrol listesi

Bkz. [`deploy/README.md`](../deploy/README.md) → "Görsel okuma (Google Gemini)": faturalandırması açık
proje, yalnızca Generative Language API ile sınırlı anahtar, AI Studio günlük kaydının kapatılması
(günlük/veri kümesi paylaşımı yok, Contributor Tier yok), ortam değişkenleri ve yeniden derleme,
isteğe bağlı bütçe uyarısı.
