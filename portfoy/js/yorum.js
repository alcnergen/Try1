// Yorumlar sekmesi: takip edilen yorumcunun günlük al/sat ve seviye önerileri.
// Yorumlar ve öneriler yalnızca telefonda (localStorage + şifreli yedek) tutulur; herkese açık repoya yazılmaz.
// Metin/ekran görüntüsünden seviyeleri çıkarma isteğe bağlıdır ve kullanıcının kendi Anthropic API anahtarıyla
// doğrudan telefondan yapılır. Anahtar ayrı bir anahtarda (portfoy.ai) durur, yedeğe girmez.

const AI_KEY = 'portfoy.ai';
export const MODEL = 'claude-opus-5-5';
// SDK tarayıcıda CDN'den yüklenir (proje paketleyicisiz); biri açılmazsa sıradaki denenir
const SDK_URLS = [
  'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@0.65.0/+esm',
  'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@0.60.0/+esm',
  'https://esm.sh/@anthropic-ai/sdk@0.60.0',
];

export const YONLER = [['al', 'Al'], ['sat', 'Sat'], ['bekle', 'Bekle'], ['izle', 'İzle']];
export const yonAd = (y) => YONLER.find(([k]) => k === y)?.[1] || 'İzle';

export function getKey() { try { return localStorage.getItem(AI_KEY) || ''; } catch { return ''; } }
export function setKey(k) { try { k ? localStorage.setItem(AI_KEY, k.trim()) : localStorage.removeItem(AI_KEY); } catch { /* özel mod */ } }

// ---------- Sayı ve liste ayrıştırma (Türkçe yazım: 1.120,50 / 11,2 / 11.20) ----------
export function parseLevel(s) {
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  let t = String(s ?? '').trim().replace(/[^\d.,-]/g, '');
  if (!t) return null;
  if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (t.includes(',')) t = t.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ''); // 1.120 → binlik ayırıcı
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}
// Liste: boşluk, noktalı virgül ya da "/" ile ayrılır ("12,5; 13" ya da "12,5 13")
export const parseLevels = (s) => String(s ?? '').split(/[;/\s]+/).map((x) => parseLevel(x.replace(/^[,.]+|[,.]+$/g, ''))).filter((v) => v != null);

// ---------- Fiyat ----------
// TradingView sembolünün borsasına göre tarayıcı pazarı
const PAZAR = { SP: 'america', BIST: 'turkey', NASDAQ: 'america', NYSE: 'america', AMEX: 'america', CBOE: 'america', FX_IDC: 'forex', FX: 'forex', OANDA: 'forex', TVC: 'cfd', COMEX: 'cfd', NYMEX: 'cfd', CAPITALCOM: 'cfd', BITSTAMP: 'crypto', BINANCE: 'crypto', COINBASE: 'crypto', CRYPTOCOM: 'crypto', POLONIEX: 'crypto', BYBIT: 'crypto', OKX: 'crypto', XETR: 'germany' };
// Yorumda sembolü verilmemiş varlıklar ada göre bulunur (SpaceX halka arz oldu: NASDAQ:SPCX)
const AD_SEMBOL = [[/space\s*x/i, 'NASDAQ:SPCX']];
export const adSembol = (ad) => AD_SEMBOL.find(([re]) => re.test(String(ad || '')))?.[1] || null;
export const pazarOf = (sym) => PAZAR[String(sym || '').split(':')[0]] || null;

/** semboller → { 'BIST:THYAO': { fiyat, yuksek, dusuk, degisim } } (bulunamayanlar atlanır) */
async function tara(m, list) {
  const out = {};
  try {
    const res = await fetch(`https://scanner.tradingview.com/${m}/scan`, {
      method: 'POST', headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ symbols: { tickers: list, query: { types: [] } }, columns: ['close', 'high', 'low', 'change'] }),
    });
    if (!res.ok) return out;
    for (const r of (await res.json())?.data || []) {
      const [c, hi, lo, ch] = r.d || [];
      if (typeof c === 'number') out[r.s] = { fiyat: c, yuksek: hi ?? c, dusuk: lo ?? c, degisim: typeof ch === 'number' ? ch / 100 : null };
    }
  } catch { /* bağlantı yok: fiyatsız gösterilir */ }
  return out;
}
// ABD fonları grafikte AMEX:IGV görünse de tarayıcıda başka borsada (ör. CBOE:IGV) kayıtlı olabilir
const ABD = ['CBOE', 'AMEX', 'NASDAQ', 'NYSE'];
export async function fetchPrices(symbols) {
  const by = {};
  for (const s of new Set(symbols.filter(Boolean))) { const m = pazarOf(s); if (m) (by[m] ||= []).push(s); }
  const out = Object.assign({}, ...(await Promise.all(Object.entries(by).map(([m, list]) => tara(m, list)))));
  const eksik = (by.america || []).filter((s) => !out[s]);
  if (eksik.length) {
    const esle = {};
    for (const s of eksik) { const [b, t] = s.split(':'); for (const x of ABD) if (x !== b) esle[`${x}:${t}`] = s; }
    const r = await tara('america', Object.keys(esle));
    for (const [alt, p] of Object.entries(r)) if (!out[esle[alt]]) out[esle[alt]] = p;
  }
  return out;
}

