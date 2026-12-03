# Görselden okuma (sunucuda Google Gemini)

Öğrencinin seçtiği Wrapped ekran görüntüleri sunucumuzda Google Gemini API ile okunur. Elle giriş
kapalıdır: okuma kullanılamazsa ya da başarısız olursa öğrenci yeniden dener ya da farklı görsel seçer.
Eski istemciden gelen `entryMethod: "manual"` gönderimi `manual_entry_closed` ile reddedilir; `manual`
değeri yalnızca eski kayıtlar ve panel istatistiği için şemada kalır.
Tarayıcıdaki eski OCR (Tesseract + Paddle, `src/lib/ocr/`, `public/ocr/`) kaldırıldı.

## Akış

1. **Tarayıcı** (`src/lib/wrapped-read/prepare-image.ts`): HEIC/HEIF reddedilir. Görsel
   `createImageBitmap(file, { imageOrientation: "from-image" })` ile (olmazsa `<img>`) çözülür, uzun
   kenarı en fazla 2000 px olacak şekilde küçültülür (asla büyütülmez) ve JPEG olarak yeniden
   kodlanır. Kalite 0,9 → 0,82 → 0,74; yetmezse boyut 0,85 ile küçültülüp sınırlı sayıda yeniden
   denenir. Sınır `MAX_READ_IMAGE_BYTES` (900 KB). Yeniden kodlama EXIF ve konum bilgisini atar.
2. **İstek** (`src/lib/wrapped-read/client.ts`): `POST /api/gorsel-oku`, `Content-Type: image/jpeg`,
   aynı origin, `no-store`, görsel başına 55 sn süre sınırı. Aynı anda en fazla 3 görsel okunur. İptal
   tüm uçuştaki istekleri durdurur. Geçici hatalar görsel başına kendiliğinden yeniden denenir
   (`readWrappedImageWithRetry`): `read_busy` ve `rate_limited` en fazla 2 kez, `retryAfterSeconds` kadar
   (yoksa 5 sn) beklenerek; `retryAfterSeconds` 10 sn'den uzunsa (ör. saatlik IP sınırı) yeniden
   denenmez, hata 2. adımda hemen gösterilir. `read_failed` 1 kez. Okuma önbelleği görsel kimliğine
   göre sayfa tutar (`src/lib/wrapped-read/read-cache.ts`, akış `src/components/upload/read-run.ts`).
   Görsel eklemek, 3. adımdan dönmek ya da hata sonrası "Tekrar dene" yalnızca önbellekte olmayan
   görselleri gönderir. Kurallar:
   - Yalnız **değer taşıyan Wrapped sayfası** önbelleğe girer. Boş (kart tanındı ama değer yok) ya da
     Wrapped olmayan sayfa, `invalid_image` ve hata alan görsel önbelleğe girmez; bu görseller her yeni
     okumada yeniden gönderilir ve yeniden ücretlendirilir.
   - **Okunabilir sayfa önbellekte kalır**: aynı görsel için ikinci ücretli çağrı yapılmaz.
   - **Kapı**: birleşik taslakta hiçbir değer yoksa 3. adım açılmaz. Görsellerin hiçbirinde değer
     okunmadıysa (`nothing_read`) bu okumanın bütün görselleri önbellekten atılır; "Tekrar dene" hepsini
     yeniden okutur. Atma savunma amaçlıdır: sunucu temizlemesi anahtarı boş değeri boşalttığı için
     böyle bir okumanın sayfaları zaten önbelleğe girmez.
   - **Çelişki durağı**: görseller değer okuduğu hâlde birleştirmede çelişip (`detectReadConflicts`:
     dakika, sanatçı, şarkı, tür) hepsi boşaldıysa öğrenci 2. adımda kalır ve `nothing_read` yerine
     çelişki mesajını görür (istemci kodu `read_conflict`). Dakikada 3. adımdaki gibi görsel numarası
     (`#N`, HEIC görseller de sayılır) ve okunan değer yazılır; sanatçı, şarkı ve türde çelişki metni.
     Görseller önbellekten atılmaz ve "Tekrar dene" gösterilmez (aynı sayfalar yeniden birleşirdi);
     yanlış görsel ✕ ile kaldırılıp “Görselleri oku”ya basılınca önbellekteki sayfalar yeniden
     birleşir. Kalan görsellerin hepsinin sayfası önbellekteyse Gemini'ye yeni istek gitmeden 3. adım
     açılır; kümede boş (ya da Wrapped olmayan) görsel varsa o önbellekte olmadığı için yeniden
     gönderilir ve yeniden ücretlendirilir.
   - Görsel kaldırılınca kaydı silinir; "Temizle" ya da tüm görselleri değiştirmek önbelleği boşaltır.

   Kabul edilen uç durum: öğrenci 3. adımdan dönüp yeniden okuttuğunda önbelleğe girmemiş boş görsel
   yeniden gönderilir. O görselde ölümcül bir hata (günlük bütçe, `rate_limited` vb.) çıkarsa, diğer
   bütün sayfalar önbellekte olsa da okuma durur ve 3. adım açılmaz. Çözüm: o boş görseli kaldırıp
   yeniden okutmak.
