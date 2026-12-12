import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BrandWordmark } from "@/components/brand/BrandWordmark";
import { EqualizerBars } from "@/components/story/StoryDecor";
import { SITE } from "@/config/site";
import { getUploadStatus } from "@/server/card";
import { CARD_COOKIE, CARD_COOKIE_MAX_AGE_SECONDS } from "@/server/cookies";

const CARD_COOKIE_DAYS = Math.round(CARD_COOKIE_MAX_AGE_SECONDS / 86_400);

export const metadata: Metadata = {
  title: "KVKK Aydınlatma Metni",
  description: `${SITE.name} ${SITE.year} kişisel verilerin korunması ve aydınlatma metni.`,
};

async function KvkkBody() {
  const { ended, controller } = await getUploadStatus();

  return (
    <div className="space-y-8">
      {controller && ended && (
        <div
          role="status"
          className="rounded-2xl border-2 border-ink bg-orange/25 px-5 py-4 text-sm font-medium text-ink"
        >
          Yüklemeler kapandı; yeni veri toplanmıyor.
        </div>
      )}
      {!controller && (
        <div
          role="status"
          className="rounded-2xl border-2 border-ink bg-orange/25 px-5 py-4 text-sm font-medium text-ink"
        >
          Veri sorumlusu bilgisi henüz tanımlanmadığı için veri toplama ve yükleme
          şu an kapalıdır.
        </div>
      )}

      <section className="rounded-2xl border-2 border-ink bg-paper p-6 shadow-[4px_4px_0_#0b0b0b]">
        <h2 className="headline-wide text-lg uppercase text-ink">
          1. Veri Sorumlusu
        </h2>
        {controller ? (
          <dl className="mt-3 grid gap-2 text-sm leading-relaxed text-ink/85 sm:grid-cols-[140px_1fr]">
            <dt className="font-semibold text-ink">Veri sorumlusu</dt>
            <dd>{controller.name}</dd>
            <dt className="font-semibold text-ink">İletişim</dt>
            <dd className="break-all">{controller.contact}</dd>
          </dl>
        ) : (
          <p className="mt-3 text-sm leading-relaxed text-ink/80">
            Veri sorumlusu bilgileri yayına çıkmadan önce bu alana eklenecektir.
            Bu bilgiler tanımlanana kadar sitede hiçbir kişisel veri toplanmaz.
          </p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="headline-wide text-lg uppercase text-ink">
          2. Hangi Verileri İşliyoruz?
        </h2>
        <p className="text-sm leading-relaxed text-ink/85">
          {SITE.name} hesapsız ve e-postasız çalışır. E-posta adresi, öğrenci
          numarası, telefon veya Spotify hesap bilgisi{" "}
          <strong className="font-semibold text-ink">toplanmaz</strong>. Adın
          ve soyadın yalnızca kendin yazarsan işlenir. Yalnızca aşağıdaki
          veriler işlenir:
        </p>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/85">
          <li>
            <strong className="font-semibold text-ink">Fakülte ve sınıf:</strong>{" "}
            Seçtiğin fakülte (zorunlu) ve sınıf düzeyi (isteğe bağlı).
          </li>
          <li data-testid="kvkk-person-name">
            <strong className="font-semibold text-ink">Ad ve soyad (isteğe bağlı):</strong>{" "}
            Formun ilk adımında yazarsan adın ve soyadın. Boş bırakabilirsin;
            gönderimin yine kaydedilir. Ad ve soyad yalnızca yönetim panelinde,
            yetkili yöneticiye görünür; kişisel kartında, paylaşım görselinde,
            kampüs istatistiklerinde ve hikâyede yer almaz, başka hiçbir yere
            aktarılmaz.
          </li>
          <li>
            <strong className="font-semibold text-ink">Onayladığın müzik verisi:</strong>{" "}
            Kontrol ekranında onayladığın en çok dinlenen en fazla 5 sanatçı,
            en fazla 5 şarkı (ad ve sanatçı), yıllık dinleme dakikası ve varsa
            en çok dinlenen müzik türü.
          </li>
          <li data-testid="kvkk-screenshots">
            <strong className="font-semibold text-ink">Ekran görüntüleri:</strong>{" "}
            Yalnızca sanatçı, şarkı, dakika ve tür bilgilerini okumak için
            işlenir; okuma bitince sunucumuzdan silinir (bkz. 3. bölüm).
          </li>
          <li>
            <strong className="font-semibold text-ink">Giriş yöntemi:</strong>{" "}
            Verinin ekran görüntüsünden okunduğu (elle giriş kapatılmadan
            önceki kayıtlarda tamamen elle girildiği) ve okunamayan alanlarda
            kaç değişiklik yaptığın
            (doldurma ya da boş satırı silme; yalnızca sayı olarak, neyi
            yazdığın ayrıca kaydedilmez).
          </li>
          <li>
            <strong className="font-semibold text-ink">İçerik parmak izi:</strong>{" "}
            Aynı Wrapped içeriğinin tekrar gönderilmesini önlemek için sıralı
            sanatçı ve şarkı adları ile dakikadan sunucu sırrıyla üretilen tek
            yönlü özet (HMAC-SHA256). Bu özetten adlara geri dönülemez.
          </li>
          <li>
            <strong className="font-semibold text-ink">HMAC’lenmiş IP adresi:</strong>{" "}
            Hız sınırını uygulamak amacıyla IP adresin yalnızca sunucu sırrıyla
            tek yönlü özetlenerek geçici olarak tutulur; düz IP adresi saklanmaz.
            Bu özetin yanında yalnızca sayaçlar bulunur: başarılı gönderim
            sayısı, reddedilen deneme (hatalı form, tekrar gönderim) sayısı,
            başarısız bot doğrulaması sayısı, ekran görüntüsü okuma isteği
            sayısı ve yönetim paneli giriş denemesi sayısı. Aynı kampüs ağını paylaşan öğrenciler aynı sayacı
            kullandığı için sınırlar kişi başına değil ağ başına ve cömerttir.
          </li>
          <li>
            <strong className="font-semibold text-ink">Kişisel kart anahtarı:</strong>{" "}
            Kendi kartına dönebilmen için üretilen rastgele bağlantının tek yönlü
            SHA-256 özeti.
          </li>
          <li>
            <strong className="font-semibold text-ink">Kart çerezi:</strong>{" "}
            Gönderimden sonra tarayıcına yalnızca sunucunun okuyabildiği
            (httpOnly) <code className="font-mono text-xs">{CARD_COOKIE}</code>{" "}
            çerezi yazılır. İçinde yalnızca kartının rastgele bağlantı anahtarı
            bulunur; aynı cihazdan kartına dönmeni sağlamak ve aynı cihazdan
            ikinci gönderimi önlemek için kullanılır.
          </li>
        </ul>
      </section>

      <section className="rounded-2xl border-2 border-ink bg-lime/35 p-6">
        <h2 className="headline-wide text-lg uppercase text-ink">
          3. Ekran Görüntülerin Nasıl Okunur?
        </h2>
        <ul
          data-testid="kvkk-image-read"
          className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink/90"
        >
          <li>
            Seçtiğin ekran görüntüsünü tarayıcın önce küçültür ve konum (EXIF)
            gibi dosya bilgilerini siler, ardından sunucumuza gönderir.
          </li>
          <li>
            Sunucumuz görseli yalnızca Wrapped bilgilerini okumak için Google’ın
            Gemini API’sine iletir.
          </li>
          <li>
            Görsel diske veya veritabanına yazılmaz; okuma bitince sunucunun
            belleğinden de silinir.
          </li>
          <li>
            Görselle birlikte Google’a adın, fakülten, sınıfın, IP adresin veya
            sana ait başka bir bilgi gönderilmez.
          </li>
          <li>
            Kalıcı olarak yalnızca kontrol ekranında onayladığın metin
            kaydedilir.
          </li>
          <li>
            Wrapped bilgileri yalnızca ekran görüntülerinden okunur; kontrol
            ekranında yalnızca okunan listelerdeki boş alanları (eksik sıra,
            şarkı adı ya da sanatçısı) sen tamamlarsın.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="headline-wide text-lg uppercase text-ink">
          4. İşleme Amaçları
        </h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/85">
          <li>
            ESOGÜ kampüsünün anonim müzik istatistiklerini ve fakülte
            özetlerini üretmek. 5 kişiden az katılımlı fakülte ve bölümler ile 10
            kişiden az katılımlı tür grupları ayrı gösterilmez. Niş köşe, 1–2 kişinin listesinde yer alan
            sanatçıları, dinleyicilerin kimliğini veya kişisel listelerini
            açıklamadan gösterir.
          </li>
          <li>Katılımcıya kendi özet kartını ve paylaşım görselini sunmak.</li>
          <li>
            İsteğe bağlı ad ve soyadı yalnızca yönetim panelinde, gönderimi
            yöneticinin tanıyabilmesi için (ör. silme veya düzeltme talebinde
            doğru kaydı bulmak) kullanmak.
          </li>
          <li>
            Tekrarlı yüklemeleri, bot trafiğini ve sıralama manipülasyonunu
            önlemek.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="headline-wide text-lg uppercase text-ink">
          5. Yurt Dışına Aktarım ve Üçüncü Taraf Hizmetler
        </h2>
        <p className="text-sm leading-relaxed text-ink/85">
          Tarayıcın yalnızca bu sitenin kendi sunucusuyla konuşur: sayfalar,
          görseller, kapaklar ve bot doğrulaması aynı sunucudan gelir. Tarayıcından Spotify, Cloudflare veya başka bir
          üçüncü tarafa istek gitmez; IP adresin ve tarayıcı bilgilerin
          yalnızca bu sunucuya ulaşır.
        </p>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/85">
          <li data-testid="kvkk-gemini">
            <strong className="font-semibold text-ink">
              Görsel okuma — Google Gemini API (sunucudan, yurt dışı):
            </strong>{" "}
            Seçtiğin ekran görüntülerini sunucumuz okunmak üzere Google’ın
            Gemini API’sine gönderir. Bu istek tarayıcından değil sunucumuzdan
            gider. Google bu işlemde veri işleyen olarak hareket eder; ücretli
            API koşulları gereği görseller ve okuma sonuçları Google’ın ürün
            veya modellerini geliştirmek için kullanılmaz. Google, yalnızca
            kötüye kullanımı tespit etmek amacıyla istekleri sınırlı bir süre
            kayıt altında tutabilir. Google’ın sunucuları Türkiye dışında
            bulunabileceği için görsel yurt dışına aktarılmış olur.
          </li>
          <li>
            <strong className="font-semibold text-ink">
              Spotify katalog araması (sunucudan, yurt dışı):
            </strong>{" "}
            Onayladığın sanatçı ve şarkı adları, kişiyle ilişkilendirilmeden
            yalnızca yazım birliği sağlamak ve kapak görseli bulmak için
            sunucumuz tarafından Spotify Web API’de aranır. Bu istek
            tarayıcından değil sunucumuzdan gider ve yalnızca sanatçı/şarkı
            adlarını taşır; adın-soyadın, fakülte, sınıf, dakika, IP adresin veya sana özgü
            başka bir bilgi Spotify’a gönderilmez.
          </li>
          <li>
            <strong className="font-semibold text-ink">
              Kapak görselleri:
            </strong>{" "}
            Sanatçı ve şarkı kapaklarını sunucumuz Spotify’ın görsel
            sunucusundan bir kez indirir, kendi veritabanında saklar ve sana
            kendi sunucumuzdan gösterir. Bu indirme sırasında Spotify’a senin
            hakkında hiçbir bilgi gitmez; tarayıcın Spotify’a bağlanmaz. Artık
            hiçbir gönderimde geçmeyen kapaklar saatlik temizlikte silinir.
          </li>
          <li>
            <strong className="font-semibold text-ink">
              Bot doğrulaması:
            </strong>{" "}
            Otomatik bot isteklerini engellemek için gönderim adımında kendi
            sunucumuzda çalışan ALTCHA kullanılır. Tarayıcın birkaç saniyelik
            küçük bir hesaplama yapar ve sonucu yalnızca bizim sunucumuza
            gönderir; doğrulama için üçüncü taraf hizmet, çerez veya parmak
            izi kullanılmaz. Aynı doğrulamanın tekrar kullanılmasını önlemek
            için yalnızca doğrulamanın tek yönlü özeti, geçerlilik süresi (10
            dakika) dolana kadar tutulur.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="headline-wide text-lg uppercase text-ink">
          6. Saklama Süresi
        </h2>
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/85">
          <li>
            <strong className="font-semibold text-ink">Ekran görüntüleri:</strong>{" "}
            Sunucumuzda saklanmaz; yalnızca okunurken bellekte tutulur ve okuma
            bitince silinir. Google, kötüye kullanımı tespit için tuttuğu istek
            kayıtlarını sınırlı bir süre saklayabilir.
          </li>
          <li>
            <strong className="font-semibold text-ink">
              Hız sınırı (HMAC-IP) kayıtları:
            </strong>{" "}
            Her sayaç kendi zaman penceresi dolduktan sonra saatlik temizlikte
            silinir: başarılı gönderim sayacı 24 saat, reddedilen deneme,
            başarısız bot doğrulaması ve ekran görüntüsü okuma sayaçları 1 saat,
            panel giriş sayacı 15 dakika. Sitenin günlük toplam okuma sayacı
            kişiye bağlı değildir ve 24 saat sonra silinir.
          </li>
          <li>
            <strong className="font-semibold text-ink">
              Onaylanan gönderimler ve içerik parmak izleri:
            </strong>{" "}
            Kişisel kart verileri, isteğe bağlı ad ve soyad, giriş yöntemi,
            bağlantı özeti ve içerik parmak izi gönderimle birlikte tutulur ve
            oluşturulduktan 365 gün sonra saatlik temizlikte silinir. Gönderim
            daha önce silinirse (ör. silme talebinde) ad ve soyad da onunla
            birlikte hemen silinir. Kampüs istatistikleri kalan
            gönderimlerden yeniden hesaplanır.
          </li>
          <li>
            <strong className="font-semibold text-ink">Kart çerezi:</strong>{" "}
            Tarayıcında {CARD_COOKIE_DAYS} gün kalır, sonra tarayıcın tarafından
            silinir. Tarayıcı ayarlarından istediğin zaman silebilirsin; kart
            bağlantın çerez olmadan da çalışır.
          </li>
          <li>
            <strong className="font-semibold text-ink">İşlem kayıtları:</strong>{" "}
            İşlem sonucu ve hata kategorisi gibi sistem kayıtları 30 gün sonra
            saatlik temizlikte silinir.
          </li>
          <li>
            <strong className="font-semibold text-ink">Yedekler:</strong>{" "}
            Veritabanı yedekleri en fazla 7 gün tutulur. Veritabanından silinen
            veriler en geç 7 gün içinde yedeklerden de kalkar.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="headline-wide text-lg uppercase text-ink">
          7. KVKK Madde 11 Kapsamındaki Hakların
        </h2>
        <p className="text-sm leading-relaxed text-ink/85">
          6698 sayılı Kişisel Verilerin Korunması Kanunu’nun 11. maddesi
          uyarınca veri sorumlusuna başvurarak:
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink/85">
          <li>Kişisel verilerinin işlenip işlenmediğini öğrenme,</li>
          <li>İşlenmişse buna ilişkin bilgi talep etme,</li>
          <li>
            İşlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenme,
          </li>
          <li>
            Yurt içinde veya yurt dışında aktarıldığı üçüncü kişileri bilme,
          </li>
          <li>Eksik veya yanlış işlenmişse düzeltilmesini isteme,</li>
          <li>
            KVKK’nın 7. maddesi çerçevesinde silinmesini veya yok edilmesini
            talep etme,
          </li>
          <li>
            Kanuna aykırı işleme sebebiyle zarara uğraman hâlinde zararın
            giderilmesini talep etme
          </li>
        </ul>
        <p className="text-sm leading-relaxed text-ink/85">
          haklarına sahipsin.
        </p>
      </section>

      <section className="rounded-2xl border-2 border-ink bg-ink p-6 text-paper shadow-[4px_4px_0_#3d2bff]">
        <h2 className="headline-wide text-lg uppercase text-lime">
          8. İletişim ve Başvuru
        </h2>
        {controller ? (
          <p className="mt-3 text-sm leading-relaxed text-paper/85">
            KVKK kapsamındaki soruların ve silme/bilgi taleplerin için{" "}
            <strong className="font-semibold text-paper">
              {controller.name}
            </strong>{" "}
            ile{" "}
            <span className="font-semibold text-lime underline underline-offset-4">
              {controller.contact}
            </span>{" "}
            üzerinden iletişime geçebilirsin. Kendi gönderiminin silinmesini
            istersen kişisel kart bağlantını paylaşman kaydın bulunması için
            yeterlidir; formda adını yazdıysan adınla da başvurabilirsin.
          </p>
        ) : (
          <p className="mt-3 text-sm leading-relaxed text-paper/80">
            İletişim adresi veri sorumlusu tanımlandığında burada yer alacaktır.
          </p>
        )}
      </section>
    </div>
  );
}

function KvkkFallback() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="h-28 rounded-2xl bg-ink/10" />
      <div className="h-44 rounded-2xl bg-ink/10" />
      <div className="h-32 rounded-2xl bg-ink/10" />
    </div>
  );
}

