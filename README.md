# ESOGÜ Wrapped (`esogunedinliyor`)

Eskişehir Osmangazi Üniversitesi öğrencileri için kampüs geneli yıllık müzik özeti. Öğrencilerin yıl sonu dinleme özetlerini bir araya getirerek kampüsün en çok dinlenen sanatçılarını, şarkılarını, tür dağılımını, fakülteler arası kapışmayı ve niş köşeyi tam ekran hikâye formatında sunar.

> **Not:** Spotify ile bağlantılı değildir.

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
npm run ocr:record # Gerçek OCR kayıtlarını yeniden üretir (yerel görseller gerekir)
```

Tarayıcıdaki OCR akışı, güven kuralları ve OCR testleri: [`docs/ocr.md`](docs/ocr.md).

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

- **Tarayıcıda okuma ve elle giriş:** Wrapped ekran görüntüleri cihazdan çıkmadan tarayıcıda okunur (OCR) ya da öğrenci bilgileri elle girer; sunucuya yalnızca onaylanan metin gider.
- **ESOGÜ öğrenci e-posta doğrulama:** Katılımı kampüs öğrencileriyle sınırlayan doğrulama akışı.
- **Veritabanı ve kampüs agregasyonu:** Gerçek katılımların saklanması, anonimleştirilmiş toplu istatistiklerin hesaplanması ve canlı API entegrasyonu.
- **Açılış kilidi (reveal gating):** Belirlenen açılış tarihine kadar hikâyeyi kilitleme ve açılışta herkese yayınlama.
