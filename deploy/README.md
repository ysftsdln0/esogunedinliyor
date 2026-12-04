# ESOGÜ Wrapped dağıtımı

Uygulama Linux sunucuda Docker Compose ile çalışır. Sunucudaki Nginx, HTTPS isteklerini `127.0.0.1:3000` adresine iletir. PostgreSQL 17 yalnızca Compose’un iç ağındadır ve veriyi `postgres-data` isimli volume’da saklar.

## Hazırlık

- Docker Engine ve `docker compose` eklentisini kur. `docker version` ve `docker compose version` ile kontrol et.
- Alan adını sunucuya yönlendir. DNS’te `AAAA` kaydı varsa IPv6 üzerinden de 80 ve 443 portlarının erişilebilir olması gerekir.
- Sunucudaki Nginx ve Certbot’u kullan. `3000` portunun loopback üzerinde bu uygulamaya ayrılabileceğini kontrol et.

Repo kökünde, ilk kurulumda `.env` dosyasını oluştur.

```sh
umask 077
cp -n .env.example .env
chmod 600 .env
openssl rand -base64 48
openssl rand -hex 32
```

İlk rastgele değeri `APP_SECRET`, ikinciyi `POSTGRES_PASSWORD` olarak kullan. Hex veritabanı parolası URL kodlaması gerektirmez. Başka bir parola kullanırsan `DATABASE_URL` içindeki kullanıcı ve parola bileşenlerini gerektiğinde URL kodla. Compose değerleri `.env` üzerinden okur. Kabukta aynı isimle tanımlı değişkenler dosyadaki değerlerin önüne geçer.