export default function KvkkPage() {
  return (
    <main className="min-h-dvh bg-paper text-ink">
      <header className="border-b-2 border-ink bg-lime px-5 py-4 sm:px-8">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border-2 border-ink bg-paper px-3.5 py-1.5 shadow-[3px_3px_0_#0b0b0b] transition-transform hover:-translate-y-0.5"
          >
            <EqualizerBars
              count={3}
              colors={["#3d2bff", "#ff4fb6", "#ff7a1a"]}
              className="h-3"
              barClassName="w-[2.5px] rounded-full"
            />
            <BrandWordmark
              className="text-sm text-ink"
              handleClassName="headline-wide lowercase"
            />
          </Link>

          <Link
            href="/yukle"
            className="inline-flex min-h-11 items-center rounded-lg border-2 border-ink bg-ink px-3.5 py-1.5 text-xs font-semibold text-lime transition-colors hover:bg-ink/90 min-[360px]:whitespace-nowrap sm:text-sm"
          >
            Yüklemeye dön
          </Link>
        </div>
      </header>

      <article className="mx-auto max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
        <p className="text-xs font-bold uppercase tracking-wider text-blue">
          6698 Sayılı KVKK · Aydınlatma Metni
        </p>
        <h1 className="headline mt-2 text-[clamp(2.5rem,8vw,4.5rem)] leading-[0.96]! uppercase">
          Verilerini nasıl işliyoruz?
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink/80">
          {SITE.name} {SITE.year} gönüllü bir öğrenci projesidir. Hangi verilerin
          hangi amaçla işlendiğini ve ekran görüntülerinin nasıl okunduğunu
          aşağıda açıkça bulabilirsin.
        </p>

        <div className="mt-10">
          <Suspense fallback={<KvkkFallback />}>
            <KvkkBody />
          </Suspense>
        </div>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t-2 border-ink/15 pt-6 text-xs text-ink/70">
          <span>{SITE.disclaimer}</span>
          <Link href="/" className="touch-target relative font-semibold text-ink underline underline-offset-4">
            Ana sayfaya dön
          </Link>
        </footer>
      </article>
    </main>
  );
}
