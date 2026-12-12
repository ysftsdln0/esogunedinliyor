# Faz 2 — Wrapped yükleme, okuma ve kampüs istatistikleri

Tarih: 2026-12-01 · Durum: taslak, sahip onayı bekliyor

## Amaç ve neden

ESOGÜ öğrencileri kendi Spotify Wrapped ekran görüntülerini yükler; sistem görselleri okuyup sayısal veriye çevirir, kampüs geneli istatistik üretir ve Faz 1'de yapılan Wrapped tarzı hikâyeyi gerçek veriyle besler. Hedef: Wrapped haftasında (aralık başı) yüklemeyi açmak, `REVEAL_AT = 2026-12-12T20:00+03:00` anında kampüs hikâyesini herkese açmak.

Başarı: yükleme 1 dakikadan kısa sürer, okuma hataları kullanıcı tarafından onay ekranında düzeltilir, kampüs sıralaması tek bir kişi tarafından kolayca bozulamaz, hiçbir ekran görüntüsü saklanmaz.

## Hedefler

- Hesapsız, e-postasız yükleme akışı (form = kayıt).
- Ekran görüntüsünden top 5 sanatçı, top 5 şarkı, dinleme dakikası ve (varsa) top tür okuma.
- Okunan veriyi kullanıcıya düzenlenebilir onay ekranında gösterme.
- Sanatçı/şarkı adlarını tek kanonik kayda bağlama ve kapak görseli alma.
- Yüklemeden hemen sonra kişisel kart; açılış anında kampüs hikâyesi.
- Kendi sunucuda Docker ile çalışma, mevcut Nginx arkasında.

## Hedef dışı

- E-posta, hesap, şifre, ad-soyad, öğrenci no, telefon, cinsiyet toplamak.
- Spotify OAuth ile kullanıcı verisi çekmek (geliştirici modu 25 kullanıcı sınırı).
- Ekran görüntülerini diskte veya nesne deposunda saklamak.
- Bölüm bazında istatistik.
- Yönetim paneli (moderasyon SQL ile yapılır; ihtiyaç doğarsa ayrı iş).

## Anti-hedefler (çalışsa bile başarısızlık sayılır)

- Bir kişinin tekrar tekrar yükleyerek kampüs #1'ini belirleyebilmesi.
- 10'dan az kişilik bir grubun (fakülte, sınıf) istatistiğinin gösterilmesi.
- Açılıştan önce kampüs sıralamasının API veya sayfa kaynağından sızması.
- Spotify'ın resmi sitesi izlenimi (logo, Spotify fontu, kopya asset yok; "Spotify ile bağlantılı değildir" kalır).

## Kısıtlar

- Barındırma: sahibin kendi sunucusu, önünde mevcut Nginx. Vercel ve Supabase kullanılmaz.
- Stack: Next.js 16.4.6 App Router (`cacheComponents: true`), React 19, TypeScript strict, Tailwind 4. Next 16'nın API'leri eğitim verisinden farklı; `node_modules/next/dist/docs/` okunmadan Next'e özgü kod yazılmaz.
- KVKK: aydınlatma metni + açık onay kutusu (baştan işaretsiz). Veri işleme AB/TR içinde (sunucu konumu sahibin).
- Faz 1 tipleri (`src/lib/types.ts`) API sözleşmesidir; `CampusStats` ve `PersonalStats` şekli korunur, yalnızca geriye dönük uyumlu alan eklenir.

## Değerlendirilen yaklaşımlar

