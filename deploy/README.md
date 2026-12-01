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
| `APP_SECRET` | `openssl rand -base64 48` çıktısı. Oturum ve istek doğrulamada kullanılır. Değişirse mevcut panel oturumları geçersiz olur. |
| `APP_ORIGIN` | `https://<alan-adı>` biçiminde kamusal origin. URL yolu ve sorgu ekleme. |
| `TRUST_PROXY` | `1`. Nginx, uygulamanın okuduğu `X-Real-IP` başlığını TCP bağlantısının adresinden yazar. |
| `KVKK_CONTROLLER_NAME`, `KVKK_CONTACT` | Aydınlatma metnindeki veri sorumlusu adı ve iletişim bilgisi. Her ikisi de dolduğunda yükleme açılabilir. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile widget anahtarları. İzin verilen hostname listesine `APP_ORIGIN` içindeki alan adını, şema veya port eklemeden yaz. |
| `ANTHROPIC_API_KEY` | Ekran görüntüsü okuma anahtarı. |
| `VISION_MODEL` | Anthropic model kimliği. Varsayılan `claude-haiku-5-5`. |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Spotify uygulamasının Client Credentials bilgileri. Bunlar boşsa katalog eşleştirmesi ve kapak görselleri atlanır. |
| `ADMIN_PASSWORD_HASH` | Aşağıdaki komutun ürettiği scrypt özeti. Boşsa panel girişi kapalıdır. |
| `MOCK_EXTERNAL`, `NOW_OVERRIDE` | Üretimde satırları kaldır veya boş bırak. Sahte dış servisler ve sabit saat geliştirme ve E2E içindir. |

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

Nginx, HTTP’yi HTTPS’ye yönlendirir ve sertifika yenilemesi için ACME yolunu HTTP üzerinden sunar. `45m` Nginx’in taşıma sınırıdır. Uygulamada Server Action gövdesi için `41mb` sınırı beş adet 8 MB görsel ve multipart ek yüküne yer bırakır. Server Action, `/yukle` sayfasına POST gönderdiği için istek gövdesinin tamponlanması bu konumda kapalıdır. Yanıtlar akış halinde iletilir. `/_next/static/` dosyaları Next’in bir yıllık `immutable` başlığını taşır. POST istekleri IP başına hız ve eşzamanlı bağlantı sınırına tabidir.

`/yukle` için Nginx’in gönderme ve okuma zaman aşımı 75 saniyedir. Görselleri
hazırlama, kopya kontrolü, Vision istekleri ve en fazla bir yeniden denemenin
bekleme süresi uygulamada aynı 55 saniyelik bütçeyi paylaşır. Süre dolduğunda
Vision isteği iptal edilir ve uygulama Türkçe okuma hatası döndürür.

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
Süresi dolmuş 30 dakikalık taslaklar ve her hız sınırı kovasının kendi penceresi
dolmuş sayaçları silinir. İşlem kayıtları 30, gönderimler ve görsel parmak
izleri 365 gün sonra temizlenir. Gönderim silindiğinde sanatçı ve şarkı
sıraları ile bağlı parmak izleri aynı işlemde silinir. Temizlik site trafiğine
bağlı değildir. Son çalışmayı `docker compose logs --tail=20 cleanup` ile
kontrol edebilirsin.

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
