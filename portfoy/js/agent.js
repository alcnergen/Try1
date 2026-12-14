// Agent sekmesi: Claude'a internette araştırma yaptırıp kısa Türkçe raporlar (bilanço özeti, plan yorumu) alır.
// İstek kullanıcının kendi Anthropic API anahtarıyla doğrudan telefondan gider; raporlar yalnızca bu telefonda
// (localStorage) saklanır, yedeğe ve herkese açık repoya girmez.
import { getKey, loadSdk, MODEL } from './yorum.js';

const STORE = 'portfoy.agent';
const MAX_RAPOR = 20;

export function raporlar() {
  try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch { return []; }
}
function kaydet(list) {
  try { localStorage.setItem(STORE, JSON.stringify(list.slice(0, MAX_RAPOR))); } catch { /* özel mod */ }
}
export function raporSil(id) { kaydet(raporlar().filter((r) => r.id !== id)); }

const ORTAK = `Bireysel bir Türk yatırımcıya yardım eden bir finans araştırma asistanısın. Bugünün tarihi kullanıcı mesajında yazar.
- Rakamları web aramasıyla güncel ve güvenilir kaynaklardan bul (şirketin yatırımcı ilişkileri sayfası, SEC dosyaları, fon sağlayıcının sitesi, büyük haber ajansları). Tarihi belirt.
- Bulamadığın ya da emin olmadığın rakamı uydurma; "bulunamadı" yaz.
- Türkçe, sade ve kısa yaz; teknik terimi ilk geçtiğinde parantez içinde açıkla. Sayıları Türkçe biçimde yaz (1.234,5).
- Yatırım tavsiyesi verme: "al", "sat" deme, fiyat hedefi uydurma. Kullanıcının kendi koyduğu kuralları hatırlatabilirsin.
- Yalnızca aşağıdaki biçimi kullan: başlıklar "## " ile, maddeler "- " ile başlar, vurgu **kalın**. Tablo, kod bloğu, bağlantı yazma (kaynaklar ayrıca gösterilir).`;

const BILANCO_HISSE = `${ORTAK}

Görev: verilen şirketin en son açıklanan çeyrek bilançosunu özetle. Biçim:
## Son bilanço
- Dönem ve açıklanma tarihi
- Gelir ve bir yıl önceye göre büyüme
- Kâr / zarar (hisse başı kâr varsa onu da)
- Analist beklentisine göre (üstünde / altında / bulunamadı)
## Öne çıkanlar
3-5 madde
## Şirketin beklentisi
Şirketin sonraki dönem için verdiği yönlendirme (guidance); yoksa "verilmedi"
## Riskler
2-3 madde
## Sıradaki bilanço
Beklenen tarih (tahminse "tahmini" yaz)
## Kısaca
En fazla 2 cümle.
Şirket yeni halka arz olduysa ve henüz çeyrek bilançosu yoksa bunu söyle; halka arz izahnamesindeki (S-1) son rakamları ve ilk bilanço tarihini ver.`;

const BILANCO_ETF = `${ORTAK}

Görev: verilen ETF'in en büyük şirketlerinin son bilançolarını özetle ve ETF'e ne anlama geldiğini nötr biçimde anlat. Biçim:
## ETF'in ana şirketleri
En büyük 5 şirket ve yaklaşık ağırlıkları (fon sağlayıcının sitesinden, tarihiyle)
## Son bilançolar
Her şirket için bir madde: dönem, gelir büyümesi, beklentiye göre, bir cümle not
## Sıradaki bilanço tarihleri
Önümüzdeki 6 hafta içinde açıklama yapacak olanlar (tarih ve şirket)
## ETF'e etkisi
2-3 madde, nötr
## Kısaca
En fazla 2 cümle.`;