| Konu | Seçenekler | Seçilen | Neden |
|---|---|---|---|
| Veri toplama | Spotify OAuth · ekran görüntüsü + OCR · ekran görüntüsü + vision model | Ekran görüntüsü + Claude vision | OAuth 25 kullanıcıyla sınırlı; Wrapped kartlarındaki özel font/renkli zeminde klasik OCR hatalı |
| Kimlik / tek gönderim | Öğrenci e-postası doğrulama · hesapsız + önlemler | Hesapsız + önlemler | Sahip kararı: e-posta yok |
| Barındırma | Vercel · kendi sunucu | Kendi sunucu, Docker | Sahip kararı |
| Veritabanı | Supabase · kendi Postgres · SQLite | Kendi Postgres 17 | `pg_trgm` ile isim eşleştirme, eşzamanlı yazma; Supabase sahip tarafından reddedildi |
| Hız sınırı | Upstash Redis · kendi Redis · Postgres tablosu | Postgres tablosu | Bu ölçekte ayrı servis gereksiz |

## Mimari

```
Tarayıcı ──HTTPS──> Nginx (mevcut) ──> 127.0.0.1:3000 app (Next standalone, Docker)
                                              │
                                              ├── db (Postgres 17, Docker, yalnızca iç ağ)
                                              ├── Anthropic API (vision okuma)
                                              ├── Spotify Web API (client credentials, arama)
                                              └── Cloudflare Turnstile (bot doğrulama)
```

`docker-compose.yml`: `app` + `db` + `backup` (günlük `pg_dump`, 7 gün saklama). `app` yalnızca `127.0.0.1:3000`'e bağlanır; Nginx için örnek `server` bloğu repoda `deploy/nginx.conf.example` olarak verilir (`client_max_body_size 30m`, `proxy_set_header X-Forwarded-For`, `X-Real-IP`). Gizli anahtarlar `.env` dosyasında, repoya girmez; `.env.example` verilir.

## Yükleme akışı (kullanıcı tarafı)

1. **Seni tanıyalım:** Fakülte (zorunlu, ESOGÜ fakülte listesi), Sınıf (isteğe bağlı: Hazırlık, 1, 2, 3, 4, Yüksek lisans, Doktora).
2. **Ekran görüntüleri:** 1–5 görsel (JPEG/PNG/HEIC/WebP, tek dosya ≤ 8 MB). Hangi Wrapped kartlarının gerektiği küçük örneklerle gösterilir. Alanın altında: "Görseller okunduktan sonra silinir."
3. **Kontrol et:** Okunan veri düzenlenebilir alanlarda: 5 sanatçı, 5 şarkı (ad + sanatçı), dinleme dakikası, top tür (boş olabilir). Okunamayan alan boş ve işaretli gelir. KVKK aydınlatma kutusu zorunlu, baştan işaretsiz. Turnstile bu adımda.
4. **Gönder:** Kişisel kart hemen gösterilir. Tarayıcıya httpOnly çerezle rastgele `submission token` yazılır; ayrıca "kartının linki" gösterilir (`/sen/<token>`), kişi başka cihazdan dönebilir.

Açılıştan önce `/hikaye` yalnızca kişisel kartı ve geri sayımı gösterir; kampüs kartları açılışta açılır.

## Sunucu akışı

