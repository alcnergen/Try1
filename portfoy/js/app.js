import * as store from './store.js';
import * as backup from './backup.js';
import * as track from './track.js';
import { loadMarket, loadOne, series, benchSeries, BENCHES, liveViews, withHoldings } from './data.js';
import {
  todayISO, addDays, daysBetween, valueAt, valueAtOrFirst, sortTx, fundState, portfolioHistory, positionAt,
  netCek, replicate, replicateFrom, periodReturn, periodStart, annualize, dailyRate, projectScenario, monthsToTarget, combine, cpiDaily, findCashDuplicates, removeCashDuplicates, nextBusinessDay, applyValuationPatch,
} from './calc.js';
import { lineChart, legend } from './chart.js';
import * as yorum from './yorum.js';
import { simge } from './simge.js';
import * as vix from './vix.js';
import { allocation, skorEtiket, baremEtiket, yuzdelik, faizSenaryo } from './olcer.js';

export const APP_VERSION = '2026.12.16.3';

// ---------- Durum ----------
let S = store.load();
let M = { raw: {}, names: {}, index: null, errors: [] };
let C = null; // hesaplanmış değerler
let tab = location.hash.match(/^#(ozet|fonlar|kiyas|senaryo|yorum|diger)$/)?.[1] || 'ozet';
const ui = { ozetRange: 'ALL', fundRange: '1Y', cmpRange: '1Y', cmpCcy: null, histAll: false, otherDate: null, otherCcy: 'TRY', senTab: 'dagilim', faizSen: 1 };
const persist = () => { store.save(S); backup.schedule(() => S, (r) => { updateStatus(); if (r?.conflict) syncFromBackup(); }); };

// ---------- Biçimlendirme ----------
const nf = (d) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const NF = [0, 1, 2, 3, 4, 6].reduce((o, d) => ((o[d] = nf(d)), o), {});
// Milyon ve üstü tutarlarda kuruş gösterilmez (okunur, dar sütunlara sığar); ondalık açıkça istenirse o geçerli
const money = (v, ccy = 'TRY', d) => (v == null || !Number.isFinite(v) ? '—' : (ccy === 'USD' ? '$' : '₺') + NF[d ?? (Math.abs(v) >= 1e6 ? 0 : 2)].format(v));
const num = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : NF[d].format(v));
const pct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}%${NF[d].format(Math.abs(v) * 100)}`);
const signMoney = (v, ccy, d) => (v == null ? '—' : `${v > 0 ? '+\u2060' : v < 0 ? '−\u2060' : ''}${money(Math.abs(v), ccy, d)}`);
const sgn = (v, d = 1) => `${v > 0.05 ? '+' : v < -0.05 ? '−' : ''}${num(Math.abs(v), d)}`;
const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const arrow = (v) => (v > 0 ? '▲' : v < 0 ? '▼' : '•');
// Eksen etiketleri: adım küçükse daha çok ondalık (aynı etiketin tekrarlanmaması için)
const compact = (v, step) => {
  const a = Math.abs(v);
  const dec = (unit) => (step ? Math.min(4, Math.max(1, Math.ceil(-Math.log10(step / unit) - 1e-9))) : 1);
  if (a >= 1e9) return NF[dec(1e9)].format(v / 1e9) + ' Mr';
  if (a >= 1e6) return NF[dec(1e6)].format(v / 1e6) + ' Mn';
  if (a >= 1e4) return NF[0].format(v / 1e3) + ' B';
  if (a >= 100) return NF[0].format(v);
  return NF[2].format(v);
};
const dTR = (iso) => (iso ? iso.split('-').reverse().join('.') : '—');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function parseNum(s) {
  if (typeof s === 'number') return s;
  s = String(s || '').trim().replace(/\s|₺|\$|%/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  return Number(s);
}
const COLORS = { PORT: 'var(--s1)', USD: 'var(--s2)', XU100: 'var(--s3)', ALTIN: 'var(--s4)', NDX: 'var(--s5)', DAX: 'var(--s6)', SPX: 'var(--s7)', EUR: 'var(--s8)', N225: 'var(--s9)', MSCIW: 'var(--s10)', MEVDUAT: 'var(--s11)', TUFE: 'var(--s12)', BTC: 'var(--s13)', XRP: 'var(--s14)', GUMUS: 'var(--s15)', SMH: 'var(--s16)', NVDA: 'var(--s17)', IGV: 'var(--s18)', DRAM: 'var(--s19)', NASA: 'var(--s20)', QQQM: 'var(--s21)', CIBR: 'var(--s22)', IBB: 'var(--s23)', ANT: 'var(--s24)', COST: 'var(--muted)' };
const FUND_COLORS = ['var(--s1)', 'var(--s7)', 'var(--s3)', 'var(--s5)', 'var(--s6)', 'var(--s8)'];
const benchName = (id) => {
  if (id !== 'MEVDUAT') return BENCHES.find((b) => b.id === id)?.ad || id;
  const d = C?.benches?.depositInfo;
  return d?.auto ? `Mevduat (TCMB faizi, net %${num(d.net * 100, 1)})` : `Mevduat (%${num((d?.net ?? S.settings.deposit) * 100, 0)} yıllık)`;
};
const fundSimge = (f) => simge(f.code, COLORS[f.code] || FUND_COLORS[Math.max(0, S.funds.findIndex((x) => x.code === f.code)) % FUND_COLORS.length], { ad: fundName(f.code), tur: assetKind(f.code) });
const fundName = (code) => S.funds.find((f) => f.code === code)?.name || M.names[code] || code;
// TEFAS adları tamamen büyük harf gelir; ekranda okunur hale getirilir (kısaltmalar korunur)
const KISALTMA = new Set(['TL', 'USD', 'EUR', 'ABD', 'BES', 'ETF', 'HSBC', 'QNB', 'ING', 'TEB', 'ICBC', 'BIST', 'KVBA', 'PPF', 'A.Ş.', 'AŞ', 'S&P', 'OKS', 'ATP', 'IPO']);
const okunurAd = (s) => (!s || /\p{Ll}/u.test(s)) ? s : s.split(' ').map((w) => {
  const yalin = w.replace(/^[(\-]+|[),.\-]+$/g, '');
  if (KISALTMA.has(yalin) || /\d/.test(yalin)) return w;
  return w.toLocaleLowerCase('tr').replace(/^([(\-]*)(\p{L})/u, (m, a, b) => a + b.toLocaleUpperCase('tr'));
}).join(' ');
const fundAd = (code) => okunurAd(fundName(code));
// "SMH (yarı iletken ETF)" → kalın kısa ad + altında açıklama
const adParca = (n) => { const m = /^(.*?) \((.+)\)$/.exec(n); return m ? `${esc(m[1])}<small class="k-alt">${esc(m[2])}</small>` : esc(n); };

// ---------- Hesaplama ----------
// Varlığın para birimi ve türü (veri dosyasından; yoksa kullanıcının girdiği)
const assetCcy = (code) => M.meta?.[code]?.pb || S.funds.find((f) => f.code === code)?.pb || 'TRY';
const assetKind = (code) => M.meta?.[code]?.tur || 'fon';
// Borsada işlem görenler (hisse, ETF): 2 ondalık, varsayılan stopaj %0
const isListed = (code) => ['hisse', 'etf'].includes(assetKind(code));
const KIND_LABEL = { hisse: 'Hisse', etf: 'ETF', fon: 'Fon' };
const CCY_SIGN = { TRY: '₺', USD: '$', EUR: '€', JPY: '¥', GBP: '£' };
const fmtPrice = (v, code) => {
  const ccy = assetCcy(code);
  const d = isListed(code) ? 2 : ccy === 'TRY' ? 6 : 4;
  return v == null ? '—' : (ccy === 'TRY' ? '' : CCY_SIGN[ccy] || ccy + ' ') + num(v, d);
};
const defaultTax = (code) => (isListed(code) ? 0 : S.settings.tax);

// Hesaplamalar TL ile yapılır: yabancı para birimli hisselerin fiyatı ve işlemleri o günün kuruyla TL'ye çevrilir
function toTRY(f, fx) {
  const ccy = assetCcy(f.code);
  const native = series(M, S.manual, f.code);
  const base = { ...f, tax: f.tax ?? defaultTax(f.code), ccy, native };
  const rate = fx[ccy];
  if (ccy === 'TRY' || !rate?.length) return { ...base, pts: native };
  const at = (d) => valueAtOrFirst(rate, d);
  return {
    ...base,
    pts: combine(native, rate, (p, k) => p * k),
    txs: (f.txs || []).map((t) => ({ ...t, price: t.price * at(t.date), fee: (Number(t.fee) || 0) * at(t.date) })),
  };
}

// Fiyatı henüz açıklanmamış işlemler (ör. 16:00 sonrası talimat): fiyat gelince gerçek fiyatla güncellenir
function resolvePendingPrices() {
  const done = [];
  for (const f of S.funds) for (const t of f.txs || []) {
    if (!t.autoPrice) continue;
    const exact = series(M, S.manual, f.code).find((p) => p[0] === t.date);
    if (exact) { t.price = exact[1]; delete t.autoPrice; done.push(`${f.code} ${dTR(t.date)}`); }
  }
  if (done.length) { store.save(S); setTimeout(() => toast(`İşlem fiyatı açıklandı ve güncellendi: ${done.join(', ')}`, 6000), 300); }
}

// Tek seferlik veri düzeltmeleri (yedekten geri yüklenen eski veriye de uygulanır)
function runMigrations() {
  S.migrations ||= {};
  if (!S.migrations.nakitDedupe) {
    const dups = findCashDuplicates(S.others, S.funds);
    if (dups.length) {
      removeCashDuplicates(S.others, dups);
      setTimeout(() => toast(`Fonlara geçen nakit (${dups.map((d) => money(d.value, 'TRY', 0) + ', ' + dTR(d.date)).join('; ')}) Diğer varlıklardan kaldırıldı; artık iki kez sayılmıyor.`, 8000), 500);
    }
    S.migrations.nakitDedupe = true;
    persist();
  }
}

function compute() {
  const today = todayISO();
  resolvePendingPrices();
  const usd = series(M, S.manual, 'USDTRY');
  const fx = { USD: usd, EUR: series(M, S.manual, 'EURTRY'), JPY: series(M, S.manual, 'JPYTRY') };
  const funds = S.funds.map((f) => toTRY(f, fx));
  const pmap = Object.fromEntries(funds.map((f) => [f.code, f.pts]));
  const benches = benchSeries(M, S.manual, S.settings);
  // Kurucular ertesi günün fiyatını 18:00'den sonra yayınlar. Portföy o günün değeriyle ancak elde tutulan
  // bütün fonların o günkü fiyatı gelince gösterilir; yoksa bazı fonlar bugünün, bazıları yarının fiyatıyla
  // karışır ve günlük değişim yanlış (çok küçük) çıkar.
  const priceDates = funds.map((f) => f.native[f.native.length - 1]?.[0]).filter(Boolean).sort();
  const latest = priceDates[priceDates.length - 1];
  const heldLast = funds.filter((f) => positionAt(sortTx(f.txs || []), today).qty > 0).map((f) => f.native[f.native.length - 1]?.[0] || '').sort();
  const common = heldLast.length ? heldLast[0] : latest;
  const end = common > today ? common : today;
  const hist = portfolioHistory(funds, pmap, usd, { taxRate: S.settings.tax, end });
  const last = hist[hist.length - 1] || null;
  // Bir önceki "fiyat günü" (bugünün satırı yalnızca son fiyatın tekrarıysa onu atla)
  let prev = null;
  if (last) for (let i = hist.length - 2; i >= 0; i--) if (Math.abs(hist[i].value - last.value) > 1e-6 || i === 0) { prev = hist[i]; break; }
  const states = funds.map((f) => ({ f, s: fundState(f, pmap[f.code], end, S.settings.tax), pts: pmap[f.code] }));
  // Kıyas tarihi: yatırımların en son fiyatlandığı gün, en geç bugün (hafta sonu mevduat/enflasyon "fazladan" işlemesin)
  const asOf = latest && latest < today ? latest : today;
  const early = new Set(funds.flatMap((f) => M.meta?.[f.code]?.erken || []));
  C = { today, asOf, ahead: end > today ? end : null, early, funds, pmap, usd, benches, hist, last, prev, states, usdNow: valueAt(usd, today), cpiEst: cpiDaily(series(M, S.manual, 'TUFE')).estimatedAfter };

  // Günlük kayıt: her açılışta bugünün özetini sakla
  const rowToday = [...hist].reverse().find((r) => r.date <= today);
  if (rowToday && rowToday.value > 0) {
    const prices = {};
    for (const { f, pts } of states) prices[f.code] = valueAt(pts, today);
    const last = rowToday;
    S.snapshots[today] = { value: last.value, cost: last.cost, gross: last.gross, net: last.net, usd: last.usd, prices };
    persist();
  }
}

function startDate() {
  const d = S.funds.flatMap((f) => (f.txs || []).map((t) => t.date)).sort();
  return d[0] || C.today;
}

// ---------- Kabuk ----------
const $ = (sel, root = document) => root.querySelector(sel);
const main = () => $('#view');

function render() {
  compute();
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  updateStatus();
  const v = { ozet, fonlar, kiyas, senaryo, yorum: yorumTab, diger }[tab];
  main().innerHTML = '';
  v(main());
  main().scrollTop = 0;
  fitNumbers(main());
}

// Rakamlar kesilmez ve bölünmez; kutusuna sığmazsa yazı boyutu küçülür (en fazla %30)
const FIT_SEL = '.big, .kpis > div > b, .grid3 > div, .k-res, .dist-row';
function fitNumbers(root = document) {
  requestAnimationFrame(() => {
    for (const el of root.querySelectorAll(FIT_SEL)) {
      el.style.fontSize = '';
      if (el.scrollWidth <= el.clientWidth + 1) continue;
      const base = parseFloat(getComputedStyle(el).fontSize);
      let size = base;
      while (el.scrollWidth > el.clientWidth + 1 && size > base * 0.7) { size -= 0.5; el.style.fontSize = size + 'px'; }
    }
  });
}

// Yana kayan çip ve tablolar: devamı varsa kenarı solar, böylece kaydırılabildiği anlaşılır
const KAYAN = '.chips, .tbl-wrap';
function kaydirIpucu(el) {
  const sag = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
  el.classList.toggle('kay-sag', sag);
  el.classList.toggle('kay-sol', el.scrollLeft > 2);
}
let ipucuSirada = false;
function ipuclariGuncelle() {
  if (ipucuSirada) return; ipucuSirada = true;
  requestAnimationFrame(() => { ipucuSirada = false; document.querySelectorAll(KAYAN).forEach(kaydirIpucu); });
}
function kaydirmaIpuclari() {
  document.addEventListener('scroll', (e) => { if (e.target instanceof Element && e.target.matches(KAYAN)) kaydirIpucu(e.target); }, { capture: true, passive: true });
  new MutationObserver(ipuclariGuncelle).observe(document.body, { childList: true, subtree: true });
  addEventListener('resize', ipuclariGuncelle);
}

const hhmm = (d) => d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
function backupText() {
  const c = backup.loadCfg();
  if (!c) return 'Yedek kapalı';
  if (c.error) return 'Yedek hatası ⚠︎';
  if (!c.last) return 'Yedek bekliyor';
  const d = new Date(c.last);
  return `Yedek ✓ ${d.toDateString() === new Date().toDateString() ? hhmm(d) : d.toLocaleDateString('tr-TR')}`;
}
function updateStatus() {
  const upd = M.index?.guncelleme ? new Date(M.index.guncelleme) : null;
  $('#status').textContent = `${upd ? `Veri: ${upd.toLocaleDateString('tr-TR')} ${hhmm(upd)}` : 'Piyasa verisi bekleniyor'} · ${backupText()}`;
}

function setTab(t) {
  const yeni = t !== tab; tab = t; history.replaceState(null, '', '#' + t); render(); window.scrollTo(0, 0);
  if (yeni && !REDUCED()) { const m = main(); m.classList.remove('gir'); void m.offsetWidth; m.classList.add('gir'); clearTimeout(setTab.t); setTab.t = setTimeout(() => m.classList.remove('gir'), 450); }
}

const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content; };
function chips(name, opts, cur, onPick) {
  const wrap = document.createElement('div');
  wrap.className = 'chips';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', name);
  for (const [k, label] of opts) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.className = k === cur ? 'on' : '';
    b.setAttribute('aria-pressed', k === cur);
    b.onclick = () => onPick(k);
    wrap.appendChild(b);
  }
  return wrap;
}
const RANGES = [['1A', '1A'], ['3A', '3A'], ['6A', '6A'], ['YB', 'YB'], ['1Y', '1Y'], ['3Y', '3Y'], ['5Y', '5Y'], ['ALL', 'Tümü']];
const clip = (pts, key) => { if (key === 'ALL') return pts; const s = periodStart(key, C.today); return pts.filter((p) => p[0] >= s); };

// ---------- ÖZET ----------
// Büyük tutarlarda kuruş gösterilmez (okunaklılık)
const kd = (v) => (Math.abs(v || 0) >= 1e5 ? 0 : 2);
function ozet(root) {
  if (!C.last) return root.append(h(emptyState()));
  const ccy = S.settings.ccy;
  const L = C.last, P = C.prev;
  const days = Math.max(1, daysBetween(startDate(), C.today));
  const netPct = L.cost > 0 ? L.net / L.cost : null;
  const grossPct = L.cost > 0 ? L.gross / L.cost : null;
  const usdPct = L.costUsd > 0 && L.valueUsd ? L.valueUsd / L.costUsd - 1 : null;
  const dayChg = P ? L.value - P.value : null;
  const dayPct = P && P.value ? L.value / P.value - 1 : null;
  const val = ccy === 'USD' ? L.valueUsd : L.value;

  const bc = backup.loadCfg();
  if (!bc || bc.error) {
    root.append(h(`<section class="card notice ${bc ? 'err' : ''}">
      <b>${bc ? 'Otomatik yedek alınamadı' : 'Verilerin yalnızca bu telefonda'}</b>
      <p class="small">${bc ? esc(bc.error) : 'Telefon değişir ya da veri silinirse portföy kaybolur. Şifreli otomatik yedeği bir kez kur, gerisi kendiliğinden olur.'}</p>
      <button class="btn small" id="bk">${bc ? 'Tekrar dene' : 'Otomatik yedeği kur'}</button></section>`));
    root.querySelector('#bk').onclick = async () => {
      if (!bc) return backupSetup();
      const r = await backup.backupNow(S, { force: true });
      if (r.error) alert(r.error);
      render();
    };
  }
  root.append(h(`
  <section class="hero card">
    <div class="row between"><span class="label">Portföy değeri</span>
      <div class="seg" role="group" aria-label="Para birimi"><button data-ccy="TRY" class="${ccy === 'TRY' ? 'on' : ''}">₺</button><button data-ccy="USD" class="${ccy === 'USD' ? 'on' : ''}">$</button></div></div>
    <div class="big">${money(val, ccy, Math.abs(val) >= 1e5 ? 0 : 2)}</div>
    ${C.ahead ? `<div class="tag">${dTR(C.ahead).slice(0, 5)} fiyatlarıyla · erken fiyat, TEFAS onayı bekleniyor</div>` : ''}
    <div class="muted small">Stopaj sonrası: ${ccy === 'USD' ? money((L.cost + L.net) / (L.usd || 1), 'USD') : money(L.cost + L.net)}</div>
    ${P ? `<div class="chg"><span class="pill ${cls(dayChg)}">${arrow(dayChg)} ${signMoney(dayChg, 'TRY')} · ${pct(dayPct)}</span><span class="muted small">son fiyat gününe göre</span></div>` : ''}
    <div class="kpis">
      <div><span class="label">Net kâr</span><b class="${cls(L.net)}">${signMoney(L.net, 'TRY', kd(L.net))}</b><span class="${cls(netPct)}">${pct(netPct)}</span></div>
      <div><span class="label">Brüt kâr</span><b class="${cls(L.gross)}">${signMoney(L.gross, 'TRY', kd(L.gross))}</b><span class="${cls(grossPct)}">${pct(grossPct)}</span></div>
      <div><span class="label">Dolar bazında</span><b>${money(L.valueUsd, 'USD', kd(L.valueUsd))}</b><span class="${cls(usdPct)}">${pct(usdPct)}</span></div>
      <div><span class="label">Maliyet</span><b>${money(L.cost, 'TRY', kd(L.cost))}</b><span class="muted">${days} gün</span></div>
      <div><span class="label">Günlük ort. (net)</span><b class="${cls(netPct)}">${pct(dailyRate(netPct, days), 4)}</b><span class="muted">USD: ${pct(dailyRate(usdPct, days), 4)}</span></div>
      <div><span class="label">Yıllık karşılığı (net)</span><b class="${cls(netPct)}">${pct(annualize(netPct, days), 1)}</b><span class="muted">USD kuru ${num(C.usdNow ?? L.usd, 4)}</span></div>
      ${(() => {
        const infVal = replicate(C.funds, C.benches.TUFE, C.asOf);
        if (!infVal) return '';
        const infl = infVal / L.cost - 1, real = (L.cost + L.net) / infVal - 1;
        const est = C.cpiEst && C.cpiEst < C.today;
        return `<div class="wide"><span class="label">Enflasyona göre gerçek getiri (net)</span><b class="${cls(real)}">${pct(real)}</b><span class="muted">Aynı dönemde enflasyon ${pct(infl)}${est ? ` · ${dTR(C.cpiEst).slice(3)} sonrası tahmini` : ''}. ${real >= 0 ? 'Paran alım gücü kazandı.' : 'Paran alım gücü kaybetti.'}</span></div>`;
      })()}
    </div>
  </section>
  ${wealthCard(ccy)}
  ${vix.kart()}
  <section class="card"><div class="row between"><h2>Değer gelişimi</h2></div><div id="rng"></div><div id="ch1" class="chart"></div><div id="lg1"></div></section>
  <section class="card"><h2>Yatırımlar</h2><div id="hold"></div></section>
  <section class="card"><div class="row between"><h2>Günlük kayıt</h2><span class="muted small">Her gün otomatik</span></div><div id="hist"></div></section>
  `));
  vix.bagla(root);
  root.querySelectorAll('[data-ccy]').forEach((b) => (b.onclick = () => { S.settings.ccy = b.dataset.ccy; persist(); render(); }));
  root.querySelector('#rng').append(chips('Dönem', RANGES.filter(([k]) => ['1A', '3A', '6A', '1Y', 'ALL'].includes(k)), ui.ozetRange, (k) => { ui.ozetRange = k; render(); }));

  const pick = (r) => (ccy === 'USD' ? r.valueUsd : r.value);
  const pickCost = (r) => (ccy === 'USD' ? r.costUsd : r.cost);
  const ser = [
    { name: 'Değer', color: COLORS.PORT, area: true, points: clip(C.hist.map((r) => [r.date, pick(r)]).filter((p) => p[1] != null), ui.ozetRange) },
    { name: 'Maliyet', color: COLORS.COST, dashed: true, points: clip(C.hist.map((r) => [r.date, pickCost(r)]).filter((p) => p[1] != null), ui.ozetRange) },
  ];
  requestAnimationFrame(() => lineChart(root.querySelector('#ch1'), ser, { fmtY: compact, fmtTip: (v) => money(v, ccy) }));
  const wch = root.querySelector('#wch');
  if (wch) {
    const wp = wealthSeries().map(([d, v]) => [d, ccy === 'USD' ? v / (valueAtOrFirst(C.usd, d) || 1) : v]);
    requestAnimationFrame(() => lineChart(wch, [{ name: 'Toplam servet', color: COLORS.PORT, area: true, points: wp }], { height: 150, fmtY: compact, fmtTip: (v) => money(v, ccy, 0) }));
  }
  root.querySelector('#lg1').innerHTML = legend(ser);

  // Fon kartları
  const hold = root.querySelector('#hold');
  for (const { f, s } of C.states) {
    if (s.qty <= 0 && !s.realized) continue;
    const pts = f.native;
    const p = pts[pts.length - 1], q = pts[pts.length - 2];
    const dch = p && q ? p[1] / q[1] - 1 : null;
    // günlük getiri ₺: elde tutulan adet × TL fiyat farkı (yabancı varlıkta kur etkisi dahil)
    const tp = C.pmap[f.code] || [], t1 = tp[tp.length - 1], t0 = tp[tp.length - 2];
    const dTL = s.qty > 0 && t1 && t0 ? s.qty * (t1[1] - t0[1]) : null;
    const stale = !p || daysBetween(p[0], C.today) > 4;
    const gp = s.cost > 0 ? s.gross / s.cost : null;
    const card = h(`<button class="hold" data-code="${esc(f.code)}">
      <div class="row between"><b class="code">${fundSimge(f)}${esc(f.code)}</b><span class="hold-gun ${cls(dTL ?? dch)}">${dTL != null ? `<b>${signMoney(dTL, 'TRY', 0)}</b> · ` : ''}${pct(dch)}</span></div>
      <div class="name">${esc(fundAd(f.code))}</div>
      <div class="grid3">
        <div><span class="label">Fiyat</span>${fmtPrice(p?.[1], f.code)}${stale ? ' <span class="warn" title="Fiyat güncel değil">⚠︎</span>' : ''}<span class="muted small">${p ? dTR(p[0]) : 'veri yok'}</span></div>
        <div><span class="label">Değer</span>${money(s.value)}<span class="muted small">${num(s.qty, 0)} adet</span></div>
        <div><span class="label">Kâr (net)</span>${p ? `<span class="${cls(s.net)}">${signMoney(s.net)}</span><span class="${cls(gp)} small">${pct(gp)} brüt</span>` : '<span class="muted">—</span><span class="muted small">fiyat yok</span>'}</div>
      </div></button>`);
    hold.append(card);
  }
  hold.querySelectorAll('.hold').forEach((b) => (b.onclick = () => fundDetail(b.dataset.code)));

  // Günlük kayıt tablosu
  const rows = C.hist.slice().reverse();
  const shown = ui.histAll ? rows : rows.slice(0, 10);
  const tbl = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Tarih</th><th>Değer ₺</th><th>Fark ₺</th><th>Gün %</th><th>Net kâr</th><th>Kâr %</th><th>USD kuru</th><th>Değer $</th><th>$ getiri</th></tr></thead><tbody>
    ${shown.map((r, i) => {
      const pr = rows[rows.indexOf(r) + 1];
      const diff = pr ? r.value - pr.value : null;
      const dp = pr && pr.value ? r.value / pr.value - 1 : null;
      const up = r.costUsd > 0 && r.valueUsd ? r.valueUsd / r.costUsd - 1 : null;
      return `<tr><td>${dTR(r.date)}</td><td>${num(r.value)}</td><td class="${cls(diff)}">${diff == null ? '—' : num(diff)}</td><td class="${cls(dp)}">${pct(dp)}</td><td class="${cls(r.net)}">${num(r.net)}</td><td class="${cls(r.net)}">${pct(r.cost ? r.net / r.cost : null)}</td><td>${num(r.usd, 4)}</td><td>${num(r.valueUsd)}</td><td class="${cls(up)}">${pct(up)}</td></tr>`;
    }).join('')}</tbody></table></div>
    ${rows.length > 10 && !ui.histAll ? `<button class="btn ghost full" id="more">Tümünü göster (${rows.length} gün)</button>` : ''}`;
  root.querySelector('#hist').innerHTML = tbl;
  const more = root.querySelector('#more');
  if (more) more.onclick = () => { ui.histAll = true; render(); };
}