3. **Rota** (`src/app/api/gorsel-oku/route.ts`): Origin ve IP kapısı (`guardRequest`), sıkı
   `Content-Type` (JPEG/PNG/WebP), `Content-Length` ve okurken bayt sınırı.
4. **Çekirdek** (`src/server/image-read.ts`): yükleme açık mı → okuyucu var mı → sihirli bayt
   (bildirilen türle aynı olmalı) → IP ani yük sınırı → IP saatlik sınırı (istek başına) → süreç
   eşzamanlılık yuvası → okuyucu (her gerçek Gemini çağrısından hemen önce günlük site bütçesinden 1
   düşer) → temizleme → olay.
5. **Okuyucu** (`src/server/gemini.ts`): model başına tek `generateContent` çağrısı (durumsuz uç
   nokta; sunucuda etkileşim saklayan Interactions API kullanılmaz). Yanıt JSON şemasıyla
   (`responseJsonSchema`) sınırlanır, `thinkingLevel: "low"`, görsel `MEDIA_RESOLUTION_HIGH`.
   Birincil model (`GEMINI_MODEL`, varsayılan `gemini-3.5-flash-lite`) 404 (kaldırılmış ya da
   bilinmeyen model), 429, 5xx (500/502/503/504), deneme süresi aşımı ya da ağ hatası verirse hemen yedek
   model (`GEMINI_FALLBACK_MODEL`, varsayılan `gemini-3.6-flash`; boş değer kapatır) denenir: 429'dan sonra
   kısa rastgele bekleme, diğerlerinde bekleme yok. Birincil deneme en fazla 12 sn, yedek kalan bütçeyi
   alır (toplam 30 sn).
6. **Temizleme** (`src/server/wrapped-read-sanitize.ts`) ve **birleştirme**
   (`src/lib/wrapped-read/merge.ts`): aşağıda.
7. **Kontrol ekranı**: taslak (`OcrDraft`) eskisiyle aynı şekildedir; `src/lib/upload-form.ts`
   kilitleri uygular.

## Kilit kuralı

- Görselden okunan **her** değer kontrol ekranında kilitlidir: düzenlenemez, silinemez. Taslakta
  boş olmayan her değer `confidence: "high"` taşır; `"low"` hiç üretilmez.
- Öğrenci yalnızca **okunan listelerdeki boş alanları (eksik sıra, şarkı adı ya da sanatçısı)**
  doldurabilir: listenin içindeki okunamayan yuva, okunan satırdaki eksik şarkı adı ya da sanatçısı ve
  listenin sonundaki eksik sıralar (`canAddListRows`).
- Okunmayan bölüm kapalıdır (`readSections`): satırı, ekleme düğmesi ve yazılabilir alanı yoktur;
  öğrenci ilgili kartın ekran görüntüsünü “Görselleri değiştir” ile ekleyip yeniden okutur.
  - Sanatçı (zorunlu): en az bir ad okunmadıysa gönderim kapalıdır.
  - Şarkı (isteğe bağlı): ne ad ne sanatçı okunduysa şarkısız gönderilir.
  - Dakika (zorunlu): hiçbir koşulda yazılamaz; okunmadıysa gönderim kapalıdır.
  - Tür (isteğe bağlı): hiçbir koşulda yazılamaz; okunmadıysa boş gönderilir.
- Bölüm notları kart eklemenin yetmediği durumu da söyler: birleştirme görsellerin uzlaşmasını ister
  ve okunan sayfa önbellekte kalır, bu yüzden bulanık ya da yanlış görsel (5 görsel seçiliyse
  gereksiz biri) çıkarılmalıdır. Görseller bölüm için değer okuduğu hâlde birleştirme attıysa
  (`detectReadConflicts`: dakika, sanatçı, şarkı, tür) not "okunamadı" yerine çelişkiyi söyler.
- Zorunlu bölüm okunmadıysa uzun mesaj bölümün notunda, gönder düğmesinin yanında yalnız kısa
  neden durur. Düğme `aria-disabled` olur (odaklanabilir, nedeni `aria-describedby` ile okunur);
  basınca ya da formda Enter'a basınca gönderilmez, odak uyarıya taşınır. Site güncellendiğinde
  (eski sekme) yenileme uyarısı aynı şekilde çalışır.