| Değişken | Üretim ayarı |
| --- | --- |
| `NODE_ENV` | `production`. Compose uygulama ve araç konteynerlerinde bu değeri sabitler. |
| `POSTGRES_DB`, `POSTGRES_USER` | Başlangıç veritabanı ve rol adı. Örneğin `esoguwrapped` ve `wrapped`. Bunlar boş volume ilk başlatılırken kullanılır. |
| `POSTGRES_PASSWORD` | Veritabanı rolünün rastgele parolası. Mevcut volume’da parolayı değiştirmek için PostgreSQL rolünün parolasını da güncelle. |
| `DATABASE_URL` | `postgres://<rol>:<parola>@db:5432/<veritabanı>`. Yukarıdaki üç değerle eşleşmeli. |
| `POSTGRES_PORT` | Yerel geliştirme Compose dosyasının host portu. Üretim Compose bunu okumaz. |
| `DATA_SOURCE` | Canlı PostgreSQL verisi için boş bırak. `demo` önizleme içindir. |
| `APP_SECRET` | `openssl rand -base64 48` çıktısı. Oturum, istek doğrulama ve ALTCHA bot doğrulamasının imza anahtarlarında kullanılır. Değişirse mevcut panel oturumları ve açık doğrulama kutuları geçersiz olur. |
| `APP_ORIGIN` | `https://<alan-adı>` biçiminde kamusal origin. URL yolu ve sorgu ekleme. |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | Server Action anahtarı; `openssl rand -base64 32` çıktısı. Next bu anahtardan derlemede Server Action kimliklerini türetir ve anahtarı derleme çıktısına (`.next/server/server-reference-manifest.*`) yazar. Çalışan sunucu ortamda `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` doluysa onu, değilse derleme çıktısındakini kullanır (`process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \|\| manifest.encryptionKey`, Next `encryption-utils.js`): çalışma anındaki değer derlenmiş anahtarı ezer. Bu depoda Compose değeri yalnızca `app` imajının derleme aşamasına build arg olarak verir: `app` servisinin `environment` listesinde yoktur, `env_file` kullanılmaz ve `.env` imaja girmez (`.dockerignore`), yani çalışan konteyner anahtarı derleme çıktısından okur. Anahtar imajın içindedir: imajı paylaşma. Kurallar: çalışma anında da verilirse değeri build arg ile birebir aynı olmalı; ikisi de aynı `.env` satırından gelmeli. **Yapma:** değişkeni `app` servisine `environment`, `env_file`, override dosyası ya da `docker run -e` ile ayrıca farklı bir değerle verme; `.env`'deki anahtarı değiştirip `--build` olmadan yeniden başlatma (çalışma anına verilmişse derlenen anahtarla ayrışır). **Yayınlar arasında aynı kalmalı.** Aynı kalırsa yeni sürüm, yayından önce açılmış sekmelerin gönderim, bot doğrulaması, hikâye verisi ve panel çağrılarını tanır. Yine de derleme kimliği değiştiği için eski sekmedeki başarılı gönderim (kart çerezi yazılır) ve panelde silme (`updateTag`) tam sayfa yüklemesiyle bitebilir: işlem sunucuda tamamlanır, ama başarı ekranı ya da silme bildirimi görünmeden kaybolabilir. Boşsa Next her derlemede yeni anahtar üretir ve her yayın o an açık sekmeleri bozar; bu sekmeler “Site güncellendi. Devam etmek için sayfayı yenile.” uyarısını ve “Sayfayı yenile” düğmesini gösterir. Anahtarı ilk kez eklemek ya da değiştirmek de o an açık sekmeleri son bir kez aynı şekilde bozar. Ekledikten ya da değiştirdikten sonra `docker compose up -d --build` ile yeniden derle. |
| `TRUST_PROXY` | `1`. Nginx, uygulamanın okuduğu `X-Real-IP` başlığını TCP bağlantısının adresinden yazar. |
| `KVKK_CONTROLLER_NAME`, `KVKK_CONTACT` | Aydınlatma metnindeki veri sorumlusu adı ve iletişim bilgisi. Her ikisi de dolduğunda yükleme açılabilir. |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Spotify uygulamasının Client Credentials bilgileri. Yalnızca sunucu kullanır. Bunlar boşsa katalog eşleştirmesi ve kapak görselleri atlanır; sonradan eklenirse eski satırlar için `covers-backfill` aracını çalıştır (bkz. “Eski satırların kapakları”). |
| `ADMIN_PASSWORD_HASH` | Aşağıdaki komutun ürettiği scrypt özeti. Boşsa panel girişi kapalıdır. |
| `GEMINI_API_KEY` | Görsel okuma için Google Gemini API anahtarı (yalnızca sunucu kullanır). Elle giriş olmadığı için **zorunludur**: boşsa görsel okuma kapalıdır, 2. adım “Görsel okuma şu an kullanılamıyor” der ve kimse Wrapped yükleyemez. Kurulum için aşağıdaki “Görsel okuma (Google Gemini)” listesine bak. |
| `GEMINI_MODEL` | Boş bırak (`gemini-3.5-flash-lite`) ya da başka bir model adı; yalnızca `a-z 0-9 . -` karakterleri kabul edilir. |
| `GEMINI_FALLBACK_MODEL` | Birincil model 404 (kaldırılmış ya da bilinmeyen model), 429, 5xx, süre aşımı ya da ağ hatası verince hemen denenen yedek model. Tanımsızsa `gemini-3.6-flash`; `.env`'de boş değer (`GEMINI_FALLBACK_MODEL=`) yedeği kapatır. Birincil modelle aynıysa yok sayılır. |
| `GEMINI_DAILY_IMAGE_LIMIT` | Tüm sitenin günde en fazla Gemini çağrısı. Her gerçek çağrı bir sayılır; birincil model düşüp yedek denenirse o görsel 2 harcar. Meşgul, iptal edilen ya da geçersiz istek harcamaz. Boşsa `10000`. Dolunca sayaç sıfırlanana kadar yeni yükleme yapılamaz: okuma `read_unavailable` döner ve 2. adım “Görsel okuma şu an kullanılamıyor. Biraz sonra tekrar dene.” der (elle giriş yoktur). Sayaç her gün 00:00 UTC’de (Türkiye saatiyle 03:00) sıfırlanır; pencere kayan değil, takvim günüdür. |
| `MOCK_EXTERNAL`, `NOW_OVERRIDE` | Üretimde satırları kaldır veya boş bırak. Sahte dış servisler, kolay ALTCHA zorluğu ve sabit saat geliştirme ve E2E içindir. |

Eski kurulumdan geliyorsan `.env` içindeki `TURNSTILE_SITE_KEY` ve `TURNSTILE_SECRET_KEY` satırlarını sil; artık okunmazlar.

## Görsel okuma (Google Gemini)

Öğrencinin seçtiği ekran görüntüsünü tarayıcı küçültüp JPEG'e çevirir (EXIF ve konum bilgisi atılır) ve `POST /api/gorsel-oku` ile bu sunucuya gönderir. Sunucu görseli Google Gemini API'nin durumsuz `generateContent` uç noktasına iletir, yanıtı şemayla doğrular, temizler ve yalnızca metni döner. Görsel diske, veritabanına veya günlüğe yazılmaz. Ayrıntılar: [`docs/gorsel-okuma.md`](../docs/gorsel-okuma.md).

Sahip kontrol listesi:

1. Faturalandırması açık bir Google Cloud projesi kullan. Ücretsiz katman koşulları kişisel veri gönderilmesini yasaklar; kod ücretsiz katmanı varsaymaz.
2. Bir API anahtarı oluştur ve yalnızca Generative Language API ile sınırla; istersen sunucunun çıkış IP'siyle de sınırla.
3. AI Studio → Logs: proje için günlük kaydını **kapat**. 2026-10-26 ve sonrasında oluşturulan projelerde varsayılan olarak açıktır ve kayıtlar 55 güne kadar tutulur. Günlükleri veya veri kümelerini Google ile paylaşma, Contributor Tier'a katılma.
4. `.env` içine `GEMINI_API_KEY` (gerekirse `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`, `GEMINI_DAILY_IMAGE_LIMIT`) yaz ve `docker compose up -d --build` ile yeniden derle.
   Sunucu günlüğünde `gemini_free_tier_key` görürsen anahtar faturalandırılmamış (ücretsiz katman) bir projeye aittir: anahtarı ücretli projeninkiyle değiştir.