// Her açılışta görülen en yüksek/en düşük fiyat saklanır; böylece hedef/stop "değdi mi" izlenebilir
export function trackSeen(oneri, p) {
  if (!p) return false;
  const g = oneri.gorulen || {};
  const max = Math.max(g.max ?? -Infinity, p.yuksek ?? p.fiyat, p.fiyat);
  const min = Math.min(g.min ?? Infinity, p.dusuk ?? p.fiyat, p.fiyat);
  if (g.max === max && g.min === min && g.son === p.fiyat) return false;
  oneri.gorulen = { max, min, son: p.fiyat };
  return true;
}

/** Önerinin durumu: hedef / stop değdi mi, en yakın hedef ve stopa uzaklık */
export function durum(o, fiyat) {
  const g = o.gorulen || {};
  const short = o.yon === 'sat';
  const hedef = (o.hedef || []).slice().sort((a, b) => (short ? b - a : a - b));
  const hit = (lvl, up) => lvl != null && (up ? (g.max ?? -Infinity) >= lvl : (g.min ?? Infinity) <= lvl);
  const hedefDegdi = hedef.filter((x) => hit(x, !short)).length;
  const stopDegdi = o.stop != null && hit(o.stop, short);
  // sıradaki (henüz görülmemiş) hedef; hepsi görüldüyse sonuncusu
  const h1 = hedef.find((x) => !hit(x, !short)) ?? hedef[hedef.length - 1] ?? null;
  const uz = (lvl) => (lvl != null && fiyat > 0 ? lvl / fiyat - 1 : null);
  let etiket = 'acik';
  if (o.yon === 'al' || o.yon === 'sat') {
    if (stopDegdi && !hedefDegdi) etiket = 'stop';
    else if (hedefDegdi === hedef.length && hedef.length) etiket = 'tamam';
    else if (hedefDegdi) etiket = 'kismi';
  }
  return { etiket, hedefDegdi, hedefSayi: hedef.length, stopDegdi, h1, hedefUz: uz(h1), stopUz: uz(o.stop) };
}
export const DURUM_AD = { acik: 'Açık', kismi: 'İlk hedef görüldü', tamam: 'Hedefe ulaştı', stop: 'Stop çalıştı' };

// ---------- Görüntü hazırlama ----------
// Uzun kenar en çok 1568 px, JPEG — istek küçük kalır
export async function prepImage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.85);
  return { media_type: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), onizleme: c.width > 240 ? c.toDataURL('image/jpeg', 0.5) : url };
}

// ---------- Seviyeleri çıkarma ----------
const NUM_OR_NULL = { anyOf: [{ type: 'number' }, { type: 'null' }] };
const NUMS = { type: 'array', items: { type: 'number' } };
export const SCHEMA = {
  type: 'object',
  properties: {
    tarih: { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }] },
    ozet: { type: 'string' },
    oneriler: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          varlik: { type: 'string' },
          sembol: { anyOf: [{ type: 'string' }, { type: 'null' }] },
          yon: { type: 'string', enum: YONLER.map(([k]) => k) },
          giris: NUM_OR_NULL,
          destek: NUMS,
          direnc: NUMS,
          hedef: NUMS,
          stop: NUM_OR_NULL,
          vade: { anyOf: [{ type: 'string' }, { type: 'null' }] },
          not: { type: 'string' },
        },
        required: ['varlik', 'sembol', 'yon', 'giris', 'destek', 'direnc', 'hedef', 'stop', 'vade', 'not'],
        additionalProperties: false,
      },
    },
  },
  required: ['tarih', 'ozet', 'oneriler'],
  additionalProperties: false,
};