function emptyState() {
  return `<section class="card empty">
    <h2>Portföyünü ekle</h2>
    <p>Fon kodunu (ör. TGT), alış tarihini, adedi ve birim maliyetini gir. Fiyatlar her gün otomatik çekilir; değerler gün gün kaydedilir.</p>
    <button class="btn" onclick="window.__app.addFund()">Fon ekle</button>
    <button class="btn ghost" onclick="window.__app.backupRestore()">GitHub yedeğinden geri yükle</button>
    <button class="btn ghost" onclick="window.__app.importFile()">Dosyadan içe aktar</button>
  </section>`;
}

// ---------- TOPLAM SERVET ----------
// Sabit sıra ve renk: kategori hangi sırada olursa olsun rengi değişmez
const WEALTH_CATS = [
  ['Fonlar', 'var(--s1)'], ['BIST hisse', 'var(--s3)'], ['Yabancı hisse / ETF', 'var(--s7)'],
  ['Gayrimenkul', 'var(--s2)'], ['Arsa', 'var(--s4)'], ['Araç', 'var(--s9)'], ['BES', 'var(--s6)'], ['Nakit', 'var(--s10)'], ['Diğer', 'var(--s11)'],
];
function wealthParts() {
  const parts = Object.fromEntries(WEALTH_CATS.map(([k]) => [k, 0]));
  for (const { f, s } of C.states) {
    const kind = assetKind(f.code);
    const cat = kind === 'fon' ? 'Fonlar' : f.ccy === 'TRY' ? 'BIST hisse' : 'Yabancı hisse / ETF';
    parts[cat] += s.value;
  }
  const vals = S.others.vals.slice().sort((a, b) => a.date.localeCompare(b.date));
  const last = vals[vals.length - 1];
  if (last) for (const a of S.others.assets) {
    const v = Number(last.values[a.id]) || 0;
    parts[CATS.includes(a.cat) ? a.cat : 'Diğer'] += v;
  }
  return { parts, last };
}
// Gün gün toplam servet: o güne kadarki son değerleme + o günkü yatırım değeri
function wealthSeries() {
  const vals = S.others.vals.slice().sort((a, b) => a.date.localeCompare(b.date));
  if (!vals.length) return [];
  const othersTotal = (v) => S.others.assets.reduce((a, x) => a + (Number(v.values[x.id]) || 0), 0);
  const inv = C.hist.map((r) => [r.date, r.value]);
  const dates = [...new Set([...vals.map((v) => v.date), ...inv.map((p) => p[0]), C.today])].filter((d) => d >= vals[0].date && d <= C.today).sort();
  return dates.map((d) => {
    let ov = null;
    for (const v of vals) if (v.date <= d) ov = v;
    return [d, othersTotal(ov) + (valueAt(inv, d) || 0)];
  });
}

function wealthCard(ccy) {
  const { parts, last } = wealthParts();
  if (!last) return '';
  const inv = C.states.reduce((a, x) => a + x.s.value, 0);
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  if (!(total > 0)) return '';
  const k = ccy === 'USD' ? C.usdNow || C.last?.usd || 1 : 1;
  const rows = WEALTH_CATS.filter(([cat]) => parts[cat] > 0);
  const nakit = parts.Nakit, cost = C.last?.cost || 0;
  const dup = nakit > 0 && cost > 0 && Math.abs(nakit - cost) / cost < 0.05;
  const ws = wealthSeries();
  const before = ws.filter((x) => x[0] < C.asOf); // son fiyat gününden önceki gün
  const prevW = before.length ? before[before.length - 1] : null;
  const dW = prevW ? total - prevW[1] : null;
  return `<section class="card"><div class="row between"><h2>Toplam servet</h2><span class="muted small">${dTR(C.today)} itibarıyla${ccy === 'USD' ? ', bugünkü kurla' : ''}</span></div>
    <div class="big">${money(total / k, ccy, 0)}</div>
    ${prevW ? `<div class="chg"><span class="pill ${cls(dW)}">${arrow(dW)} ${signMoney(dW / k, ccy, 0)} · ${pct(total / prevW[1] - 1)}</span><span class="muted small">önceki güne göre (${dTR(prevW[0])})</span></div>` : ''}
    <div class="sub muted small">Yatırımlar bugünkü fiyatlarla ${money(inv / k, ccy, 0)} · diğer varlıklar son bilinen değerleriyle ${money((total - inv) / k, ccy, 0)} (${dTR(last.date)} değerlemesi)</div>
    <div id="wch" class="chart" style="min-height:150px"></div>
    <div class="stack" role="img" aria-label="Varlık dağılımı">${rows.map(([cat, col]) => `<span style="flex:${parts[cat]};background:${col}" title="${cat} %${num((parts[cat] / total) * 100, 1)}"></span>`).join('')}</div>
    <div class="dist">${rows.map(([cat, col]) => `<div class="dist-row"><span class="sw" style="background:${col}"></span><span>${cat}</span><b>${money(parts[cat] / k, ccy, 0)}</b><span class="muted">%${num((parts[cat] / total) * 100, 1)}</span></div>`).join('')}</div>
    ${dup ? `<p class="small warn">⚠︎ Diğer varlıklardaki "Nakit" (${money(nakit, 'TRY', 0)}) fonlarının maliyetiyle neredeyse aynı. Aynı para iki kez sayılıyor olabilir; fonlara geçtiysen düzelt.</p><button class="btn small" onclick="window.__app.fixCash()">Çift sayımı düzelt</button>` : ''}
  </section>`;
}

// ---------- FONLAR ----------
function fonlar(root) {
  root.append(h(`<section class="card"><div class="row between"><h2>Yatırımlarım</h2><button class="btn small" id="add">+ Fon / hisse</button></div><div id="list"></div></section>`));
  root.querySelector('#add').onclick = () => addFund();
  const list = root.querySelector('#list');
  if (!S.funds.length) list.innerHTML = '<p class="muted">Henüz yatırım yok.</p>';
  for (const { f, s, pts } of C.states) {
    const last = f.native[f.native.length - 1];
    const r1 = periodReturn(pts, periodStart('1Y', C.today), C.today);
    const ra = periodReturn(pts, periodStart('1A', C.today), C.today);
    list.append(h(`<button class="hold" data-code="${esc(f.code)}">
      <div class="row between"><b class="code">${fundSimge(f)}${esc(f.code)} <span class="tag">${KIND_LABEL[assetKind(f.code)] || 'Fon'}${f.ccy !== 'TRY' ? ' · ' + f.ccy : ''}</span></b><span class="muted small">${last ? dTR(last[0]) : 'veri yok'}</span></div>
      <div class="name">${esc(fundAd(f.code))}</div>
      <div class="grid3">
        <div><span class="label">Fiyat</span>${fmtPrice(last?.[1], f.code)}</div>
        <div><span class="label">1 ay</span><span class="${cls(ra)}">${pct(ra)}</span></div>
        <div><span class="label">1 yıl</span><span class="${cls(r1)}">${pct(r1)}</span></div>
      </div>
      <div class="grid3">
        <div><span class="label">Adet</span>${num(s.qty, 0)}</div>
        <div><span class="label">Ort. maliyet (₺)</span>${num(s.avg, isListed(f.code) ? 2 : 6)}</div>
        <div><span class="label">Net kâr</span>${last ? `<span class="${cls(s.net)}">${signMoney(s.net)}</span>` : '<span class="muted">— fiyat yok</span>'}</div>
      </div></button>`));
  }
  list.querySelectorAll('.hold').forEach((b) => (b.onclick = () => fundDetail(b.dataset.code)));
}