- Okunmayan bölüm düzeltme sayısında (`ocrCorrections`) dokunulmamış sayılır (0); taslaktaki boş
  yuvaları silinmiş sayılmaz.
- Bu kural yalnız istemcidedir; sunucu neyin okunduğunu bilmez (elle giriş yöntemi yine reddedilir).
- Belirsiz okuma kilitli tahmin değil, **boş yuva** olur: okunaksız, kısmen gizli, görsel kenarında
  kesik ya da "…"/"..." ile biten metin. Model bunu `legible: false` ile bildirir; temizleme ayrıca
  üç noktayla biten değeri boşaltır.
- Kilit **hiçbir koşulda** açılmaz. Görselden okunan iki değer çakışırsa tekrar hatası düzenlenebilir
  satıra (okunamayan yuva ya da öğrencinin sonradan eklediği satır; şarkıda düzenlenebilir alan) düşer, kilitli satıra
  asla. Hata yine de kilitli alana düşerse (istemci ya da sunucu doğrulaması) form düzeyinde "“Görselleri
  değiştir” ile farklı ekran görüntüleri seçip yeniden okut" mesajı gösterilir (`withLockedFieldErrorsAsFormError`). Temizleme
  gönderimin reddedeceği değerleri (çok uzun, anahtarı boş, tekrar eden) zaten boşalttığı için bu
  emniyet ağı pratikte devreye girmez.

## Temizleme ve birleştirme

Temizleme (görsel başına):

- Metin Unicode NFC'ye çevrilir; kontrol ve sıfır genişlikli karakterler atılır, boşluklar katlanır.
- Sıra öneki yalnızca `<sıra>.`, `<sıra>)` ya da `#<sıra>` + boşluk biçimindeyse ve o yuvanın sırasıyla
  aynıysa atılır. Çıplak "5 " öneki atılmaz ("5 Seconds of Summer" korunur).