5. İsteğe bağlı: Google Cloud'da bütçe uyarısı kur.

Sınırlar: görsel başına en fazla 900 KB (Nginx `client_max_body_size 1m` altında kalır); IP (IPv6'da /64) başına dakikada 120 (süreç içi ani yük) ve saatte 1000 görsel (veritabanı); süreç başına aynı anda 48 Gemini çağrısı, en fazla 200 istek sırada ve en fazla 15 sn bekleme (dolarsa `read_busy`: HTTP 503, `Retry-After: 5`; tarayıcı görsel başına iki kez kendiliğinden yeniden dener); görsel başına 30 sn okuma süresi (birincil model en fazla 12 sn, kalan süre yedek modelin; model başına tek deneme); sitenin günlük Gemini çağrısı bütçesi `GEMINI_DAILY_IMAGE_LIMIT`. Her görsel en az bir POST'tur; bir öğrenci en fazla 5 görsel okutur. Panel “Görsel okuma (Gemini)” satırında son 24 saatin başarılı okuma (`parse_ok`) ve hata (`parse_fail`) sayılarını gösterir; olaylarda yalnızca yanıtı veren model, yedeğin kullanılıp kullanılmadığı, süre ve neden kodu durur.

**Üretim proxy'si:** Görsel okuma IP başına POST sayısını artırır (öğrenci başına en fazla 5 okuma POST'u + yeniden denemeler + gönderimin 2 POST'u). `deploy/nginx.conf.example` bu yüzden `rate=600r/m`, `burst=300` ve `limit_conn 60` kullanır. Üretimdeki Nginx bu sınırları kullanıyorsa aynı değişikliği orada da yap ve `sudo nginx -t && sudo systemctl reload nginx` ile yeniden yükle; aksi hâlde kampüs NAT'ının arkasındaki öğrenciler okuma sırasında Nginx'ten `429` alır.

## Tarayıcı yalnızca bu sunucuyla konuşur

Ziyaretçinin tarayıcısı hiçbir üçüncü tarafa istek göndermez. CSP bunu zorlar: `img-src 'self' data: blob:`, `connect-src 'self'`, `frame-src 'none'`; hiçbir direktifte dış host yoktur.

- **Kapaklar.** Spotify araması sunucudan yapılır ve yalnızca sanatçı/şarkı adı taşır. Bulunan kapak adresi yalnızca `https://i.scdn.co/image/<hex>` biçimindeyse sunucu onu gönderim kaydedildikten sonra indirir: yönlendirme izlenmez, 4 sn zaman aşımı, en fazla 1 MiB, `Content-Type` ve magic byte JPEG/PNG/WebP olmalı. Baytlar `cover_images` tablosunda saklanır ve `/kapak/<id>` yolundan bir yıl `immutable` önbellek ve `ETag` ile sunulur. Yanıt indirmeyi en fazla 1,5 sn bekler, kalan indirmeler yanıttan sonra biter. İndirme başarısızsa kart kapaksız (duotone) görünür ve panelde `cover_fetch_fail` olayı oluşur. Hiçbir gönderimin başvurmadığı kapaklar saatlik temizlikte silinir.
- **Kontrol ekranı kapak önizlemesi.** `POST /api/kapak-onizleme` yalnızca ad alır ve katalog satırı (`artists` / `tracks`) yaratmaz. Yerel katalogdaki ad için kalıcı `/kapak/<id>` döner; yalnızca Spotify'da bulunan adın kapağı `cover_previews` tablosunda 24 saat tutulup `/kapak/onizleme/<id>` ile sunulur ve saatlik temizlikte silinir. Sınırlar: IP (IPv6'da /64) başına dakikada 20 istek, saatte 3000 ad, süreç başına aynı anda 4 önizleme; Spotify aramaları (bulundu ve bulunamadı) 24 saat bellekte önbelleklenir ve bu önbellek gönderimle ortaktır, yani kontrol ekranında aranan ad gönderimde Spotify'a yeniden gitmez; kapaklar gönderim kuyruğundan ayrı küçük bir kuyrukla (2 eşzamanlı, en fazla 50 sırada) indirilir. Sınırda önizleme kapaksız kalır, gönderim etkilenmez.
- **Eski satırların kapakları.** Bu sürüme geçince ve Spotify anahtarlarını sonradan eklediğinde bir kez çalıştır. Anahtarlar boşken gelen gönderimlerin sanatçı/şarkı satırları Spotify ile eşleşmez (`spotify_id` ve kapak kaynağı boş kalır); anahtarları eklemek bu satırları kendiliğinden düzeltmez. Komut iki adımı sırayla yapar:

  1. *Spotify yeniden eşleştirmesi.* En az bir gönderimin başvurduğu ve `spotify_id`'si boş sanatçı/şarkılar gönderim akışının aynı arama ve kabul kurallarıyla yeniden aranır. Spotify'a yalnızca sanatçı ve şarkı adı gider. Eşleşen satıra `spotify_id`, Spotify'daki ad ve kapak kaynağı yazılır. Bulunan `spotify_id` başka bir satırda zaten varsa (aynı sanatçı iki farklı yazımla) satırlar birleştirilmez, istatistik değişmez: o satıra `spotify_id` yazılmaz, yalnızca kapak kaynağı yazılır ve `çakışma` olarak sayılır. Bulunan, bulunamayan ve çakışan satırlar `spotify_checked_at` ile işaretlenir ve sonraki çalıştırmalarda bir daha aranmaz. Spotify'a ulaşılamayan satırlar işaretlenmez, bir sonraki çalıştırmada yeniden denenir. Aramalar sırayla yapılır; kısa `429` yanıtında `Retry-After` kadar (en fazla 30 sn), ağ ve `5xx` hatalarında artan aralıklarla beklenip 4 kez daha denenir. `Retry-After` 30 sn'den uzunsa veya Spotify kotanın dolduğunu (`QUOTA_EXCEEDED`) bildirirse beklenmez, eşleştirme hemen durur (bkz. “Spotify geliştirme kotası”). Spotify art arda 5 satırda yanıt vermezse (yanlış anahtar, kesinti) eşleştirme durur.
  2. *Kapak indirme.* Kaynak adresi olup kapağı saklı olmayan her satırın kapağı indirilir (yalnızca eksikler).

  Tekrar çalıştırmak güvenlidir. `database` ağı internal olduğu için bu araç servisi `default` ağına da bağlanır:

  ```sh
  docker compose --profile tools run --rm --build covers-backfill
  ```

  Çıktı iki özet satırıdır, ör. `Spotify eşleştirme: 120 aday, 104 eşleşti, 12 bulunamadı, 3 çakışma, 1 hata.` ve `Kapak doldurma: 107 eksik, 107 indirildi, 0 başarısız.` Çıkış kodu `0` başarı, `2` eşleştirme hatası veya başarısız indirme (komutu sonra yeniden çalıştır), `3` Spotify anahtarları `.env` içinde tanımlı değil. Kodu `3` olduğunda eşleştirme yapılmaz, yalnızca kaynak adresi bilinen kapaklar indirilir. Daha önce bulunamayan satırları yeniden aratmak için (ör. sanatçı Spotify'a sonradan eklendiyse):

  ```sh
  docker compose --profile tools run --rm --build covers-backfill npm run covers:backfill -- --retry-not-found
  ```

  `--retry-not-found` başta `spotify_id`'si boş tüm satırların işaretini (`spotify_checked_at`) siler, sonra hepsini sırayla arar. Bu çalıştırma Spotify engeline takılırsa (çıkış kodu `2`, özet satırında `429`) engel bitince, art arda 5 hatayla durursa (çıkış kodu `2`, özet satırında `Spotify'a art arda ulaşılamadı`) Spotify'a erişim düzelince komutu **bayraksız** (`--retry-not-found` olmadan, yukarıdaki düz komutla) yeniden çalıştır; iki durumda da özet satırı bunu yazar. Bayraksız çalıştırma yalnızca henüz denenmemiş ve hatalı kalan satırları arar, kaldığı yerden sürer. Bayraklı komutu tekrarlamak her seferinde aynı ilk satırlardan başlar ve kotayı onlara harcar.

  Şarkı eşleştirmesini gevşeten sürüme (çok sanatçılı satırlar, ör. Wrapped'ın yazdığı `Drake, Young Thug, 21 Savage`; Spotify'da ` - …` ekiyle duran adlar) geçtikten sonra yukarıdaki `--retry-not-found` komutunu bir kez çalıştır; eski kuralın reddettiği satırlar böylece kapaklarını alır. Eşleşen şarkılar, bugün de olduğu gibi Spotify'daki kendi adıyla görünür (ör. `muamma` satırı `muamma - ulubatlı` olur). Eşleştirme artık boşluk farklarını (`Aşkizi` ↔ `Aşk İzi`, `LilZey` ↔ `Lil Zey`), küçük yazım hatalarını, farklı sanatçı sırasını, künyede adı geçen birincil olmayan sanatçıyı ve `...` ile kısaltılmış adları da kabul eder; Spotify'ın ilk 5 sonucuna bakılır. Alan süzgeçli arama (`track:… artist:…`) uygun sonuç bulamazsa serbest metinle (`<şarkı> <sanatçı>`) bir kez daha aranır; bu sürüme geçince de `--retry-not-found` komutunu bir kez çalıştır. Kabul edilen adaylar arasından ilki değil, adı en yakın olan seçilir (önce tam aynı ad, sonra ` - …` eki atılmış hâli, sonra yakın yazımlar; eşitlikte birincil sanatçı, künyede yalnızca adı geçen sanatçıdan önce gelir). Kullanıcının yazmadığı remix, hızlandırılmış/yavaşlatılmış, karaoke ve enstrümantal sürümler hiç kabul edilmez; canlı, akustik ve remaster sürümler kabul edilir. Yalnızca sayısı farklı adlar (`Yalnızlık 1` ↔ `Yalnızlık 2`) eşleşmez. `--retry-not-found` yalnızca `spotify_id`'si boş satırları yeniden arar: bu kurallardan önce yanlış sürüme eşleşmiş satırlar kendiliğinden düzelmez.

- **Spotify geliştirme kotası.** Spotify uygulaması Development Mode'dayken istek kotası Client ID başına değil geliştirici hesabı başınadır: aynı hesabın tüm Client ID'leri tek kotayı paylaşır, bu yüzden gerçek anahtarlarla yapılan yerel çalıştırmalar (`npm run dev`, `covers:backfill`) üretimle aynı kotayı tüketir. Kota dolduğunda (`429`, ör. `QUOTA_EXCEEDED` ve saatlerce süren `Retry-After`) sunucu `Retry-After` bitene kadar (başlık yoksa 30 sn, en fazla 24 saat) Spotify'a hiç istek göndermez ve günlüğe bir kez `spotify_blocked reason=… wait_s=…` yazar (eşzamanlı daha uzun bir `429` engeli uzatırsa satır yeni kalan süreyle bir kez daha yazılır); site desenli kapaklarla çalışmaya devam eder, süre dolunca eşleştirme kendiliğinden yeniden başlar. Bu arada kaydedilen satırlar Spotify ile kesin sonuçla aranmadığı için işaretlenmez; sonradan bayraksız düz `npm run covers:backfill` (Docker'da `docker compose --profile tools run --rm --build covers-backfill`) onları bulur. `covers:backfill` da engele takılınca durur, çıkış kodu `2` olur ve özet satırı ne zaman yeniden çalıştırılacağını UTC saat ve kalan dakika olarak yazar, ör. `Spotify kota/hız sınırına takıldı (429); eşleştirme durdu, kalan 85 aday denenmedi. 2026-12-03 21:30 UTC sonrasında (yaklaşık 242 dk sonra) komutu bayraksız (--retry-not-found olmadan) yeniden çalıştırın; kalan adaylardan sürer.` Art arda 5 hatayla durduğunda da özet aynı öneriyi yazar: `Spotify'a art arda ulaşılamadı; kalan 2 aday denenmedi. Spotify'a erişim düzelince komutu bayraksız (--retry-not-found olmadan) yeniden çalıştırın; kalan adaylardan sürer.`
- **Bot doğrulaması.** Cloudflare Turnstile yerine kendi sunucumuzda çalışan ALTCHA (proof-of-work) kullanılır. Widget betiği uygulama paketiyle aynı origin’den gelir, meydan okuma bir Server Action ile alınır (ayrı API yolu yok), çözüm tarayıcıda Web Worker’larda hesaplanır. Meydan okuma 10 dakika geçerlidir ve bir kez kullanılabilir (kullanılan imzaların özeti `bot_check_replays` tablosunda süre dolana kadar tutulur, temizlik siler). Başarısız doğrulamalar IP başına saatte 10 ile sınırlıdır.
- **Zorluk.** Deneme başına PBKDF2-SHA256 1000 yineleme, gizli sayaç 1200–3000 (`src/server/bot-check.ts`). Ölçüm (Playwright Chromium, gerçek widget, Apple M3 Max, 1 worker, 9 çözüm): en az 120 ms, ortalama 202 ms, en çok 283 ms; 4 worker’la 105/178/252 ms. Chromium’un CPU yavaşlatması worker’lara uygulanmadığı için düşük uç telefon ölçülemedi; tek çekirdek farkı yaklaşık 8× (Cortex-A55 sınıfı) varsayımıyla tahmin 1,0 / 1,6 / 2,3 sn. Gerçek telefonda ölçüp gerekirse sayaç aralığını değiştir; süre aralıkla doğru orantılıdır.
- **Kapak indirme kuyruğu.** Kapak indirmeleri süreç genelinde tek bir kuyruktan geçer: tüm gönderimler toplamında aynı anda en fazla 4 indirme, sırada en fazla 500 kapak. Aynı sanatçı/şarkı için çalışan veya sırada bekleyen indirme varsa ikinci gönderim yenisini başlatmaz, onu bekler; sırası gelen kapak bu arada saklandıysa indirilmez. Sıra doluysa yeni kapak sıraya alınmaz, `cover_fetch_fail` olayı `reason: queue_full` ile yazılır ve kart kapaksız görünür; `covers-backfill` aracı bu eksikleri sonradan tamamlar. Sınır süreç başınadır ve üretim modeli tek `app` kopyasıdır (Compose’ta `replicas` veya `--scale app=N` kullanma). Kopya sayısı artırılırsa eşzamanlı indirme sınırı kopya sayısıyla çarpılır ve kopyalar arasında tekilleştirme olmaz; aynı kapağın ikinci yazımı veritabanında yok sayılır, kaçanları backfill tamamlar.
- **POST hız sınırları.** İki katman vardır:
  - *Dış katman, Nginx.* Örnekteki ayar IP başına dakikada `600` POST (`burst=300 nodelay`) ve aynı anda `60` POST bağlantısıdır. Kampüs Wi-Fi’ı ve operatör CGNAT’ında yüzlerce öğrenci tek IP’yi paylaşır. Her öğrenci en fazla 5 görsel okuma POST'u (meşgulken otomatik yeniden denemeler ayrıca) ve gönderim için iki POST (doğrulama kutusunun meydan okuması + gönderim) kullanır. Bu katman yalnızca kaba dış sınırdır; tek NAT IP’sinin arkasındaki öğrenciler önce uygulamanın kendi IP başına görsel okuma sınırlarına takılır (aşağıdaki iç katman). Bir görsel okuması sıra beklemesiyle sunucuda ~45 sn sürebildiği (tarayıcı en fazla 55 sn bekler) için eşzamanlı bağlantı sınırı da yükseltildi. Eski `10r/m` (burst 10) ayarı aynı IP’nin arkasından aynı anda beşten fazla gönderim yapılınca `429` verirdi. Aynı IP’nin arkasında çok sayıda öğrenci aynı anda okuma yaparsa (yaklaşık 20 öğrenci × 3 paralel okuma) Nginx’in `limit_conn 60` sınırı uygulama sınırlarından önce devreye girebilir; bu durumda Nginx `429` döner, tarayıcı okuma hatası gösterir ve bir kez otomatik yeniden dener.
  - *İç katman, uygulama.* Başarılı gönderim IP başına günde 1000; reddedilen deneme saatte 60; başarısız bot doğrulaması saatte 10; görsel okuma saatte 1000 (bunlar veritabanında sayılır); görsel okuma ayrıca IP başına dakikada 120 (süreç belleğinde). Meydan okuma isteği IP başına dakikada 60’tır; bu sayaç süreç belleğinde tutulur, veritabanına yazmaz, süreç yeniden başlayınca sıfırlanır. Görsel okuma sınırları bir IP’nin arkasındaki gerçek kapasiteyi belirler: öğrenci başına 5 görselle dakikada 120 okuma yaklaşık 24 öğrenci/dakika, saatte 1000 okuma yaklaşık 200 öğrenci/saat demektir. Meşgul (`read_busy`) yanıtları ve otomatik yeniden denemeler de her iki sayaçtan düşer; aşırı yükte bir öğrenci 5’ten fazla okuma harcayabilir. Uygulama sınırları HTTP `429` değil, formda gösterilen `rate_limited` hatası döner. Veritabanı sayaçlı sınırlar panelde `rate_limited` olayı yazar, meydan okuma sınırı olay yazmaz.
  - *İzleme.* Nginx `429`’larını açılış günü düzenli kontrol et. Erişim günlüğünde dördüncü alan durum kodudur: `awk '$4 == 429' /var/log/nginx/wrapped.access.log | wc -l`. Kampüs saatlerinde gerçek kullanıcılar `429` alıyorsa `rate` ve `burst` değerini artır, `sudo nginx -t && sudo systemctl reload nginx` ile yeniden yükle.

Panel parolasını gizli istemde iki kez yaz. Docker seçeneği, araç imajındaki aynı `admin:hash` betiğini çalıştırır. Komutu kullanmadan önce tablodaki zorunlu `.env` değerlerini doldur.

```sh
docker compose run --rm --build --no-deps migrate npm run admin:hash --silent
```

Node.js 24 ve bağımlılıkların kurulu olduğu bir geliştirici makinesinde `npm run admin:hash --silent` da çalışır. Üretilen `scrypt:N:r:p:tuz:özet` satırını `.env` içindeki `ADMIN_PASSWORD_HASH` değerine yapıştır. Alanlar `:` ile ayrılır, tuz ve özet base64url biçimindedir. Değerde Compose’un değişken açtığı `$` karakteri bulunmaz.

## İlk başlatma ve Nginx

```sh
mkdir -p -m 700 backups
docker compose up -d --build
docker compose ps -a
docker compose logs migrate
curl -fsS http://127.0.0.1:3000/api/health
```

`migrate`, `db` sağlıklı olduktan sonra `drizzle/` altındaki bekleyen SQL migration’larını uygular. İlk migration `pg_trgm` uzantısını kurar. Uygulama, temizlik ve yedekleme migration tamamlandığında başlar. `migrate` için `Exited (0)` beklenir. Sağlık kontrolü `SELECT 1` çalıştırır ve `200 {"ok":true}` döndürür. Veritabanına erişilemediğinde yanıt `503 {"ok":false}` olur.

1. Let’s Encrypt sertifikası yoksa `/var/www/wrapped-acme/.well-known/acme-challenge` dizinini oluştur. Geçici bir HTTP sanal sunucusunda örnekteki `server_name` ile ACME `location` bloğunu kullan. Siteyi Nginx’in `http` bağlamında etkinleştir ve `sudo nginx -t && sudo systemctl reload nginx` çalıştır.
2. DNS yönlendirmesi tamamlandığında `sudo certbot certonly --webroot -w /var/www/wrapped-acme -d wrapped.example.com` ile sertifikayı al. Komutta gerçek alan adını kullan.
3. `deploy/nginx.conf.example` dosyasını HTTP bağlamında bir kez yüklenen bir konuma kopyala. Örneğin `/etc/nginx/conf.d/wrapped.conf` veya Debian’da `sites-enabled` üzerinden `/etc/nginx/sites-available/wrapped`. Örnek hostname ve sertifika yollarını değiştir. Geçici HTTP bloğunu kaldır. `sudo nginx -t && sudo systemctl reload nginx` çalıştır.
4. `sudo certbot renew --dry-run` ile yenilemeyi dene. Sertifika yenilendiğinde Nginx’i yeniden yükleyen bir Certbot deploy hook’u kullan. Siteyi HTTPS üzerinden aç. Yönetim paneli `https://<alan-adı>/panel` adresindedir.

Nginx, HTTP’yi HTTPS’ye yönlendirir ve sertifika yenilemesi için ACME yolunu HTTP üzerinden sunar. Ekran görüntüleri tarayıcıda en fazla 900 KB'lık JPEG'e küçültülüp `/api/gorsel-oku` yoluna gönderilir; Server Action gövdeleri yalnızca form metnidir. Bu yüzden Nginx’in gövde sınırı `1m`, uygulamanın Server Action gövde sınırı `100kb`’dır; gövde sınırı için Nginx'te değişiklik gerekmez (POST hız sınırları için bkz. “Üretim proxy'si”). Görsel okuması en fazla 30 sn sürer (sıra beklemesiyle ~45 sn; tarayıcı en fazla 55 sn bekler) ve örnekteki `proxy_read_timeout 90s` değerinin altında kalır. Yanıtlar akış halinde iletilir. `/_next/static/` dosyaları Next’in bir yıllık `immutable` başlığını taşır. POST istekleri IP başına hız ve eşzamanlı bağlantı sınırına tabidir.