function fundDetail(code) {
  const f = S.funds.find((x) => x.code === code);
  const fc = C.funds.find((x) => x.code === code);
  const pts = C.pmap[code];
  const s = fundState(fc, pts, C.today, S.settings.tax);
  const rate = fc.tax;
  const nat = fc.native[fc.native.length - 1];
  const body = h(`
    <div class="name">${esc(fundAd(code))}</div>
    <div class="kpis">
      <div><span class="label">Fiyat</span><b>${fmtPrice(nat?.[1], code)}</b><span class="muted small">${nat ? dTR(nat[0]) + (M.meta?.[code]?.erken?.includes(nat[0]) ? ' · erken (kurucu)' : '') : 'veri yok'}${fc.ccy !== 'TRY' ? ` · ₺${num(s.price, 2)}` : ''}</span></div>
      <div><span class="label">Değer</span><b>${money(s.value)}</b><span class="muted small">${num(s.qty, 0)} adet</span></div>
      <div><span class="label">Maliyet</span><b>${money(s.cost)}</b><span class="muted small">ort. ₺${num(s.avg, isListed(code) ? 2 : 6)}</span></div>
      <div><span class="label">Brüt / Net kâr</span><b class="${cls(s.gross)}">${signMoney(s.gross)}</b><span class="${cls(s.net)} small">net ${signMoney(s.net)} · stopaj %${num(rate * 100, 1)}</span></div>
    </div>
    ${!M.meta?.[code] ? `<div class="card notice"><b>${pending.has(code) ? 'Takibe alınıyor…' : 'Otomatik fiyat yok'}</b><p class="small">${pending.has(code) ? 'Fiyat geçmişi birkaç dakika içinde gelecek.' : 'Bu kodun fiyatı her gün otomatik çekilmiyor.'}</p>${pending.has(code) ? '' : '<div class="row gap wrap"><button class="btn small" data-a="track" data-k="fon">Fon olarak takibe al</button><button class="btn small ghost" data-a="track" data-k="hisse">Hisse / ETF olarak takibe al</button></div>'}</div>` : ''}
    <div class="row gap wrap"><button class="btn small" data-a="tx">+ Alış/Satış</button><button class="btn small ghost" data-a="price">Fiyat gir</button><button class="btn small ghost" data-a="tax">Stopaj</button>${fc.ccy === 'TRY' && s.qty > 0 && s.price ? '<button class="btn small ghost" data-a="cek">Net ₺ çek</button>' : ''}</div>
    <h3>Fiyat ve kıyas (₺, 100'e endeksli)</h3><div id="frng"></div><div id="fch" class="chart"></div><div id="flg"></div>
    <h3>Dönemsel getiri (₺)</h3><div id="fret"></div>
    <h3>İşlemler</h3><div id="ftx"></div>
    <button class="btn danger ghost full" data-a="del">Fonu sil</button>`);
  const dlg = sheet(`${code}`, body);
  const draw = () => {
    const rng = dlg.querySelector('#frng');
    rng.innerHTML = '';
    rng.append(chips('Dönem', RANGES, ui.fundRange, (k) => { ui.fundRange = k; draw(); }));
    const fp = clip(pts, ui.fundRange);
    const from = fp[0]?.[0];
    const idx = (p) => { if (!p?.length || !from) return []; const b = valueAtOrFirst(p, from); return p.filter((x) => x[0] >= from).map(([d, v]) => [d, (v / b) * 100]); };
    const ser = [{ name: code, color: COLORS.PORT, points: idx(fp) }];
    for (const id of S.settings.compare.slice(0, 3)) ser.push({ name: benchName(id), color: COLORS[id], points: idx(C.benches[id]) });
    lineChart(dlg.querySelector('#fch'), ser, { fmtY: (v) => num(v, 0), fmtTip: (v) => num(v, 2), baseline: 100 });
    dlg.querySelector('#flg').innerHTML = legend(ser);
  };
  requestAnimationFrame(draw);
  dlg.querySelector('#fret').innerHTML = returnsTable([[code, pts], ...['USD', 'ALTIN', 'XU100', 'SPX'].map((id) => [benchName(id), C.benches[id]])], 'TRY');
  const txs = sortTx(f.txs || []).reverse();
  dlg.querySelector('#ftx').innerHTML = txs.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Tarih</th><th>İşlem</th><th>Adet</th><th>Fiyat</th><th>Tutar</th><th></th></tr></thead><tbody>${txs.map((t) => `<tr><td>${dTR(t.date)}</td><td>${t.type === 'sell' ? 'Satış' : 'Alış'}</td><td>${num(t.qty, 0)}</td><td>${fmtPrice(t.price, code)}${t.autoPrice ? ' <span class="tag">tahmini</span>' : ''}</td><td>${(fc.ccy === 'TRY' ? '' : CCY_SIGN[fc.ccy] || '') + num(t.qty * t.price)}</td><td><button class="link" data-del="${t.id}" aria-label="İşlemi sil">Sil</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">İşlem yok</p>';
  dlg.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => {
    if (!confirm('Bu işlem silinsin mi?')) return;
    f.txs = f.txs.filter((t) => t.id !== b.dataset.del); persist(); dlg.close(); render(); fundDetail(code);
  }));
  dlg.querySelector('[data-a=tx]').onclick = () => { dlg.close(); addFund(code); };
  dlg.querySelector('[data-a=price]').onclick = () => { dlg.close(); manualPrice(code, `Birim fiyat (${fc.ccy === 'TRY' ? 'TL' : fc.ccy})`); };
  dlg.querySelector('[data-a=tax]').onclick = () => {
    const v = prompt('Bu fon için stopaj oranı (%). Hisse yoğun fonlarda 0 olabilir.', num(rate * 100, 1));
    if (v == null) return;
    const n = parseNum(v);
    if (Number.isFinite(n)) { f.tax = n / 100; persist(); dlg.close(); render(); fundDetail(code); }
  };
  const cek = dlg.querySelector('[data-a=cek]');
  if (cek) cek.onclick = () => netCekSheet(f, s.price, rate, nat?.[0]);
  dlg.querySelectorAll('[data-a=track]').forEach((b) => (b.onclick = () => { dlg.close(); startTracking(code, b.dataset.k); }));
  dlg.querySelector('[data-a=del]').onclick = () => {
    if (!confirm(`${code} ve tüm işlemleri silinsin mi?`)) return;
    S.funds = S.funds.filter((x) => x.code !== code); persist(); dlg.close(); render();
  };
}

// Net ₺ çek: istenen net tutar için kaç adet satılacağını (FIFO, stopaj sonrası) hesaplar
function netCekSheet(f, price, rate, tarih) {
  const code = f.code;
  const body = h(`<form class="form" id="ncf">
    <label>Eline geçmesini istediğin net tutar (₺)<input name="n" inputmode="decimal" autocomplete="off" placeholder="ör. 900.000"></label>
    <div id="ncs"></div>
  </form>`);
  const dlg = sheet(`${code} · Net ₺ çek`, body);
  const form = dlg.querySelector('#ncf'), out = dlg.querySelector('#ncs');
  form.onsubmit = (e) => e.preventDefault();
  const calc = () => {
    const hedef = yorum.parseLevel(form.n.value);
    if (!(hedef > 0)) { out.innerHTML = `<p class="muted small">Fiyat ${fmtPrice(price, code)} (${tarih ? dTR(tarih) : 'son'}), stopaj %${num(rate * 100, 1)}. Satış en eski alışından başlar; stopaj yalnızca kâra kesilir.</p>`; return; }
    const r = netCek(f.txs || [], price, rate, hedef);
    if (!r.yeter) { out.innerHTML = `<p class="small down">Bu tutar için yeterli pay yok. Tümünü satarsan net ${money(r.net, 'TRY', 0)} geçer.</p>`; return; }
    const pay = Math.ceil(r.qty * 1.003);
    out.innerHTML = `<div class="kpis">
        <div><span class="label">Satılacak adet</span><b>${num(r.qty, 0)}</b><span class="muted">güvenli: ${num(pay, 0)}</span></div>
        <div><span class="label">Brüt satış</span><b>${money(r.brut, 'TRY', 0)}</b><span class="muted">stopaj ${money(r.stopaj, 'TRY', 0)}</span></div>
        <div><span class="label">Eline geçen</span><b>${money(r.net, 'TRY', 0)}</b><span class="muted">net</span></div>
        <div><span class="label">Kalan</span><b>${num(r.kalanAdet, 0)}</b><span class="muted">${money(r.kalanAdet * price, 'TRY', 0)}</span></div>
      </div>
      <details class="fold"><summary><h3>Hangi alışlardan satılıyor?</h3></summary>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Alış</th><th>Adet</th><th>Maliyet</th><th>Stopaj</th></tr></thead><tbody>${r.lotlar.map((l) => `<tr><td>${dTR(l.date)}</td><td>${num(l.qty, 0)}</td><td>${num(l.cost, 6)}</td><td>${money(l.stopaj, 'TRY', 0)}</td></tr>`).join('')}</tbody></table></div></details>
      <p class="muted small">Fiyat ${fmtPrice(price, code)} (${tarih ? dTR(tarih) : 'son'}), stopaj %${num(rate * 100, 1)}. Satış günün fiyatından gerçekleşir; fiyat değişirse sonuç da biraz değişir. Bankanın kayıtları seninkilerden farklıysa diye "güvenli" adet %0,3 fazladır. Onaydan önce bankanın gösterdiği net tutara bak.</p>`;
  };
  form.n.oninput = calc;
  calc();
  setTimeout(() => form.n.focus(), 50);
}

function returnsTable(rows, ccy) {
  const keys = [['1A', '1A'], ['3A', '3A'], ['6A', '6A'], ['YB', 'YB'], ['1Y', '1Y'], ['3Y', '3Y'], ['5Y', '5Y'], ['ALL', 'Tümü']];
  const conv = (pts) => (ccy === 'USD' ? combine(pts, C.usd, (a, b) => a / b) : pts);
  return `<div class="tbl-wrap"><table class="tbl ret"><thead><tr><th>Varlık</th>${keys.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(([name, pts0]) => {
      const pts = conv(pts0 || []);
      return `<tr><td>${esc(name.replace(/ \(.*\)$/, ''))}</td>${keys.map(([k]) => {
        const r = k === 'ALL' ? (pts.length > 1 ? pts[pts.length - 1][1] / pts[0][1] - 1 : null) : periodReturn(pts, periodStart(k, C.today), C.today);
        return `<td class="${cls(r)}">${pct(r, 1)}</td>`;
      }).join('')}</tr>`;
    }).join('')}</tbody></table></div><p class="muted small">"Tümü": verinin başladığı günden bu yana. Fonlarda TEFAS geçmişi, kıyaslarda son ${'10'} yıl.</p>`;
}

// ---------- KIYAS ----------
const KIY_TABS = [['karne', 'Karne'], ['grafik', 'Grafik'], ['donem', 'Dönemler']];
function kiyas(root) {
  if (!C.last) return root.append(h(emptyState()));
  const ccy = ui.cmpCcy || S.settings.ccy;
  const net = ui.cmpNet ?? true;
  const L = C.last;
  const start = startDate();
  const days = daysBetween(start, C.asOf);
  const conv = (v, d) => (ccy === 'USD' ? (v == null ? null : v / valueAtOrFirst(C.usd, d)) : v);
  const portVal = conv(net ? L.cost + L.net : L.value, C.asOf);
  const invested = ccy === 'USD' ? L.costUsd : L.cost;
  const portRet = invested ? portVal / invested - 1 : null;

  const all = BENCHES.map((b) => {
    const v = conv(replicate(C.funds, C.benches[b.id], C.asOf), C.asOf);
    const pts = C.benches[b.id] || [];
    return { id: b.id, name: benchName(b.id), v, ret: v != null && invested ? v / invested - 1 : null, last: pts[pts.length - 1]?.[0] };
  });
  const rows = all.filter((r) => r.ret != null).sort((a, b) => b.ret - a.ret);
  // Verisi portföyden sonra başlayanlar (ör. yeni halka arz): ilk veri gününden beri ayrı kıyaslanır
  const sonra = all.filter((r) => r.ret == null).map((r) => {
    const pts = C.benches[r.id];
    const from = pts?.[0]?.[0];
    if (!from || from <= start || from > C.asOf) return null;
    const h0 = [...C.hist].reverse().find((x) => x.date <= from);
    if (!h0) return null;
    const v0 = net ? h0.cost + h0.net : h0.value;
    const R = replicateFrom(C.funds, pts, from, v0, C.asOf);
    if (!R) return null;
    const base = conv(v0, from) + R.flows.reduce((t, [d, a]) => t + conv(a, d), 0);
    if (!(base > 0)) return null;
    const v = conv(R.v, C.asOf);
    return { ...r, from, v, ret: v / base - 1, pRet: portVal / base - 1 };
  }).filter(Boolean);
  const missing = all.filter((r) => r.ret == null && !sonra.some((x) => x.id === r.id));
  const beat = rows.filter((r) => portRet >= r.ret).length;
  // Ölçek senin getirine göre (en az ±%2, en çok en uç değer): çok uçtaki piyasalar çubuğun ucunda kesilir
  // (soluk uç), böylece sana yakın olanların farkı okunur
  const maxAbs = Math.max(Math.abs(portRet || 0), ...rows.map((r) => Math.abs(r.ret)), 0.0001);
  const scale = Math.min(maxAbs, Math.max(3 * Math.abs(portRet || 0), 0.02));
  const bar = (r, mk = portRet) => {
    const clip = Math.abs(r) > scale;
    const w = (Math.min(Math.abs(r), scale) / scale) * 50;
    return `<span class="bar"><span class="zero"></span><span class="${r >= 0 ? 'pos' : 'neg'}${clip ? ' clip' : ''}" style="width:${w.toFixed(1)}%;${r >= 0 ? 'left:50%' : `left:${(50 - w).toFixed(1)}%`}"></span><span class="mark" style="left:${(50 + (Math.max(-scale, Math.min(scale, mk)) / scale) * 50).toFixed(1)}%"></span></span>`;
  };

  // Piyasa görüşü: hisselerde analist dağılımı, diğerlerinde teknik gösterge özeti; RSI (14 gün)
  const view = (id) => {
    const g = M.gorus?.varliklar?.[BENCHES.find((b) => b.id === id)?.need?.[0]];
    if (!g || (g.rsi == null && g.teknik == null && !g.analist)) return '';
    let left = '';
    const mix = (al, tut, sat) => `<span class="mix" aria-hidden="true"><i class="al" style="width:${al * 100}%"></i><i class="tut" style="width:${tut * 100}%"></i><i class="sat" style="width:${sat * 100}%"></i></span>`;
    const tech = () => {
      const k = g.teknik, i = k >= 0.5 ? 4 : k >= 0.1 ? 3 : k > -0.1 ? 2 : k > -0.5 ? 1 : 0;
      return `<span class="gauge" aria-hidden="true">${[0, 1, 2, 3, 4].map((j) => `<i class="${j === i ? 'on g' + i : ''}"></i>`).join('')}</span><span>Teknik: <b class="${i > 2 ? 'up' : i < 2 ? 'down' : ''}">${['Güçlü sat', 'Sat', 'Nötr', 'Al', 'Güçlü al'][i]}</b></span>`;
    };
    // Hedef fiyat: hisse/ETF'de para birimiyle, endekste puan olarak; yüzde fark ipucunda
    const bd = BENCHES.find((b) => b.id === id), sid = bd?.need?.[0];
    const unit = sid?.startsWith('K_') ? (bd.need.includes('USDTRY') ? ' $' : bd.need.includes('EURTRY') ? ' €' : ' ₺') : '';
    const tp = (v, pctv, approx) => (v > 0 ? `<span class="tp" title="Analistlerin ortalama 12 aylık hedef fiyatı (bugünkü fiyata göre ${pctv >= 0 ? '+' : '−'}%${num(Math.abs(pctv) * 100, 0)})">hedef ${approx ? '≈' : ''}${num(v, v >= 1000 ? 0 : 2)}${unit}</span>` : '');
    const hd = (a) => (a.hedefFiyat ? ` · ${tp(a.hedefFiyat, a.hedef)}` : a.hedef != null ? ` · hedef ${a.hedef >= 0 ? '+' : '−'}%${num(Math.abs(a.hedef) * 100, 0)}` : '');
    if (!g.analist && g.icerik) {
      // ETF/endeks: içindeki hisselerin analist dağılımı (ağırlıklı); teknik özet ikinci satırda
      const c = g.icerik, p = (x) => `%${num(x * 100, 0)}`;
      const line1 = `${mix(c.al, c.tut, c.sat)}<span>Analist · ${c.hisse} hisse${c.kapsam < 0.9 ? '*' : ''}: <b class="up">${p(c.al)} al</b> · ${p(c.tut)} tut · <b class="${c.sat >= 0.05 ? 'down' : ''}">${p(c.sat)} sat</b></span>`;
      const r = g.rsi, zone = r == null ? '' : r >= 70 ? 'hot' : r <= 30 ? 'cold' : '';
      return `<div class="k-view"><span class="k-view-l">${line1}</span></div>
        <div class="k-view">${g.teknik != null ? `<span class="k-view-l">${tech()}</span>` : '<span></span>'}${r == null && c.hedef == null ? '' : `<span class="rsi ${zone}" title="Hedef: analistlerin ortalama 12 aylık hedef fiyatı · RSI (14 gün)">${c.hedefFiyat ? `<span class="muted">${tp(c.hedefFiyat, c.hedef, true)} · </span>` : c.hedef != null ? `<span class="muted">hedef ${c.hedef >= 0 ? '+' : '−'}%${num(Math.abs(c.hedef) * 100, 0)} · </span>` : ''}${r == null ? '' : 'RSI ' + num(r, 0)}${zone === 'hot' ? ' · aşırı alım' : zone === 'cold' ? ' · aşırı satım' : ''}</span>`}</div>`;
    }
    if (g.analist) {
      const a = g.analist, t = a.al + a.tut + a.sat || 1;
      left = `${mix(a.al / t, a.tut / t, a.sat / t)}<span>Analist · ${a.toplam} görüş: <b class="up">${a.al} al</b> · ${a.tut} tut · <b class="${a.sat ? 'down' : ''}">${a.sat} sat</b>${hd(a)}</span>`;
    } else if (g.teknik != null) left = tech();
    const r = g.rsi;
    const zone = r == null ? '' : r >= 70 ? 'hot' : r <= 30 ? 'cold' : '';
    // Kriptoda güncel fiyat dolar olarak (kendi piyasasındaki fiyat)
    const px = '';
    const rsi = r == null ? '' : `<span class="rsi ${zone}" title="RSI (14 gün)">${px}RSI ${num(r, 0)}${zone === 'hot' ? ' · aşırı alım' : zone === 'cold' ? ' · aşırı satım' : ''}</span>`;
    return `<div class="k-view">${left ? `<span class="k-view-l">${left}</span>` : '<span></span>'}${rsi}</div>`;
  };
  const gorusTarih = M.gorus?.guncelleme ? new Date(M.gorus.guncelleme) : null;
  // Güncel değer: varlığın kendi piyasasındaki son fiyat ve bir önceki güne göre değişim
  const AYLAR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  const nowVal = (id) => {
    const lastTwo = (pts) => (pts?.length ? [pts[pts.length - 1], pts[pts.length - 2]] : []);
    const fmt = (v, d) => num(v, d ?? (v >= 1000 ? 0 : v >= 100 ? 2 : v >= 1 ? 2 : 4));
    const chg = (a, b) => (a && b ? `<span class="${cls(a[1] / b[1] - 1)}">${pct(a[1] / b[1] - 1)}</span>` : '');
    if (id === 'MEVDUAT') { const d = C.benches.depositInfo; return d?.gross != null ? `brüt %${num(d.gross * 100, 1)} · stopaj %${num((S.settings.depositTax ?? 0.175) * 100, 1)}` : `%${num((d?.net ?? S.settings.deposit) * 100, 0)} yıllık`; }
    if (id === 'TUFE') {
      const t = M.raw.TUFE || [], a = t[t.length - 1], m1 = t[t.length - 2], y1 = t[t.length - 13];
      if (!a || !m1) return '';
      return `yıllık <b>%${y1 ? num((a[1] / y1[1] - 1) * 100, 1) : '—'}</b> · aylık %${num((a[1] / m1[1] - 1) * 100, 1)} <span class="muted">(${AYLAR[Number(a[0].slice(5, 7)) - 1]})</span>`;
    }
    if (id === 'ALTIN' || id === 'GUMUS') {
      const [a, b] = lastTwo(C.benches[id]), o = (M.raw[id === 'ALTIN' ? 'GOLD' : 'SILVER'] || []).slice(-1)[0];
      return a ? `<b>${num(a[1], id === 'ALTIN' ? 0 : 2)} ₺</b>/gr${o ? ` · ons ${fmt(o[1])} $` : ''} ${chg(a, b)}` : '';
    }
    const bd = BENCHES.find((x) => x.id === id), sid = bd?.need?.[0];
    const [a, b] = lastTwo(M.raw[sid]);
    if (!a) return '';
    const unit = ['USD', 'EUR'].includes(id) ? ' ₺' : bd.need.includes('USDTRY') && !['SPX', 'NDX', 'MSCIW'].includes(id) ? ' $' : '';
    return `<b>${fmt(a[1])}${unit}</b> ${chg(a, b)}`;
  };

  const t = KIY_TABS.some(([k]) => k === ui.kiyTab) ? ui.kiyTab : 'karne';
  root.append(h(`
    <div class="seg full sen-tabs" role="tablist" aria-label="Kıyas bölümü">${KIY_TABS.map(([k, ad]) => `<button type="button" role="tab" data-kt="${k}" aria-selected="${k === t}" class="${k === t ? 'on' : ''}">${ad}</button>`).join('')}</div>
    <div class="row between wrap kiy-bar"><span class="muted small">${t === 'donem' ? 'Takvim dönemleri' : `${dTR(start)} – ${dTR(C.asOf)}`}</span>
      <div class="row gap">
        ${t === 'donem' ? '' : `<div class="seg" role="group" aria-label="Kâr türü"><button data-n="1" class="${net ? 'on' : ''}">Net</button><button data-n="0" class="${net ? '' : 'on'}">Brüt</button></div>`}
        <div class="seg" role="group" aria-label="Para birimi"><button data-c="TRY" class="${ccy === 'TRY' ? 'on' : ''}">₺</button><button data-c="USD" class="${ccy === 'USD' ? 'on' : ''}">$</button></div>
      </div></div>
    ${t !== 'karne' ? '' : `<section class="card">
      <div class="verdict">
        <div><span class="label">Portföyün (${net ? 'stopaj sonrası' : 'brüt'}, ${ccy === 'USD' ? 'dolar' : 'TL'} bazında)</span>
          <div class="big ${cls(portRet)}">${pct(portRet)}</div>
          <div class="sub ${cls(portVal - invested)}">${signMoney(portVal - invested, ccy, 0)} · ${days} gün</div></div>
        ${rows.length ? `<div class="score"><b>${beat}/${rows.length}</b><span>piyasayı<br>geçiyorsun</span></div>` : ''}
      </div>
      ${rows.length ? `<div class="karne" role="table" aria-label="Piyasalara göre karşılaştırma">
        <div class="k-row k-head" role="row"><span>Piyasa</span><span>Getirisi</span><span>Senin farkın</span></div>
        ${rows.map((r) => {
          const d = portRet - r.ret;
          const ahead = d >= 0;
          const tl = portVal - r.v;
          return `<div class="k-row" role="row">
            <span class="k-name">${simge(r.id, COLORS[r.id])}<span class="k-ad">${adParca(r.name)}</span></span>
            <span class="${cls(r.ret)}">${pct(r.ret)}</span>
            <span class="k-res ${ahead ? 'up' : 'down'}"><b>${ahead ? '✓ Önde' : '✗ Geride'}</b><small>${money(Math.abs(tl), ccy, 0)} ${ahead ? 'fazla' : 'eksik'}</small></span>
            ${(() => { const v = nowVal(r.id); return v ? `<span class="k-px">${v}</span>` : ''; })()}
            ${bar(r.ret)}
            ${view(r.id)}
          </div>`;
        }).join('')}
        ${sonra.length ? `<div class="k-row k-head k-sub" role="row"><span>Sonradan listelenenler</span></div>` : ''}
        ${sonra.map((r) => {
          const ahead = r.pRet >= r.ret;
          const tl = portVal - r.v;
          return `<div class="k-row" role="row">
            <span class="k-name">${simge(r.id, COLORS[r.id])}<span class="k-ad">${adParca(r.name)}</span></span>
            <span class="${cls(r.ret)}">${pct(r.ret)}</span>
            <span class="k-res ${ahead ? 'up' : 'down'}"><b>${ahead ? '✓ Önde' : '✗ Geride'}</b><small>${money(Math.abs(tl), ccy, 0)} ${ahead ? 'fazla' : 'eksik'}</small></span>
            ${(() => { const v = nowVal(r.id); return v ? `<span class="k-px">${v}</span>` : ''; })()}
            <span class="k-px">${dTR(r.from)} tarihinden beri · portföyün <b class="${cls(r.pRet)}">${pct(r.pRet)}</b></span>
            ${bar(r.ret, r.pRet)}
            ${view(r.id)}
          </div>`;
        }).join('')}
      </div>
      <details class="fold"><summary><h3>Nasıl hesaplanıyor?</h3></summary><p class="muted small">Her alışın tutarı aynı gün o piyasaya yatırılmış gibi hesaplanır. Sağdaki tutar, paranı o piyasaya yatırsaydın bugün olacak değere göre portföyünün kaç TL fazla ya da eksik olduğudur (fiyat değil). Çubuktaki mavi çizgi senin getirin, ince gri çizgi sıfır; ucu soluk çubuklar ölçeğe sığmayacak kadar uçta. Yabancı borsalar TL'ye çevrilmiş haliyle (kur etkisi dahil) karşılaştırılır. Portföyünün dağılımını değiştirmen (bir fonu satıp başka bir şey alman) kıyası sıfırlamaz: satış o piyasadan çıkış, alış giriş sayılır ve ikisi birbirini götürür; kıyas yine ilk alıştan beri sürer. Portföyden sonra listelenen varlıklarda (ör. halka arz) kıyas ilk işlem gününden başlar: o günkü portföy değerinin tamamı o varlığa geçirilmiş gibi hesaplanır ve senin getirin de aynı günden ölçülür; bunlar skora katılmaz.${C.cpiEst && C.cpiEst < C.today ? ` Enflasyonun ${dTR(C.cpiEst).slice(3)} sonrası, son 3 ayın ortalamasıyla tahmin edilir.` : ''}${net ? ' Portföyün stopaj sonrası, kıyaslar vergisiz alınmıştır.' : ''}</p></details>
      ${gorusTarih ? `<details class="fold"><summary><h3>Analist satırları ne anlatıyor?</h3></summary><p class="muted small">Görüş satırları: NVIDIA'da analistlerin kendisi için verdiği al/tut/sat sayıları; endeks ve ETF'lerde içindeki hisselerin analist dağılımlarının ağırlıklı ortalaması (S&P 500, Nasdaq 100, DAX, Nikkei, BIST 100: üyeler, piyasa değeri ağırlıklı; SMH: SOX yarı iletken endeksi; IGV: ABD'nin en büyük 40 yazılım şirketi; DRAM: Micron, Samsung, SK Hynix, Seagate eşit ağırlık; NASA: fonun günlük içerik listesindeki ABD hisseleri). Hedef: analistlerin 12 aylık ortalama hedef fiyatı; endeks ve ETF'lerde (≈) içindeki hisselerin hedeflerinden çıkan ağırlıklı farkın bugünkü fiyata uygulanmasıyla bulunur (endekslerde puan). Yüzde farkı görmek için hedefe dokunun. Analistler genelde "al"a yatkındır; asıl bilgi zaman içindeki değişimdedir. ${(() => { const low = rows.map((r) => [r, M.gorus?.varliklar?.[BENCHES.find((b) => b.id === r.id)?.need?.[0]]?.icerik]).filter(([, c]) => c && c.kapsam < 0.9); return low.length ? ` * Analist görüşü olan hisseler fonun yalnızca bir kısmını oluşturuyor: ${low.map(([r, c]) => `${esc(r.name)} %${num(c.kapsam * 100, 0)}`).join(', ')}.` : ''; })()} Döviz, emtia ve kriptoda analist dağılımı yoktur; teknik özet TradingView'in günlük gösterge özetidir (hareketli ortalamalar ve osilatörler, uzman görüşü değildir). RSI 14 günlüktür: 70 üstü aşırı alım, 30 altı aşırı satım bölgesi sayılır. Göstergeler varlığın kendi piyasasındaki fiyata göredir (ör. altında ons $). Kısa vadeli sinyallerdir, yatırım tavsiyesi değildir.</p></details><p class="muted small foot">Görüşler: ${dTR(gorusTarih.toISOString().slice(0, 10))} ${hhmm(gorusTarih)} · <button type="button" class="link" id="gyenile">↻ Yenile</button></p>` : ''}` : '<p>Kıyas verisi henüz yok. Veriler her gün otomatik çekilir; ilk çekimden sonra burada görünür.</p>'}
      ${missing.length ? `<p class="muted small">Verisi olmayan: ${missing.map((r) => esc(r.name)).join(', ')}</p>` : ''}
    </section>`}
    ${t !== 'grafik' ? '' : `<section class="card"><h2>Zaman içinde karşılaştırma</h2><p class="muted small">Grafikte en çok 3 kıyas gösterilir</p><div id="pick"></div><div id="ch2" class="chart"></div><div id="lg2"></div></section>
    <section class="card"><h2>Uzun vadeli seyir (100'e endeksli)</h2><div id="rng3"></div><div id="ch3" class="chart"></div><div id="lg3"></div></section>`}
    ${t !== 'donem' ? '' : '<section class="card"><h2>Dönemsel getiriler</h2><div id="per"></div></section>'}`));
  root.querySelectorAll('[data-kt]').forEach((b) => (b.onclick = () => { ui.kiyTab = b.dataset.kt; render(); scrollTo(0, 0); }));


  root.querySelectorAll('[data-n]').forEach((b) => (b.onclick = () => { ui.cmpNet = b.dataset.n === '1'; render(); }));
  root.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { ui.cmpCcy = b.dataset.c; render(); }));
  // Kıyas seçimi
  const pick = root.querySelector('#pick');
  root.querySelectorAll('.tp').forEach((el) => (el.onclick = () => toast(el.title, 4000)));
  const gy = root.querySelector('#gyenile');
  if (gy) gy.onclick = () => refreshViews(gy);
  // 30 dakikadan eskiyse Kıyas açılınca kendiliğinden yenilenir
  if (gorusTarih && Date.now() - gorusTarih > 30 * 60e3 && !ui.viewsTried) { ui.viewsTried = true; refreshViews(gy, true); }
  if (t === 'grafik') {
  const sel = S.settings.compare;
  const wrap = document.createElement('div'); wrap.className = 'chips';
  for (const b of BENCHES) {
    const on = sel.includes(b.id);
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = on ? 'on' : ''; btn.setAttribute('aria-pressed', on);
    btn.innerHTML = `<span class="sw" style="background:${COLORS[b.id]}"></span>${esc(benchName(b.id))}`;
    btn.onclick = () => {
      if (on) S.settings.compare = sel.filter((x) => x !== b.id);
      else S.settings.compare = [...sel, b.id].slice(-3);
      persist(); render();
    };
    wrap.appendChild(btn);
  }
  pick.appendChild(wrap);

  const dates = C.hist.map((r) => r.date);
  const ser = [{ name: 'Portföyüm', color: COLORS.PORT, points: C.hist.map((r) => [r.date, conv(net ? r.cost + r.net : r.value, r.date)]) }];
  for (const id of S.settings.compare) ser.push({ name: benchName(id), color: COLORS[id], points: dates.map((d) => [d, conv(replicate(C.funds, C.benches[id], d), d)]).filter((p) => p[1] != null) });
  ser.push({ name: 'Yatırılan', color: COLORS.COST, dashed: true, points: C.hist.map((r) => [r.date, ccy === 'USD' ? r.costUsd : r.cost]) });
  requestAnimationFrame(() => lineChart(root.querySelector('#ch2'), ser, { fmtY: compact, fmtTip: (v) => money(v, ccy) }));
  root.querySelector('#lg2').innerHTML = legend(ser);
  }

  // Dönemsel getiriler
  if (t === 'donem') {
  const per = root.querySelector('#per');
  const rowsR = [...S.funds.map((f) => [f.code, C.pmap[f.code]]), ...BENCHES.map((b) => [benchName(b.id), C.benches[b.id]])];
  per.innerHTML = `<p class="muted small">${ccy === 'USD' ? 'Dolar bazında' : 'TL bazında'} getiri.</p>` + returnsTable(rowsR, ccy);
  }
  if (t !== 'grafik') return;

  const rng = root.querySelector('#rng3');
  rng.append(chips('Dönem', RANGES.slice(3), ui.cmpRange, (k) => { ui.cmpRange = k; render(); }));
  const from = periodStart(ui.cmpRange, C.today);
  const idx = (p0) => {
    const p = (ccy === 'USD' ? combine(p0, C.usd, (a, b) => a / b) : p0).filter((x) => x[0] >= from);
    if (p.length < 2) return [];
    const b = p[0][1];
    return p.map(([d, v]) => [d, (v / b) * 100]);
  };
  const ser3 = [
    ...S.funds.slice(0, 2).map((f, i) => ({ name: f.code, color: FUND_COLORS[i], points: idx(C.pmap[f.code]) })),
    ...S.settings.compare.slice(0, 2).map((id) => ({ name: benchName(id), color: COLORS[id], points: idx(C.benches[id]) })),
  ];
  requestAnimationFrame(() => lineChart(root.querySelector('#ch3'), ser3, { fmtY: (v) => num(v, 0), fmtTip: (v) => num(v, 1), baseline: 100 }));
  root.querySelector('#lg3').innerHTML = legend(ser3) + '<p class="muted small">İlk iki fon ve seçtiğin ilk iki kıyas gösterilir.</p>';
}

// ---------- SENARYO ----------
function scenarioDefaults() {
  const days = Math.max(1, daysBetween(startDate(), C.today));
  const perFund = {};
  for (const { f, s, pts } of C.states) {
    const r1 = periodReturn(pts, periodStart('1Y', C.today), C.today);
    const since = s.cost > 0 ? annualize(s.gross / s.cost, days) : null;
    const r = r1 ?? since ?? 0.35;
    perFund[f.code] = Math.round(Math.max(-0.5, Math.min(2, r)) * 1000) / 1000;
  }
  const u = C.usdNow || C.last?.usd || 0;
  const inf1y = periodReturn(C.benches.TUFE, periodStart('1Y', C.today), C.today);
  return { months: 12, monthly: 0, spread: 0.15, perFund, usdEnd: Math.round(u * 1.2 * 100) / 100, target: null, inflation: inf1y != null ? Math.round(inf1y * 1000) / 1000 : 0.3 };
}

// ---------- Dağılım ölçeri (ABD ETF'leri / altın / TL fonları) ----------
const GOLD_RE = /ALTIN|KIYMETL[İI] MADEN|GOLD/i;
function holdingShares() {
  const tot = C.states.reduce((a, x) => a + (x.s.value || 0), 0) || 0;
  let abd = 0, gold = 0;
  for (const { f, s } of C.states) {
    const v = s.value || 0;
    if (f.ccy === 'USD' || (isListed(f.code) && assetCcy(f.code) === 'USD')) abd += v;
    else if (GOLD_RE.test(fundName(f.code)) || f.code === 'GOLD') gold += v;
  }
  return { tot, abd: tot ? abd / tot : 0, altin: tot ? gold / tot : 0, tl: tot ? 1 - (abd + gold) / tot : 1 };
}
// Ölçer kalemleri: anahtar, ad, rakip (geçmiş sınamada neye karşı ölçüldü)
const OLCER_K = [['abd', 'ABD borsası', 'TL mevduatı'], ['altin', 'Altın', 'TL mevduatı'], ['tl', 'TL fonları', 'dolar']];
const rerender = () => { const y = scrollY; render(); scrollTo(0, y); };
const lc = (s) => s.charAt(0).toLocaleLowerCase('tr') + s.slice(1);

// Senaryo sekmesi üç bölümdür; her bölüm önce cevabı düz bir cümleyle verir, ayrıntılar katlanır.
const SEN_TABS = [['dagilim', 'Dağılım'], ['faiz', 'Faiz'], ['birikim', 'Birikim']];
function senaryo(root) {
  if (!C.last) return root.append(h(emptyState()));
  const t = SEN_TABS.some(([k]) => k === ui.senTab) ? ui.senTab : 'dagilim';
  root.append(h(`<div class="seg full sen-tabs" role="tablist" aria-label="Senaryo bölümü">${SEN_TABS.map(([k, ad]) => `<button type="button" role="tab" data-st="${k}" aria-selected="${k === t}" class="${k === t ? 'on' : ''}">${ad}</button>`).join('')}</div>`));
  root.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { ui.senTab = b.dataset.st; render(); scrollTo(0, 0); }));
  ({ dagilim: (r) => { planCard(r); olcerCard(r); }, faiz: faizCard, birikim: birikimCard })[t](root);
}

// ---------- Planım: kullanıcının kendi dağılım planı (tutarlar yalnızca telefonda ve şifreli yedekte durur) ----------
const PLAN_ETF = [['SMH', 'K_SMH', 'Yarı iletken'], ['IGV', 'K_IGV', 'Yazılım'], ['CIBR', 'K_CIBR', 'Siber güvenlik'], ['NASA', 'K_NASA', 'Uzay'], ['QQQM', 'K_QQQM', 'Nasdaq 100'], ['DRAM', 'K_DRAM', 'Bellek'], ['IBB', 'K_IBB', 'Biyoteknoloji'], ['ANT', 'K_ANT', 'Yapay zeka']];
const PLAN_VARSAYILAN = { SMH: 35, IGV: 30, CIBR: 20, NASA: 15 };
const GRAM = 31.1035;
// Uzun vade senaryosu: yıllık dolar getirileri (kötü / baz / iyi). Baz: kurumların 10 yıllık beklentileri (ABD hisse ~%7,5–7,9 + teknoloji primi; altın ~%5,5)
const PLAN_GETIRI = { etf: [2, 8, 13], altin: [1, 5.5, 9], tl: [-5, 1, 5] };
// TL fonlarının dolar bazında getirisi stopaj sonrasıdır: yüksek TL faizi kur artışıyla büyük ölçüde dengelenir
const PLAN_ENF = 2.5;
// Ev karşılaştırması: bugünkü ev fiyatı (₺) ve evin dolar bazında yıllık değer artışı (%)
const PLAN_EV = 8000000, PLAN_EV_ARTIS = 3;
const sonFiyat = (id) => { const r = M.raw[id]; return r?.length ? { v: r[r.length - 1][1], d: r[r.length - 1][0] } : null; };
// Son yorumda altın için verilen alım seviyesi (yoksa direnç)
function yorumAltinTetik() {
  const ys = [...(S.yorumlar || [])].sort((a, b) => (a.tarih < b.tarih ? 1 : -1));
  for (const y of ys) { const o = y.oneriler?.find((x) => x.sembol === 'TVC:GOLD'); if (o) return { v: o.giris ?? o.direnc?.[0] ?? null, tarih: y.tarih }; }
  return null;
}
function planCard(root) {
  const P = S.settings.plan;
  if (!P) {
    root.append(h(`<section class="card"><h2>Planım</h2><p class="small">Toplam paranı ETF'lere, altına ve TL fonlarına nasıl böleceğini yaz; her ETF'e kaç TL ve kaç adet, altına kaç gram düştüğünü güncel fiyatlarla hesaplar.</p><button class="btn full" type="button" id="plYeni">Plan oluştur</button><p class="muted small">Tutarlar yalnızca bu telefonda ve şifreli yedekte saklanır.</p></section>`));
    root.querySelector('#plYeni').onclick = () => planSheet();
    return;
  }
  const usd = sonFiyat('USDTRY')?.v, ons = sonFiyat('GOLD');
  const cur = holdingShares();
  const toplam = P.toplam || cur.tot;
  const etfTop = P.etfTutar || 0, altinTop = P.altinTutar || 0, tlTop = Math.max(0, toplam - etfTop - altinTop);
  const parca = Math.max(1, P.parca || 1);
  const paySum = PLAN_ETF.reduce((a, [k]) => a + (P.paylar?.[k] || 0), 0) || 1;
  const held = (kod) => C.states.filter(({ f }) => String(f.code).toUpperCase().replace(/^.*:/, '') === kod).reduce((a, x) => a + (x.s.value || 0), 0);
  const p0 = (x) => `%${num(x * 100, 0)}`;
  const rows = PLAN_ETF.filter(([k]) => P.paylar?.[k] > 0).map(([k, id, ad]) => {
    const pay = P.paylar[k] / paySum, tl = etfTop * pay, f = sonFiyat(id);
    const adet = usd && f ? tl / usd / f.v : null, sende = held(k);
    return `<tr><td><b>${k}</b> <span class="small">${p0(pay)}</span><br><span class="muted small">${ad}</span></td><td><b>${money(tl, 'TRY', 0)}</b>${parca > 1 ? `<br><span class="muted small">${money(tl / parca, 'TRY', 0)} × ${parca}</span>` : ''}</td><td>${f ? `${num(f.v, 2)} $` : '—'}<br><span class="muted small">${adet == null ? '' : `~${num(adet, adet < 100 ? 1 : 0)} adet`}</span></td><td>${sende > 0 ? `${p0(Math.min(sende / (tl || 1), 9.99))}` : '—'}</td></tr>`;
  }).join('');
  const gram = usd && ons ? ons.v * usd / GRAM : null;
  const tetik = P.altinTetik || null;
  const gramT = usd && tetik ? tetik * usd / GRAM : null;
  const yt = yorumAltinTetik();
  const altinDurum = !tetik || !ons ? '' : ons.v >= tetik ? `<b class="up">Ons ${num(ons.v, 0)} $ — tetik seviyesi (${num(tetik, 0)} $) geçildi.</b>` : `Ons ${num(ons.v, 0)} $; tetiğe (${num(tetik, 0)} $) <b>%${num((tetik / ons.v - 1) * 100, 1)}</b> var.`;
  const altinSende = cur.altin * cur.tot;
  const dolarSimdi = (etfTop) / toplam, dolarSonra = (etfTop + altinTop) / toplam;
  const tarih = sonFiyat('USDTRY')?.d;
  root.append(h(`<section class="card plan">
    <div class="row between"><h2>Planım</h2><button class="link" type="button" id="plDuz">Düzenle</button></div>
    <div class="kpis">
      <div><span class="label">ABD ETF'leri</span><b>${money(etfTop, 'TRY', 0)}</b><span class="muted">${p0(etfTop / toplam)}</span></div>
      <div><span class="label">Altın</span><b>${money(altinTop, 'TRY', 0)}</b><span class="muted">${p0(altinTop / toplam)}</span></div>
      <div><span class="label">TL fonları</span><b>${money(tlTop, 'TRY', 0)}</b><span class="muted">${p0(tlTop / toplam)}</span></div>
    </div>
    <p class="small">Dolara bağlı pay: altın beklerken <b>${p0(dolarSimdi)}</b>, altın alınınca <b>${p0(dolarSonra)}</b>. Toplam ${money(toplam, 'TRY', 0)}${P.toplam ? '' : ' (portföyünün bugünkü değeri)'}.</p>
    ${rows ? `<h3>ETF'ler${parca > 1 ? ` · ${parca} parçada` : ''}</h3><div class="tbl-wrap"><table class="tbl plan-t"><thead><tr><th>ETF</th><th>Tutar</th><th>Fiyat</th><th>Sende</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
    ${altinTop ? `<h3>Altın</h3>
    <div class="kpis">
      <div><span class="label">Bugünkü fiyatla</span><b>${gram ? `~${num(altinTop / gram, 0)} gr` : '—'}</b><span class="muted">${gram ? `gram ${money(gram, 'TRY', 0)}` : ''}</span></div>
      ${gramT ? `<div><span class="label">Ons ${num(tetik, 0)} $ olunca</span><b>~${num(altinTop / gramT, 0)} gr</b><span class="muted">gram ${money(gramT, 'TRY', 0)}</span></div>` : ''}
      <div><span class="label">Sende</span><b>${altinSende > 0 ? p0(Math.min(altinSende / altinTop, 9.99)) : '—'}</b><span class="muted">${altinSende > 0 ? money(altinSende, 'TRY', 0) : 'henüz yok'}</span></div>
    </div>
    ${altinDurum ? `<p class="small">${altinDurum}${yt?.v && yt.v !== tetik ? ` <span class="muted">Son yorumdaki seviye ${num(yt.v, 0)} $ (${dTR(yt.tarih)}).</span>` : ''}</p>` : ''}` : ''}
    ${usd && etfTop + altinTop > 0 ? uzunVade(P, etfTop / usd, altinTop / usd, usd, tlTop / usd) : ''}
    <p class="muted small">Fiyatlar ${tarih ? dTR(tarih) : 'son'} kapanışı, dolar ${usd ? num(usd, 2) : '—'} ₺. Adetler kur makası ve komisyon öncesidir; "Sende" plandaki tutarın ne kadarını aldığını gösterir.</p>
  </section>`));
  root.querySelector('#plDuz').onclick = () => planSheet();
}
function uzunVade(P, etfU, altinU, usd, tlU0 = 0) {
  const yil = P.yil || 10, G = { ...PLAN_GETIRI, ...(P.getiri || {}) }, enf = P.enf ?? PLAN_ENF;
  const tlU = P.evTL === false ? 0 : tlU0;
  const fv = (u, r) => u * (1 + r / 100) ** yil;
  const cols = [0, 1, 2].map((i) => { const e = fv(etfU, G.etf[i]), a = fv(altinU, G.altin[i]); const l = fv(tlU, G.tl[i]); return { e, a, l, t: e + a, h: e + a + l, r: (e + a) / (1 + enf / 100) ** yil }; });
  const bas = etfU + altinU, kat = cols[1].t / bas;
  const yillik = ((cols[1].t / bas) ** (1 / yil) - 1) * 100;
  const d = (x) => `${num(Math.round(x / 100) * 100, 0)} $`;
  const ev = P.evFiyat ?? PLAN_EV, evArtis = P.evArtis ?? PLAN_EV_ARTIS;
  const evU = ev > 0 ? ev / usd : 0, evN = evU * (1 + evArtis / 100) ** yil;
  const tr = (ad, f, c = '') => `<tr class="${c}"><td>${ad}</td>${cols.map((x, i) => `<td${i === 1 ? ' class="baz"' : ''}>${f(x)}</td>`).join('')}</tr>`;
  return `<h3>${yil} yıl sonra</h3>
    <p class="small">Baz senaryoda ETF ve altın payın yılda yaklaşık <b>%${num(yillik, 1)}</b> büyüyerek <b>${d(cols[1].t)}</b> olur; bugünkü ${d(bas)}'ın <b>${num(kat, 1)} katı</b>. Bugünkü kurla yaklaşık ${num(cols[1].t * usd / 1e6, 1)} milyon ₺.</p>
    <div class="tbl-wrap"><table class="tbl plan-t uv"><thead><tr><th></th><th>Kötü</th><th>Baz</th><th>İyi</th></tr></thead><tbody>
      ${etfU ? tr("ETF'ler", (x) => d(x.e)) : ''}${altinU ? tr('Altın', (x) => d(x.a)) : ''}
      ${tr('<b>Toplam</b>', (x) => `<b>${d(x.t)}</b>`)}
      ${tr('Kat', (x) => `${num(x.t / bas, 1)}×`)}
      ${tr('Reel', (x) => d(x.r))}
      ${tr('Bugünkü kurla', (x) => `${num(x.t * usd / 1e6, 1)} mn ₺`, 'muted')}
      ${evU && tlU ? `${tr('TL fonları', (x) => d(x.l))}${tr('<b>Hepsi</b>', (x) => `<b>${d(x.h)}</b>`)}` : ''}
      ${evU ? tr(`<b>Ev</b> <span class="muted small">${num(ev / 1e6, 1)} mn ₺</span>`, (x) => `<b>${num(x.h / evN, 2)}</b>`) : ''}
    </tbody></table></div>
    ${evU ? `<p class="small">Bugün ${num(ev / 1e6, 1)} milyon ₺ (${d(evU)}) olan bir ev, dolar bazında yılda %${num(evArtis, 1)} değer kazanırsa ${yil} yıl sonra yaklaşık <b>${d(evN)}</b> olur. Baz senaryoda ${tlU ? 'TL fonlarıyla birlikte tüm parayla' : 'bu parayla'} <b>${num(cols[1].h / evN, 2)} ev</b> alınabilir (bugün ${num((bas + tlU) / evU, 2)} ev).</p>` : ''}
    <details class="fold"><summary><h3>Varsayımlar</h3></summary><p class="muted small">Yıllık dolar getirisi, kötü / baz / iyi: ETF'ler %${G.etf.map((x) => num(x, 1)).join(' / %')}, altın %${G.altin.map((x) => num(x, 1)).join(' / %')}. Baz rakamlar büyük kurumların 10 yıllık beklentilerine dayanır (ABD hisseleri yaklaşık %7,5–7,9, teknoloji ağırlığı için küçük bir prim; altın yaklaşık %5,5). Kötü ve iyi senaryolar oynaklığa göre seçilmiş sınırlardır. "Reel" satırı ABD enflasyonunu yıllık %${num(enf, 1)} sayar ve bugünün alım gücünü gösterir; bu yüzden "bugünkü kurla" TL karşılığı en anlamlı ölçüdür, nominal TL kur artışıyla çok daha yüksek çıkar. Ev satırı, bugünkü ev fiyatının dolar karşılığını yıllık %${num(evArtis, 1)} artırarak bulunan gelecekteki fiyata göre kaç ev alınabileceğini gösterir (Türkiye'de konutun dolar fiyatı dönem dönem çok oynar; uzun vadede ABD enflasyonunun biraz üstü varsayıldı). ${tlU ? `Ev hesabına TL fonları da katıldı; dolar bazında yıllık stopaj sonrası getirileri %${G.tl.map((x) => num(x, 1)).join(' / %')} sayıldı (yüksek TL faizi kur artışıyla büyük ölçüde dengelenir; geçmiş 10 yılda TL çoğu dönem dolara karşı kaybettirdi).` : ''} Yıllık dengeleme, vergi ve komisyon hesaba katılmamıştır. Tahmindir, söz değildir. Rakamları Düzenle'den değiştirebilirsin.</p></details>`;
}
function planSheet() {
  const P = S.settings.plan || {};
  const paylar = P.paylar || PLAN_VARSAYILAN;
  const yt = yorumAltinTetik();
  const nv = (v) => (v ? num(v, 0) : '');
  const body = h(`<form class="form" id="plf">
    <label>Toplam para (₺)<input name="toplam" inputmode="decimal" placeholder="boş: portföyün bugünkü değeri" value="${nv(P.toplam)}"></label>
    <label>ABD ETF'lerine (₺)<input name="etf" inputmode="decimal" value="${nv(P.etfTutar)}"></label>
    <fieldset class="pl-pay"><legend>ETF payları (%)</legend>${PLAN_ETF.map(([k, , ad]) => `<label>${k} <span class="muted small">${ad}</span><input name="p_${k}" inputmode="decimal" value="${paylar[k] ? num(paylar[k], 0) : ''}" placeholder="0"></label>`).join('')}</fieldset>
    <label>Kaç parçada alınacak<input name="parca" inputmode="numeric" value="${P.parca || 3}"></label>
    <label>Altına (₺)<input name="altin" inputmode="decimal" value="${nv(P.altinTutar)}"></label>
    <label>Altın alım seviyesi (ons $)<input name="tetik" inputmode="decimal" value="${P.altinTetik ? num(P.altinTetik, 0) : yt?.v ? num(yt.v, 0) : ''}" placeholder="boş bırakılabilir"></label>
    <details class="fold"><summary><h3>Uzun vade senaryosu</h3></summary>
      <label>Süre (yıl)<input name="yil" inputmode="numeric" value="${P.yil || 10}"></label>
      <fieldset class="pl-pay pl-3"><legend>Yıllık dolar getirisi (%): kötü / baz / iyi</legend>${[['etf', "ETF'ler"], ['altin', 'Altın'], ['tl', 'TL fonları']].map(([k, ad]) => ['Kötü', 'Baz', 'İyi'].map((s, i) => `<label>${ad} <span class="muted small">${s}</span><input name="g_${k}${i}" inputmode="decimal" value="${num(({ ...PLAN_GETIRI, ...(P.getiri || {}) })[k][i], 1)}"></label>`).join('')).join('')}</fieldset>
      <label>ABD enflasyonu (%)<input name="enf" inputmode="decimal" value="${num(P.enf ?? PLAN_ENF, 1)}"></label>
      <label>Karşılaştırılacak ev fiyatı, bugün (₺)<input name="ev" inputmode="decimal" value="${num(P.evFiyat ?? PLAN_EV, 0)}" placeholder="0: gösterme"></label>
      <label>Evin dolar bazında yıllık değer artışı (%)<input name="evArtis" inputmode="decimal" value="${num(P.evArtis ?? PLAN_EV_ARTIS, 1)}"></label>
      <label class="check"><input type="checkbox" name="evTL" ${P.evTL === false ? '' : 'checked'}> Ev hesabına TL fonlarını da kat</label>
    </details>
    <p class="muted small">Kalanı TL fonlarında sayılır. Tutarlar yalnızca bu telefonda ve şifreli yedekte saklanır.</p>
    <button class="btn full" type="submit">Kaydet</button>
    ${S.settings.plan ? '<button class="btn ghost full danger" type="button" id="plSil">Planı sil</button>' : ''}
  </form>`);
  const dlg = sheet('Planım', body);
  const f = dlg.querySelector('#plf');
  const n = (v) => { const x = yorum.parseLevel(v); return Number.isFinite(x) && x > 0 ? x : 0; };
  f.onsubmit = (e) => {
    e.preventDefault();
    const pl = { toplam: n(f.toplam.value) || null, etfTutar: n(f.etf.value), altinTutar: n(f.altin.value), altinTetik: n(f.tetik.value) || null, parca: Math.min(12, Math.max(1, Math.round(n(f.parca.value)) || 1)), paylar: {} };
    for (const [k] of PLAN_ETF) { const v = n(f[`p_${k}`].value); if (v) pl.paylar[k] = v; }
    // getiriler negatif ya da sıfır olabilir; parseLevel işaretsiz çalıştığı için eksiyi ayrıca ele alır
    const g = (v, d) => { const t = String(v).trim(); if (!t) return d; const x = yorum.parseLevel(t.replace(/^[-−]/, '')); return Number.isFinite(x) ? (/^[-−]/.test(t) ? -x : x) : d; };
    pl.yil = Math.min(40, Math.max(1, Math.round(n(f.yil.value)) || 10));
    pl.getiri = Object.fromEntries(['etf', 'altin', 'tl'].map((k) => [k, [0, 1, 2].map((i) => g(f[`g_${k}${i}`].value, PLAN_GETIRI[k][i]))]));
    pl.enf = g(f.enf.value, PLAN_ENF);
    pl.evFiyat = f.ev.value.trim() === '' ? 0 : Math.max(0, g(f.ev.value, PLAN_EV));
    pl.evArtis = g(f.evArtis.value, PLAN_EV_ARTIS);
    pl.evTL = f.evTL.checked;
    if (pl.toplam && pl.etfTutar + pl.altinTutar > pl.toplam) return alert('ETF ve altın tutarlarının toplamı toplam paradan büyük olamaz.');
    if (pl.etfTutar && !Object.keys(pl.paylar).length) return alert("En az bir ETF'e pay ver.");
    S.settings.plan = pl; persist(); dlg.close(); rerender(); toast('Plan kaydedildi ✓');
  };
  const sil = dlg.querySelector('#plSil');
  if (sil) sil.onclick = () => { if (confirm('Plan silinsin mi?')) { delete S.settings.plan; persist(); dlg.close(); rerender(); } };
}

// ---------- Dağılım: ölçere göre bugün ne kaydırılabilir ----------
function olcerCard(root) {
  const O = M.olcer;
  if (!O?.son) { root.append(h(`<section class="card"><h2>Dağılım</h2><p class="muted small">Ölçer verisi henüz yok; bir sonraki veri çekiminde gelir.</p></section>`)); return; }
  const o = O.son, hedef = S.settings.olcerHedef ?? 0.5, T = O.sinama;
  const fb = Object.fromEntries(OLCER_K.map(([k]) => [k, o[k].taban ?? o[k].skor]));
  // barem: bugünün fiyat bazlı puanının geçmiş dağılımındaki yeri (analist görüşü geçmişte olmadığı için hariç)
  const yer = Object.fromEntries(OLCER_K.map(([k]) => [k, T ? yuzdelik(fb[k], T.dagilim[k]) : null]));
  const al = allocation(o, hedef, T ? yer : null), cur = holdingShares();
  const p0 = (x) => `%${num(x * 100, 0)}`;
  const tone = (y) => (y == null ? 'flat' : y >= 0.6 ? 'up' : y <= 0.4 ? 'down' : 'flat');
  const toneS = (sk) => (sk >= 55 ? 'up' : sk <= 45 ? 'down' : 'flat');
  const etiket = (k) => (T ? baremEtiket(fb[k], T.dagilim[k]) : skorEtiket(o[k].skor));
  const ton = (k) => (T ? tone(yer[k]) : toneS(o[k].skor));

  // 1) Cevap: kaydırılabilecek tutarlar
  const tol = Math.max(1000, cur.tot * 0.005);
  const fark = { abd: (al.abd.simdi - cur.abd) * cur.tot, altin: (al.altin.simdi - cur.altin) * cur.tot };
  const yon = { abd: "ABD ETF'lerine", altin: 'Altına' };
  const tile = (k) => { const d = fark[k]; return `<div><span class="label">${yon[k]}</span><b class="${d > tol ? 'up' : d < -tol ? 'down' : ''}">${Math.abs(d) < tol ? '—' : signMoney(d, 'TRY', 0)}</b><span class="muted">öneri ${p0(al[k].simdi)} · sende ${p0(cur[k])}</span></div>`; };
  const ekle = ['abd', 'altin'].filter((k) => fark[k] > tol), fazla = ['abd', 'altin'].filter((k) => fark[k] < -tol);
  const cevap = ekle.length
    ? `TL fonlarından ${ekle.map((k) => `<b>${money(fark[k], 'TRY', 0)}</b> ${k === 'abd' ? "ABD ETF'lerine" : 'altına'}`).join(', ')} kaydırılabilir.`
    : fazla.length ? `${fazla.map((k) => (k === 'abd' ? 'ABD' : 'Altın')).join(' ve ')} payın bugünkü önerinin üstünde; yeni alım için ölçerin yükselmesini bekleyebilirsin.`
      : 'Dağılımın bugünkü öneriyle uyumlu; değişiklik gerekmiyor.';
  const neden = OLCER_K.map(([k, ad]) => `${ad} <b class="${ton(k)}">${lc(etiket(k))}</b>`).join(', ');
  const hizi = T ? (Math.min(yer.abd, yer.altin) <= 0.2 ? 'Ölçerler düşük olduğu için hedefinin şimdilik bir kısmı öneriliyor; yükseldikçe öneri hedefe doğru artar.' : Math.max(yer.abd, yer.altin) >= 0.8 ? 'Ölçerler yüksek; öneri hedefinin tamamına yakın.' : 'Ölçerler yükseldikçe öneri hedefe doğru artar.') : '';

  // 2) Ölçer satırları: puan, geçmişe göre etiket ve geçmiş aralıktaki yeri
  const olcRow = ([k, ad]) => {
    const sk = o[k].skor, dg = T?.dagilim[k];
    const at = (v) => `${Math.max(0, Math.min(100, ((v - dg.min) / (dg.max - dg.min || 1)) * 100))}%`;
    return `<div class="olc-row"><div class="row between"><span><b>${ad}</b> <span class="small ${ton(k)}">${etiket(k)}</span></span><b class="olc-n">${sk}</b></div>
      ${dg ? `<span class="g-range"><s style="left:${at(dg.p20)};right:calc(100% - ${at(dg.p80)})"></s><em style="left:${at(dg.p50)}"></em><i class="${ton(k)}" style="left:${at(fb[k])}"></i></span>
      <span class="g-ends muted"><span>en düşük ${dg.min}</span>${fb[k] !== sk ? `<span>analist hariç ${fb[k]}</span>` : ''}<span>en yüksek ${dg.max}</span></span>`
        : `<span class="g-bar"><i style="width:${sk}%"></i><em style="left:50%"></em></span>`}</div>`;
  };
  const facts = (key, ad) => `<h3>${ad} · ${o[key].skor}</h3><div class="facts">${o[key].faktorler.map((f) => `<div class="fact"><div class="row between"><span>${esc(f.ad)}</span><span class="${f.puan == null ? 'muted' : f.puan > 0.1 ? 'up' : f.puan < -0.1 ? 'down' : 'flat'} small">${f.puan == null ? 'veri yok' : f.puan > 0.1 ? 'olumlu' : f.puan < -0.1 ? 'olumsuz' : 'nötr'}</span></div><span class="f-bar"><i style="${f.puan == null ? 'width:0' : f.puan >= 0 ? `left:50%;width:${f.puan * 50}%` : `left:${50 + f.puan * 50}%;width:${-f.puan * 50}%`}" class="${f.puan >= 0 ? 'pos' : 'neg'}"></i></span><span class="muted small">${esc(f.deger)} — ${esc(f.aciklama)}</span></div>`).join('')}</div>`;

  // 4) Geçmiş sınama: her ölçer için tek cümle, tablo katlanır
  const own = { abd: "ABD ETF'leri", altin: 'Altın', tl: 'TL fonları' }, rk = { abd: 'mevduatı', altin: 'mevduatı', tl: 'doları' };
  const ozet = (k) => { const G = T.getiri[k], hi = G.yuksek[91].isabet, lo = G.dusuk[91].isabet; return `<li>${k === 'tl' ? 'TL ölçeri' : k === 'abd' ? 'ABD ölçeri' : 'Altın ölçeri'} yüksekken ${own[k]} 3 ayda ${rk[k]} <b>%${num(hi * 100, 0)}</b> oranında geçti; düşükken <b>%${num(lo * 100, 0)}</b>.</li>`; };
  const blok = ([k, ad, rakip]) => {
    const G = T.getiri[k], [t1, t2] = G.sinir, now = fb[k];
    const c = now <= t1 ? 'dusuk' : now < t2 ? 'orta' : 'yuksek';
    const ad3 = { dusuk: `Düşük (≤${num(t1, 0)})`, orta: 'Orta', yuksek: `Yüksek (≥${num(t2, 0)})` };
    const r = (b) => { const x = G[b][91]; return `<tr class="${b === c ? 'now' : ''}"><td>${ad3[b]}${b === c ? ' ◂' : ''}</td><td class="${cls(x.getiri)}">${pct(x.getiri, 1)}</td><td class="${cls(x.fark)}">${sgn(x.fark * 100)}</td><td>%${num(x.isabet * 100, 0)}</td></tr>`; };
    return `<h3>${ad}</h3><div class="tbl-wrap"><table class="tbl bt"><thead><tr><th>Ölçer</th><th>3 ay</th><th>${rakip === 'dolar' ? 'Dolara' : 'Mevduata'} fark</th><th>Geçti</th></tr></thead><tbody>${['dusuk', 'orta', 'yuksek'].map(r).join('')}</tbody></table></div>`;
  };
  const hist = T?.gecmis?.length ? T.gecmis : O.gecmis;
  const upd = new Date(O.guncelleme);

  root.append(h(`<section class="card olcer">
    <h2>Bugün ne yapmalı?</h2>
    <p class="lead">${cevap}</p>
    <div class="kpis">${tile('abd')}${tile('altin')}</div>
    <p class="small">${neden}.${hizi ? ` <span class="muted">${hizi}</span>` : ''}</p>
    <p class="muted small">Ölçer: ${dTR(upd.toISOString().slice(0, 10))} ${hhmm(upd)}</p>
  </section>
  <section class="card">
    <h2>Piyasa ölçerleri</h2>
    <p class="muted small">0–100 puan. ${T ? `Çubuk, puanın ${T.baslangic.slice(0, 4)}'ten beri aldığı değerleri gösterir: nokta bugün, gri bant olağan aralık. Etiket bu geçmişe göredir.` : '50 nötr.'}</p>
    ${OLCER_K.map(olcRow).join('')}
    <details class="fold"><summary><h3>Puanlar neye dayanıyor?</h3></summary>
      <p class="muted small">Trend, analist görüşü, ABD faizleri, petrol, dolar, korku endeksi (VIX) ve TL'nin enflasyon üstü getirisi.</p>
      ${facts('abd', 'ABD borsası')}${facts('altin', 'Altın')}${facts('tl', 'TL fonları')}</details>
  </section>
  <section class="card">
    <h2>Risk payın</h2>
    <form class="form inline-form" id="olh"><label>ABD + altına ayırmak istediğin pay (%)<input name="h" inputmode="decimal" value="${num(hedef * 100, 0)}"></label></form>
    <p class="small">Hedef %${num(hedef * 100, 0)}: ABD ETF'leri <b>${p0(al.abd.hedef)}</b>, altın <b>${p0(al.altin.hedef)}</b>, TL fonları ${p0(al.tl.hedef)}. Bugünkü öneri ABD ${p0(al.abd.simdi)}, altın ${p0(al.altin.simdi)}${T ? ' (ölçerler en düşükteyken hedefin dörtte biri, en yüksekteyken tamamı)' : ''}.</p>
    <details class="fold"><summary><h3>ABD payı ETF'lere nasıl bölünür?</h3></summary>
      <div class="etf-list">${o.etfler.map((e, i) => { const pay = al.etf[i].pay * al.abd.simdi; return `<div class="etf-row"><b>${esc(e.kod)}</b><span class="muted small">${esc(e.ad)}</span><span class="chip-s ${e.skor == null ? '' : toneS(e.skor)}">${e.skor ?? '—'}</span><span class="r"><b>${p0(pay)}</b><span class="muted small">${money(pay * cur.tot, 'TRY', 0)}</span></span></div>`; }).join('')}</div>
      <p class="muted small">Puanı yüksek ETF'e daha çok pay düşer.</p></details>
  </section>
  ${T ? `<section class="card">
    <h2>Ölçer geçmişte işe yaradı mı?</h2>
    <p class="muted small">${T.baslangic.slice(0, 4)}'ten bu yana ${T.adet} haftada ölçer yeniden hesaplandı ve sonraki 3 ay ölçüldü.</p>
    <ul class="plain">${OLCER_K.map(([k]) => ozet(k)).join('')}</ul>
    <p class="small">En güvenilir sinyal TL ölçeri. ABD ve altın ölçer düşükken de çoğu dönemde mevduatı geçti; bu yüzden ölçer "ne zaman" değil "ne hızla" sorusuna cevap verir.</p>
    <div id="olch" class="chart" style="min-height:150px"></div><div id="ollg"></div>
    <details class="fold"><summary><h3>Ayrıntılı sonuçlar</h3></summary>
      <p class="muted small">◂ bugünün dilimi. Getiriler TL bazlı, fark yüzde puan; "geçti" o dilimdeki haftaların kaçında rakibinden iyi gittiğidir. Analist görüşü geçmişte olmadığından sınamaya girmedi; ABD tarafı SMH, IGV, CIBR ve QQQM'den hesaplandı.</p>
      ${OLCER_K.map(blok).join('')}</details>
  </section>` : ''}
  <p class="muted small foot">Kural tabanlı bir özettir, yatırım tavsiyesi değildir. Kararını kademeli ve kendi risk sınırların içinde ver.</p>`));
  const f = root.querySelector('#olh');
  f.onsubmit = (e) => e.preventDefault();
  f.h.onchange = () => { const v = parseNum(f.h.value); if (v >= 0 && v <= 100) { S.settings.olcerHedef = v / 100; persist(); rerender(); } };
  if (T) {
    const ser = [['ABD borsası', 1, 'var(--s1)'], ['Altın', 2, 'var(--s4)'], ['TL fonları', 3, 'var(--s11)']].map(([name, i, color]) => ({ name, color, points: hist.map((r) => [r[0], r[i]]) }));
    requestAnimationFrame(() => lineChart(root.querySelector('#olch'), ser, { height: 150, fmtY: (v) => num(v, 0), fmtTip: (v) => num(v, 0) }));
    root.querySelector('#ollg').innerHTML = legend(ser);
  }
}

// ---------- Faiz: TCMB ve Fed patikasına göre 12 ayda TL fonu ile dolarda beklemenin karşılaştırması ----------
// Senaryolar otomatik: Baz = TCMB Piyasa Katılımcıları Anketi'nin 12 ay sonrası ortancası; Hızlı indirim = ortanca − 1,5 standart sapma;
// Sıkı / şok = ortanca + anketin son 24 sonuçlanmış tahmindeki tipik ıskası (en az 1,5 standart sapma). Veri yoksa sabit değerler.
const FAIZ_VARSAYILAN = [
  { ad: 'Hızlı indirim', tcmbSon: 26, enf: 0.22, kur: 0.15 },
  { ad: 'Baz', tcmbSon: 30, enf: 0.25, kur: 0.2 },
  { ad: 'Sıkı / şok', tcmbSon: 40, enf: 0.33, kur: 0.32 },
];
const AY_ADI = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const ayTR = (ay) => { const [y, m] = ay.split('-'); return `${AY_ADI[+m - 1]} ${y}`; };
function faizBeklenti(usdNow) {
  const B = M.beklenti;
  const g = B?.tr?.gecmis, son = g?.[g.length - 1];
  const fedV = B?.fed?.vadeli || [];
  const fed12 = fedV[11]?.[1] ?? fedV[fedV.length - 1]?.[1] ?? null;
  if (!son || !usdNow) return { fed12, fedV };
  const [ay, t, e, u, tS, eS, uS] = son;
  const sp = B.tr.sapma || {};
  const genis = (s, iska) => Math.max(1.5 * (s || 0), iska || 0);
  const kur = (x) => x / usdNow - 1;
  const sen = [
    { ad: 'Hızlı indirim', tcmbSon: t - 1.5 * (tS || 2), enf: (e - 1.5 * (eS || 2)) / 100, kur: kur(u - 1.5 * (uS || u * 0.02)) },
    { ad: 'Baz', tcmbSon: t, enf: e / 100, kur: kur(u) },
    { ad: 'Sıkı / şok', tcmbSon: t + genis(tS, sp.tcmb), enf: (e + genis(eS, sp.tufe)) / 100, kur: kur(u * (1 + Math.max(1.5 * (uS || 0) / u, sp.usd || 0, 0.03))) },
  ].map((x) => ({ ...x, tcmbSon: Math.round(x.tcmbSon * 4) / 4, enf: Math.round(x.enf * 1000) / 1000 }));
  // 12 ay önceki anket ve bugün gerçekleşen
  const once = g.find((r) => r[0] === (() => { const [y, m] = ay.split('-').map(Number); return `${y - 1}-${String(m).padStart(2, '0')}`; })());
  return { ay, t, e, u, sen, sp, once, fed12, fedV };
}
function faizCard(root) {
  const tr = M.olcer?.tr || {};
  const tcmb = tr.tcmb ?? 36, mev = tr.mevduat ?? (tr.mevduatNet != null ? (tr.mevduatNet / 0.825) * 100 : tcmb), fed = tr.fed ?? 4;
  const usdNow = C.usdNow;
  const bk = faizBeklenti(usdNow);
  const oto = bk.sen || FAIZ_VARSAYILAN;
  // v:2 → otomatik senaryolar döneminde kaydedilmiş elle değerler (eskileri sabit varsayımların üstüne yazılmıştı)
  const fs = S.settings.faiz?.v === 2 ? S.settings.faiz : {};
  const elle = !!(fs.s?.some(Boolean) || fs.fedSon != null);
  const sen = oto.map((d, i) => ({ ...d, ...(fs.s?.[i] || {}), ad: d.ad }));
  const fedSon = fs.fedSon ?? bk.fed12 ?? Math.max(0, fed - 0.5);
  const dg = M.olcer?.sinama?.dagilim?.tl;
  const cur = holdingShares(), tlTut = cur.tot * cur.tl;
  const res = sen.map((x) => ({ ...x, ...faizSenaryo({ tcmb, tcmbSon: x.tcmbSon, mevFark: mev - tcmb, vergi: S.settings.tax, enf: x.enf, kur: x.kur, fed, fedSon }) }));
  const i = [0, 1, 2].includes(ui.faizSen) ? ui.faizSen : 1, r = res[i];
  const tlKazanc = tlTut * r.tlNet, usdKazanc = tlTut * r.dolarTL;
  const kazanan = r.fark >= 0;
  const maxG = Math.max(r.tlNet, r.dolarTL, 0.01);
  const bar = (ad, g, tut, c) => `<div class="cmp-row"><div class="row between"><span>${ad}</span><b class="${cls(g)}">${pct(g, 1)}${tlTut > 0 ? ` <span class="muted small">${signMoney(tut, 'TRY', 0)}</span>` : ''}</b></div><span class="cmp-bar"><i style="width:${Math.max(0, (g / maxG) * 100)}%;background:${c}"></i></span></div>`;
  const tdS = (f) => res.map((x) => `<td>${f(x)}</td>`).join('');
  const tufeSon = tr.tufeYillik != null ? tr.tufeYillik * 100 : null;
  const aciklama = ['anket ortancasının altı: beklentiden hızlı dezenflasyon ve indirim', 'piyasa katılımcılarının ortanca beklentisi', 'anketin son iki yıldaki tipik ıskası kadar kötüsü'];

  const beklentiKutu = bk.sen ? `
    <div class="fz-bek">
      <div class="row between fz-bek-bas"><b>Piyasa beklentisi · 12 ay sonra</b><span class="muted small">${ayTR(bk.ay)} anketi</span></div>
      <div class="vx-bilgi fz-dort">
        <div><span class="label">TCMB faizi</span><b>%${num(bk.t, 1)}</b><span class="muted">bugün %${num(tcmb, 1)}</span></div>
        <div><span class="label">Enflasyon</span><b>%${num(bk.e, 1)}</b><span class="muted">${tufeSon != null ? `son %${num(tufeSon, 1)}` : 'yıllık'}</span></div>
        <div><span class="label">Dolar/TL</span><b>${num(bk.u, 2)}</b><span class="muted">${usdNow ? `bugün ${num(usdNow, 2)}` : ''}</span></div>
        <div><span class="label">Fed faizi</span><b>${bk.fed12 != null ? `%${num(bk.fed12, 2)}` : '—'}</b><span class="muted">bugün %${num(fed, 2)}</span></div>
      </div>
    </div>` : '';

  // Geçen yılın anketi ne bekliyordu, ne oldu
  const o = bk.once;
  const isabet = o ? (() => {
    const satir = (ad, bek, ger, f, fark) => `<tr><td>${ad}</td><td>${f(bek)}</td><td><b>${ger != null ? f(ger) : '—'}</b></td><td class="${ger == null ? '' : fark(bek, ger) > 0 ? 'down' : fark(bek, ger) < 0 ? 'up' : ''}">${ger != null ? sgn(fark(bek, ger), 1) : ''}</td></tr>`;
    const yuz = (x) => `%${num(x, 1)}`;
    const sp = bk.sp || {};
    return `<details class="fold"><summary><h3>Beklenen ve gerçekleşen</h3></summary>
      <p class="muted small">${ayTR(o[0])} anketinde 12 ay sonrası için beklenen ile bugünkü değerler.</p>
      <div class="tbl-wrap"><table class="tbl fz-out"><thead><tr><th></th><th>Beklenen</th><th>Gerçekleşen</th><th>Fark</th></tr></thead><tbody>
        ${satir('TCMB faizi', o[1], tcmb, yuz, (b, g) => g - b)}
        ${satir('Enflasyon', o[2], tufeSon, yuz, (b, g) => g - b)}
        ${satir('Dolar/TL', o[3], usdNow, (x) => num(x, 2), (b, g) => (g / b - 1) * 100)}
      </tbody></table></div>
      ${sp.adet ? `<p class="small">Son ${sp.adet} sonuçlanmış ankette 12 ay sonrası tahmini, gerçekleşenden ortanca olarak faizde <b>${num(sp.tcmb, 1)} puan</b>, enflasyonda <b>${num(sp.tufe, 1)} puan</b>, dolar/TL'de <b>%${num(sp.usd * 100, 1)}</b> saptı. "Sıkı / şok" senaryosu bu ıskayı esas alır.</p>` : ''}
      <p class="muted small">Fark sütununda kırmızı, gerçekleşenin beklenenden yüksek (TL için kötü) olduğunu gösterir. Enflasyonda son açıklanan yıllık TÜFE kullanılır.</p>
    </details>`;
  })() : '';

  root.append(h(`<section class="card faiz">
    <h2>Faizler değişirse?</h2>
    <p class="muted small">Bugün TCMB %${num(tcmb, 1)}, mevduat %${num(mev, 1)}, Fed %${num(fed, 2)}. Bir senaryo seç; 12 ay sonra TL fonlarında kalmakla doları tutmayı karşılaştırır.</p>
    ${beklentiKutu}
    <div class="seg full fz-seg" role="group" aria-label="Senaryo">${res.map((x, j) => `<button type="button" data-fz="${j}" class="${j === i ? 'on' : ''}">${esc(x.ad)}</button>`).join('')}</div>
    <p class="chips-line muted small">TCMB %${num(tcmb, 0)} → <b>%${num(r.tcmbSon, 1)}</b> · enflasyon <b>%${num(r.enf * 100, 0)}</b> · dolar/TL <b>${r.kur >= 0 ? '+' : '−'}%${num(Math.abs(r.kur) * 100, 0)}</b>${usdNow ? ` (${num(usdNow * (1 + r.kur), 2)})` : ''}</p>
    ${bk.sen && !(elle && fs.s?.[i]) ? `<p class="muted small fz-acik">${aciklama[i]}</p>` : ''}
    <p class="lead">${kazanan ? 'TL fonlarında kalmak' : 'Doları tutmak'} <b class="${kazanan ? 'up' : 'down'}">${num(Math.abs(r.fark) * 100, 1)} puan</b> daha kazançlı.</p>
    ${bar('TL fonu / mevduat', r.tlNet, tlKazanc, 'var(--s3)')}
    ${bar('Dolarda bekleme', r.dolarTL, usdKazanc, 'var(--s1)')}
    <p class="small">TL fonlarının enflasyona göre getirisi <b class="${cls(r.reel)}">${pct(r.reel, 1)}</b>.${dg ? ` 12 ay sonra TL ölçeri ${r.tlOlcer}: <b>${lc(baremEtiket(r.tlOlcer, dg))}</b>.` : ''}</p>
    ${tlTut > 0 ? `<p class="muted small">Tutarlar bugünkü TL fonların (${money(tlTut, 'TRY', 0)}) için, stopaj sonrası.</p>` : ''}
    ${isabet}
    <details class="fold"><summary><h3>Varsayımları değiştir</h3></summary>
      ${elle ? '<p class="small"><b>Kendi değerlerin kullanılıyor.</b> Otomatik beklentilere dönmek için "Otomatiğe dön"e bas.</p>' : bk.sen ? '<p class="muted small">Değerler her gün otomatik güncellenir. Değiştirirsen senin değerlerin kullanılır.</p>' : ''}
      <form id="fzf" class="form">
        <label>${esc(r.ad)}: TCMB faizi 12 ay sonra (%)<input name="t" inputmode="decimal" value="${num(r.tcmbSon, 1)}"></label>
        <label>Yıllık enflasyon (%)<input name="e" inputmode="decimal" value="${num(r.enf * 100, 1)}"></label>
        <label>Dolar/TL artışı (%)<input name="k" inputmode="decimal" value="${num(r.kur * 100, 1)}"></label>
        <label>Fed faizi 12 ay sonra (%, tüm senaryolar)<input name="fed" inputmode="decimal" value="${num(fedSon, 2)}"></label>
        <div class="row gap"><button class="btn" type="submit">Hesapla</button><button class="btn ghost" type="button" id="fzr">${bk.sen ? 'Otomatiğe dön' : 'Varsayılana dön'}</button></div>
      </form></details>
    <details class="fold"><summary><h3>Üç senaryo yan yana</h3></summary>
      <div class="tbl-wrap"><table class="tbl fz-out"><thead><tr><th>12 ayda</th>${res.map((x) => `<th>${esc(x.ad.split(' ')[0])}</th>`).join('')}</tr></thead><tbody>
        <tr><td>TCMB sonra</td>${tdS((x) => `%${num(x.tcmbSon, 1)}`)}</tr>
        <tr><td>Enflasyon</td>${tdS((x) => `%${num(x.enf * 100, 1)}`)}</tr>
        <tr><td>Dolar/TL</td>${tdS((x) => (usdNow ? num(usdNow * (1 + x.kur), 2) : pct(x.kur, 0)))}</tr>
        <tr><td>TL fonu (net)</td>${tdS((x) => `<b class="${cls(x.tlNet)}">${pct(x.tlNet, 1)}</b>`)}</tr>
        <tr><td>Dolarda (TL)</td>${tdS((x) => pct(x.dolarTL, 1))}</tr>
        <tr><td>TL − dolar (puan)</td>${tdS((x) => `<b class="${cls(x.fark)}">${sgn(x.fark * 100)}</b>`)}</tr>
        <tr><td>Reel</td>${tdS((x) => `<span class="${cls(x.reel)}">${pct(x.reel, 1)}</span>`)}</tr>
        <tr><td>TL ölçeri sonra</td>${tdS((x) => `<b>${x.tlOlcer}</b>`)}</tr>
      </tbody></table></div></details>
    <p class="muted small">Faizler bugünden seçtiğin seviyeye 12 ayda kademeli gider. Para piyasası fonları faiz değişimini birkaç haftada yansıtır; uzun vadeli tahvil fonları indirimde değer kazanır. Hisse ve altın getirisi dahil değildir.${bk.sen ? ` Kaynak: TCMB Piyasa Katılımcıları Anketi (EVDS, 12 ay sonrası ortanca)${bk.fed12 != null ? ' ve Fed fonları vadeli işlemleri' : ''}; her gün otomatik güncellenir.` : ''} Yatırım tavsiyesi değildir.</p>
  </section>`));
  root.querySelectorAll('[data-fz]').forEach((b) => (b.onclick = () => { ui.faizSen = +b.dataset.fz; rerender(); }));
  const form = root.querySelector('#fzf');
  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form), v = (k, def) => { const x = parseNum(fd.get(k)); return Number.isFinite(x) ? x : def; };
    const s = [0, 1, 2].map((j) => fs.s?.[j] || null);
    const yeni = { tcmbSon: v('t', r.tcmbSon), enf: v('e', r.enf * 100) / 100, kur: v('k', r.kur * 100) / 100 };
    const ayni = Math.abs(yeni.tcmbSon - oto[i].tcmbSon) < 0.05 && Math.abs(yeni.enf - oto[i].enf) < 0.0005 && Math.abs(yeni.kur - oto[i].kur) < 0.0005;
    s[i] = ayni ? null : yeni;
    const fedYeni = v('fed', fedSon);
    S.settings.faiz = { v: 2, s, ...(bk.fed12 == null || Math.abs(fedYeni - bk.fed12) >= 0.005 ? { fedSon: fedYeni } : {}) };
    persist(); rerender();
  };
  root.querySelector('#fzr').onclick = () => { delete S.settings.faiz; persist(); rerender(); };
}

// ---------- Birikim: portföy belli bir süre sonra ne olur ----------
function birikimCard(root) {
  const sc = { ...scenarioDefaults(), ...(S.scenario || {}) };
  sc.perFund = { ...scenarioDefaults().perFund, ...(S.scenario?.perFund || {}) };
  const L = C.last;
  const tot = C.states.reduce((a, x) => a + x.s.value, 0) || 1;
  const base = C.states.reduce((a, x) => a + (x.s.value / tot) * (sc.perFund[x.f.code] ?? 0), 0);
  const scen = [['Kötü', base - sc.spread, 'var(--s2)'], ['Beklenen', base, 'var(--s1)'], ['İyi', base + sc.spread, 'var(--s3)']];
  const usdNowVal = L.valueUsd;
  const res = scen.map(([n, a, c]) => ({ n, a, c, ...projectScenario({ start: L.value, annual: a, months: sc.months, monthly: sc.monthly, taxRate: S.settings.tax, costBase: L.cost }) }));
  const mt = sc.target ? monthsToTarget({ start: L.value, annual: base, monthly: sc.monthly, target: sc.target }) : null;
  const B = res[1], defl = Math.pow(1 + sc.inflation, sc.months / 12), yatirilan = L.value + sc.monthly * sc.months;
  const reel = (r) => (yatirilan ? r.value / defl / yatirilan - 1 : null);
  const usdG = (r) => (usdNowVal ? (r.value - sc.monthly * sc.months) / sc.usdEnd / usdNowVal - 1 : null);
  const sure = sc.months % 12 === 0 ? `${sc.months / 12} yıl` : `${sc.months} ay`;

  root.append(h(`<section class="card">
    <h2>${sure} sonra portföyün</h2>
    <div class="big">${money(B.value, 'TRY', 0)}</div>
    <div class="sub muted">kötü ${money(res[0].value, 'TRY', 0)} · iyi ${money(res[2].value, 'TRY', 0)}</div>
    <div class="kpis">
      <div><span class="label">Net kâr</span><b class="${cls(B.net)}">${signMoney(B.net, 'TRY', 0)}</b><span class="muted">stopaj sonrası</span></div>
      <div><span class="label">Dolar karşılığı</span><b>${money(B.value / sc.usdEnd, 'USD', 0)}</b><span class="${cls(usdG(B))}">${pct(usdG(B), 1)} dolar bazında</span></div>
      <div><span class="label">Bugünün parasıyla</span><b>${money(B.value / defl, 'TRY', 0)}</b><span class="${cls(reel(B))}">${pct(reel(B), 1)} enflasyona göre</span></div>
      <div><span class="label">Yıllık getiri varsayımı</span><b>${pct(base, 1)}</b><span class="muted">±${num(sc.spread * 100, 0)} puan</span></div>
    </div>
    ${sc.target ? `<p>${money(sc.target, 'TRY', 0)} hedefine ${mt == null ? 'bu varsayımlarla 50 yılda ulaşılamıyor' : mt === 0 ? 'zaten ulaştın' : `<b>${mt} ay</b> sonra (${dTR(addDays(C.today, Math.round(mt * 30.44)))}) ulaşılır`}.</p>` : ''}
    <div id="ch4" class="chart"></div><div id="lg4"></div>
    <details class="fold"><summary><h3>Varsayımları değiştir</h3></summary>
      <p class="muted small">Fonların beklenen getirisi varsayılan olarak son 1 yıllık performanslarından gelir.</p>
      <form id="scf" class="form">
        <label>Süre (ay)<input name="months" inputmode="numeric" value="${sc.months}"></label>
        <label>Aylık ek yatırım (₺)<input name="monthly" inputmode="decimal" value="${num(sc.monthly, 0)}"></label>
        <label>Kötü/iyi senaryo farkı (± yıllık puan)<input name="spread" inputmode="decimal" value="${num(sc.spread * 100, 1)}"></label>
        <label>Dönem sonu dolar/TL<input name="usdEnd" inputmode="decimal" value="${num(sc.usdEnd, 2)}"></label>
        <label>Beklenen yıllık enflasyon (%)<input name="inflation" inputmode="decimal" value="${num(sc.inflation * 100, 1)}"></label>
        <label>Hedef değer (₺, isteğe bağlı)<input name="target" inputmode="decimal" value="${sc.target ? num(sc.target, 0) : ''}"></label>
        <fieldset><legend>Fonların beklenen yıllık getirisi (%)</legend>
          ${C.states.map(({ f }) => `<label>${esc(f.code)}<input name="f_${esc(f.code)}" inputmode="decimal" value="${num((sc.perFund[f.code] ?? 0) * 100, 1)}"></label>`).join('')}
        </fieldset>
        <div class="row gap"><button class="btn" type="submit">Hesapla</button><button class="btn ghost" type="button" id="screset">Varsayılana dön</button></div>
      </form></details>
    <details class="fold"><summary><h3>Üç senaryo yan yana</h3></summary>
      <div class="tbl-wrap"><table class="tbl fz-out"><thead><tr><th></th>${res.map((r) => `<th>${r.n}</th>`).join('')}</tr></thead><tbody>
        <tr><td>Yıllık getiri</td>${res.map((r) => `<td>${pct(r.a, 1)}</td>`).join('')}</tr>
        <tr><td>Değer (₺)</td>${res.map((r) => `<td>${compact(r.value, 1e4)}</td>`).join('')}</tr>
        <tr><td>Net kâr (₺)</td>${res.map((r) => `<td class="${cls(r.net)}">${r.net < 0 ? '−' : '+'}${compact(Math.abs(r.net), 1e4)}</td>`).join('')}</tr>
        <tr><td>Dolar bazlı</td>${res.map((r) => `<td class="${cls(usdG(r))}">${pct(usdG(r), 1)}</td>`).join('')}</tr>
        <tr><td>Reel</td>${res.map((r) => `<td class="${cls(reel(r))}">${pct(reel(r), 1)}</td>`).join('')}</tr>
      </tbody></table></div>
      <p class="muted small">Dolar bazında getiri ek yatırımlar düşülerek hesaplanır. Stopaj yalnızca kâra uygulanır (%${num(S.settings.tax * 100, 1)}).</p></details>
  </section>`));

  const form = root.querySelector('#scf');
  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const perFund = {};
    for (const { f } of C.states) { const v = parseNum(fd.get('f_' + f.code)); if (Number.isFinite(v)) perFund[f.code] = v / 100; }
    const t = parseNum(fd.get('target'));
    S.scenario = {
      months: Math.max(1, Math.min(360, Math.round(parseNum(fd.get('months')) || 12))),
      monthly: parseNum(fd.get('monthly')) || 0,
      spread: (parseNum(fd.get('spread')) || 0) / 100,
      usdEnd: parseNum(fd.get('usdEnd')) || sc.usdEnd,
      inflation: Number.isFinite(parseNum(fd.get('inflation'))) ? parseNum(fd.get('inflation')) / 100 : sc.inflation,
      target: Number.isFinite(t) && t > 0 ? t : null,
      perFund,
    };
    persist(); rerender();
  };
  root.querySelector('#screset').onclick = () => { S.scenario = null; persist(); rerender(); };
  const toDate = (i) => addDays(C.today, Math.round(i * 30.44));
  const ser = res.map((r) => ({ name: r.n, color: r.c, points: r.path.map(([i, v]) => [toDate(i), v]) }));
  requestAnimationFrame(() => lineChart(root.querySelector('#ch4'), ser, { fmtY: compact, fmtTip: (v) => money(v, 'TRY', 0) }));
  root.querySelector('#lg4').innerHTML = legend(ser);
}

// ---------- DİĞER VARLIKLAR ----------
// ---------- YORUMLAR: takip edilen yorumcunun önerileri (yalnızca bu telefonda) ----------
const yFmt = (v) => (v == null ? '—' : num(v, Math.abs(v) >= 1000 || Number.isInteger(v) ? 0 : Math.abs(v) < 1 ? 4 : 2));
const yList = (a) => (a || []).map(yFmt).join(' / ');
const yListIn = (a) => (a || []).map((v) => num(v, Number.isInteger(v) ? 0 : Math.abs(v) < 1 ? 4 : 2)).join('; ');
const yorumcu = () => S.settings.yorumcu || 'Tunç Şatıroğlu';

function yorumHeld() {
  const codes = new Set(S.funds.map((f) => f.code.toUpperCase()));
  const gold = C?.last ? holdingShares().altin > 0 : false;
  return (o) => {
    const t = (o.sembol || '').split(':').pop();
    return codes.has(t) || codes.has(o.varlik.toUpperCase()) || (gold && /GOLD|ALTIN/i.test(`${o.sembol} ${o.varlik}`));
  };
}

function yorumPrices(list) {
  const f = ui.yFiyat;
  // daha önce sembolsüz kaydedilmiş, ama artık ada göre izlenebilen öneriler (ör. SpaceX → NASDAQ:SPCX)
  let doldu = false;
  for (const y of S.yorumlar || []) for (const o of y.oneriler || []) if (!o.sembol) { const s = yorum.adSembol(o.varlik); if (s) { o.sembol = s; doldu = true; } }
  if (doldu) { persist(); ui.yFiyat = null; }
  if (ui.yFiyat && (ui.yFiyat.yukleniyor || Date.now() - ui.yFiyat.t < 5 * 60e3)) return ui.yFiyat.data || {};
  const syms = [...new Set(list.flatMap((y) => y.oneriler.map((o) => o.sembol)).filter(Boolean))];
  if (!syms.length) return {};
  ui.yFiyat = { t: Date.now(), yukleniyor: true, data: f?.data || {} };
  yorum.fetchPrices(syms).then((data) => {
    ui.yFiyat = { t: Date.now(), data };
    let changed = false;
    for (const y of S.yorumlar) for (const o of y.oneriler) if (o.sembol && data[o.sembol]) changed = yorum.trackSeen(o, data[o.sembol]) || changed;
    if (changed) persist();
    if (tab === 'yorum') rerender();
  });
  return ui.yFiyat.data;
}

function yorumTab(root) {
  const list = (S.yorumlar || []).slice().sort((a, b) => (a.tarih < b.tarih ? 1 : a.tarih > b.tarih ? -1 : b.eklenme - a.eklenme));
  const today = todayISO();
  const prices = yorumPrices(list);
  const held = yorumHeld();
  const key = yorum.getKey();
  const bugunku = list.find((y) => y.tarih === today);

  // Son 30 günün karnesi (yalnızca al/sat önerileri)
  const son30 = list.filter((y) => daysBetween(y.tarih, today) <= 30).flatMap((y) => y.oneriler.filter((o) => o.yon === 'al' || o.yon === 'sat'));
  const ds = son30.map((o) => yorum.durum(o, prices[o.sembol]?.fiyat).etiket);
  const say = (k) => ds.filter((x) => x === k).length;

  root.append(h(`<section class="card">
    <div class="row between"><h2>${esc(yorumcu())}</h2>${bugunku ? '<span class="pill up small">Bugün eklendi ✓</span>' : ''}</div>
    <p class="muted small">Gönderinin metnini, ekran görüntüsünü ya da sana verilen yorum bağlantısını ekle. Kaydetmeden önce kontrol edersin.</p>
    <button class="btn full" id="yEkle">Yorum ekle</button>
    <p class="muted small y-key">${key ? `Seviyeler Claude ile çıkarılır · <button type="button" class="link" id="yKey">Anahtarı değiştir</button>` : `Otomatik çıkarma için Anthropic API anahtarı gerekir. <button type="button" class="link" id="yKey">Anahtarı gir</button> · Anahtarsız da elle ekleyebilirsin.`}</p>
    ${son30.length ? `<div class="kpis y-karne">
      <div><span class="label">Son 30 gün</span><b>${son30.length}</b><span class="muted">al/sat önerisi</span></div>
      <div><span class="label">Hedefe ulaşan</span><b class="up">${say('tamam') + say('kismi')}</b><span class="muted">${say('tamam')} tümü · ${say('kismi')} ilk hedef</span></div>
      <div><span class="label">Stop çalışan</span><b class="down">${say('stop')}</b><span class="muted">açık: ${say('acik')}</span></div>
    </div><p class="muted small">Hedef ve stop, uygulamayı açtığın günlerde görülen en yüksek/en düşük fiyata göre izlenir.</p>` : ''}
  </section>`));
  root.querySelector('#yEkle').onclick = () => yorumForm(null);
  root.querySelector('#yKey').onclick = yorumKeySheet;

  if (!list.length) {
    root.append(h(`<section class="card empty bos"><span class="bos-ikon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z"/><path d="M8 9h8"/><path d="M8 13h5"/></svg></span><b>Henüz yorum yok</b><p>İlk yorumu ekleyince öneriler, güncel fiyata uzaklıkları ve hedef/stop durumu burada görünür.</p></section>`));
  }
  const kart = (y) => {
    const rows = y.oneriler.slice().sort((a, b) => (held(b) - held(a)) || ((b.yon === 'al' || b.yon === 'sat') - (a.yon === 'al' || a.yon === 'sat')));
    return `<section class="card y-card" data-id="${esc(y.id)}">
      <div class="row between"><h2>${dTR(y.tarih)}</h2><span class="muted small">${esc(y.kaynak || yorumcu())}</span></div>
      ${y.ozet ? `<p class="y-ozet">${esc(y.ozet)}</p>` : ''}
      ${rows.map((o) => {
        const p = prices[o.sembol];
        const d = yorum.durum(o, p?.fiyat);
        const yonCls = o.yon === 'al' ? 'up' : o.yon === 'sat' ? 'down' : 'flat';
        const lv = [];
        if (o.giris != null) lv.push(`Giriş <b>${yFmt(o.giris)}</b>`);
        if (o.hedef?.length) lv.push(`Hedef <b>${yList(o.hedef)}</b>${d.hedefUz != null ? ` <span class="${cls(o.yon === 'sat' ? -d.hedefUz : d.hedefUz)}">(${pct(d.hedefUz, 1)})</span>` : ''}`);
        if (o.stop != null) lv.push(`Stop <b>${yFmt(o.stop)}</b>${d.stopUz != null ? ` <span class="muted">(${pct(d.stopUz, 1)})</span>` : ''}`);
        const sr = [];
        if (o.destek?.length) sr.push(`Destek ${yList(o.destek)}`);
        if (o.direnc?.length) sr.push(`Direnç ${yList(o.direnc)}`);
        const st = (o.yon === 'al' || o.yon === 'sat') && (o.hedef?.length || o.stop != null) ? `<span class="y-st ${d.etiket}">${yorum.DURUM_AD[d.etiket]}</span>` : '';
        return `<div class="y-row">
          <div class="row between"><span class="y-ad"><b>${esc(o.varlik)}</b>${held(o) ? '<span class="tag">Portföyünde</span>' : ''}</span><span class="pill ${yonCls} y-yon">${yorum.yonAd(o.yon)}</span></div>
          <div class="row between small"><span class="muted">${p ? `Şimdi <b class="y-px">${yFmt(p.fiyat)}</b>${p.degisim != null ? ` <span class="${cls(p.degisim)}">${pct(p.degisim)}</span>` : ''}` : o.sembol ? 'fiyat alınamadı' : 'fiyat takibi yok'}${o.vade ? ` · ${esc(o.vade)}` : ''}</span>${st}</div>
          ${lv.length ? `<div class="y-lv small">${lv.map((x) => `<span>${x}</span>`).join(' · ')}</div>` : ''}
          ${sr.length ? `<div class="muted small">${sr.join(' · ')}</div>` : ''}
          ${o.not ? `<div class="muted small y-not">${esc(o.not)}</div>` : ''}
        </div>`;
      }).join('') || '<p class="muted small">Bu yorumda somut öneri yok.</p>'}
      <div class="row gap y-act"><button type="button" class="link" data-yd="${esc(y.id)}">Düzenle</button><button type="button" class="link danger" data-ys="${esc(y.id)}">Sil</button></div>
    </section>`;
  };
  const yeni = list.slice(0, 5), eski = list.slice(5);
  root.append(h(yeni.map(kart).join('') + (eski.length ? `<details class="fold card"><summary><h3>Daha eski yorumlar (${eski.length})</h3></summary>${eski.map(kart).join('')}</details>` : '')
    + (list.length ? `<p class="muted small foot">Öneriler ${esc(yorumcu())}'nun yorumlarından çıkarılmıştır; seviyeleri kaynağıyla karşılaştır. Yatırım tavsiyesi değildir. Veriler yalnızca bu telefonda ve şifreli yedeğinde durur.</p>` : '')));
  root.querySelectorAll('[data-yd]').forEach((b) => (b.onclick = () => yorumForm(S.yorumlar.find((y) => y.id === b.dataset.yd))));
  root.querySelectorAll('[data-ys]').forEach((b) => (b.onclick = () => {
    const y = S.yorumlar.find((x) => x.id === b.dataset.ys);
    if (!y || !confirm(`${dTR(y.tarih)} tarihli yorum silinsin mi?`)) return;
    S.yorumlar = S.yorumlar.filter((x) => x !== y); persist(); rerender();
  }));
}

// Yapıştırılan metin hazır yorum bağlantısı/kodu mu? (Safari'den uygulamaya bağlantı geçmediği için)
function yorumKodu(text) {
  const t = String(text || '').trim();
  const m = t.match(/#yorum=([A-Za-z0-9_-]+)/) || t.match(/^([A-Za-z0-9_-]{80,})$/);
  if (!m) return null;
  try { const p = store.decodeShare(m[1]); return p?.tip === 'yorum' ? p : null; } catch { return null; }
}

function yorumKeySheet() {
  const body = h(`<form class="form" id="ykf">
    <p class="small">Anahtar yalnızca bu telefonda saklanır; yedeğe ve GitHub'a gitmez. İstek doğrudan telefondan Anthropic'e gider. Yorum başına maliyet birkaç senttir.</p>
    <p class="small muted">Anahtarı <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">Anthropic Console → API Keys</a> sayfasından oluştur. Hesabında kredi olmalı.</p>
    <label>Anthropic API anahtarı<input name="k" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-…" value=""></label>
    <label>Yorumcu adı<input name="ad" value="${esc(yorumcu())}"></label>
    <button class="btn full" type="submit">Kaydet</button>
    ${yorum.getKey() ? '<button class="btn ghost full danger" type="button" id="ykSil">Anahtarı sil</button>' : ''}
  </form>`);
  const dlg = sheet('Yorum ayarları', body);
  const f = dlg.querySelector('#ykf');
  f.onsubmit = (e) => {
    e.preventDefault();
    const k = f.k.value.trim();
    if (k) yorum.setKey(k);
    S.settings.yorumcu = f.ad.value.trim() || 'Tunç Şatıroğlu';
    persist(); dlg.close(); rerender();
    toast(k ? 'Anahtar kaydedildi ✓' : 'Kaydedildi ✓');
  };
  const sil = dlg.querySelector('#ykSil');
  if (sil) sil.onclick = () => { yorum.setKey(''); dlg.close(); rerender(); toast('Anahtar silindi'); };
}

// Ekleme/düzenleme: 1) metin ve görüntülerden çıkar  2) kontrol et ve kaydet
function yorumForm(mevcut) {
  if (mevcut) return yorumReview(mevcut);
  const imgs = [];
  const body = h(`<div class="form">
    <label>Gönderi metni ya da sana verilen yorum bağlantısı<textarea name="t" rows="6" placeholder="Metni ya da bağlantıyı buraya yapıştır"></textarea></label>
    <label class="y-file">Ekran görüntüleri (isteğe bağlı)<input type="file" accept="image/*" multiple></label>
    <div class="y-thumbs"></div>
    <p class="muted small" id="yMsg"></p>
    <button class="btn full" type="button" id="yCik" ${yorum.getKey() ? '' : 'disabled'} data-key="${yorum.getKey() ? 1 : ''}">Seviyeleri çıkar</button>
    ${yorum.getKey() ? '' : '<p class="muted small">Otomatik çıkarma için önce anahtarı gir.</p>'}
    <button class="btn ghost full" type="button" id="yElle">Elle doldur</button>
  </div>`);
  const dlg = sheet('Yorum ekle', body);
  const ta = dlg.querySelector('textarea'), msg = dlg.querySelector('#yMsg'), btn = dlg.querySelector('#yCik');
  const thumbs = dlg.querySelector('.y-thumbs');
  const drawThumbs = () => {
    thumbs.innerHTML = imgs.map((g, i) => `<span class="y-thumb"><img src="${g.onizleme}" alt="Ekran görüntüsü ${i + 1}"><button type="button" aria-label="Kaldır" data-rm="${i}">✕</button></span>`).join('');
    thumbs.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { imgs.splice(+b.dataset.rm, 1); drawThumbs(); }));
  };
  dlg.querySelector('input[type=file]').onchange = async (e) => {
    msg.textContent = 'Görüntüler hazırlanıyor…';
    for (const f of [...e.target.files].slice(0, 8 - imgs.length)) { try { imgs.push(await yorum.prepImage(f)); } catch { /* okunamayan dosya */ } }
    e.target.value = ''; msg.textContent = ''; drawThumbs();
  };
  dlg.querySelector('#yElle').onclick = () => { dlg.close(); yorumReview(null); };
  const kodKontrol = () => {
    const k = yorumKodu(ta.value);
    btn.disabled = !k && !btn.dataset.key;
    btn.textContent = k ? `Yorumu ekle (${k.oneriler?.length || 0} öneri)` : 'Seviyeleri çıkar';
    if (k) msg.textContent = 'Hazır yorum bulundu; API anahtarı gerekmez.';
    return k;
  };
  ta.addEventListener('input', kodKontrol);
  btn.onclick = async () => {
    const kod = kodKontrol();
    if (kod) {
      const r = yorum.normalize(kod);
      dlg.close();
      return yorumReview({ tarih: r.tarih || todayISO(), ozet: r.ozet, oneriler: r.oneriler, kaynak: String(kod.kaynak || '').trim() || yorumcu(), cikarildi: true });
    }
    if (!ta.value.trim() && !imgs.length) { msg.textContent = 'Metin yapıştır ya da en az bir ekran görüntüsü seç.'; return; }
    btn.disabled = true; btn.textContent = 'Çıkarılıyor… (yarım dakika kadar sürebilir)'; msg.textContent = '';
    try {
      const r = await yorum.extract({ metin: ta.value, gorseller: imgs, bugun: todayISO() });
      dlg.close();
      yorumReview({ tarih: r.tarih && daysBetween(r.tarih, todayISO()) <= 7 ? r.tarih : todayISO(), ozet: r.ozet, oneriler: r.oneriler, kaynak: yorumcu(), cikarildi: true });
    } catch (e) {
      msg.textContent = e.message || String(e);
      btn.disabled = false; btn.textContent = 'Yeniden dene';
    }
  };
}

function yorumReview(y) {
  const yeni = !y?.id;
  const d = y || { tarih: todayISO(), ozet: '', oneriler: [], kaynak: yorumcu() };
  const blok = (o = {}) => `<fieldset class="y-o">
    <legend>Öneri</legend>
    <div class="y-grid">
      <label>Varlık<input name="varlik" value="${esc(o.varlik || '')}" placeholder="ör. THYAO" required></label>
      <label>Yön<select name="yon">${yorum.YONLER.map(([k, ad]) => `<option value="${k}" ${o.yon === k ? 'selected' : ''}>${ad}</option>`).join('')}</select></label>
      <label>Giriş<input name="giris" inputmode="decimal" value="${o.giris != null ? yListIn([o.giris]) : ''}"></label>
      <label>Stop<input name="stop" inputmode="decimal" value="${o.stop != null ? yListIn([o.stop]) : ''}"></label>
    </div>
    <label>Hedef(ler)<input name="hedef" inputmode="decimal" value="${yListIn(o.hedef)}" placeholder="ör. 12,5; 13"></label>
    <div class="y-grid">
      <label>Destek<input name="destek" inputmode="decimal" value="${yListIn(o.destek)}"></label>
      <label>Direnç<input name="direnc" inputmode="decimal" value="${yListIn(o.direnc)}"></label>
    </div>
    <label>Fiyat sembolü (TradingView)<input name="sembol" value="${esc(o.sembol || '')}" placeholder="ör. BIST:THYAO" autocapitalize="characters"></label>
    <label>Not<input name="not" value="${esc(o.not || '')}"></label>
    <input type="hidden" name="vade" value="${esc(o.vade || '')}">
    <button type="button" class="link danger y-rm">Bu öneriyi çıkar</button>
  </fieldset>`;
  const body = h(`<form class="form" id="yrf">
    ${d.cikarildi ? `<p class="small notice-in">${d.oneriler.length} öneri bulundu. Sayıları kaynakla karşılaştır; yanlışsa düzelt, gereksizse çıkar.</p>` : ''}
    <div class="y-grid"><label>Tarih<input name="tarih" type="date" required value="${esc(d.tarih)}" max="${todayISO()}"></label>
      <label>Kaynak<input name="kaynak" value="${esc(d.kaynak || yorumcu())}"></label></div>
    <label>Genel görüş<textarea name="ozet" rows="3">${esc(d.ozet || '')}</textarea></label>
    <div id="yOs">${d.oneriler.map(blok).join('')}</div>
    <button type="button" class="btn ghost full" id="yAdd">+ Öneri ekle</button>
    <button class="btn full" type="submit">Kaydet</button>
  </form>`);
  const dlg = sheet(yeni ? 'Yorumu kontrol et' : 'Yorumu düzenle', body);
  const f = dlg.querySelector('#yrf'), os = dlg.querySelector('#yOs');
  const bindRm = () => os.querySelectorAll('.y-rm').forEach((b) => (b.onclick = () => b.closest('fieldset').remove()));
  bindRm();
  if (!d.oneriler.length) { os.insertAdjacentHTML('beforeend', blok()); bindRm(); }
  dlg.querySelector('#yAdd').onclick = () => { os.insertAdjacentHTML('beforeend', blok()); bindRm(); os.lastElementChild.querySelector('input').focus(); };
  f.onsubmit = (e) => {
    e.preventDefault();
    const eski = y?.oneriler || [];
    const oneriler = [...os.querySelectorAll('fieldset')].map((fs, i) => {
      const v = (n) => fs.querySelector(`[name=${n}]`).value;
      const o = yorum.normalize({ oneriler: [{ varlik: v('varlik'), sembol: v('sembol') || null, yon: v('yon'), giris: v('giris'), stop: v('stop'), hedef: v('hedef'), destek: v('destek'), direnc: v('direnc'), vade: v('vade') || null, not: v('not') }] }).oneriler[0];
      // düzenlemede sembol aynı kaldıysa görülen fiyat aralığı korunur
      const prev = eski[i];
      if (o && prev?.gorulen && prev.sembol === o.sembol) o.gorulen = prev.gorulen;
      return o;
    }).filter(Boolean);
    const ayni = !y?.id && (S.yorumlar || []).find((x) => x.tarih === f.tarih.value && x.kaynak === (f.kaynak.value.trim() || yorumcu()));
    if (ayni && !confirm(`${dTR(ayni.tarih)} tarihli kayıtlı yorum bununla değiştirilsin mi?`)) return;
    const rec = { id: y?.id || ayni?.id || store.uid(), tarih: f.tarih.value, kaynak: f.kaynak.value.trim() || yorumcu(), ozet: f.ozet.value.trim(), oneriler, eklenme: y?.eklenme || Date.now() };
    S.yorumlar = [...(S.yorumlar || []).filter((x) => x.id !== rec.id), rec];
    ui.yFiyat = null; // yeni semboller için fiyat yeniden çekilir
    persist(); dlg.close(); setTab('yorum');
    toast('Yorum kaydedildi ✓');
  };
}

const CATS = ['Gayrimenkul', 'Arsa', 'Araç', 'BES', 'Nakit', 'Diğer'];
function diger(root) {
  const O = S.others;
  const vals = O.vals.slice().sort((a, b) => a.date.localeCompare(b.date));
  const total = (v) => O.assets.reduce((a, x) => a + (Number(v.values[x.id]) || 0), 0);
  const usdOf = (v) => v.usd || valueAtOrFirst(C.usd, v.date);
  const cur = vals.find((v) => v.date === ui.otherDate) || vals[vals.length - 1];
  const prevV = cur ? vals[vals.indexOf(cur) - 1] : null;
  const ccy = ui.otherCcy;

  root.append(h(`
  <section class="card">
    <div class="row between"><h2>Diğer varlıklar</h2><div class="seg" role="group" aria-label="Para birimi"><button data-oc="TRY" class="${ccy === 'TRY' ? 'on' : ''}">₺</button><button data-oc="USD" class="${ccy === 'USD' ? 'on' : ''}">$</button></div></div>
    <p class="muted small">Gayrimenkul, arsa, araç, BES ve nakit. Fon portföyünden ayrı tutulur; değerlemeleri tarih tarih girersin.</p>
    ${cur ? `<div class="big">${money(ccy === 'USD' ? total(cur) / usdOf(cur) : total(cur), ccy, 0)}</div>
    <div class="sub">${dTR(cur.date)} değerlemesi · USD kuru ${num(usdOf(cur), 4)}</div>
    ${prevV ? (() => { const a = total(cur), b = total(prevV), au = a / usdOf(cur), bu = b / usdOf(prevV); return `<div class="sub ${cls(a - b)}">${arrow(a - b)} ${signMoney(a - b, 'TRY', 0)} (${pct(a / b - 1)}) · $ bazında ${pct(au / bu - 1)} <span class="muted">${dTR(prevV.date)}'e göre</span></div>`; })() : ''}` : '<div class="bos"><span class="bos-ikon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 11 12 4l8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/></svg></span><b>Henüz değerleme yok</b><p>Ev, araç, BES gibi varlıklarını ekleyip tarih tarih değerlerini gir; toplam servetin zaman içinde burada izlenir.</p></div>'}
    <div class="row gap wrap"><button class="btn small" id="newval">+ Yeni değerleme</button><button class="btn small ghost" id="addas">+ Varlık ekle</button><button class="btn small ghost" id="pastelink">Düzeltme bağlantısı</button>${cur ? '<button class="btn small ghost" id="editusd">Kuru düzenle</button><button class="btn small ghost danger" id="delval">Değerlemeyi sil</button>' : ''}</div>
  </section>
  ${vals.length ? `<section class="card"><h2>Değerleme tarihi</h2><div id="dsel"></div><div id="items"></div></section>
  <section class="card"><h2>Toplam varlık seyri</h2><div id="ch5" class="chart"></div></section>
  <section class="card"><h2>Tarihlere göre izlence</h2><div id="mat"></div></section>` : ''}`));

  root.querySelectorAll('[data-oc]').forEach((b) => (b.onclick = () => { ui.otherCcy = b.dataset.oc; render(); }));
  root.querySelector('#newval').onclick = () => {
    const d = prompt('Değerleme tarihi (GG.AA.YYYY)', dTR(C.today));
    if (!d) return;
    const iso = d.split('.').reverse().join('-');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return alert('Tarih biçimi GG.AA.YYYY olmalı');
    const base = vals[vals.length - 1];
    const ex = O.vals.find((v) => v.date === iso);
    if (!ex) O.vals.push({ date: iso, usd: valueAt(C.usd, iso) || base?.usd || null, values: { ...(base?.values || {}) } });
    ui.otherDate = iso; persist(); render();
  };
  root.querySelector('#addas').onclick = () => assetEdit(null, cur);
  root.querySelector('#pastelink').onclick = () => pasteLink();
  if (cur) {
    root.querySelector('#editusd').onclick = () => {
      const v = prompt(`${dTR(cur.date)} için USD/TL kuru`, num(usdOf(cur), 4));
      const n = parseNum(v);
      if (v != null && n > 0) { cur.usd = n; persist(); render(); }
    };
    root.querySelector('#delval').onclick = () => {
      if (!confirm(`${dTR(cur.date)} değerlemesi silinsin mi?`)) return;
      O.vals = O.vals.filter((v) => v !== cur); ui.otherDate = null; persist(); render();
    };
  }
  if (!vals.length) return;

  root.querySelector('#dsel').append(chips('Tarih', vals.slice().reverse().map((v) => [v.date, dTR(v.date)]), cur.date, (k) => { ui.otherDate = k; render(); }));
  const items = root.querySelector('#items');
  const conv = (x, v) => (ccy === 'USD' ? x / usdOf(v) : x);
  for (const cat of CATS) {
    const list = O.assets.filter((a) => (a.cat || 'Diğer') === cat);
    if (!list.length) continue;
    items.append(h(`<h3>${cat}</h3>`));
    for (const a of list) {
      const v = cur.values[a.id], p = prevV?.values[a.id];
      const ch = v != null && p ? v / p - 1 : null;
      const row = h(`<button class="asset"><span>${esc(a.name)}</span><span class="r"><b>${v == null ? '—' : money(conv(v, cur), ccy, 0)}</b><span class="${cls(ch)} small">${ch == null ? (p == null ? 'yeni' : '') : pct(ch)}</span></span></button>`);
      row.firstElementChild.onclick = () => assetEdit(a, cur);
      items.append(row);
    }
  }
  items.append(h(`<div class="asset total"><span>Toplam</span><span class="r"><b>${money(conv(total(cur), cur), ccy, 0)}</b></span></div>`));

  const pts = vals.map((v) => [v.date, conv(total(v), v)]);
  requestAnimationFrame(() => lineChart(root.querySelector('#ch5'), [{ name: 'Toplam', color: COLORS.PORT, area: true, points: pts }], { fmtY: compact, fmtTip: (x) => money(x, ccy, 0) }));

  const usedAssets = O.assets.filter((a) => vals.some((v) => v.values[a.id] != null));
  root.querySelector('#mat').innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Varlık</th>${vals.map((v) => `<th>${dTR(v.date)}</th>`).join('')}</tr></thead><tbody>
    ${usedAssets.map((a) => `<tr><td>${esc(a.name)}</td>${vals.map((v) => `<td>${v.values[a.id] == null ? '—' : num(conv(v.values[a.id], v), 0)}</td>`).join('')}</tr>`).join('')}
    <tr class="me"><td>Toplam</td>${vals.map((v) => `<td>${num(conv(total(v), v), 0)}</td>`).join('')}</tr>
    <tr><td>USD kuru</td>${vals.map((v) => `<td>${num(usdOf(v), 4)}</td>`).join('')}</tr>
    <tr><td>Toplam $</td>${vals.map((v) => `<td>${num(total(v) / usdOf(v), 0)}</td>`).join('')}</tr>
  </tbody></table></div>`;
}

function assetEdit(asset, val) {
  const isNew = !asset;
  const a = asset || { id: store.uid(), name: '', cat: 'Gayrimenkul' };
  const body = h(`<form class="form" id="af">
    <label>Ad<input name="name" required value="${esc(a.name)}"></label>
    <label>Tür<select name="cat">${CATS.map((c) => `<option ${c === a.cat ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    ${val ? `<label>${dTR(val.date)} değeri (₺)<input name="value" inputmode="decimal" value="${val.values[a.id] != null ? num(val.values[a.id], 2) : ''}" placeholder="Boş bırakılırsa bu tarihte yok sayılır"></label>
    ${S.others.vals.some((x) => x.date > val.date) ? '<label class="check"><input type="checkbox" name="later" checked> Sonraki değerlemelere de uygula</label>' : ''}` : '<p class="muted small">Önce bir değerleme tarihi oluştur, sonra değer gir.</p>'}
    <div class="row gap"><button class="btn" type="submit">Kaydet</button>${isNew ? '' : '<button class="btn ghost danger" type="button" id="adel">Varlığı sil</button>'}</div></form>`);
  const dlg = sheet(isNew ? 'Varlık ekle' : a.name, body);
  dlg.querySelector('#af').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    a.name = fd.get('name').trim(); a.cat = fd.get('cat');
    if (isNew) S.others.assets.push(a);
    if (val) {
      const n = parseNum(fd.get('value'));
      if (Number.isFinite(n)) val.values[a.id] = n; else delete val.values[a.id];
      if (fd.get('later') === 'on') for (const x of S.others.vals) if (x.date > val.date && a.id in x.values) { if (Number.isFinite(n)) x.values[a.id] = n; else delete x.values[a.id]; }
    }
    persist(); dlg.close(); render();
  };
  const del = dlg.querySelector('#adel');
  if (del) del.onclick = () => {
    if (!confirm(`${a.name} tüm tarihlerden silinsin mi?`)) return;
    S.others.assets = S.others.assets.filter((x) => x.id !== a.id);
    for (const v of S.others.vals) delete v.values[a.id];
    persist(); dlg.close(); render();
  };
}

// ---------- Diyaloglar ----------
const REDUCED = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function sheet(title, content) {
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  dlg.innerHTML = `<div class="sheet-head"><h2>${esc(title)}</h2><button class="icon" aria-label="Kapat" data-close>✕</button></div><div class="sheet-body"></div>`;
  dlg.querySelector('.sheet-body').append(content);
  document.body.append(dlg);
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.showModal();
  // iOS çekmecesine benzer açılış; "Hareketi azalt" açıksa yalnızca hafif solma
  try { dlg.animate(REDUCED() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: REDUCED() ? 150 : 280, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }); } catch { /* eski tarayıcı */ }
  fitNumbers(dlg);
  return dlg;
}

function addFund(code = '') {
  const body = h(`<form class="form" id="ff">
    <label>Fon ya da hisse kodu<input name="code" required autocapitalize="characters" value="${esc(code)}" placeholder="ör. TGT, THYAO, AAPL" ${code ? 'readonly' : ''}></label>
    <div class="seg full" role="group" aria-label="İşlem"><label><input type="radio" name="type" value="buy" checked> Alış</label><label><input type="radio" name="type" value="sell"> Satış</label></div>
    <label>Talimat tarihi<input name="date" type="date" required value="${C.today}" max="${C.today}"></label>
    <label class="check"><input type="checkbox" name="late"> Kesim saatinden sonra verildi (fon 16:00 sonrası → bir sonraki iş gününün fiyatı)</label>
    <p class="small muted" id="pdate"></p>
    <label>Adet (pay)<input name="qty" inputmode="decimal" required></label>
    <label id="kindRow" hidden>Tür<select name="kind"><option value="fon">Fon (TEFAS)</option><option value="hisse">Hisse / ETF (borsa)</option></select></label>
    <label>Para birimi<select name="pb"><option value="TRY">TL</option><option value="USD">ABD doları</option><option value="EUR">Euro</option></select></label>
    <label><span id="plbl">Birim fiyat (TL)</span><input name="price" inputmode="decimal" placeholder="ör. 0,124680"></label>
    <label class="check" id="autoRow" hidden><input type="checkbox" name="auto" checked> Fiyat henüz açıklanmadı: açıklanınca otomatik güncelle</label>
    <label>Komisyon (aynı para biriminde, isteğe bağlı)<input name="fee" inputmode="decimal"></label>
    <p class="muted small" id="hint"></p>
    <button class="btn full" type="submit">Kaydet</button></form>`);
  const dlg = sheet(code ? `${code} işlem` : 'Fon / hisse ekle', body);
  const form = dlg.querySelector('#ff');
  const hint = dlg.querySelector('#hint');
  const fill = () => {
    const c = form.code.value.trim().toUpperCase();
    const pts = series(M, S.manual, c);
    const known = M.meta?.[c]?.pb || S.funds.find((x) => x.code === c)?.pb;
    const hasData = !!M.raw[c]?.length && !!M.meta?.[c];
    const kindRow = dlg.querySelector('#kindRow');
    kindRow.hidden = !c || hasData;
    if (!hasData && !form.kind.dataset.touched) form.kind.value = guessKind(c, form.pb.value);
    if (known) { form.pb.value = known; form.pb.disabled = true; } else form.pb.disabled = false;
    dlg.querySelector('#plbl').textContent = `Birim fiyat (${form.pb.value === 'TRY' ? 'TL' : form.pb.value})`;
    const pd = priceDate();
    dlg.querySelector('#pdate').textContent = pd !== form.date.value ? `İşlem ${dTR(pd)} tarihli fiyattan gerçekleşir.` : '';
    const exact = pts.find((x) => x[0] === pd);
    dlg.querySelector('#autoRow').hidden = !!exact || !c;
    const p = exact ? exact[1] : pts?.length ? valueAt(pts, pd) ?? pts[pts.length - 1][1] : M.tefasSon?.[c]?.[1];
    const d = isListed(c) ? 2 : form.pb.value === 'TRY' ? 6 : 4;
    hint.textContent = p ? `${fundName(c)} — ${exact ? `${dTR(pd)} fiyatı` : `son bilinen fiyat (${dTR(pd)} fiyatı henüz yok)`}: ${num(p, d)}` : c ? 'Bu kod henüz takipte değil. Kaydedince otomatik takibe alınır; geçmiş fiyatlar birkaç dakika içinde gelir. O zamana kadar alış fiyatını sen gir.' : '';
    if (p && !form.price.value) form.price.value = num(p, d);
  };
  let timer;
  form.code.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => { const c = form.code.value.trim().toUpperCase(); if (c.length >= 3) await loadOne(M, c); fill(); }, 300);
  };
  const priceDate = () => (form.late.checked ? nextBusinessDay(form.date.value) : form.date.value);
  form.date.onchange = () => { form.price.value = ''; fill(); };
  form.late.onchange = () => { form.price.value = ''; fill(); };
  form.pb.onchange = fill;
  form.kind.onchange = () => { form.kind.dataset.touched = '1'; };
  if (code) fill(); else form.code.oninput();
  form.onsubmit = (e) => {
    e.preventDefault();
    const c = form.code.value.trim().toUpperCase();
    const qty = parseNum(form.qty.value), fee = parseNum(form.fee.value) || 0;
    let price = parseNum(form.price.value);
    const pd = priceDate();
    const exact = series(M, S.manual, c).find((x) => x[0] === pd);
    const auto = !exact && !dlg.querySelector('#autoRow').hidden && form.auto.checked;
    if (!(price > 0) && auto) price = valueAt(series(M, S.manual, c), pd) ?? NaN; // geçici tahmin
    if (!c || !(qty > 0) || !(price > 0)) return alert(auto ? 'Bu kod için henüz hiç fiyat yok; geçici bir fiyat gir, açıklanınca güncellenir.' : 'Kod, adet ve fiyat gerekli');
    let f = S.funds.find((x) => x.code === c);
    if (!f) { f = { code: c, txs: [] }; S.funds.push(f); }
    if (!M.meta?.[c]?.pb && form.pb.value !== 'TRY') f.pb = form.pb.value;
    f.txs.push({ id: store.uid(), date: pd, type: form.type.value, qty, price, fee, ...(auto ? { autoPrice: true } : {}), ...(pd !== form.date.value ? { order: form.date.value } : {}) });
    persist(); dlg.close(); render();
    if (!M.raw[c]?.length || !M.meta?.[c]) startTracking(c, form.kind.value);
  };
}

