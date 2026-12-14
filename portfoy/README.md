# Portföyüm

Telefonda ana ekrana eklenen, yalnızca kişisel kullanım için fon portföyü takip uygulaması (PWA). Mağazada yayınlanmaz.

## Ne yapar

| Sekme | İçerik |
|---|---|
| **Özet** | Toplam değer (₺/$), günlük değişim, brüt ve net (stopaj sonrası) kâr, dolar bazında getiri, günlük ortalama ve yıllık karşılığı, değer grafiği, gün gün kayıt tablosu |
| **Fonlar** | Fon başına adet, ortalama maliyet, kâr; alış/satış işlemleri; elle fiyat girişi; fon başına stopaj oranı; fon grafiği ve kıyaslar |
| **Kıyas** | "Aynı parayı aynı günlerde dolara / euroya / gram altına / gram gümüşe / Bitcoin / XRP / BIST 100 / S&P 500 / Nasdaq / DAX / Nikkei / MSCI Dünya / SMH / NVIDIA / IGV / DRAM / NASA ETF'lerine / mevduata / enflasyona yatırsaydım" tablosu ve grafiği; 1 ay–5 yıl ve tüm zamanlar dönemsel getiri tablosu (TL veya USD bazında) |
| **Senaryo** | Fon bazında beklenen yıllık getiri, kötümser/baz/iyimser senaryolar, aylık ek yatırım, dönem sonu kur, hedef değere ulaşma süresi |
| **Diğer** | Gayrimenkul, arsa, araç, BES, nakit: tarih tarih değerleme, TL/USD toplam, tarihlere göre izlence tablosu |

## Veri nereden gelir

- `.github/workflows/portfoy.yml` hafta içi 18:07–02:47 arası yaklaşık 15 dakikada bir, 12:41 ve 16:41'de, her gün 08:13'te (TR saati; GitHub zamanlanmış çalıştırmaları gecikebilir ya da atlayabilir) `scripts/veri-cek.mjs`'i çalıştırır. TEFAS bir günün fon fiyatını o gün akşam açıklar; uygulamada açıklandıktan en geç yarım saat sonra görünür. Uygulamadaki ↻ düğmesi, veri 30 dakikadan eskiyse çekimi hemen başlatır (otomatik takip anahtarı gerekir).
- **Erken fiyat:** fonun ertesi iş günü fiyatı her gün 18:00'de belirlenir. Kurucular (Yapı Kredi Portföy, Garanti BBVA Portföy) bunu hemen sitelerinde yayınlar, TEFAS ise gece/sabah. `config.json`'da `"erken": "ykb"` ya da `"garanti"` yazılan fonlar için 18:05'ten itibaren kurucu sitesindeki fiyat seriye *erken* işaretiyle eklenir; tarihi saate göre tahmin edilmez, kurucunun bir önceki fiyatı TEFAS'taki son fiyatla eşleşirse yazılır. TEFAS aynı günü yayınlayınca resmi fiyat geçerli olur. (KAP günlük birim pay değeri yayınlamaz; yalnızca aylık raporlar vardır.)
- Fon fiyatları **TEFAS**'tan (YAT/EMK/BYF), bulunamazsa Yahoo Finance'ten (`KOD.IS`); döviz, altın ve endeksler Yahoo Finance'ten, Dolar/Euro için TCMB yedek.
- Sonuçlar `data/series/*.json` olarak depoya kaydedilir; böylece uygulama hiç açılmasa da fiyat geçmişi gün gün birikir.
- Yeni bir fonu otomatik takibe almak için `data/config.json` içindeki `fonlar` listesine kodunu ekle.

## Piyasa görüşü

Kıyas karnesinde her piyasanın altında ince bir satır: hisselerde analist al/tut/sat dağılımı ve ortalama hedef fiyat farkı; endeks ve ETF'lerde içindeki hisselerin analist dağılımlarının ağırlıklı ortalaması (`config.json` → `icerik`: endeks üyeleri, sektör, sabit liste ya da fonun içerik dosyası); diğerlerinde TradingView teknik gösterge özeti (Güçlü sat … Güçlü al), sağda 14 günlük RSI (70 üstü aşırı alım, 30 altı aşırı satım). Veri `data/gorus.json`, her veri çekiminde TradingView tarayıcısından güncellenir; ayrıca Kıyas ekranındaki *↻ Görüşleri yenile* bağlantısı (ve 30 dakikadan eski veriyle Kıyas açılınca kendiliğinden) aynı veriyi telefondan anlık çeker ve telefonda saklar; `config.json`daki `tarama` alanı pazarı belirtir. Yatırım tavsiyesi değildir.