Site erişim günlüğü yalnızca metot, sorgusuz URL yolu, zaman, durum, boyut ve süreyi kaydeder. `/sen/<token>` yolu `/sen/[redacted]` olarak yazılır. Erişim günlüğü IP kaydetmez. Hata günlüğü `crit` düzeyindedir ve Nginx’in standart hata biçimini kullanır. Bu siteye ait erişim ve hata günlüklerini logrotate ile günde bir döndürüp 7 gün tutmak uygun bir başlangıç ayarıdır.

## Güncelleme ve günlükler

Güncellemeden önce bir yedek al. Migration sırasında yazma trafiğini durdurmak için uygulamayı durdurup sonra yeni sürümü başlat.

```sh
docker compose exec backup sh /usr/local/bin/wrapped-backup
git pull --ff-only
docker compose stop app
docker compose up -d --build
docker compose ps -a
docker compose logs --tail=100 migrate
docker compose logs -f --tail=100 app db cleanup backup
```

## Veri saklama ve temizlik

`cleanup` ilk başlatmada ve ardından saatte bir `npm run cleanup` çalıştırır.
Her hız sınırı kovasının kendi penceresi dolmuş sayaçları silinir. İşlem
kayıtları 30, gönderimler 365 gün sonra temizlenir. Gönderim silindiğinde
sanatçı ve şarkı sıraları ile satırdaki içerik parmak izi aynı işlemde silinir.
Ardından hiçbir gönderimin başvurmadığı kapak görselleri ve süresi dolan ALTCHA
tekrar oynatma kayıtları silinir. Temizlik site trafiğine
bağlı değildir. Son çalışmayı `docker compose logs --tail=20 cleanup` ile
kontrol edebilirsin.