// 3 harfli TL kodlar çoğunlukla TEFAS fonudur; döviz cinsinden ya da daha uzun kodlar borsa (hisse/ETF)
const guessKind = (code, pb) => (pb === 'TRY' && code.length === 3 ? 'fon' : 'hisse');

function toast(msg, ms = 4500) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  const wasHidden = t.hidden || !t.textContent;
  t.textContent = msg; t.hidden = false;
  const move = REDUCED() ? [] : ['translate(-50%, 8px)', 'translate(-50%, 0)'];
  if (wasHidden) try { t.animate([{ opacity: 0, ...(move[0] ? { transform: move[0] } : {}) }, { opacity: 1, ...(move[1] ? { transform: move[1] } : {}) }], { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }); } catch { /* yok */ }
  clearTimeout(t._h);
  t._h = setTimeout(() => {
    try { t.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-out' }).onfinish = () => { t.hidden = true; }; } catch { t.hidden = true; }
  }, ms);
}

const pending = new Set();
async function startTracking(code, kind) {
  const token = track.loadToken();
  if (!token) return trackTokenSheet(`${code} kodunu otomatik takibe almak için uygulamanın GitHub'daki takip listesine yazabilmesi gerekiyor. Bu bir kerelik bir ayar.`, () => startTracking(code, kind));
  try {
    const r = await track.track(token, code, kind);
    pending.add(code);
    toast(r === 'zaten' ? `${code} zaten takipte; veri birkaç dakika içinde gelecek.` : `${code} takibe alındı. Fiyat geçmişi birkaç dakika içinde gelecek.`, 6000);
    pollTracked(code);
  } catch (e) {
    if (e.code === 'auth' || e.code === 'perm') trackTokenSheet(`⚠︎ ${e.message}. Aşağıdaki adımlarla yeni bir anahtar oluştur.`, () => startTracking(code, kind));
    else toast(`⚠︎ ${code} takibe alınamadı: ${e.message}`, 8000);
  }
}

