# Tarayıcıda OCR + elle giriş planı

Sahip kararı (2026-12-02): ekran görüntüleri sunucuya gönderilmez. Tarayıcıda OCR (tesseract.js) okur, okunamayan alanları öğrenci elle tamamlar; ister hiç görsel seçmeden elle de girebilir. Sunucudaki vision (Anthropic) ve görsel işleme kaldırılır.

Neden: KVKK yurt dışı aktarım sorunu ortadan kalkar, görsel hiç saklanmaz, API maliyeti yok.
Bedeli: OCR doğruluğu modelden düşük (kontrol adımı telafi eder); görsel dHash kopya kontrolü kalkar (içerik parmak izi + çerez + Turnstile + hız sınırı + aykırı işaretleme kalır); `/yukle` ilk OCR'de ~3–5 MB indirir.

Genel kurallar: Faz 2 planındaki gibi (Next 16 dokümanını oku, TS strict, `any`/TODO yok, Türkçe metin, tüm durumlar, commit'ler konuya göre ayrı, Co-Authored-By yok, push yok, yalnız kendi başlattığın süreçleri durdur).

## Sözleşme (Görev A yazar, Görev C kullanır)

`src/lib/upload-contract.ts`:
- `parseScreenshots`, draft, `PARSE_FORM_FIELDS`, `TURNSTILE_ACTIONS.parse`, görsel/vision hata kodları (`no_images`, `too_many_images`, `image_too_large`, `total_too_large`, `unsupported_image`, `image_unreadable`, `duplicate_image`, `vision_failed`, `nothing_read`, `draft_expired`) ve `ParseResult`/`ParseSuccess`/`RejectedImage` kalkar.
- İstemci tarafı sabitler kalır: `MAX_IMAGES = 5`, `ACCEPTED_IMAGE_TYPES`, `MAX_NAME_LENGTH`, `MAX_GENRE_LENGTH`, `MAX_MINUTES`, `MAX_LIST_ITEMS`, `EXPECTED_WRAPPED_YEAR`.
- Yeni hata kodu: `duplicate_submission` ("Bu Wrapped daha önce gönderilmiş.").
- `SubmitInput`:
  ```ts
  interface SubmitInput {
    turnstileToken: string;            // action: "submit"
    facultyId: string;
    classYear: ClassYear | null;
    topArtists: string[];              // 1–5
    topTracks: { title: string; artist: string }[]; // 0–5
    minutes: number;                   // 0–525 600 tam sayı
    topGenre: string | null;
    kvkkConsent: boolean;              // true olmalı
    entryMethod: "ocr" | "manual";     // görsel okunarak mı, tamamen elle mi
    ocrCorrections: number;            // 0–20: OCR'nin doldurduğu alanlardan kullanıcının değiştirdiği/eklediği alan sayısı (manual'da 0)
  }
  ```
- `SubmitSuccess`, `UploadStatus`, panel tipleri aynı; panel "hat sağlığı" vision metrikleri yerine: OCR/elle oranı, ortalama `ocrCorrections`, kopya içerik reddi, hız sınırı, Turnstile reddi, Spotify eşleşme oranı.

## Görev A — Sunucu, sözleşme, veri modeli, KVKK
Yapan: Claude Opus 5.5 (`claudeAgent`, `effort: high`) · İnceleyen: Codex `medium` · Ana checkout.

1. Sözleşme yukarıdaki gibi. `submitWrapped` sırası: origin/guard → upload açık mı → KVKK onayı → Turnstile (`submit`) → hız sınırı (mevcut submit kovası; parse kovası kalkar) → zod (sınırlar, boş/tekrarlı ad, sanatçısız şarkı reddi, `ocrCorrections` aralığı) → çerezde mevcut kart varsa `already_submitted` → içerik parmak izi → tek transaction'da kayıt + Spotify kanonikleştirme (mevcut) → aykırı işaretleme (mevcut) → kart tokenı/çerez (mevcut).
2. İçerik parmak izi: normalize edilmiş (mevcut `normalize.ts`) sıralı sanatçılar + şarkılar + dakika → SHA-256 (`APP_SECRET` ile HMAC). `submissions.content_hash` benzersiz indeks; çakışma → `duplicate_submission` + `duplicate_rejected` olayı. Yarış durumunda benzersiz indeks ihlali de aynı koda düşer.
3. Migration: `drafts` ve `image_hashes` tablolarını düşür; `submissions` için `content_hash` (benzersiz), `entry_method`, `ocr_corrections` ekle (var olan satırlar: `entry_method='ocr'`, `ocr_corrections=0`, `content_hash` var olan veriden hesaplanabiliyorsa doldur, yoksa NULL; NULL'lar benzersizliği bozmaz). Olay tiplerinden `parse_ok`/`parse_fail` artık yazılmaz (eski satırlar 30 günde silinir).
4. Kaldır: `src/server/vision.ts`, `images.ts`, `drafts.ts`, `parseScreenshots`, ilgili testler; `@anthropic-ai/sdk` ve `sharp` bağımlılıkları (başka kullanan yoksa; `sharp` yalnız test fixture üretimi için gerekiyorsa devDependency); `.env.example`'dan `ANTHROPIC_API_KEY`, `VISION_MODEL`. Dockerfile'da libvips/sharp adımları.
5. Saklama işi ve `/kvkk` metni: draft/parmak izi kuralları kalkar. Metin: "Ekran görüntülerin cihazından çıkmaz; tarayıcında okunur ve sunucuya gönderilmez. Sunucuya yalnızca formda onayladığın sanatçı/şarkı adları, dakika, tür, fakülte ve sınıf gelir." Yurt dışı aktarım bölümü: Anthropic kalkar; Spotify Web API'ye (ABD) yalnızca sanatçı/şarkı adları kişiyle ilişkilendirilmeden kapak görseli için sorgulanır; Cloudflare Turnstile. Metin ile kod birebir uyumlu olmalı.
6. Güvenlik: `serverActions.bodySizeLimit` küçült (ör. `100kb`); CSP `script-src`'ye `'wasm-unsafe-eval'` ekle (tesseract WASM), `worker-src 'self' blob:` kalır, `connect-src` yalnız `'self'` + Turnstile; OCR dosyaları `public/ocr/` altından aynı origin'den gelir (CDN yok). Nginx örneği: `client_max_body_size 1m`, `/yukle` özel zaman aşımı/buffering bloğu kalkar; `deploy/README.md` güncel.
7. Panel: `getDashboard` hat sağlığı yukarıdaki yeni metriklerle; panel arayüzünde (yalnız `src/components/panel/*`) metrik adları güncellenir.
8. Testler (entegrasyon, gerçek Postgres): mutlu yol (ocr ve manual), içerik kopyası reddi (sıralı aynı içerik; farklı sıra kabul), yarış durumunda benzersiz indeks, zod sınırları, KVKK onaysız, Turnstile yanlış action, hız sınırı, `already_submitted`, migration var olan veriyle, saklama işi yeni kurallarla, panel metrikleri. Sızıntı e2e'leri yeşil kalmalı.
9. Dokunma: `src/components/upload/*`, `src/lib/ocr/*`, `src/lib/wrapped-parser.ts`, `public/ocr/*` (Görev B/C'nin). `UploadFlow.tsx` yeni sözleşmeyle derlenmezse tsc'yi geçecek en küçük uyarlamayı yap (parse çağrısını kaldır, elle giriş yolu çalışsın); asıl arayüz Görev C'de.

## Görev B — OCR kütüphanesi + Wrapped ayrıştırıcı
Yapan: Antigravity `gemini-4-neon` `thought_level: high` · İnceleyen: Codex `medium` · Ayrı worktree. Yalnız şu dosyalar: `src/lib/ocr/**`, `public/ocr/**`, `scripts/copy-ocr-assets.*`, `package.json` (yalnız `tesseract.js` + script), `tests/unit/ocr-*`, `tests/fixtures/ocr/**`.

1. `tesseract.js` (sabit sürüm). Worker, core (WASM) ve dil verisi (`tur` + `eng`, `fast` sürümleri) `public/ocr/` altına kopyalanır (`postinstall`/`prebuild` script'i, sürümle eşleşen yollar); çalışma anında CDN'e istek yok (testte ağ isteklerini kontrol et).
2. `src/lib/ocr/types.ts`:
   ```ts
   type FieldConfidence = "high" | "low";
   interface OcrDraft {
     topArtists: { value: string; confidence: FieldConfidence }[]; // ≤5, sıralı
     topTracks: { title: string; artist: string | null; confidence: FieldConfidence }[]; // ≤5
     minutes: { value: number; confidence: FieldConfidence } | null;
     topGenre: { value: string; confidence: FieldConfidence } | null;
     year: number | null;
     recognizedCards: ("top_artists" | "top_tracks" | "minutes" | "top_genre" | "summary")[];
     unreadableImages: number[]; // hiçbir Wrapped kartı tanınmayan görsellerin sırası
   }
   ```
3. `src/lib/ocr/run-ocr.ts`: `runOcr(files: File[], opts: { onProgress(p: { imageIndex: number; ratio: number }): void; signal: AbortSignal }): Promise<OcrDraft>`; `tesseract.js` dinamik import; tek worker, görseller sırayla; iş bitince worker sonlandırılır. HEIC/okunamayan dosya → o görsel `unreadableImages`'a; tamamen başarısızlıkta Türkçe mesajlı tipli hata.
4. Ön işleme (`preprocess.ts`, canvas): en fazla 1600 px genişlik, gri ton, koyu zeminde otomatik ters çevirme, kontrast germe; gerekirse kartın renkli bölgeleri için ikinci geçiş. Görsel hiçbir ağ isteğine girmez.
5. `src/lib/ocr/wrapped-parser.ts`: saf fonksiyon `parseWrappedOcr(pages: OcrPage[]): OcrDraft` (`OcrPage = { lines: { text: string; confidence: number; bbox: {x0,y0,x1,y1} }[] }`). TR + EN Wrapped başlıkları ("Top Artists"/"En çok dinlediğin sanatçılar", "Top Songs"/"En çok dinlediğin şarkılar", "Minutes Listened"/"dinleme dakikası", "Top Genre"/"En sevdiğin tür", özet kartı iki sütun), `1`–`5` numaralı satırlar, şarkı başlığı + sanatçı satır çiftleri, `12,345`/`12.345`/`12 345` sayı biçimleri, OCR gürültüsü (`l`/`1`, `O`/`0`, numara ile ad arasındaki ayraçlar). Tesseract güveni < eşik ya da desen belirsiz → `low`. Uydurma yok: emin olunmayan alan boş kalır.
6. Testler: ayrıştırıcı için birim testleri (gürültülü TR/EN satır fixture'ları, sayı biçimleri, eksik kart, karışık sıra, özet kartı); gerçek OCR uçtan uca: Wrapped düzenini taklit eden sentetik PNG fixture'ları (üretici script'iyle birlikte commit'lenir, gerçek sanatçı adı yok) Node'da `tesseract.js` ile okunup beklenen `OcrDraft`'a yakınlık testi (sanatçı/şarkı ≥ %80 doğru, dakika birebir).
7. Not: 2026 Wrapped düzeni çıktığında sahibin vereceği ≥20 gerçek ekran görüntüsüyle ayrıştırıcı ayarlanacak (ayrı görev); bu görev bilinen 2024/2025 düzenleri + sentetik fixture'larla tam çalışır hâlde teslim edilir.

## Görev C — `/yukle` arayüzü entegrasyonu + e2e
Yapan: Antigravity `gemini-4-neon` `thought_level: high` · İnceleyen: Codex `medium` · A ve B birleştikten sonra.

1. Adım 2 "Wrapped'ın": görsel seç (1–5) ya da "Elle gireceğim". Seçince `runOcr` (sayfa yüklenirken değil, seçimde dinamik import); görsel başına ilerleme; iptal; "Görsellerin telefonundan çıkmaz" açık notu. Object URL'ler revoke edilir; görsel hiçbir action'a gönderilmez.
2. Adım 3 "Kontrol et": `OcrDraft` ile doldurulmuş düzenlenebilir alanlar; `low` alanlar ve boş zorunlu alanlar işaretli; tanınmayan görseller için uyarı; elle girişte aynı form boş. `ocrCorrections` = OCR'nin doldurduğu değerlerden değiştirilen + boşken doldurulan alan sayısı.
3. KVKK kutusu (işaretsiz) + Turnstile (`submit`) adım 3'te; gönderim → kişisel kart. Hatalar: `duplicate_submission`, `already_submitted` (kart linki), `rate_limited`, `invalid_input` alan eşlemesi.
4. Yükleniyor/hata/boş/başarı durumları; 360/390/1440 px kırpılma yok; adım değişiminde odak (mevcut).
5. e2e: sentetik fixture ile OCR yolu (gerçek tesseract, tarayıcıda), elle giriş yolu, içerik kopyası reddi, ağ kaydında görsel baytı içeren istek olmadığını doğrula (tüm istek gövdeleri < 20 KB ve PNG imzası yok), CDN'e istek yok, mevcut sızıntı testleri yeşil.

## Kapı + review
- Her görevin review'u: Codex `medium` (A Claude, B/C Gemini → farklı aile).
- Sonunda `scripts/gates.sh` 5/5 (Claude koşar), dilim final review Codex `high`.