## Panelden silme ve KVKK silme talebi

`/panel` içindeki **Gönderimler** bölümünde fakülte, bölüm, tarih, işaret durumu
ve sanatçı/şarkı adına göre arama yapılabilir. **İşaretle** gönderimi yalnızca
istatistikten çıkarır ve geri alınabilir. **Sil** ise gönderimi kalıcı olarak
kaldırır ve geri alınamaz.

KVKK silme talebinde kişiden kartının linkini (`https://…/sen/<token>`) iste.
Linki arama kutusuna yapıştır. Token düz hâliyle saklanmaz, günlüğe ya da olaylara
yazılmaz; sunucu onu yalnızca SHA-256 özetiyle eşleştirir. Bulunan satırı **Ayrıntı** ile kontrol et, **Sil**
düğmesine bas ve diyalogdaki özeti doğruladıktan sonra **Kalıcı olarak sil**'i seç.
Link yoksa fakülte, bölüm, tarih ve sanatçı bilgisiyle ara. Kişiye ait olduğundan
emin olmadığın satırı silme.

Silme, saklama işiyle aynı yolu tek bir işlemde kullanır. Gönderim satırı, sanatçı
ve şarkı sıraları, token özeti ve içerik parmak izi silinir. Artık hiçbir
gönderimin kullanmadığı kapak görselleri de temizlenir. Sanatçı ve şarkı katalog
adları kalır; bunlar kişisel veri değildir. `submission_deleted` olayı yalnızca
kaynak ve silinen kapak sayısıyla yazılır. Gönderim kimliği, token ya da IP yazılmaz.
Kampüs istatistiği önbelleği hemen yenilenir. Kişinin `/sen/<token>` linki artık
404 döner. Silinen kayıt, en geç 7 gün içinde dönen yedeklerde kalır. Bu yedeklerden
geri yükleme yaparsan talebi yeniden uygula.