// Veri iş akışı ve yayın 2-5 dk sürer; bu sürede arada bir yeni seriyi kontrol et
function pollTracked(code, tries = 0) {
  if (tries > 20) { pending.delete(code); toast(`${code} için veri henüz gelmedi. Kod doğru mu? Ayarlar → Veri durumu'na bak.`, 8000); return; }
  setTimeout(async () => {
    delete M.raw[code];
    if (await loadOne(M, code) && M.meta?.[code]) { pending.delete(code); toast(`${code} verisi geldi ✓`); refresh(); }
    else pollTracked(code, tries + 1);
  }, (window.__trackDelay ?? (tries === 0 ? 90000 : 30000)));
}

const PAT_URL = 'https://github.com/settings/personal-access-tokens/new';
function trackTokenSheet(intro, onSaved) {
  const { owner, repo } = track.repoInfo();
  const body = h(`<form class="form" id="tf">
    <p class="small">${esc(intro)}</p>
    <ol class="small steps">
      <li><a href="${PAT_URL}" target="_blank" rel="noopener">Bu bağlantıyla</a> GitHub'da yeni bir anahtar (fine-grained token) oluştur. Ad: <b>Portföyüm</b>, Expiration: <b>No expiration</b> (yoksa en uzun süre).</li>
      <li><b>Repository access</b> → <b>Only select repositories</b> → <b>${esc(repo)}</b>.</li>
      <li><b>Permissions</b> → <b>Repositories</b> → <b>Contents: Read and write</b>.</li>
      <li>İstersen aynı anahtarı yedek için de kullan: <b>Account</b> → <b>Gists: Read and write</b>.</li>
      <li>En altta <b>Generate token</b>; çıkan <code>github_pat_…</code> anahtarını yapıştır.</li>
    </ol>
    <label>GitHub anahtarı<input name="token" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_…"></label>
    <p class="small" id="tmsg" role="status"></p>
    <button class="btn full" type="submit">Kaydet</button></form>`);
  const dlg = sheet('Otomatik takip', body);
  const form = dlg.querySelector('#tf'), msg = dlg.querySelector('#tmsg');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const token = form.token.value.trim();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; msg.textContent = `${owner}/${repo} yazma izni deneniyor (bir veri çekimi başlatır)…`;
    try {
      await track.verify(token);
      track.saveToken(token);
      dlg.close();
      onSaved?.();
    } catch (err) { msg.textContent = '⚠︎ ' + err.message; btn.disabled = false; }
  };
}