## Dağılım ölçeri

Senaryo sekmesinin başında: ABD borsası (QQQM, SMH, DRAM, IGV, NASA, CIBR), altın ve TL fonları için 0–100 puan (50 nötr). Faktörler: ETF trend ve ivmesi (50/200 günlük ortalama, 3 ay), içerik bazlı analist görüşü, S&P 500 trendi, ABD 10 ve 2 yıllık tahvil faizi ile Fed faizi, VIX, WTI petrol, dolar endeksi, ABD reel faizi, TL reel getirisi, kura karşı TL getirisi, TR faiz yönü. Kodu `js/olcer.js` (sunucu ve uygulama ortak). Puanlar her gün `data/olcer.json` geçmişine yazılır. Kural tabanlı bir özettir, tavsiye değildir.

**Geçmiş sınaması ve barem** (`js/olcer-test.js`): 2015'ten bugüne her hafta ölçer, `gostergeler` serileriyle (VIX, DXY, petrol, ABD 2/10 yıllık faiz, Fed, ABD enflasyonu, TCMB) yeniden hesaplanır ve sonraki 3/6 ayın TL bazlı getirisi ölçülür (ABD: kullanıcının ETF'leri, altın: ons × kur, TL: net mevduat; rakip ABD/altın için TL mevduatı, TL için dolar). Geçmişte analist verisi olmadığından sınama ve barem analist hariç puanla (`taban`) yapılır. Etiketler sabit eşiklerle değil, her ölçerin kendi geçmiş dağılımındaki yerine göredir (alt/üst %20 …). Kullanıcının hedefi (varsayılan %50, ABD + altın) iki ölçerin geçmişteki yerine göre bölünür; bugünkü pay alt %20'de hedefin dörtte biri, üst %20'de tamamıdır.

**Faiz senaryoları**: TCMB ve Fed faizinin 12 ayda girilen seviyeye doğrusal gittiği üç senaryoda TL fonu/mevduat (stopaj sonrası) ile dolarda beklemenin TL getirisi, reel getiri, kullanıcının TL fonlarına etkisi ve dönem sonundaki TL ölçeri.

## Otomatik yedek

Ayarlar → *Otomatik yedek*: veri telefonda kullanıcının parolasıyla şifrelenir (AES-GCM-256, PBKDF2-SHA256 310.000 tur) ve GitHub hesabındaki gizli bir Gist'e (`portfoyum-yedek.json`) yazılır. Her değişiklikten birkaç saniye sonra yeniden yedeklenir; eski sürümler Gist geçmişinde kalır. Yeni cihazda *GitHub yedeğinden geri yükle* ile anahtar + parola girilerek geri alınır. Parola cihazdan çıkmaz; unutulursa yedek açılamaz.

Birden fazla cihaz (ör. telefon ve iPad) aynı yedeği kullanır: uygulama açılınca ve uygulamaya dönülünce diğer cihazın yazdığı daha yeni yedek alınır; bir cihaz, son eşitlemesinden sonra yazılmış bir yedeğin üzerine yazmaz. İki cihazda da eşitlenmemiş değişiklik varsa hangisinin kalacağı sorulur. Günlük kayıtlar birleştirilir.

## Otomatik takip

Ayarlar → *Otomatik takip* için depoya yazma izni olan bir GitHub anahtarı (fine-grained token, yalnızca bu depo, *Contents: Read and write*) girilir. Uygulamada verisi olmayan yeni bir kod eklenince uygulama kodu `data/config.json`'daki `fonlar` ya da `hisseler` listesine yazar; bu push veri iş akışını tetikler ve fiyat geçmişi birkaç dakika içinde gelir. Uygulama bu sürede yeni seriyi kendisi kontrol eder.

## Enflasyon

