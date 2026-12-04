# ESOGÜ Wrapped (`esogunedinliyor`)

Eskişehir Osmangazi Üniversitesi öğrencileri için kampüs geneli yıllık müzik özeti. Öğrencilerin yıl sonu dinleme özetlerini bir araya getirerek kampüsün en çok dinlenen sanatçılarını, şarkılarını, tür dağılımını, fakülteler arası kapışmayı ve niş köşeyi tam ekran hikâye formatında sunar.

> **Not:** Spotify, YouTube veya Apple ile bağlantılı değildir.

## Kurulum ve Çalıştırma

Gereksinimler: Node.js 20+ ve npm.

```bash
npm install
npm run dev
```

Uygulama varsayılan olarak [http://localhost:3000](http://localhost:3000) adresinde açılır.

### Faydalı Komutlar

```bash
npx tsc --noEmit   # TypeScript tip kontrolü
npm run lint       # ESLint kontrolü
npm run build      # Üretim derlemesi
npm run read:eval  # Gemini görsel okumasını fixture'larla ölçer (GEMINI_API_KEY gerekir)
```

Görselden okuma akışı (sunucuda Google Gemini), kilit kuralı, sınırlar ve değerlendirme:
[`docs/gorsel-okuma.md`](docs/gorsel-okuma.md).

### Görsel okumayı açmak (sahip kontrol listesi)

1. Faturalandırması açık bir Google Cloud projesi kullan (ücretsiz katman koşulları kişisel veriyi yasaklar).
2. Yalnızca Generative Language API ile (isteğe bağlı olarak sunucu IP'siyle de) sınırlı bir API anahtarı oluştur.
3. AI Studio → Logs: proje için günlük kaydını KAPAT (2026-10-26 ve sonrasında açılan projelerde varsayılan
   olarak açıktır, 55 güne kadar saklanır). Günlükleri veya veri kümelerini Google ile paylaşma, Contributor
   Tier'a katılma.
4. `GEMINI_API_KEY` (ve istersen `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`, `GEMINI_DAILY_IMAGE_LIMIT`) değerlerini `.env`'e yazıp
   yeniden derle (`docker compose up -d --build`). Varsayılanlar: birincil model `gemini-3.5-flash-lite`, yedek model
   `gemini-3.6-flash`; `GEMINI_DAILY_IMAGE_LIMIT` günde en fazla Gemini çağrısıdır (yedek deneme ayrı sayılır, varsayılan 10000).
5. Üretimdeki Nginx POST sınırlarını `deploy/nginx.conf.example` ile eşitle (`rate=600r/m`, `burst=300`, `limit_conn 60`);
   bkz. `deploy/README.md`.
6. İsteğe bağlı: Google Cloud'da bütçe uyarısı kur.

Anahtar boşsa görsel okuma kapalıdır: 2. adım "Görsel okuma şu an kullanılamıyor" der ve gönderim yapılamaz.
Elle giriş yoktur; yeni bir `entryMethod: "manual"` gönderimi sunucuda `manual_entry_closed` ile reddedilir.

## Faz 1 Kapsamı (Mevcut Sürüm)

Faz 1, tipli veri sözleşmesi (`src/lib/types.ts`) ve örnek veri seti (`src/data/demo.ts`) üzerinden çalışan tam görsel hikâye deneyimini kapsar:

- **Açılış sayfası (`/`):** Kampanya başlığı, açılışa geri sayım, katılım özeti, örnek veri rozeti ve `/hikaye` yönlendirmesi.
- **9:16 Kampüs Hikâyesi (`/hikaye`):**
  1. Katılım özeti (katılımcı sayısı, toplam dakika, yıla çevrilmiş dinleme süresi)
  2. Kampüsün #1 sanatçısı (büyük açılış)
  3. Top 10 sanatçı
  4. Kampüsün #1 şarkısı ve Top 10 şarkı
  5. Tür dağılımı
  6. Fakülte kapışması (en çok dinleyen fakülte + her fakültenin #1 sanatçısı)
  7. Niş köşe (yalnızca 1–2 kişinin listesinde yer alan sanatçılar)
  8. Sen ve ESOGÜ (kişisel özet veya anonim önizleme, 1080×1920 PNG paylaşım kartı ve baştan izleme)
- **Etkileşim ve Erişilebilirlik:** Otomatik ilerleyen üst çubuklar (~6 sn), sağ/sol dokunma, basılı tutarak durdurma, masaüstünde `←` / `→` / `Boşluk` klavye kısayolları ve `prefers-reduced-motion` desteği.
- **Durum Önizlemeleri:** Yükleme, hata, boş ve anonim (kişisel veri yok) durumlarını görmek için URL parametreleri:
  - `/hikaye?onizleme=hata` — hata durumu ve tekrar dene akışı
  - `/hikaye?onizleme=bos` — katılım sıfırken boş durum ekranı
  - `/hikaye?onizleme=anonim` — kişisel Wrapped yüklenmemiş kart görünümü
- **Story Paylaşım Kartı:** `html-to-image` ile 1080×1920 PNG üretimi; destekleyen cihazlarda Web Share API, diğerlerinde doğrudan indirme.

## Faz 2 Yol Haritası (Planlanan)

- **Görselden okuma:** Wrapped ekran görüntüleri sunucumuzda Google Gemini API ile okunur (görsel saklanmaz); öğrenci yalnızca okunan listelerdeki boş alanları (eksik sıra, şarkı adı ya da sanatçısı) tamamlar; okunmayan bölüm (sanatçı, şarkı, dakika, tür) yazılamaz, kartı eklenip yeniden okutulur. Elle giriş kapalıdır (eski `manual` kayıtlar panel istatistiğinde görünmeye devam eder). Kalıcı olarak yalnızca onaylanan metin kaydedilir.
- **ESOGÜ öğrenci e-posta doğrulama:** Katılımı kampüs öğrencileriyle sınırlayan doğrulama akışı.
- **Veritabanı ve kampüs agregasyonu:** Gerçek katılımların saklanması, anonimleştirilmiş toplu istatistiklerin hesaplanması ve canlı API entegrasyonu.
- **Açılış kilidi (reveal gating):** Belirlenen açılış tarihine kadar hikâyeyi kilitleme ve açılışta herkese yayınlama.