function manualPrice(id, label) {
  // Fonlarda 18:00'den sonra bankada görünen fiyat ertesi iş gününün fiyatıdır; tarih ona göre önerilir
  const fund = assetKind(id) === 'fon';
  const next = nextBusinessDay(C.today);
  const def = fund && new Date().getHours() >= 18 ? next : C.today;
  const lastRaw = M.raw[id]?.[M.raw[id].length - 1]?.[0] || '';
  const rawOn = (d) => M.raw[id]?.find((p) => p[0] === d)?.[1];
  const body = h(`<form class="form" id="mp">
    <p class="muted small">Otomatik veri gelmediğinde ya da gecikmeli olduğunda kullan. O gün için otomatik fiyat gelince o geçerli olur, elle girdiğin kendiliğinden devre dışı kalır.${fund ? ` <b>Fonlarda 18:00'den sonra bankada görünen fiyat ertesi iş gününün (${dTR(next)}) fiyatıdır;</b> tarihi ona göre seç.` : ''}</p>
    <label>Tarih<input name="date" type="date" value="${def}" max="${fund ? next : C.today}"></label>
    <p class="small warn" id="mpw" hidden></p>
    <label>${esc(label || 'Birim fiyat (₺)')}<input name="v" inputmode="decimal" required></label>
    <button class="btn full" type="submit">Kaydet</button>
    ${Object.keys(S.manual[id] || {}).length ? `<h3>Elle girilenler</h3><div class="tbl-wrap"><table class="tbl"><tbody>${Object.entries(S.manual[id]).sort().reverse().map(([d, v]) => {
      const off = d <= lastRaw;
      // Sık hata: bankada 18:00'den sonra görünen (ertesi günün) fiyatı bugünün tarihiyle girmek → tek dokunuşla taşı
      const canMove = fund && off && nextBusinessDay(d) > lastRaw && !S.manual[id][nextBusinessDay(d)];
      return `<tr><td>${dTR(d)}</td><td>${num(v, 6)}${off ? ` <span class="muted small">(otomatik fiyat geçerli${rawOn(d) ? `: ${num(rawOn(d), 6)}` : ''})</span>` : ''}</td><td>${canMove ? `<button type="button" class="link" data-mv="${d}">${dTR(nextBusinessDay(d)).slice(0, 5)} tarihine taşı</button> ` : ''}<button type="button" class="link" data-d="${d}">Sil</button></td></tr>`;
    }).join('')}</tbody></table></div>` : ''}
  </form>`);
  const dlg = sheet(`${id} — elle değer`, body);
  const form = dlg.querySelector('#mp');
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = parseNum(form.v.value);
    if (!(v > 0)) return;
    (S.manual[id] ||= {})[form.date.value] = v;
    persist(); dlg.close(); render();
  };
  dlg.querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => { delete S.manual[id][b.dataset.d]; persist(); dlg.close(); render(); manualPrice(id, label); }));
  dlg.querySelectorAll('[data-mv]').forEach((b) => (b.onclick = () => {
    const d = b.dataset.mv, to = nextBusinessDay(d);
    S.manual[id][to] = S.manual[id][d]; delete S.manual[id][d];
    persist(); dlg.close(); render(); toast(`${id} fiyatı ${dTR(to)} tarihine taşındı ✓`);
  }));
  // seçilen gün için otomatik fiyat zaten varsa uyar
  const warn = () => { const w = dlg.querySelector('#mpw'), d = form.date.value; w.hidden = !(d && d <= lastRaw); if (!w.hidden) w.textContent = `Bu gün için otomatik fiyat var${rawOn(d) ? ` (${num(rawOn(d), 6)})` : ''}; elle gireceğin kullanılmaz.${fund ? ` Bankada 18:00'den sonra gördüğün fiyatsa tarihi ${dTR(nextBusinessDay(lastRaw))} seç.` : ''}`; };
  form.date.addEventListener('input', warn); warn();
}

function settings() {
  const idx = M.index?.seriler || {};
  const repoEdit = 'https://github.com/alcnergen/Try1/edit/master/portfoy/data/config.json';
  const runUrl = 'https://github.com/alcnergen/Try1/actions/workflows/portfoy.yml';
  const body = h(`<div class="bk-top">
    <h3 style="margin-top:0">Otomatik yedek</h3>
    ${(() => {
      const c = backup.loadCfg();
      if (!c) return `<p class="small">Kapalı. Verilerin yalnızca bu cihazda.</p><div class="row gap wrap"><button class="btn small" type="button" id="bkset">Otomatik yedeği kur</button><button class="btn small ghost" type="button" id="bkres">GitHub yedeğinden geri yükle</button></div>`;
      return `<p class="small">${c.error ? `<span class="warn">⚠︎ ${esc(c.error)}</span>` : `Açık. Son yedek: ${c.last ? new Date(c.last).toLocaleString('tr-TR') : '—'}`}<br><span class="muted">Her değişiklikten birkaç saniye sonra şifrelenip GitHub'daki gizli Gist'ine yazılır. Eski sürümler Gist geçmişinde saklanır.</span></p>
        <div class="row gap wrap"><button class="btn small" type="button" id="bknow">Şimdi yedekle</button>${c.gistId ? `<a class="btn small ghost" href="https://gist.github.com/${esc(c.gistId)}/revisions" target="_blank" rel="noopener">Yedek geçmişi</a>` : ''}<button class="btn small ghost" type="button" id="bkres">Geri yükle</button><button class="btn small ghost danger" type="button" id="bkoff">Kapat</button></div>`;
    })()}
    </div>
    <h3>Görünüm</h3>
    <div class="seg" role="group" aria-label="Görünüm"><button type="button" data-gor="cam" class="${document.documentElement.classList.contains('cam') ? 'on' : ''}">Cam</button><button type="button" data-gor="klasik" class="${document.documentElement.classList.contains('cam') ? '' : 'on'}">Klasik</button></div>
    <h3>Bağlantı</h3>
    <div class="row gap wrap"><button class="btn small" type="button" data-paste>Aktarım / düzeltme bağlantısını yapıştır</button></div>
    <h3>Hesaplama</h3>
    <form class="form" id="st">
    <label>Varsayılan stopaj (%)<input name="tax" inputmode="decimal" value="${num(S.settings.tax * 100, 1)}"></label>
    <fieldset><legend>Mevduat kıyası</legend>
      <label class="check"><input type="checkbox" name="depositAuto" ${S.settings.depositAuto !== false ? 'checked' : ''}> TCMB mevduat faizini kullan (her ay güncellenir)</label>
      ${(() => { const d = C.benches.depositInfo; return d?.gross != null ? `<p class="muted small">Güncel: brüt %${num(d.gross * 100, 2)} (${dTR(d.asOf).slice(3)}) → stopaj sonrası %${num(d.gross * (1 - (S.settings.depositTax ?? 0.175)) * 100, 2)}</p>` : '<p class="muted small">TCMB faiz verisi henüz yok; elle girilen faiz kullanılır.</p>'; })()}
      <label>Mevduat stopajı (%)<input name="depositTax" inputmode="decimal" value="${num((S.settings.depositTax ?? 0.175) * 100, 1)}"></label>
      <label>Elle yıllık net faiz (%) — otomatik kapalıysa<input name="deposit" inputmode="decimal" value="${num(S.settings.deposit * 100, 1)}"></label>
    </fieldset>
    <button class="btn" type="submit">Kaydet</button></form>
    <details class="fold"><summary><h3>Veri durumu</h3></summary>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Seri</th><th>Son</th><th>Değer</th><th></th></tr></thead><tbody>
    ${[...S.funds.map((f) => f.code), 'USDTRY', 'EURTRY', 'GOLD', 'XU100', 'SPX', 'NDX', 'DAX', 'N225', 'MSCIW', 'TUFE', 'MEVFAIZ'].map((id) => {
      const p = series(M, S.manual, id); const l = p[p.length - 1];
      return `<tr><td>${esc(id)}${idx[id]?.hata ? ' <span class="warn" title="' + esc(idx[id].hata) + '">⚠︎</span>' : ''}</td><td>${l ? dTR(l[0]) : '—'}</td><td>${l ? num(l[1], 4) : '—'}</td><td><button type="button" class="link" data-m="${esc(id)}">Elle gir</button></td></tr>`;
    }).join('')}</tbody></table></div>
    <p class="muted small">Fiyatlar GitHub Actions ile her iş günü akşam ve sabah çekilir. Yeni bir fon kodunu otomatik takibe almak için <a href="${repoEdit}" target="_blank" rel="noopener">config.json</a> dosyasındaki "fonlar" listesine ekle. Hemen güncellemek için <a href="${runUrl}" target="_blank" rel="noopener">Actions → Run workflow</a>.</p></details>
    <div class="row gap wrap"><button class="btn small ghost" type="button" id="fetchnow">Fiyatları şimdi çek</button></div>
    <h3>Otomatik takip</h3>
    <p class="small">${track.loadToken() ? 'Açık. Uygulamada eklediğin yeni fon ve hisseler GitHub\'daki takip listesine kendiliğinden yazılır.' : 'Kapalı. Yeni eklediğin kodların fiyatı otomatik gelmez.'}</p>
    <div class="row gap wrap"><button class="btn small ${track.loadToken() ? 'ghost' : ''}" type="button" id="trset">${track.loadToken() ? 'Anahtarı değiştir' : 'Otomatik takibi aç'}</button>${track.loadToken() ? '<button class="btn small ghost danger" type="button" id="troff">Kapat</button>' : ''}</div>
    <h3>Elle yedek</h3>
    <div class="row gap wrap"><button class="btn small ghost" type="button" id="exp">Yedeği indir</button><button class="btn small ghost" type="button" id="imp">Yedekten yükle</button><button class="btn small ghost" type="button" id="lnk">Aktarım bağlantısı oluştur</button><button class="btn small ghost" type="button" data-paste>Bağlantıyı yapıştır</button></div>
    <h3>Ana ekrana ekleme</h3>
    <p class="muted small">iPhone: Safari'de Paylaş → Ana Ekrana Ekle. Android: Chrome menüsü → Ana ekrana ekle / Uygulamayı yükle.</p>
    <button class="btn ghost danger small" type="button" id="reset">Tüm verileri sil</button>
    <p class="muted small" style="margin-top:14px">Sürüm ${APP_VERSION}</p>`);
  const dlg = sheet('Ayarlar', body);
  dlg.querySelectorAll('[data-gor]').forEach((b) => (b.onclick = () => {
    const cam = b.dataset.gor === 'cam';
    document.documentElement.classList.toggle('cam', cam);
    try { cam ? localStorage.removeItem('portfoy.gorunum') : localStorage.setItem('portfoy.gorunum', 'klasik'); } catch { /* özel mod */ }
    dlg.querySelectorAll('[data-gor]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  dlg.querySelector('#st').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const t = parseNum(fd.get('tax')), d = parseNum(fd.get('deposit')), dt = parseNum(fd.get('depositTax'));
    if (Number.isFinite(t)) S.settings.tax = t / 100;
    if (Number.isFinite(d)) S.settings.deposit = d / 100;
    if (Number.isFinite(dt)) S.settings.depositTax = dt / 100;
    S.settings.depositAuto = fd.get('depositAuto') === 'on';
    persist(); dlg.close(); render();
  };
  dlg.querySelectorAll('[data-m]').forEach((b) => (b.onclick = () => { dlg.close(); manualPrice(b.dataset.m, ['USDTRY', 'EURTRY'].includes(b.dataset.m) ? 'Kur' : b.dataset.m === 'GOLD' ? 'Ons altın ($)' : undefined); }));
  dlg.querySelector('#exp').onclick = exportFile;
  const on = (id, fn) => { const el = dlg.querySelector(id); if (el) el.onclick = fn; };
  on('#bkset', () => { dlg.close(); backupSetup(); });
  on('#fetchnow', () => { dlg.close(); maybeRequestFetch({ force: true }); });
  on('#trset', () => { dlg.close(); trackTokenSheet('Uygulamada yeni bir fon ya da hisse eklediğinde, kodu GitHub\'daki takip listesine kendisi yazar ve fiyatlar otomatik gelmeye başlar.', () => toast('Otomatik takip açık ✓')); });
  on('#troff', () => { if (confirm('Otomatik takip kapatılsın mı? (Takipteki kodlar listede kalır.)')) { track.saveToken(null); dlg.close(); } });
  on('#bkres', () => { dlg.close(); backupRestore(); });
  on('#bknow', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Yedekleniyor…';
    const r = await backup.backupNow(S, { force: true });
    dlg.close(); updateStatus(); settings();
    if (r.error) alert(r.error);
  });
  on('#bkoff', () => {
    if (!confirm('Otomatik yedek bu cihazda kapatılsın mı? GitHub\'daki mevcut yedek silinmez.')) return;
    backup.disable(); dlg.close(); render();
  });
  dlg.querySelector('#imp').onclick = () => { dlg.close(); importFile(); };
  dlg.querySelector('#lnk').onclick = async () => {
    const { snapshots, ...rest } = S;
    const url = `${location.origin}${location.pathname}#veri=${store.encodeShare(rest)}`;
    try { await navigator.clipboard.writeText(url); alert('Bağlantı kopyalandı. Diğer cihazında açınca portföy oraya aktarılır. Bağlantıyı kimseyle paylaşma.'); } catch { prompt('Bağlantıyı kopyala:', url); }
  };
  dlg.querySelectorAll('[data-paste]').forEach((b) => (b.onclick = () => pasteLink(() => dlg.close())));
  dlg.querySelector('#reset').onclick = () => {
    if (!confirm('Bu cihazdaki tüm portföy verisi silinsin mi? Önce yedek almanı öneririm.')) return;
    S = structuredClone(store.DEFAULT); persist(); dlg.close(); render();
  };
}