TÜFE aylık endeksi (TradingView `ECONOMICS:TRCPI`) günlük seriye çevrilir (her ay o ayın 15'ine yerleşir, aralar bileşik doldurulur). Son açıklanan aydan sonrası son 3 ayın ortalama artışıyla tahmin edilir. Özet'te enflasyona göre gerçek getiri, Kıyas'ta "Enflasyon (TÜFE)" satırı, Senaryo'da bugünün parasıyla değer gösterilir.

## Gizlilik

Depo herkese açık olduğundan **adet, maliyet ve diğer varlık değerleri depoya yazılmaz**; yalnızca telefonun tarayıcı deposunda (localStorage) tutulur. Depoda yalnızca herkese açık fiyatlar ve takip edilen fon kodları bulunur. Ayarlar → *Yedeği indir* ile düzenli yedek al.

## Kurulum (bir kez)

1. Bu klasör ve iş akışı `master` dalında olmalı (zamanlanmış iş akışları yalnızca varsayılan dalda çalışır).
2. GitHub → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. **Actions → Portföy verisi ve yayın → Run workflow** ile ilk veriyi çek (ilk çalıştırma 10 yıllık geçmişi indirir, birkaç dakika sürer).
4. Telefonda `https://alcnergen.github.io/Try1/` adresini aç → iPhone: Paylaş → *Ana Ekrana Ekle* / Android: menü → *Ana ekrana ekle*.
5. Ana ekrandaki uygulamayı aç → Ayarlar (⚙︎) → **Bağlantıyı yapıştır** ile sana verilen aktarım bağlantısını yapıştır ya da portföyü elle gir.

> iPhone'da ana ekrandaki uygulama Safari'den ayrı bir depolama alanı kullanabilir; bu yüzden aktarımı ana ekrandaki uygulamanın içinden yapmak en sağlamı.

## Geliştirme

```bash
node --test portfoy/test/*.test.js     # hesaplama ve ayrıştırma testleri
node portfoy/scripts/veri-cek.mjs       # veriyi yerelde çek
npx http-server portfoy -p 8088         # http://localhost:8088
```

Bağımlılık yoktur; grafikler kendi SVG bileşeniyle çizilir.

## Yorumlar sekmesi

Takip ettiğin yorumcunun günlük al/sat önerileri ve seviyeleri. Gönderi metnini yapıştırır ya da ekran görüntülerini seçersin; seviyeler (yön, giriş, destek, direnç, hedef, stop) kendi Anthropic API anahtarınla doğrudan telefondan çıkarılır, kaydetmeden önce kontrol edersin. Anahtarsız elle de girilebilir. Her açılışta güncel fiyat (TradingView tarayıcısı) çekilir; görülen en yüksek/en düşük fiyat saklanarak hedef ve stopun değip değmediği izlenir. Yorumlar ve öneriler yalnızca telefonda ve şifreli yedekte durur; API anahtarı yalnızca telefonda (`portfoy.ai`) durur, yedeğe girmez. Kodu `js/yorum.js`.

## Planım (Senaryo → Dağılım)

Toplam paranı ABD ETF'leri, altın ve TL fonları arasında nasıl böleceğini yazarsın. Kart her ETF'e düşen TL'yi, parça başına tutarı ve son kapanışla yaklaşık adedi; altın için bugünkü ve belirlediğin ons seviyesindeki gram miktarını; dolara bağlı payı ve kötü/baz/iyi senaryoda 10 yıl (süre ve getiriler değiştirilebilir) sonraki değeri gösterir. Tutarlar yalnızca telefonda ve şifreli yedekte saklanır, depoya yazılmaz.

## Net ₺ çek (fon ekranı)

Bir TL fonunun ekranındaki **Net ₺ çek** düğmesi, eline geçmesini istediğin net tutar için kaç adet satman gerektiğini hesaplar. Satış en eski alıştan başlar (FIFO), stopaj yalnızca kâra kesilir; brüt satış, stopaj, kalan adet ve hangi alışlardan satıldığı gösterilir.

## Agent

Alt menüdeki **Agent** sekmesi:

- **Plan kontrolü:** Planım'daki hedeflerle elindekileri (ABD ETF'leri, altın, TL fonları ve her ETF) karşılaştırır, parçalı alımda kaçıncı parçada olduğunu ve altın tetiğine uzaklığı gösterir. Telefonda hesaplanır, ücretsizdir. "Agent yorumu al" Claude'a web aramasıyla bu haftanın önemli olaylarını da ekleterek kısa bir kontrol listesi hazırlatır.
- **Bilanço özeti:** ANT ya da plandaki ETF'ler için son bilançoyu (ETF'lerde en büyük şirketlerinkini) internetten bulup özetler; kaynak bağlantılarıyla birlikte.

Yorum sekmesindeki Anthropic API anahtarını kullanır; istek doğrudan telefondan gider. Raporlar yalnızca telefonda (`portfoy.agent`) saklanır, yedeğe ve repoya girmez.