export const SYSTEM = `Bir yatırımcının takip ettiği piyasa yorumcusunun günlük yorumundan (yapıştırılan metin ve/veya ekran görüntüleri) somut alım-satım önerilerini ve fiyat seviyelerini çıkarıyorsun. Kullanıcı bunları kendi uygulamasında, yorumcunun görüşü olarak izleyecek.

Kurallar:
- Yalnızca yorumda açıkça söylenen ya da yazan bilgileri al. Seviye, yön veya hedef uydurma; yorumda olmayan alanı boş liste ya da null bırak.
- Her varlık (hisse, endeks, altın, döviz, kripto, ETF) için bir öneri yaz. Yorumcu yalnızca seviye verdiyse ve yön belirtmediyse yon "izle"; "beklemede kal / pozisyon açma" diyorsa "bekle".
- Sayılar Türkçe yazılmış olabilir: "11,20" = 11.2; "1.120" = 1120 (binlik ayırıcı). JSON'a ondalık noktalı sayı yaz. Konuşmadan aktarılmış metinde ölçek belirsizse (ör. "on bir yirmi") varlığın güncel fiyat düzeyine en uygun okumayı seç ve bunu not alanına yaz.
- sembol: varlığın TradingView sembolü. BIST hisseleri "BIST:THYAO", BIST 100 "BIST:XU100", ons altın "TVC:GOLD", gümüş "TVC:SILVER", dolar/TL "FX_IDC:USDTRY", euro/TL "FX_IDC:EURTRY", Brent "TVC:UKOIL", ABD hisseleri "NASDAQ:AAPL" ya da "NYSE:...", bitcoin "BITSTAMP:BTCUSD". Gram altın gibi TradingView'de doğrudan karşılığı olmayan ya da emin olmadığın durumda null.
- Seviyeler sembolün fiyatıyla aynı birimde olmalı. Yorumcu gram altın için TL seviye verdiyse sembolü null yap.
- giris: önerilen alış/satış seviyesi ya da aralığın ortası; destek ve direnç küçükten büyüğe; hedef ilk hedeften sonrakine; stop tek değer.
- vade: söylendiyse ("kısa vade", "orta vade", "günlük" gibi), yoksa null.
- not: varsa koşul ya da gerekçe, en fazla bir cümle, Türkçe.
- ozet: yorumun genel piyasa görüşü, en fazla iki cümle, Türkçe.
- tarih: yorumun tarihi görünüyorsa YYYY-AA-GG, yoksa null.`;

let sdk = null;
async function loadSdk() {
  if (sdk) return sdk;
  let last;
  for (const u of SDK_URLS) {
    try { sdk = (await import(u)).default; return sdk; } catch (e) { last = e; }
  }
  throw new Error(`Anthropic kütüphanesi yüklenemedi (${last?.message || 'bağlantı'}). İnternet bağlantısını kontrol et.`);
}

/** metin + görüntüler → { tarih, ozet, oneriler } */
export async function extract({ metin, gorseller = [], bugun }) {
  const key = getKey();
  if (!key) throw new Error('Önce Anthropic API anahtarını gir.');
  const Anthropic = await loadSdk();
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const content = [
    ...gorseller.map((g) => ({ type: 'image', source: { type: 'base64', media_type: g.media_type, data: g.data } })),
    { type: 'text', text: `Bugün: ${bugun}.\n\n${metin?.trim() ? `Yorum metni:\n${metin.trim()}` : 'Yorum yukarıdaki ekran görüntülerinde.'}` },
  ];
  let res;
  try {
    res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('API anahtarı geçersiz. Anahtarı kontrol edip yeniden gir.');
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error('Bu anahtarın modele erişim izni yok.');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Çok sık istek ya da kredi limiti doldu; biraz sonra yeniden dene.');
    if (e instanceof Anthropic.BadRequestError) throw new Error(`İstek reddedildi: ${e.message}`);
    if (e instanceof Anthropic.APIError) throw new Error(`Anthropic hatası (${e.status ?? 'bağlantı'}): ${e.message}`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new Error('Model bu içeriği işlemeyi reddetti.');
  if (res.stop_reason === 'max_tokens') throw new Error('Yanıt yarıda kesildi; daha kısa bir metinle dene.');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('Yanıt okunamadı; yeniden dene.'); }
  return normalize(j);
}

// Modelden ya da formdan gelen öneriyi tek biçime getirir
export function normalize(j) {
  const nums = (a) => (Array.isArray(a) ? a.map(parseLevel).filter((v) => v != null) : parseLevels(a));
  const one = (o) => ({
    varlik: String(o.varlik || '').trim(),
    sembol: o.sembol ? String(o.sembol).trim().toUpperCase() : adSembol(o.varlik),
    yon: YONLER.some(([k]) => k === o.yon) ? o.yon : 'izle',
    giris: parseLevel(o.giris),
    destek: nums(o.destek).sort((a, b) => a - b),
    direnc: nums(o.direnc).sort((a, b) => a - b),
    hedef: nums(o.hedef),
    stop: parseLevel(o.stop),
    vade: o.vade ? String(o.vade) : null,
    not: String(o.not || '').trim(),
  });
  return {
    tarih: /^\d{4}-\d{2}-\d{2}$/.test(j?.tarih || '') ? j.tarih : null,
    ozet: String(j?.ozet || '').trim(),
    oneriler: (j?.oneriler || []).map(one).filter((o) => o.varlik),
  };
}