## Yedekleme ve geri yükleme

`backup` servisi başlatıldığında ve her başarılı yedekten yaklaşık 24 saat sonra `pg_dump --format=custom` çalıştırır. Dosyalar doğrulandıktan sonra `./backups` altında `.dump` adıyla yayımlanır. Saatlik kontrol, yedek alma başarısız olsa da arşivleri en geç 7 gün içinde siler. Arşiv yaşı yedekleme işleminin başlangıcından hesaplanır. Dosyalar kısıtlı izinlerle yazılır. Host üzerinde okumak için `sudo` gerekebilir.

Bir yedeği geri yüklemek için önce mevcut veritabanını ayrıca yedekle. Aşağıdaki örnekte `wrapped-YYYYMMDDTHHMMSSZ-ARCHIVE.dump` yerine seçtiğin arşivin adını yaz. Komutlar, seçilen veritabanını silip yeniden oluşturur. Hedef adı ve arşivi doğruladıktan sonra bakım penceresinde çalıştır.

```sh
docker compose exec backup pg_restore --list /backups/wrapped-YYYYMMDDTHHMMSSZ-ARCHIVE.dump
docker compose stop app
docker compose exec backup sh /usr/local/bin/wrapped-backup
docker compose stop backup cleanup
docker compose exec db sh -ec '
  dropdb --maintenance-db=template1 --force -U "$POSTGRES_USER" "$POSTGRES_DB"
  createdb --maintenance-db=template1 -U "$POSTGRES_USER" "$POSTGRES_DB"
'
sudo cat ./backups/wrapped-YYYYMMDDTHHMMSSZ-ARCHIVE.dump | \
  docker compose exec -T db sh -ec '
    pg_restore --exit-on-error --single-transaction --no-owner \
      -U "$POSTGRES_USER" -d "$POSTGRES_DB"
  '
docker compose run --rm migrate
docker compose run --rm cleanup npm run cleanup
docker compose up -d
docker compose ps -a
curl -fsS http://127.0.0.1:3000/api/health
```

