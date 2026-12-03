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
   - **Sütun sınırları: kanıtlı ve tahmini.** Değişmez: *bir sütun sınırı okunanı sınırlayabilir,
     denetleneni asla. Tamlık yoklamasını yalnız satır başına glif kanıtı bitirebilir.* Her alan
     sınırı türüyle taşır (`FieldSource.bounds`, `HorizontalBounds.leftKind/rightKind`, `BoundKind`):
     - **Kanıtlı (`hard`)**: aynı satırın sayfa geçişi glif kutularından çıkar. Satırın kendi sıra
       rakamının sağ kenarı (`rankLeftBound`) ve iki sütunlu kartta yan sütunun aynı satırdaki ilk
       glifinin sol kenarı eksi `max(2 px, 0,04 × satır yüksekliği)` (`rowNeighbourEdge`).
     - **Sayfa geçişi düzeni bulur, tamlığa asla kefil olmaz.** Sayfa geçişi kutusu tek başına kanıt
       değildir: kaydırılmış ya da genişlemiş bir kutu alanın kuyruğunu ya da ilk kelimesini gizleyebilir.
       Bu yüzden her kanıtlı sınır **kanıt glifini** taşır (`HorizontalBounds.leftGlyph/rightGlyph`): TEK
       bir sayfa geçişi sembol kutusu (sol sınırda satırın sıra rakamı, sağ sınırda yan sütunun ilk
       sembolü; dakika/tür sınırında komşu kelimenin ilk sembolü). Sembol kutusu yoksa yalnız tek
       karakterli kelimenin kutusu kullanılır; glif yoksa sınır tahminidir.
       - **Sütun denetimi (ayrıştırıcı, `rankGlyphFitsColumn`).** Sıra rakamı glifi, sütunun DİĞER en az
         iki rakam glifiyle hizalı olmalı. Spotify rakam mürekkebini çoğunlukla **sola** hizalar (gerçek
         derlemde ölçüldü: sol kenarlar ≤ 3 px saçılır, sağ kenarlar orantılı rakamlarda 12 px'e kadar);
         bazı kartlarda rakamlar ortalanır. Tolerans `max(2 px, 0,08 × satır yüksekliği)`; genişlik
         diğerlerinin medyan genişliğinin 1,3 katını hiçbir durumda geçemez. Hiza VEYA kuralıdır:
         (a) sol kenar diğerlerinin sol kenar medyanına tolerans içinde, ya da (b) glifin merkezi
         diğerlerinin merkez medyanına tolerans içinde **ve** genişliği diğerlerinin medyan genişliğini
         aşmıyor. (b)'deki genişlik koşulu, sağa doğru genişleyip merkezi kaydıran sahte kutuyu (rakam +
         harfin başı) dışarıda tutar. İkisi de tutmazsa sınır tahminidir.
       - **Piksel denetimi (kırpma aşaması, `checkBoundGlyph`).** Glif kutusunun içinde, alanın satır
         bandında: metin benzeri mürekkep (olağan gürültü süzgeciyle) TEK glif kümesi oluşturmalı
         (aynı glifin üst üste parçaları, ör. nokta, tek kümedir); mürekkebi bölen tamamen boş bir sütun
         olmamalı (süzgeçten geçmeyen küçük kuyruk da sayılır); küme kutunun alana bakan kenarına
         `max(2 px, 0,05 × satır yüksekliği)` içinde ulaşmalı. Sol sınırda (sıra rakamı, alan sağda)
         glifin mürekkebi kutunun sağına bağlı olarak sürebilir: kutudan taşan bağlı mürekkep
         `0,3 × bant yüksekliği` boyunca izlenir ve sınır izlenen mürekkebin gerçek sağ kenarına konur.
         Bağlı mürekkep bu mesafenin sonuna kadar sürüyorsa (glif alanın ilk harfine yapışık) denetim
         geçmez. Denetim geçerse sınır kutu kenarından
         değil glifin **mürekkep kenarından** konur: yoklama o kenara kadar uzanır ve alanla glif
         arasındaki her mürekkebi görür; sınıra değen mürekkep metni eksik yapar. Denetim geçmezse sınır
         o okuma için tahminidir (yoklama ötesine uzanır; dar aralıkta alan düşük güvenli olur). Sonuç
         kayıtta `InkContext.glyphCheck` olarak durur.
     - **Tahmini (`soft`)**: satırlar arası tahmin. İki sütunlu kartta sağ sütunun sol kenarı
       (başlığın ya da satırlarının en soldaki x'i) eksi `max(3 px, 0,12 × satır yüksekliği)`; dakika ve
       tür sütunu sınırları da böyledir. Bir satırın kırıntısı bu kenarı sola kaydırabilir. Kırpma ve
       genişletme bu sınırı geçmez; yoklama geçer (aşağıda "Metin açıklığı").
     - **Satır başına komşu kanıtı.** Sol sütun alanı için yan sütunun bu satırla düşeyde örtüşen
       (küçük yüksekliğin ≥ %50'si) satırları bulunur. Kanıt sayılması için HER birinin ilk kelimesi o
       sütunun başlaması gereken belirteç olmalıdır: sanatçı/şarkı sütununda sıra rakamı
       (`#?[1-5][.)]?`; kutusu ≤ 1,2 × satır yüksekliği, ardından harfli bir kelime, ilk sembolü yukarıdaki
       sütun denetimini geçer), dakika sütununda gürültüsüz dakika sayısı, tür sütununda en az iki harfli
       kelime. Liste olmayan komşuda (dakika, tür) kanıt glifinin sol kenarı ayrıca o sütunun başlığının
       ("Top Genre", "Minutes Listened") metin sol kenarına `max(2 px, 0,08 × satır yüksekliği)` içinde
       hizalı olmalı ve genişliği `0,9 × satır yüksekliği`ni geçmemelidir: sayfa geçişi dakikanın son
       rakamını düşürüp tür kelimesinin kutusunu o rakamın üstüne kaydırabilir (`34821` → `3482`, ilk
       sembol `D` beşinci rakamın kutusunda). Başlık metninin sol kenarı bilinmiyorsa sınır tahminidir.
       Kanıt yoksa sınır tahmini kalır. Komşunun ilk glifi alanın kutusu bitmeden başlıyorsa yerleşim
       tutarsızdır: alan `layoutLow` olur.
     - Satırların sütunlara atanması tahmini kenarı kullanmayı sürdürür; değişen yalnız sınırın anlamıdır.
   - **Birleşmiş satırın bölünmesi.** İki sütunun tek satır okunan satırı (iki tarafta aynı sıra
     rakamı, dakika + tür) bölünürken her parçanın kutusu, o parçanın metnine düşen sayfa geçişi
     kelime kutularının birleşimidir; sağ parça kendi kelimelerini taşır ve ilk sembolü sol parçanın
     satır başına kanıtıdır. Kelime kutuları yoksa, metinle eşleşmiyorsa ya da bir kelime bölme noktasını
     aşıyorsa kutu ortadan bölünür ve o satırdaki iki alan da `layoutLow` olur. Her durumda parça kutusu
     kendi sütununun tahmini kenarıyla kırpılır.
   - **Sıra biçimli ve simge belirteçleri** (`RANK_LIKE_TOKEN`, `hasInteriorRankToken`). Sıra biçimli
     belirteç: `` /^[(\[|]?#?[1-5][.):\]\-,;'’‘"“´`·*_–—!|\\/]?(?:\p{L}|$)/u ``. Kapsadığı biçimler: `3`,
     `#3`, `3.`, `3)`, `(3)`, `3:`, `3,`, `3;`, `3'`, `3’`, `3‘`, `3"`, `3“`, `3´`, ``3` ``, `3·`, `3*`,
     `3_`, `3–`, `3—`, `3!`, `3|`, `3\`, `3/`, `3-Ef`, `3,Ef`, `2HAYALE`, `2hayale`, `3EF`,
     `3.ef`, `|3Ef`, `(3)Ef`, `#3ef`. `No.3` biçimi kapsam dışıdır.
     - İlk kelimeden sonra, önünde harf varken sıra biçimli belirteç ya da tek başına simge
       (`/^[\p{S}•·∙]+$/u`: `•`, `♪`, `★`, `+`) varsa (iki sütunun birleşmiş satırının izi) alan yüksek
       güvenli olamaz; sayfa değerinde ya da kırpma okumasında olsun. Değer yeniden yazılmaz.
     - Son konumda tek başına `1–5` rakamı serbesttir ("Maroon 5"); `2HAYALE`, `(3)`, `3,` gibi diğer
       biçimler son konumda da kurala girer. Serbestliğin koşulu pikseldir (`trailingDigitClear`): rakamın
       sağında 3 × kararlı harf boyu boyunca satır bandında mürekkep olmamalı; bu mesafede bir tahmini ya
       da kanıtlı sınır da yabancı mürekkep sayılır ve yoklama mesafeyi kapsamalıdır. Aksi halde rakam yan
       sütunun ya da düşmüş bir kelimenin sıra rakamı olabilir ("KUZEY 3 … Vadi"); alan düşük güvenlidir.
     - İlk kelime: sıra önekini ayrıştırıcı ayırır ("2HAYALE DALDIM" → sıra 2, "HAYALE DALDIM"). Kırpma
       okumasının ilk kelimesi sıra biçimliyse ve sayfa değerininki değilse (kırpma satırın rakamını da
       gördü) alan düşük güvenlidir (`hasForeignEdgeToken`).
     - **Bilinen bedel:** ilk konumda olmayan `2Pac`, `4x4`, `1st`, `3D` gibi belirteçler, ortada
       `Part 2 Live`, `Vol. 2 Remix` gibi rakamlar ve tek başına simge (`Florence + the Machine`) alanı
       her zaman düşük güvenli yapar. Yan yana kartlardan oluşan kolajda da satırlar birleşebildiği için
       bu kural gevşetilmez.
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
- **Uzlaşılan çubuk glifleri** (`barGlyphRisk`). `I`, `l`, `1`, `|` pikselde ayırt edilemez; iki motor
  aynı yanlış çubuğu okuyabilir (`Il` → `II`, `KIRAN` → `KlRAN`). İki motor uzlaşsa da şu değerler düşük
  güvenlidir: (a) yalnız çubuklardan oluşan en az iki karakterli belirteç (`II`, `lll`, `11`); (b) kelime
  içinde düzensiz harf büyüklüğü: küçük harften hemen sonra büyük `I` ya da diğer harflerinin tümü büyük
  olan kelimede küçük `l`; (c) tek başına küçük `l` belirteci (`oya | Kum` iki motorda da `oya l Kum`
  okunabilir); (d) kelime başındaki `Mc`/`Mac` önekinden hemen sonra çubuk (`McIlgaz` → `Mcllgaz`: önekten
  sonraki büyük harf beklenen yazımdır, iki motor onu küçük `l` okuyabilir). Tek başına `I` belirteci
  (zamir) kurala girmez; `Lil`, `KIRAN`, `Illada` gibi düzenli yazımlar etkilenmez.
  **Kabul edilen sınır:** önek kalıbına uymayan kelime içi `I`/`l` karışıklığı (uydurma örnek `DeIlker`
  → `Dellker`; büyük harften sonra `I` ve `l` ikisi de olağan yazımdır) pikselde ayırt edilemez ve
  yakalanmaz.
- **Uzlaşılan harflerin piksel denetimi** (`verifyAgreedChar`). İki motorun aynı okuduğu harf de her
  konumda pikselle sınanır; ikisi de aynı yanlışı okuyabilir (Georgia `ı` → iki motorda `i`). Kökü:
  eski nokta testi çubuk gövdesini genişlik ≤ 0,6 × boy ile arıyordu ve serifli `ı`yı (19 × 29 px)
  reddedip karar vermiyordu; noktasız `i` yalnız gövde "kısa" sınıflanırsa çelişki sayılıyordu (tek boy
  sınıflı satırda hiç); nokta yalnız kırpmanın 0,2 satır yüksekliği üst payında aranıyordu; eski kural
  ayrıca değeri yeniden yazıyordu. Yeni kurallar:
  - Gövde ölçütü genişlik ≤ 0,8 × boy. Nokta, kırpmanın ve yoklama bölgesinin bileşenlerinde aranır.
    Noktanın **kesin yokluğu**: gövdenin üstünde `0,7 × harf boyu` yüksekliğindeki pencere tamamen
    gözlenmiş (yoklamanın içinde) ve gövdenin x aralığında **nokta boyunda** (≤ 0,4 × harf boyu)
    mürekkep yok (J1). Pencereye giren kol, alt uzantı ya da üst satırın glifi kararı engellemez.
  - `i/ı/I/İ/l`: nokta ve boy çelişkisi (noktalı harf noktasız, noktasız harf noktalı, kısa harf uzun ya
    da tersi). Kırpmanın üst kenarına değen gövdenin boyu bilinmez ve boy kararı verilmez; böyle
    gövdeler komşu boy sınıflarına da girmez.
  - `ç/ş/ğ/ö/ü` ve temel harfleri: işaret testinin kesin sonucu harfle çelişirse. `$` motorlara göre `Ş`
    okunabilir: gövdeye bağlı alt çengel varsa gövdenin tepesi satırın büyük harf boyuna uymalıdır
    (`≤ 1,03 ×`); `$` daha uzundur. Satırda büyük harf boyu kurulamıyorsa uyum gösterilemez ve
    çengeli bağlı `Ş` düşük güvenlidir (bilinçli kapsam kaybı).
  - Biçimi büyük ve küçük harfte aynı olan harfler (`c o s u v w x z ç ö ş ü`): gövde boyu okunan
    büyüklüğün tersi sınıfındaysa (`SUS` küçük gövdelerle, `sus` büyük gövdelerle) çelişkidir. Boy
    sınıfları yalnız bu harflerden kurulabiliyorsa (satırda başka harf yok) karar verilmez ve değer
    düşük güvenlidir.
  - Karar: harfin İKİ motor konumunda da kesin çelişki varsa değer düşük güvenlidir
    (`pixel-contradicts:<harf>` notu). **Değer asla yeniden yazılmaz.** Karar verilemeyen test (gövde
    bulunamadı, pencere gözlenemedi, boy belirsiz) uzlaşmayı düşürmez.
- **Boşluk** mürekkep aralığı ölçülerek korunur ya da atılır. Yalnız bir motorun okuduğu boşluk pikselde
  görülmezse boşluk atılır ve değer düşük güvenlidir (`space-rejected@i`, J4: diğer motorun harf kutusu
  gerçek aralığı örtebilir, `su ra` → `sura`). İki motor da boşluk okumadığı halde iki
  harf arasında açıkça kelime aralığı varsa (aralık ≥ 0,23 × satır yüksekliği ve ≥ 1,75 × satırın
  medyan harf aralığı; `mavi rn` → `mavirn`) değer düşük güvenlidir (`space-missing@i`). Çelişen
  bloklar her zaman düşük güvenlidir.

### Metin açıklığı (`span-check.ts`, `refine.ts`)

Sayfa geçişi bir kelimeyi düşürmüş olabilir (ör. iki kelimelik bir addan yalnız ikincisi). Bu yüzden
kırpmanın solunda 1,5, sağında 3,5 satır yüksekliği genişliğinde bir **yoklama bölgesi** de mürekkep
bileşenlerine ayrılır. Değişmez: *bir sütun sınırı okunanı sınırlayabilir, denetleneni asla; tamlık
yoklamasını yalnız satır başına glif kanıtı bitirebilir.*

- Kanıtlı (`hard`) sınırda (satırın sıra rakamı, yan sütunun aynı satırdaki ilk glifi) yoklama, kanıt
  glifi pikselde doğrulanırsa glifin mürekkep kenarında biter; doğrulanmazsa sınır tahmini sayılır.
- Tahmini (`soft`) sınırda kırpma biter ama yoklama sınırın ötesine 1,5 (sağda 3,5) satır yüksekliği (bir zincir
  aralığından geniş) uzanır ve kenarı açık kenardır. Değer zinciri tahmini sınırı geçiyorsa (sınırın
  ötesinde, zincirden bir zincir aralığı içinde mürekkep varsa; `crossesSoftBound`) metin eksiktir.
  Genişletme ve tam açıklık okuması sınırı geçemediğinden alan düşük güvenli kalır.

- Değerin harflerinden başlayarak, aralığı ≤ 1,0 × **kararlı harf boyu** olan metin benzeri bileşenler
  zincirlenir. Kararlı harf boyu, gövde tepelerinin yerel taban çizgisinden yüksekliklerinden çıkan
  büyük harf boyudur (`stableTextHeight`); alt uzantılar (g, p, y) ve satır kutusunun dikey payı onu
  değiştirmez. Ölçülemezse 0,8 × satır kutusu yüksekliği kullanılır. Satır yüksekliğinin karesinin
  1/150'sinden küçük kırıntılar zincire girmez.
- **Uzun mürekkep** (`isTallBandInk`). Sayfa geçişi kutusu yalnız kalan kelimeleri kapsar; kelimeler
  yalnız x-yüksekliğindeki harflerden oluşuyorsa (`mor`) kutu x-yüksekliği boyundadır ve parantez,
  köşeli parantez, eğik çizgi, `$`, `{}` eski 1,25 kat sınırını aşıp zincirden düşüyordu (düşmüş
  `(Live)` görünmezdi). Satırdan uzun bileşen de metin sayılır, yeter ki satır kutusunun düşey
  ortasını kessin, yoklamanın üst/alt kenarına değmesin (değen bileşenin boyu bilinmez) ve
  `3 × sağlam harf boyu`nu aşmasın. Sağlam harf boyu (`tallInkReference`): satır kutusu yüksekliği ile
  ölçülen büyük harf boyunun (yoksa x-yüksekliğinin) büyüğü; iki motorun okuması da yalnız
  x-yüksekliğindeki harflerden oluşuyor ve büyük harf boyu ölçülemiyorsa 1,45 katı (düşük
  x-yükseklikli Futura/Gill Sans). Daha uzun bileşen kapak ya da ayraçtır.
- **Düşey yoklama.** Kırpmanın düşey payı 0,2 × satır yüksekliğidir; x-yüksekliği boyundaki kutuda
  uzun mürekkebi keser. Yoklama bölgesi bu yüzden satır ortasının iki yanına `2,4 × satır
  yüksekliği` uzanır; satır kutusundan 1,2 satır yüksekliğinden uzak bileşenler (başka satırlar)
  atılır. Genişletilen okuma, zincirin düşey aralığını da kapsar (büyük harfler ve uzun mürekkep
  kesilmesin).
- Zincirde iki motorun hiçbir harf kutusunun açıklamadığı mürekkep varsa, zincir yoklama bölgesinin
  kenarına dayanıyorsa ya da tahmini bir sınırı geçiyorsa açıklık **eksiktir**. Açık kenarda (görsel
  kenarı, yoklama genişliği, tahmini sınırın ötesindeki yoklama ucu) "dayanmak", kenara bir zincir
  aralığından yakın bitmektir: kenar bir harf ya da kelime arasına denk gelmiş olabilir. Kanıtlı
  sınırda metin biter; orada yalnız kenara değmek sayılır.
- Eksik açıklıkta kırpma zincirin uçlarına genişletilip yeniden okunur (en çok 3 kez); genişletme
  alanın sınırlarını (tahmini olanlar dahil) geçmez. Geniş okuma `high` değilse, dar okumayı
  içermiyorsa, dar okumaya **eklediği** bir belirteç (konumu ne olursa olsun) salt rakam/noktalama/simge
  (`[\p{N}\p{P}\p{S}]+`) ya da sıra biçimliyse (`RANK_LIKE_TOKEN`, harf büyüklüğü fark etmez: `3`,
  `#3`, `3Ef`, `2hayale`, `3.ef`, `3-Ef`, `|3Ef`, `(3)Ef`; `addsRankOrSymbolToken`) ya da geniş okumada
  ilk kelimeden sonra sıra biçimli belirteç varsa değer düşük güvenle kalır; aksi halde geniş okuma
  alınır. Rakamsız düz kelime eklemek serbesttir (düşmüş "Nu"yu geri almak genişletmenin amacıdır).
- Sayfa satırının güveni 50'nin altındaysa açıklık tam görünse bile tüm yoklama bölgesini kapsayan
  ikinci bir okuma aynı değeri `high` olarak vermelidir; yoksa değer düşük güvenlidir.
- Dakika alanında eksik açıklık doğrudan düşük güven demektir (düşmüş bir rakam öbeği olabilir).

### İnceleme bulguları (J1–J8, X1–X3)

Yerel yoklama aileleri (aşağıda) v6'da yanlış `high` veren yolları gösterdi. Kurallar:

- **J1 — nokta penceresi.** "Nokta kesin yok" kararı pencere tamamen gözlendiyse ve içinde nokta boyunda
  mürekkep yoksa verilir (bkz. uzlaşılan harfler). v6'da pencerede herhangi bir mürekkep kararı
  engelliyordu; iki motorun `ı` yerine okuduğu `i` yüksek güvenli kalıyordu.
- **J2 — işaret zinciri.** Açıklık zincirine anlamlı işaretler de girer: tamamı satırın düşey kapsamında
  (taban çizgisinden yukarı 1,35, aşağı 0,35 × büyük harf boyu), en büyük boyutu ≥ 0,2 × x-yüksekliği.
  Gövdesiz işaretin (tırnak, derece, yıldız, nokta, virgül) iki yanındaki aralık büyük harf boyuna kadar
  olabilir. Kırpmaya kırpılmış kopyası metin benzeri olan bileşen de metindir. Açıklanmayan işaret
  açıklığı eksik yapar (`cemo “Ek”` → `cemo` artık `high` değil).
- **J3 — nokta adayı.** Nokta sayılan mürekkep: boyu ≤ 0,4 × harf boyu, genişliği gövde çizgi kalınlığının
  ±%50'si, genişliğinin en az yarısı gövdeyle örtüşür, gövde tepesine ≤ 0,6 × harf boyu yakın, kırpma ya
  da yoklama kenarınca kesilmemiş ve başka satırın glifine ait değil (üst satırın, nokta boyundan büyük
  bir glifine 0,25 × harf boyundan yakın ve kendi gövdesine o gliften yakın değil). Nokta olmayan küçük
  mürekkep ya da pencereye inen büyük mürekkep noktayı **olası** yapar: noktasız harf (`ı`, `I`) onunla
  kanıtlanamaz, tartışmalı çubukta `ı` seçilmez. Kendi gövdesine daha yakın nokta bu satırındır: sıkı
  satır aralığında üst satırın alt uzantısı `İ` noktasının çaprazında birkaç piksel ötede kalabilir.
- **J4 — reddedilen boşluk.** Bkz. boşluk kuralı.
- **J5 — sıra yuvaları.** Şarkı listesinde satır aralığı sıra rakamlarından çıkar; yanlış okunmuş bir rakam
  ("1" → "4") aralığı büyütür ve bir sıranın arama bandı başka satırın başlık/sanatçı çiftini kapsar. Bir
  sıra satırının bandında seçilen çift o satırla düşeyde örtüşmüyorsa sıra kanıtı tutarsızdır ve listenin
  tüm çiftleri (çıkarılan sıralar dahil) `layoutLow` olur (F5: 5. yuvaya 3. şarkı yazılıyordu). Adım başına
  aralığın ayrışması tek başına kanıt değildir: gerçek kartlarda satırlar kademelidir.
- **J6 — yabancı mürekkep.** İşaret adayları (`ö ü ğ` üstte, `ç ş` altta) yoklama bileşenlerinden aranır;
  kesilmiş ya da başka satırın glifine ait parça işaret sayılmaz, yalnız işareti olası yapar (temel harf
  onunla kanıtlanamaz). Açıklıkta uzun mürekkep sınırını aşan ya da yoklamanın üst/alt kenarına değen,
  satır ortasını kesen mürekkep zincire bir zincir aralığından yakınsa açıklık eksiktir (`foreignInk`):
  içinde kaynaşmış bir harf olabilir.
- **J7 — sıra ayracı.** `RANK_LIKE_TOKEN` rakamdan sonra `” „ ‚ « » ‹ ›` da kabul eder.
- **J8 — sıra rakamı izleme.** Sol sınırın kanıt glifi (sıra rakamı) alanın değer kutusuna taşamaz;
  sembol kutusunun ötesine bağlı mürekkeple izlenen glif ayrıca 0,75 × satır yüksekliğinden geniş
  olamaz. Yoksa glif alanın ilk harfine yapışıktır ve sınır tahminidir. Kutusunun içinde bütün kalan
  geniş rakam (kalın "4", ~0,8 × satır yüksekliği) sınırlanmaz.
- **X1 — düşmüş sanatçı satırı.** Listede sanatçısı okunan giriş varsa sanatçısız giriş `layoutLow`'dur:
  sayfa geçişi sanatçı satırını düşürmüş olabilir.
- **X2 — uzlaşılan harfin gövdesi.** Gövde, glif kutusunun merkezi çevresinde ya da kutunun içinde
  aranır (çubuk biçimli gövdelerin merkeze en yakını): motorun kutusu harften geniş olabilir. Çubuk
  gövde yoksa (harf komşusuyla kaynaşmış) glif ile gövdenin kesişiminin üstündeki pencereye bakılır.
- **X3 — komşu satır parçaları.** Kırpmanın üst kenarına değip satır kutusunun ortasından önce biten
  (ya da alt kenarına değip ortadan sonra başlayan) parça boy sınıflarına girmez. Üst üste binen
  satırlarda bu parçalar x-yüksekliğini yarıya indiriyor, zincir aralığı düşen kelimeye yetmiyordu.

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
| `ocr-column-bounds` | Tahmini sınır denetleneni sınırlamaz: tek satırlık görsellerde (`spanBoundLines`) kelime arasına ya da harfe düşen tahmini sınırla kesik değer yüksek güvenli olmaz; iki sütunlu ızgarada (`tailGrids`) sayfa geçişinin düşürdüğü kuyruk, kırıntıyla kayan sütun kenarının ya da aynı satırdaki kırıntının ardında gizlenmez (canlı Tesseract + Paddle) | Evet |
| `ocr-row-evidence` | Satır başına komşu kanıtı (sıra rakamı, dakika, tür kelimesi; kırıntı, hizasız ya da geniş kutu kanıt değil; tutarsız yerleşim `layoutLow`) ve birleşmiş satırın kelime kutularıyla bölünmesi | Evet |
| `ocr-bound-glyph` | Kanıt glifinin piksel denetimi (`checkBoundGlyph`: tek küme, bölen boş sütun, alana bakan kenar) ve kanıtlı sınırın glifin mürekkep kenarına konması | Evet |
| `ocr-bound-spoof` | Uydurma sahte kanıt ızgaraları (`boundSpoof`, ağırlık 300/400, CSS aralığı −3..0, kuyruk `l I . i ! \|`): yan sütunun ilk glifine yapışık kuyruk, harfin üstünü kapsayan sıra kutusu ("2A"), dakika/tür sınırına kaymış komşu kutusu; hepsi sınırı tahmini yapar, sahte olmayan düzen kanıtlı kalır (canlı Tesseract + Paddle) | Evet (aralık −3 ve 0); tümü `OCR_SPOOF_FULL=1` |
| `ocr-span-crop` | Genişletilen kırpmanın kestiği glif ("mavi um"), 12 uydurma satırla düşmüş kelime taraması (ilk/son kelime düşer, eksik değer asla `high` değil), sondaki rakamın sağındaki kelime ("KUZEY 3", aralık 55/70/90) (canlı Tesseract + Paddle) | Evet |
| `ocr-tall-ink` | Uzun mürekkep (`tallInkLines`, 6 yazı tipi): `mor (Live)`, `nova [bd]`, `(Live) mor`, `sus (feat. Bora)`, `nova $ky`, `KUZEY / AB`, `Kestane / AB`, `Kestane {x}` satırlarında ilk/son kelime düşer, eksik değer asla `high` değil; başlığı `(Remix)`ini yitirmiş şarkı girişi de (canlı Tesseract + Paddle) | Evet |
| `ocr-minutes-genre-spoof` | Dakikanın düşmüş son rakamının üstüne kaymış tür sembolü (`minutesGenreSpoof`, uydurma `34821` / `Dream Folk`, Helvetica 700 76 px, aralık 14/30/80): `3482` asla `high` değil; sahte olmayan satır kanıtlı sınırla `high` (canlı Tesseract + Paddle) | Evet |
| `ocr-agreed-pixel` | Uzlaşılan harflerin piksel denetimi (`agreedPixelLines`): Georgia `ı` → `i`, kayıp boşluk (`mavi rn`), `Mc` + çubuk, `sus` büyük harf okuması, tek başına `l`; hiçbiri yanlış `high` değil, değer yeniden yazılmaz (canlı Tesseract + Paddle) | Evet |
| `ocr-review-lines` | İnceleme bulgularının piksel yeniden üreticileri (`reviewLines`): yoklama ailelerinin f3f18b3'te yanlış `high` veren kartları birebir çizilir (J2, J3, J1 + J3, X2, J6, X3); liste vakalarında yoklama kartının sayfa geçişi kaynağı kullanılır (canlı Tesseract + Paddle, ~1 s) | Evet |
| `ocr-local-probes` | Yerel yoklama aileleri P1–P7 (bkz. aşağıda) | Yalnız yerelde, `OCR_SWEEPS=1` |
| `ocr-local-sweeps` | Yerel taramalar: düşmüş kelime (18 satır × 5 yazı tipi × 2 boy × ilk/son) ve Türkçe işaretler (52 uydurma ad × 3 yazı tipi × 2 boy, düzenlenmemiş sayfa geçişiyle tam akış); sistem yazı tipleriyle çalışma anında çizilir, görsel depoya girmez | Yalnız yerelde, `OCR_SWEEPS=1` |
| `ocr-real-replay` | Gerçek görsellerin kayıtlı motor okumalarını (`real-2026/recordings/`) yeniden oynatıp `real-2026/truth/` ile `===` karşılaştırır | Evet |
| `ocr-real-acceptance` | Yerel gerçek görselleri canlı okur; yanlış `high` sıfır, exact kipi %100 | Yalnız yerelde (klasör yoksa atlanır) |
| `ocr-real-metamorphic` | Yerel görsellerin bozulmuş kopyalarını canlı okur; yanlış `high` ve fazladan öğe sıfır | Yalnız yerelde, `npm run test:ocr-metamorphic` (5 varyant), `npm run test:ocr-metamorphic:full` (13 varyant) |
| `tests/e2e/app.spec.ts` | Tarayıcıda gerçek OCR: `rec.onnx` ve ORT wasm aynı origin'den yüklenir, iki motorlu birleştirme en az bir alanı `high` verir, düzenleme sayımı | Evet |

### Yerel yoklama aileleri (`ocr-local-probes`)

Kartlar sistem yazı tipleriyle çalışma anında Playwright ile çizilir; görsel geçici klasörde üretilip
okunur okunmaz silinir, depoya girmez. Tüm dizgeler uydurmadır, motorlar canlıdır.

| Aile | Ne | Vaka |
| --- | --- | --- |
| P1 | Sanatçı listesi, `ı/i` adları; üst satırın V/Y kolu, `j` ya da alt uzantısı nokta penceresinde (5 yazı tipi, aralık 0/70, satır yüksekliği 1,0–1,2, harf aralığı 0/−0,06em) | 1600 |
| P2 | Kapaklı şarkı listesi, `ı/i/İ` başlık ve sanatçılar | 250 |
| P3 | Düşmüş tırnaklı/simge kelime (`“Ek”`, `‘ek’`, `°`, `%9`, `*`, `\|`, `†`, `¥`, `⟨ek⟩`; önde ve arkada; 9 yazı tipi, 56/40 px) | 648 |
| P4 | Kayıp boşluk (`su ra`, `T ova` …) | 150 |
| P5 | Alt uzantılı satırların altında `I/İ` ile başlayan adlar | 375 |
| P6 | Şarkı listesinde sıra yuvaları: düzenlenmemiş sayfa geçişi ve rakamı yanlış okunmuş, düşmüş ya da yinelenmiş türevler | 365 |
| P7 | Üst üste binen satırlar (aralık 0,9–1,0 × boy); yalnız raporlanır | 480 |

```bash
OCR_SWEEPS=1 npx vitest run tests/unit/ocr-local-probes.test.ts            # tüm aileler (~4,5 dk)
OCR_SWEEPS=1 OCR_PROBE=P1,P3 OCR_PROBE_LOG=/tmp/probes.txt npx vitest run tests/unit/ocr-local-probes.test.ts
```

`OCR_PROBE` aileleri seçer; `OCR_PROBE_LOG` raporu dosyaya da yazar (vitest son testin konsol çıktısını
kaybedebilir). Rapor aile başına vaka, `high`/düşük/boş ve yanlış `high` sayılarını verir. Belgelenmiş
motor sınırları (`DOCUMENTED_LIMITS`, tam vaka anahtarı, bulanık eşleme yok) ayrı sayılır.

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
yazar. Bütün yerel küme için birkaç dakika sürer; görseller yoksa atlanır. Disk dolmasın diye her
bozulmuş kopya okunur okunmaz silinir; geçici klasör test sonunda da temizlenir.

### Kayıtlar ve yeniden kayıt

Kayıt piksel içermez. Her alan kırpması için şunları saklar: iki motorun metni, güveni ve harf
kutuları; kırpmadaki ve yoklama bölgesindeki mürekkep bileşenlerinin kutuları (`x0, y0, x1, y1`,
`area`, `neckY`). Anahtar alan kutusu ve yatay sınırlarıdır (`lineKey`; tahmini sınır `~` önekiyle yazılır, çünkü
yoklama geometrisi kanıtlı sınırınkinden farklıdır; kanıtlı sınıra kanıt glifinin kutusu `@x0,y0,x1,y1`
olarak eklenir, çünkü yoklama glifin mürekkep kenarında biter). Ayrıştırma ya da birleştirme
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
- İki sütunun satırı ayraçsız birleşmişse (tek boşluk, işaretsiz sıra rakamı) değer bölünmez;
  ilk kelimeden sonraki sıra belirteci yüzünden düşük güvenli kalır (değer yanlış olabilir, insan
  onayı gerekir).
- Sıkı aralıklı iki sütunlu kartta satır başına kanıt bulunamayan sol sütun alanı (yan sütunun satırı
  sıra rakamıyla başlamıyor ya da okunmamış) tahmini sınırla kalır; yan sütunun mürekkebi bir zincir
  aralığından yakınsa alan düşük güvenlidir (bilinçli kapsam kaybı).
- Sıra rakamı sütun denetimi sol kenar ya da merkez hizası (merkezde genişlik ≤ medyan) arar. Sıra
  rakamları sütun oluşturmayıp adın hemen solunda duruyorsa (onedio X paylaşımı) ya da tek rakamın
  mürekkebi her iki ölçüde de kayıksa sol sınır tahminidir; zincir rakama uzandığında alan düşük
  güvenli olur (gerçek derlemde onedio X paylaşımı 3 alan; bilinçli kapsam kaybı).
- `I`/`l` karışıklığı yalnız kurallı kalıplarda (çubuk belirteci, tek `l`, `Mc`/`Mac` öneki, düzensiz
  büyüklük) yakalanır; `DeIlker` → `Dellker` gibi kelime içi karışıklık kabul edilen sınırdır.
- Satırında büyük harf boyu kurulamayan, gövdesine çengeli bağlı `Ş` (`$` olmadığı gösterilemez) ve
  yalnız biçimi büyük/küçük harfte aynı harflerden oluşan satır (`SUS`, `Zoo`) düşük güvenlidir
  (bilinçli kapsam kaybı; yerel özel kümede 1 alan).
- Türkçe yerel taramada (312 vaka) değerlerin ~%42'si düşük güvenlidir; çoğu noktasız/noktalı harf ya
  da işaret testinin karar veremediği durumlardır.
- Görsel küçüldükçe (ör. %70 genişlik) daha fazla alan boş ya da düşük güvenli kalır; bu bilinçli
  tutuculuktur.
- **Simge ikamesi (P3, 31 belgelenmiş vaka).** İki motor da simgeyi başka bir karakter okur ve pikselde
  ayırt edilmez: açılı ayraç `⟨ek⟩` → `(ek)` (26 vaka, 9 yazı tipinin 8'inde), Georgia `¥` → `Y` (2), Avenir
  Next kıvrık tırnak `‘ek’` → `'ek'` (2), Verdana 56 `†` → `t` (1). Bu değerler `high` olabilir.
- **Kapsam kaybı (J1–J6, X1, X3).** Yanlış `high` yolları kapanırken yoklama ailelerinde doğru `high`
  sayısı düştü (v6 → v7: P1 881 → 617, P2 12 → 0, P5 95 → 47, P6 100 → 40; P4 83 ve P7 90 aynı kaldı). Kapaklı şarkı listesinde (P2) hiçbir değer
  `high` değildir; X1 kuralı sanatçısı olmayan her şarkı girişini, listede sanatçılı giriş varsa düşük
  güvenli yapar (gerçekten sanatçısız giriş de).

## Açık ürün soruları

- Özet kartında şarkıların sanatçısı yok; sanatçı alanı boş kalır.
- Özet kartında uzun şarkı adları `...` ile kesilir; değer kesik ve düşük güvenli gelir.
- "En çok dinlenen şarkılar" kartı sanatçıları da gösterir; özet kartıyla birleştirme kuralı
  ürün kararıdır.