- Okunaksız ya da boş değer `""` (şarkı sanatçısı `null`) olur. `MAX_NAME_LENGTH` (tür:
  `MAX_GENRE_LENGTH`) aşan değer okunamadı sayılır. Uzunluk her yerde aynı ölçüyle, gönderim şemasının
  (zod `.max`) kullandığı UTF-16 birimiyle (`.length`) ölçülür; emojili bir ad kod noktası olarak
  sınırın altında, UTF-16 olarak üstündeyse okunamadı olur.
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
| IP (IPv6'da /64) ani yük | dakikada 120, 120'lik ani yük (süreç içi) | `rate_limited` (429) |
| IP saatlik | 1000 istek (`image_read`, veritabanı) | `rate_limited` (429) + `rate_limited` olayı |
| Günlük site bütçesi | `GEMINI_DAILY_IMAGE_LIMIT` = günde en fazla Gemini çağrısı (varsayılan 10 000, `image_read_daily`) | `read_unavailable` (503) + `parse_fail { reason: "daily_budget" }`; sayaç her gün 00:00 UTC'de (TSİ 03:00) sıfırlanır, o zamana kadar yeni yükleme yapılamaz |
| Eşzamanlılık | süreç başına 48 çağrı (`IMAGE_READ_CONCURRENCY`), en fazla 200 bekleyen, en fazla 15 sn bekleme | `read_busy` (503, `Retry-After: 5`) + `parse_fail { reason: "busy" }` |
| Okuma süresi | 30 sn (birincil en fazla 12 sn + yedek kalan süre) | `read_failed` (502) |

Günlük bütçe yalnızca gerçek Gemini çağrısı için ve eşzamanlılık yuvası alındıktan sonra harcanır:
birincil + yedek deneme 2 sayılır; meşgul (`read_busy`), sırada beklerken iptal edilen, çağrıdan önce
iptal edilen ya da geçersiz görsel 0 sayılır. IP kovası (`image_read`) ise istek başına sayar.

Model başına tek deneme; aynı model yeniden denenmez. Yedek yalnızca 404, 429, 500, 502, 503, 504,
deneme süresi aşımı ya da ağ hatasından sonra ve en az birkaç saniye kaldıysa denenir. 429 gövdesi ücretsiz
katman kotası gösteriyorsa (`quotaId` / `quotaMetric` içinde "FreeTier" / "free_tier") süreç başına bir
kez `gemini_free_tier_key` kodu günlüğe yazılır (gövde ve anahtar yazılmaz); istek
`read_unavailable` olur. İstemci görsel başına 55 sn bekler (15 sn sıra + 30 sn okuma + yükleme ve veritabanı için 10 sn pay). Hata eşlemesi:
`busy` → `read_busy`; `quota`, `config`, `daily_budget` → `read_unavailable`; `timeout`, `upstream`,
`blocked`, `invalid_response` → `read_failed`. İstemci tarafında `invalid_image` ya da çözülemeyen görsel
yalnız o görseli "Okunamadı" yapar; otomatik yeniden denemeler bittikten sonraki diğer hatalar tüm
okumayı durdurur ve 2. adımda hata paneli gösterilir. `read_busy`, `read_failed`, `rate_limited`,
`read_unavailable` ve `nothing_read` için panelde "Tekrar dene" vardır; çelişki durağında
(`read_conflict`) yoktur. Her hatada "Farklı görsel seç" de vardır.
`read_unavailable` panelinde ayrıca "Ana sayfaya dön" bağlantısı bulunur.

Okuma kapalıysa (`GEMINI_API_KEY` boş ya da yapılandırma hatalı; hata günlüğe yazılır) 2. adımda
görsel seçici yoktur: "Görsel okuma şu an kullanılamıyor. Biraz sonra tekrar dene." mesajı, "Tekrar
dene" (sayfa verisini sunucudan yeniden ister) ve "Ana sayfaya dön" gösterilir. Elle giriş yoktur.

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
GEMINI_API_KEY=... npm run read:eval -- --model gemini-3.5-flash-lite --fallback-model gemini-3.6-flash \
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

### Son ölçüm (2026-12-03, ücretli anahtar)

43 görsel: uydurma adlı fixture'lar ve gerçek Wrapped ekran görüntüleri (yalnızca toplu sonuç).

| Model | Kapsam | Kilitli-yanlış | Okunamadı | Fazladan | Süre |
| --- | --- | --- | --- | --- | --- |
| `gemini-3.5-flash-lite` | %99,1 | 1 | 1 | 0 | görsel başına 1,3–4,6 sn |
| `gemini-3.6-flash` | aynı (aynı tek hata) | 1 | 1 | 0 | p50 3,3 sn, en çok 6,3 sn |
| `gemini-3.8-flash` | — | — | — | — | 4–45 sn, sık 45 sn zaman aşımı; şu an kullanılamaz |

Tek kilitli-yanlış değer, adı yandaki sütuna taşan kasıtlı zor bir uydurma fixture'dır. Karar: birincil
`gemini-3.5-flash-lite`, yedek `gemini-3.6-flash`.

## Testler

| Test | Ne yapar |
| --- | --- |
| `tests/unit/wrapped-read-sanitize.test.ts` | Temizleme kuralları |
| `tests/unit/wrapped-read-merge.test.ts` | Birleştirme önceliği, çelişki → okunamadı, okunamayan görseller |
| `tests/unit/gemini-reader.test.ts` | İstek gövdesi, yanıt ayrıştırma, hata eşleme, yedek modele geçiş (404, 503, süre aşımı), yedeğin kapanması, çağrı başına bütçe kancası, ücretsiz katman 429'u, iptal, anahtarın/gövdenin hata ve günlüğe girmemesi |
| `tests/unit/gemini-config.test.ts` | `GEMINI_*` ayarları |
| `tests/unit/wrapped-read-prepare.test.ts` | Boyut hesabı ve kodlama denemeleri |
| `tests/unit/wrapped-read-client.test.ts` | İstemci hata eşlemesi, zaman aşımı, iptal, otomatik yeniden deneme |
| `tests/unit/image-read-route.test.ts` | Rota: tür, bildirilen ve akan bayt sınırı (gövde okunmadan 413), durum kodları, `Retry-After` |
| `tests/unit/read-run.test.ts` | Okuma akışı: boş sayfa önbelleğe girmez, `nothing_read` görselleri atar, çelişki durağı (dakika, sanatçı, şarkı, tür) önbelleği korur ve görsel kaldırılınca (kalan sayfaların hepsi önbellekteyse) yeni istek olmadan 3. adıma geçer, HEIC'li `#N` numarası (2. ve 3. adım), iptal / yeni okuma / ölümcül hata korumaları |
| `tests/unit/upload-form.test.ts` | Kilit kuralı: tekrar hatası düzenlenebilir satırda, kilitli alana düşen hata form düzeyinde |
| `tests/integration/image-read.test.ts` | Çekirdek: sınırlar, `read_busy`, çağrı başına bütçe (yedek 2, meşgul/iptal 0), olaylar (içerik yok), hata eşleme |
| `tests/e2e/app.spec.ts` | Görsel okuma akışı (`page.route` ile hazır yanıtlar), kilitli satırın okunamayan yuvaya yazılan aynı adla açılmaması, önbellek (ikinci görsel tek yeni istek) ve sahte okuyucuyla gerçek rota |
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