`pg_restore` hata verirse uygulamayı kapalı tut ve geri yükleme hatasını gider. Bekleyen migration’ları uygula ve uygulama ile yedeklemeyi açmadan önce süresi dolmuş kayıtları temizle. Arşiv alındıktan sonra yerine getirilen silme taleplerini geri yüklenen veritabanında da uygula. Panel üzerinden geri yüklenen kayıtları kontrol et.

## Staging’de sahte veriler

Yalnızca kendi `.env` dosyası ve veritabanı olan bir staging sunucusunda çalıştır. `--allow-production`, Compose’un `NODE_ENV=production` ayarı için açık onaydır. `--allow-remote`, Compose ağındaki `db` adresi loopback olmadığı için gerekir. `--count` gönderim sayısını, `--seed` rastgele üretim tohumunu belirler.

```sh
docker compose run --rm migrate npm run seed:fake -- \
  --allow-production --allow-remote --count 1500 --seed 42
```

Mevcut sentetik gönderimleri ve olayları temizleyip yeni bir örnek kümesi oluşturmak için komuta `--reset` ekle. Seeder ortak sanatçı ve şarkı kataloğunu korur. Staging veritabanını tamamen boşaltmak için, doğru staging projesinde olduğunu doğruladıktan sonra `docker compose down -v` ve ardından `docker compose up -d` çalıştır. Bu işlem staging veritabanındaki tüm kayıtları siler. Host’a bağlı `./backups` dizini kalır.