**A. `parseScreenshots` (Server Action, adım 2 → 3):**
1. Turnstile tokenı doğrula (adım 2'de görünmez mod).
2. Hız sınırı: IP başına 10 okuma/saat (`rate_limits` tablosu).
3. Dosya sayısı/boyutu/MIME doğrula (zod + sihirli bayt kontrolü).
4. sharp: EXIF temizle, en uzun kenar 1600 px, JPEG; perceptual hash (dHash 64 bit) çıkar.
5. Kopya kontrolü: `image_hashes` içinde Hamming mesafesi ≤ 6 olan görsel varsa o görsel reddedilir ("Bu ekran görüntüsü daha önce yüklenmiş").
6. Claude vision: tüm görseller tek istekte, yapılandırılmış JSON çıktısı (şema aşağıda). Görseller yalnızca bellekte; istek bitince atılır.
7. Sonuç + hash'ler, 30 dk geçerli imzalı bir `draft` olarak döner (sunucuda `drafts` tablosunda, ham görsel yok).

**B. `submitWrapped` (Server Action, adım 3 → 4):**
1. Draft geçerli mi, KVKK onayı var mı.
2. Hız sınırı: IP başına 3 gönderim/gün; cihaz çerezi başına 1 gönderim (çerez varsa "zaten gönderdin, kartın burada").
3. zod ile kullanıcının düzenlediği veriyi doğrula (dakika 0–525 600, adlar 1–120 karakter, en fazla 5'er öğe).
4. Kanonikleştirme: her sanatçı/şarkı için önce yerel `artists`/`tracks` tablosunda normalize ad + `pg_trgm` benzerliği (≥ 0.85) ile eşleştir; yoksa Spotify araması, bulunursa `spotify_id` + kapak URL ile kaydet; Spotify sonuçsuz/erişilemezse yalnızca normalize adla kaydet (gönderimi engellemez).
5. Aykırı değer işaretle: dakika > 300 000 veya 5 sanatçının aynı olması vb. → `flagged = true` (istatistiğe girmez, kullanıcıya yine kart gösterilir).
6. `submissions` + ilişki satırları + `image_hashes` tek transaction'da yazılır.
7. Token çerezi yazılır, kişisel kart verisi döner.

## Veri modeli (Postgres, Drizzle)

- `faculties(id text pk, name, short_name)` — seed.
- `artists(id uuid pk, name, name_norm, spotify_id unique null, image_url null)` — `name_norm` üzerinde trigram index.
- `tracks(id uuid pk, title, title_norm, artist_id fk, spotify_id unique null, image_url null)`.
- `submissions(id uuid pk, token_hash bytea unique, faculty_id fk, class_year text null, minutes int, top_genre text null, flagged bool, created_at)`. Token düz değil, SHA-256 hash olarak saklanır.
- `submission_artists(submission_id, rank 1–5, artist_id)`, `submission_tracks(submission_id, rank 1–5, track_id)`.
- `image_hashes(hash bigint, submission_id null, created_at)` — kopya kontrolü.
- `drafts(id uuid pk, payload jsonb, hashes bigint[], expires_at)` — 30 dk; süresi dolan silinir.
- `rate_limits(key text, window_start timestamptz, count int, pk(key, window_start))`.
- IP adresi düz saklanmaz: `rate_limits.key` = HMAC(IP, sunucu sırrı).

## İstatistik hesabı

`getCampusStats()` ve `getPersonalStats()` aynı imzayla demo yerine DB'den okur; `source: "live"`.

- Katılım, toplam/ortalama dakika: `flagged = false` gönderimler.
- Top 10 sanatçı: kişisel top 5 listelerinde geçme sayısı (`listeners`), eşitlikte 1. sıra sayısı (`firstPlaceCount`).
- Top 10 şarkı: aynı mantık.
- Türler: `top_genre` dağılımı; dolu gönderim 30'dan azsa kart gizlenir (bkz. riskler).
- Fakülteler: yalnızca ≥ 5 katılımcılı fakülteler (sahip kararı 2026-12-12; ilk taslakta 10, bölümler de 5); ortalama dakika ve en çok listelenen sanatçı.
- Niş köşe: 1–2 kişinin listesinde geçen sanatçılardan rastgele (deterministik tohumlu) 8 tanesi.
- Kişisel: `listenerTopPercent` (dakika yüzdeliği), `topArtist.campusRank`, `tasteDistinctTopPercent` (kişinin 5 sanatçısının kampüs popülerliği ortalamasının yüzdeliği, düşük popülerlik = farklı zevk).
- Gizlilik eşiği: fakülte ve bölüm için < 5 (sahip kararı 2026-12-12), diğer gruplar için < 10 kişi ise o grubun istatistiği döndürülmez.

**Açılış kapısı:** `REVEAL_AT` öncesi kampüs istatistiği sunucu tarafında hiç hesaplanmaz/döndürülmez (yalnızca katılımcı sayısı). Açılış sonrası sonuç Next önbelleğinde 5 dk tutulur.

Kişisel kart açılıştan önce de yüzdelikleri o ana kadarki gönderimlerle hesaplar ve "açılışta güncellenecek" notu taşır.

## Vision çıktı şeması

```ts
{
  cards: Array<"top_artists" | "top_tracks" | "minutes" | "top_genre" | "summary" | "unknown">,
  topArtists: string[],                       // en fazla 5, sırayla
  topTracks: { title: string; artist: string | null }[], // en fazla 5
  minutes: number | null,
  topGenre: string | null,
  year: number | null,
  confidence: "high" | "medium" | "low"
}
```

İstem, modelin görselde yazmayan hiçbir şeyi uydurmamasını, okunamayanı `null`/boş bırakmasını şart koşar. `year` 2026 değilse kullanıcıya uyarı gösterilir (eski Wrapped).

## Sayfalar / rotalar

- `/` mevcut ana sayfa; "Yükleme yakında açılıyor" çipi gerçek CTA olur: "Wrapped'ını yükle" → `/yukle`.
- `/yukle` 3 adımlı form (tüm durumlar: yükleniyor, hata, boş, başarı; hatalar Türkçe, kullanıcıya görünür).
- `/hikaye` mevcut; veri kaynağı canlı, açılış kapısına uyar.
- `/sen/[token]` kişisel kart (token ile).
- `/kvkk` aydınlatma metni.

## Güvenlik

- Tüm yazma işlemleri Server Action; Turnstile + hız sınırı + zod.
- Yükleme gövde sınırı Next ve Nginx'te birlikte ayarlanır.
- Anthropic/Spotify/Turnstile anahtarları yalnızca sunucuda; istemci paketine girmez.
- Token karşılaştırması sabit zamanlı; düz token saklanmaz.
- Güvenlik başlıkları (CSP, `X-Content-Type-Options`, `Referrer-Policy`) Next middleware veya Nginx'te.

## Riskler ve bilinmeyenler

- **2026 Wrapped kart tasarımı bilinmiyor:** yayınlandığında gerçek ekran görüntüleriyle (en az 20) okuma doğruluğu test edilecek; istem buna göre ayarlanacak.
- **Tür bilgisi:** Wrapped'da tür kartı olmayabilir; Spotify sanatçı tür alanı da boş dönebilir. Tür kartı veri yetersizse gizlenir.
- **Spotify Web API koşulları ve limitleri doğrulanmadı;** geliştirici uygulaması kaydı sahip tarafından yapılmalı. Spotify erişilemezse sistem kapak/eşleştirme olmadan çalışmaya devam eder.
- **Tek gönderim kesin değil:** e-posta olmadığı için kararlı biri farklı cihaz/IP ve farklı görsellerle tekrar yükleyebilir. Önlemler kitlesel manipülasyonu hedefler.
- **Fakülte beyanı doğrulanamaz.**
- **Zaman:** bugün 2026-12-01, açılış 2026-12-12. Yükleme Wrapped yayınlandığı gün açılmalı.

## Sahibe bırakılan / kurulumda gerekenler

- Sunucu: Docker + Docker Compose kurulu olmalı (yoksa kurulum adımı planda).
- Anthropic API anahtarı, Spotify geliştirici uygulaması (client id/secret), Cloudflare Turnstile site/secret anahtarı, alan adı.
- KVKK aydınlatma metninde veri sorumlusu bilgisi (kişi/kulüp adı, iletişim).

## Uygulayıcıya bırakılanlar (benim kararlarım, düzeltilebilir)

- Turnstile tutuldu (ücretsiz, kendi sunucuyla çalışır). Sahip istemezse yalnızca hız sınırı + hash kontrolüyle devam edilir.
- Vision modeli: önce `claude-haiku-5-5`; 20 gerçek görselde alan doğruluğu < %95 ise `claude-sonnet-5-5`.
- Eşikler (Hamming ≤ 6, trigram ≥ 0.85, grup ≥ 10, hız sınırları) ilk değerlerdir; gerçek veriyle ayarlanır.
- ORM olarak Drizzle; migration'lar `drizzle-kit` ile, container açılışında uygulanır.