const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=Portf%C3%B6y%C3%BCm%20yedek';
function backupSetup() {
  const body = h(`<form class="form" id="bf">
    <p class="small">Verilerin telefonda senin parolanla <b>şifrelenir</b> ve GitHub hesabındaki <b>gizli</b> bir Gist'e yazılır. GitHub ve başkaları içeriği okuyamaz.</p>
    <ol class="small steps">
      <li><a href="${TOKEN_URL}" target="_blank" rel="noopener">Bu bağlantıyla</a> GitHub'da bir anahtar oluştur: yalnızca <b>gist</b> kutusu işaretli olsun, "Expiration" için <b>No expiration</b> seç, en altta <b>Generate token</b>'a bas.</li>
      <li>Çıkan <code>ghp_…</code> ile başlayan anahtarı kopyalayıp aşağı yapıştır.</li>
      <li>Bir yedek parolası belirle. <b>Unutma:</b> parola olmadan yedek açılamaz; kimse kurtaramaz.</li>
    </ol>
    <label>GitHub anahtarı<input name="token" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ghp_…" value="${esc(track.loadToken() || '')}"></label>
    ${track.loadToken() ? '<p class="muted small">Otomatik takip anahtarın dolduruldu; ona "Gists: Read and write" izni verdiysen yeni anahtar gerekmez.</p>' : ''}
    <label>Yedek parolası (en az 8 karakter)<input name="pass" type="password" required minlength="8" autocomplete="new-password"></label>
    <label>Parola tekrar<input name="pass2" type="password" required minlength="8" autocomplete="new-password"></label>
    <p class="small" id="bmsg" role="status"></p>
    <button class="btn full" type="submit">Kur ve ilk yedeği al</button></form>`);
  const dlg = sheet('Otomatik yedek', body);
  const form = dlg.querySelector('#bf'), msg = dlg.querySelector('#bmsg');
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (form.pass.value !== form.pass2.value) { msg.textContent = 'Parolalar aynı değil'; return; }
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; msg.textContent = 'Anahtar doğrulanıyor ve yedekleniyor…';
    try {
      const r = await backup.setup({ token: form.token.value.trim(), pass: form.pass.value }, S,
        async () => confirm('Bu GitHub hesabında farklı parolayla alınmış eski bir Portföyüm yedeği var. Bu cihazdaki verilerle üzerine yazılsın mı? (Eski sürüm Gist geçmişinde kalır.)'));
      if (r.error) throw new Error(r.error);
      dlg.close(); render();
      alert('Otomatik yedek kuruldu. Bundan sonra her değişiklik şifrelenip yedeklenecek.');
    } catch (err) { msg.textContent = '⚠︎ ' + err.message; btn.disabled = false; }
  };
}