const PLAN = `${ORTAK}

Görev: kullanıcının kendi yatırım planını ve bugünkü durumunu (JSON olarak verilir) gözden geçir. Plan tutarları ve kurallar kullanıcınındır; sen kontrol listesi hazırlarsın. Biçim:
## Durum
Plana göre nerede olduğu: ETF, altın ve TL tarafı için hedef ve gerçekleşen, en büyük sapma
## Bekleyen adımlar
Kullanıcının kendi kurallarına göre sıradaki adımlar (parçalı alımın kalan parçaları, altın tetik seviyesi ve ona uzaklık, onay koşulları). Koşul gerçekleşmediyse "koşul henüz oluşmadı" de.
## Bu hafta dikkat
Web aramasıyla: kullanıcının plandaki varlıklarını etkileyebilecek bu haftaki olaylar (Fed / TCMB kararı, enflasyon verisi, plandaki ETF'lerin büyük şirketlerinin bilançoları). Tarihleriyle, en fazla 5 madde.
## Kısaca
En fazla 2 cümle.`;

const TIP = { hisse: BILANCO_HISSE, etf: BILANCO_ETF, plan: PLAN };

function hata(e, Anthropic) {
  if (e instanceof Anthropic.AuthenticationError) return new Error('API anahtarı geçersiz. Yorum sekmesinden anahtarı kontrol et.');
  if (e instanceof Anthropic.PermissionDeniedError) return new Error('Bu anahtarın modele ya da web aramasına erişim izni yok.');
  if (e instanceof Anthropic.RateLimitError) return new Error('Çok sık istek ya da kredi limiti doldu; biraz sonra yeniden dene.');
  if (e instanceof Anthropic.BadRequestError) return new Error(`İstek reddedildi: ${e.message}`);
  if (e instanceof Anthropic.APIError) return new Error(`Anthropic hatası (${e.status ?? 'bağlantı'}): ${e.message}`);
  return e;
}

/**
 * Bir rapor üretir ve kaydeder.
 * @param {{tip: 'hisse'|'etf'|'plan', baslik: string, istek: string, bugun: string}} o
 */
export async function calistir({ tip, baslik, istek, bugun }) {
  const key = getKey();
  if (!key) throw new Error('Önce Anthropic API anahtarını gir (Yorum sekmesi → Anahtarı gir).');
  const Anthropic = await loadSdk();
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const messages = [{ role: 'user', content: `Bugün: ${bugun}.\n\n${istek}` }];
  let res;
  // Web araması uzun sürerse API turu "pause_turn" ile böler; aynı konuşmayla devam ettirilir
  for (let tur = 0; tur < 4; tur++) {
    try {
      res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        system: TIP[tip],
        tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 8 }],
        messages,
      });
    } catch (e) { throw hata(e, Anthropic); }
    if (res.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: res.content });
  }
  if (res.stop_reason === 'refusal') throw new Error('Model bu isteği yanıtlamadı.');
  // Metin bloklarını ve atıflardaki kaynakları topla
  const parcalar = [], kaynak = new Map();
  for (const b of res.content) {
    if (b.type !== 'text') continue;
    parcalar.push(b.text);
    for (const c of b.citations || []) if (c.url && !kaynak.has(c.url)) kaynak.set(c.url, c.title || c.url);
  }
  const metin = parcalar.join('').trim();
  if (!metin) throw new Error('Yanıt boş geldi; yeniden dene.');
  const rapor = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    tip, baslik, tarih: new Date().toISOString(),
    metin, kaynaklar: [...kaynak].slice(0, 12).map(([url, ad]) => ({ url, ad })),
    yarim: res.stop_reason === 'max_tokens',
  };
  kaydet([rapor, ...raporlar()]);
  return rapor;
}

// Sınırlı markdown → güvenli HTML (önce kaçış, sonra ##, -, **)
export function bicimle(metin) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const satir = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out = [];
  let liste = false;
  for (const ham of metin.split('\n')) {
    const s = ham.trim();
    const madde = /^[-*•]\s+/.test(s);
    if (liste && !madde) { out.push('</ul>'); liste = false; }
    if (!s) continue;
    if (/^#{1,4}\s/.test(s)) out.push(`<h3>${satir(s.replace(/^#+\s*/, ''))}</h3>`);
    else if (madde) { if (!liste) { out.push('<ul>'); liste = true; } out.push(`<li>${satir(s.replace(/^[-*•]\s+/, ''))}</li>`); }
    else out.push(`<p>${satir(s)}</p>`);
  }
  if (liste) out.push('</ul>');
  return out.join('');
}