function backupRestore() {
  const c = backup.loadCfg();
  const body = h(`<form class="form" id="rf">
    <p class="small">GitHub'daki şifreli yedeğin bu cihaza indirilir. Bu cihazdaki mevcut veriler yedektekilerle değiştirilir.</p>
    <label>GitHub anahtarı<input name="token" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ghp_…" value="${esc(c?.token || '')}"></label>
    <label>Yedek parolası<input name="pass" type="password" required autocomplete="current-password"></label>
    <p class="small" id="rmsg" role="status"></p>
    <button class="btn full" type="submit">Geri yükle</button></form>`);
  const dlg = sheet('Yedekten geri yükle', body);
  const form = dlg.querySelector('#rf'), msg = dlg.querySelector('#rmsg');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; msg.textContent = 'Yedek aranıyor…';
    try {
      const r = await backup.restore({ token: form.token.value.trim(), pass: form.pass.value });
      const n = r.state.funds?.length || 0;
      if ((S.funds.length || S.others.assets.length) && !confirm(`${new Date(r.tarih).toLocaleString('tr-TR')} tarihli yedek (${n} yatırım) yüklensin mi? Bu cihazdaki veri değiştirilecek.`)) { btn.disabled = false; msg.textContent = ''; return; }
      S = store.normalize(r.state); store.save(S);
      dlg.close(); await refresh();
      alert('Yedek yüklendi; otomatik yedek bu cihazda da açık.');
    } catch (err) { msg.textContent = '⚠︎ ' + err.message; btn.disabled = false; }
  };
}

// Cihazlar arası eşitleme: açılışta ve uygulamaya dönüldüğünde yedekte diğer cihazın yazdığı daha yeni veri
// varsa alınır. Bu cihazda da eşitlenmemiş değişiklik varsa hangisinin kalacağı sorulur.
let syncing = false;
async function syncFromBackup() {
  if (syncing || !backup.loadCfg()) return;
  syncing = true;
  try {
    const r = await backup.pull(S);
    if (!r) return;
    const when = new Date(r.tarih).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    if (r.localChanged && !confirm(`Diğer cihazda ${when} tarihli daha yeni bir değişiklik var, bu cihazda da kaydedilmemiş değişiklik var.\n\nTamam: diğer cihazdakini al (bu cihazdaki son değişiklik kaybolur)\nİptal: bu cihazdakini koru ve yedeğe yaz`)) {
      await backup.markSynced(S, r.tarih);
      await backup.backupNow(S, { force: true });
      updateStatus();
      return;
    }
    const snaps = { ...(r.state.snapshots || {}), ...(S.snapshots || {}) }; // günlük kayıtlar birleştirilir
    S = store.normalize({ ...r.state, snapshots: snaps });
    store.save(S);
    await backup.markSynced(r.state, r.tarih);
    await refresh();
    toast(`Diğer cihazdaki değişiklikler alındı (${when}) ✓`);
  } catch (e) {
    if (e.code === 'key') toast('⚠︎ ' + e.message, 7000);
  } finally { syncing = false; }
}

function exportFile() {
  const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `portfoy-yedek-${C.today}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function importFile() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    try {
      const data = JSON.parse(await inp.files[0].text());
      if (!confirm('Yedek yüklensin mi? Bu cihazdaki mevcut veri değiştirilecek.')) return;
      S = store.normalize(data); persist(); await refresh();
    } catch (e) { alert('Dosya okunamadı: ' + e.message); }
  };
  inp.click();
}

// ---------- Başlatma ----------
async function refresh() {
  $('#status').textContent = 'Güncelleniyor…';
  runMigrations();
  M = await loadMarket(S.funds.map((f) => f.code));
  for (const f of S.funds) if (!f.name && M.names[f.code] && M.names[f.code] !== f.code) f.name = M.names[f.code];
  persist();
  render();
}

// Değerleme yaması (#yama=…): yalnızca Diğer varlıklardaki bir tarihi düzeltir, başka hiçbir şeye dokunmaz
function applyPatchCode(code) {
  const p = store.decodeShare(code);
  if (p?.tip !== 'degerleme' || !p.tarih || !Array.isArray(p.kalemler)) throw new Error('geçersiz');
  const list = p.kalemler.map((k) => `• ${k.ad}: ${money(k.deger, 'TRY', 0)}`).join('\n');
  if (!confirm(`${dTR(p.tarih)} değerlemesi şu kalemlerle güncellensin mi?\n\n${list}\n\nDiğer tarihler ve yatırımların değişmez.`)) return false;
  applyValuationPatch(S.others, p, store.uid);
  persist();
  return true;
}

function importFromHash() {
  // #yorum=… : hazırlanmış bir yorumu ekler (bağlantıdaki veri sunucuya gitmez)
  const yr = location.hash.match(/^#yorum=(.+)$/);
  if (yr) {
    try {
      const p = store.decodeShare(yr[1]);
      if (p?.tip !== 'yorum') throw new Error('geçersiz');
      const r = yorum.normalize(p);
      const tarih = r.tarih || todayISO();
      const kaynak = String(p.kaynak || '').trim() || yorumcu();
      const ayni = (S.yorumlar || []).find((y) => y.tarih === tarih && y.kaynak === kaynak);
      if (confirm(`${dTR(tarih)} tarihli ${kaynak} yorumu (${r.oneriler.length} öneri) eklensin mi?${ayni ? '\n\nAynı günün kayıtlı yorumu bununla değiştirilecek.' : ''}`)) {
        const rec = { id: ayni?.id || store.uid(), tarih, kaynak, ozet: r.ozet, oneriler: r.oneriler, eklenme: Date.now() };
        S.yorumlar = [...(S.yorumlar || []).filter((y) => y !== ayni), rec];
        persist();
        setTimeout(() => toast('Yorum eklendi ✓'), 600);
      }
    } catch { alert('Yorum bağlantısı okunamadı'); }
    history.replaceState(null, '', location.pathname + '#yorum');
    tab = 'yorum';
    return;
  }
  const y = location.hash.match(/^#yama=(.+)$/);
  if (y) {
    try { if (applyPatchCode(y[1])) setTimeout(() => toast('Değerleme güncellendi ✓'), 600); } catch { alert('Düzeltme bağlantısı okunamadı'); }
    history.replaceState(null, '', location.pathname + '#ozet');
    tab = 'ozet';
    return;
  }
  const m = location.hash.match(/^#veri=(.+)$/);
  if (!m) return;
  try {
    const data = store.decodeShare(m[1]);
    const has = S.funds.length || S.others.assets.length;
    if (!has || confirm('Bağlantıdaki portföy bu cihaza aktarılsın mı? Mevcut veri değiştirilecek.')) {
      S = store.normalize({ ...data, snapshots: S.snapshots });
      persist();
    }
  } catch (e) { alert('Aktarım bağlantısı okunamadı'); }
  history.replaceState(null, '', location.pathname + '#ozet');
  tab = 'ozet';
}

// Veri eskiyse (ör. banka yarının fiyatını açıkladı ama uygulamada yok) GitHub'da veri çekimini hemen başlatır
let fetchWatch = null;
async function refreshViews(btn, quiet = false) {
  if (btn) { btn.disabled = true; btn.textContent = 'Yenileniyor…'; }
  try {
    const g = withHoldings(await liveViews(), M.gorus);
    M.gorus = g;
    try { localStorage.setItem('portfoy.gorus', JSON.stringify(g)); } catch { /* yok */ }
    if (tab === 'kiyas') { const y = main().scrollTop; render(); main().scrollTop = y; }
    if (!quiet) toast('Analist, teknik ve RSI verileri güncellendi ✓');
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = '↻ Yenile'; }
    if (!quiet) toast(`Görüşler alınamadı (${e.message}); bağlantıyı kontrol et.`, 5000);
  }
}

async function maybeRequestFetch({ force = false } = {}) {
  const token = track.loadToken();
  const upd = M.index?.guncelleme ? Date.parse(M.index.guncelleme) : 0;
  if (!token) { if (force) toast('Şimdi çekmek için Ayarlar → Otomatik takip anahtarı gerekli'); return; }
  if (!force && Date.now() - upd < 30 * 60e3) return;
  let last = 0; try { last = Number(localStorage.getItem('portfoy.istek')) || 0; } catch { /* yok */ }
  if (Date.now() - last < 10 * 60e3) { if (force) toast('Fiyat çekimi zaten istendi; birkaç dakika içinde gelir.'); return; }
  // izin hatası bir kez gösterilir; ↻ ile her seferinde tekrar uyarmaz (Ayarlar → Şimdi çek her zaman dener)
  let denied = false; try { denied = localStorage.getItem('portfoy.istekIzin') === token.slice(-8); } catch { /* yok */ }
  if (denied && !force) return;
  try {
    await track.requestFetch(token);
    try { localStorage.removeItem('portfoy.istekIzin'); } catch { /* yok */ }
    try { localStorage.setItem('portfoy.istek', String(Date.now())); } catch { /* yok */ }
    toast('Güncel fiyatlar çekiliyor; 3-5 dakika içinde gelir.', 6000);
    clearInterval(fetchWatch);
    let n = 0;
    fetchWatch = setInterval(async () => {
      if (++n > 16) return clearInterval(fetchWatch);
      try {
        const idx = await (await fetch('data/index.json', { cache: 'no-cache' })).json();
        if (Date.parse(idx.guncelleme) > upd) { clearInterval(fetchWatch); await refresh(); toast('Fiyatlar güncellendi ✓'); }
      } catch { /* sonra tekrar */ }
    }, 30000);
  } catch (e) {
    if (e.code === 'write' || e.code === 'auth') {
      try { localStorage.setItem('portfoy.istekIzin', token.slice(-8)); } catch { /* yok */ }
      tokenHelp(e);
    } else toast('⚠︎ Fiyat çekimi başlatılamadı: ' + e.message, 7000);
  }
}

// Anahtarın izni eksikse ne yapılacağını adım adım gösterir; aynı anahtar düzenlenince uygulamada değişiklik gerekmez
function tokenHelp(e) {
  const { repo } = track.repoInfo();
  const body = h(`<div class="form">
    <p class="small">${e.code === 'auth' ? 'GitHub anahtarının süresi dolmuş ya da silinmiş. Yeni bir anahtar oluşturup Ayarlar → Otomatik takip → Anahtarı değiştir ile kaydet.' : `Uygulamadaki GitHub anahtarı depoyu okuyabiliyor ama yazamıyor. Bu yüzden "şimdi çek" isteği ve yeni fon takibi çalışmıyor; fiyatlar yine de zamanlanmış çekimlerle gelir.`}</p>
    ${e.code === 'auth' ? '' : `<p class="small"><b>Düzeltmek için (aynı anahtar, yeniden girmeye gerek yok):</b></p>
    <ol class="small steps">
      <li><a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener">GitHub → Fine-grained tokens</a> sayfasını aç, uygulamaya girdiğin anahtara (ör. <b>Portföyüm</b>) dokun → <b>Edit</b>.</li>
      <li><b>Repository access</b> → <b>Only select repositories</b> → <b>${esc(repo)}</b> seçili olsun.</li>
      <li><b>Repository permissions</b> → <b>Contents</b> → <b>Read and write</b>.</li>
      <li>Yedek için <b>Account permissions → Gists: Read and write</b> açık kalsın.</li>
      <li>En altta <b>Update</b>. Sonra aşağıdaki düğmeyle dene.</li>
    </ol>
    <p class="muted small">Klasik anahtar (ghp_…) kullanıyorsan <b>repo</b> ve <b>gist</b> kutularının işaretli olması gerekir.</p>`}
    <button class="btn full" type="button" id="thr">Tekrar dene</button></div>`);
  const dlg = sheet('GitHub anahtarının izni eksik', body);
  dlg.querySelector('#thr').onclick = () => { dlg.close(); try { localStorage.removeItem('portfoy.istek'); } catch { /* yok */ } maybeRequestFetch({ force: true }); };
}

// Aktarım (#veri=) ya da değerleme düzeltme (#yama=) bağlantısını yapıştırma
function pasteLink(before) {
  const v = prompt('Aktarım ya da düzeltme bağlantısını buraya yapıştır');
  if (!v) return;
  const y = v.match(/#yama=([A-Za-z0-9_-]+)/);
  if (y) {
    try { if (applyPatchCode(y[1])) { before?.(); render(); toast('Değerleme güncellendi ✓'); } } catch { alert('Düzeltme bağlantısı okunamadı. Bağlantının tamamını kopyaladığından emin ol.'); }
    return;
  }
  const m = v.match(/#veri=([A-Za-z0-9_-]+)/);
  if (!m) return alert('Geçerli bir bağlantı değil. Bağlantının tamamını (https://… ile başlayan) kopyaladığından emin ol.');
  try {
    if ((S.funds.length || S.others.assets.length) && !confirm('Bağlantıdaki portföy bu cihaza aktarılsın mı? Mevcut veri değiştirilecek.')) return;
    S = store.normalize({ ...store.decodeShare(m[1]), snapshots: S.snapshots }); persist(); before?.(); refresh();
  } catch { alert('Bağlantı okunamadı'); }
}

function fixCash() {
  const dups = findCashDuplicates(S.others, S.funds, 0.05);
  if (!dups.length) return toast('Kaldırılacak bir çift sayım bulunamadı');
  if (!confirm(`${dups.map((d) => `${dTR(d.date)} değerlemesindeki nakit (${money(d.value, 'TRY', 0)})`).join(', ')} fonlarla aynı para olduğu için kaldırılsın mı? Diğer tarihlerdeki değerler değişmez.`)) return;
  removeCashDuplicates(S.others, dups); persist(); render();
}
window.__app = { addFund, importFile, backupRestore, fixCash };

export async function init() {
  importFromHash();
  // uygulama açıkken yorum/yama bağlantısı açılırsa (yalnızca adres çubuğundaki # değişir)
  window.addEventListener('hashchange', () => { if (/^#(yorum|yama|veri)=/.test(location.hash)) { importFromHash(); render(); } });
  document.querySelectorAll('.tabbar button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  $('#settings').onclick = settings;
  kaydirmaIpuclari();
  $('#reload').onclick = async () => {
    try { await (await navigator.serviceWorker?.getRegistration())?.update(); } catch { /* yok */ }
    await refresh(); maybeRequestFetch(); syncFromBackup();
  };
  try { await navigator.storage?.persist?.(); } catch { /* yok */ }
  render();
  await refresh();
  syncFromBackup();
  let w = innerWidth;
  addEventListener('resize', () => { if (Math.abs(innerWidth - w) > 40) { w = innerWidth; render(); } else fitNumbers(main()); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (C.today !== todayISO()) refresh();
    syncFromBackup();
  });
  if ('serviceWorker' in navigator) {
    // Yeni sürüm yüklenince sayfayı bir kez yenile ki yeni kod hemen çalışsın
    const had = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
  }
}
