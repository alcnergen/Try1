// Saf hesaplama fonksiyonları (DOM yok) — testlerde de kullanılır.

export const DAY = 864e5;
export const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
};
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

// Sıralı [tarih, değer] dizisinde tarihe eşit ya da önceki son değer
export function valueAt(points, date) {
  if (!points || !points.length || date < points[0][0]) return null;
  let lo = 0, hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid][0] <= date) lo = mid; else hi = mid - 1;
  }
  return points[lo][1];
}
// Tarihten önceki ilk değer yoksa ilk değeri döndürür (alım öncesi kur gibi durumlar için)
export const valueAtOrFirst = (points, date) => valueAt(points, date) ?? points?.[0]?.[1] ?? null;

export function mergePoints(...lists) {
  const m = new Map();
  for (const l of lists) for (const [d, v] of l || []) if (v != null && Number.isFinite(v)) m.set(d, v);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

// İki seriyi tarih bazında birleştirip fonksiyon uygular (ör. ons × kur)
export function combine(a, b, fn) {
  if (!a?.length || !b?.length) return [];
  const dates = [...new Set([...a.map((p) => p[0]), ...b.map((p) => p[0])])].sort();
  const out = [];
  for (const d of dates) {
    const x = valueAt(a, d), y = valueAt(b, d);
    if (x != null && y != null) out.push([d, fn(x, y)]);
  }
  return out;
}

// İşlemlerden (alış/satış) pozisyon: ortalama maliyet yöntemi
export function positionAt(txs, date) {
  let qty = 0, cost = 0, realized = 0, invested = 0;
  for (const t of txs) {
    if (t.date > date) break;
    const fee = Number(t.fee) || 0;
    if (t.type === 'sell') {
      const avg = qty > 0 ? cost / qty : 0;
      const q = Math.min(t.qty, qty);
      realized += q * t.price - q * avg - fee;
      cost -= q * avg;
      qty -= q;
      invested -= q * t.price - fee;
    } else {
      qty += t.qty;
      cost += t.qty * t.price + fee;
      invested += t.qty * t.price + fee;
    }
  }
  return { qty, cost, realized, invested, avg: qty > 0 ? cost / qty : 0 };
}

export const sortTx = (txs) => [...txs].sort((a, b) => a.date.localeCompare(b.date) || (a.type === 'sell') - (b.type === 'sell'));

// FIFO lotları: satışlar en eski alışlardan düşülür (fon satışında stopaj bu sırayla hesaplanır)
export function fifoLots(txs) {
  const lots = [];
  for (const t of sortTx(txs)) {
    if (t.type === 'sell') {
      let q = t.qty;
      while (q > 1e-9 && lots.length) { const l = lots[0], d = Math.min(q, l.qty); l.qty -= d; q -= d; if (l.qty <= 1e-9) lots.shift(); }
    } else if (t.qty > 0) lots.push({ date: t.date, qty: t.qty, cost: t.price + (Number(t.fee) || 0) / t.qty });
  }
  return lots;
}

// İstenen net tutarı çekmek için satılacak adet: en eski lottan başlanır, stopaj yalnız kâra kesilir
export function netCek(txs, price, rate, hedef, { tamAdet = true } = {}) {
  const lots = fifoLots(txs);
  const toplamAdet = lots.reduce((a, l) => a + l.qty, 0);
  let need = hedef, qty = 0, brut = 0, stopaj = 0;
  const kullanilan = [];
  for (const l of lots) {
    if (need <= 1e-6) break;
    const vergi = rate * Math.max(0, price - l.cost), birim = price - vergi;
    if (!(birim > 0)) continue;
    let q = Math.min(l.qty, need / birim);
    if (tamAdet) q = Math.min(l.qty, Math.ceil(q - 1e-9));
    qty += q; brut += q * price; stopaj += q * vergi; need -= q * birim;
    kullanilan.push({ date: l.date, qty: q, cost: l.cost, stopaj: q * vergi });
  }
  return { qty, brut, stopaj, net: brut - stopaj, yeter: need <= 1e-6, toplamAdet, kalanAdet: toplamAdet - qty, lotlar: kullanilan };
}

// Belirli bir günde fon fiyatı: veri > el ile girilen > son işlem fiyatı
export function priceOn(fundPts, txs, date) {
  const p = valueAt(fundPts, date);
  if (p != null) return p;
  let last = null;
  for (const t of txs) if (t.date <= date) last = t.price;
  return last;
}

// Tek fonun belirli bir gündeki durumu
export function fundState(f, pts, date, taxRate) {
  const txs = sortTx(f.txs || []);
  const pos = positionAt(txs, date);
  const price = priceOn(pts, txs, date);
  const value = pos.qty * (price || 0);
  const unreal = value - pos.cost;
  const gross = unreal + pos.realized;
  const rate = f.tax ?? taxRate;
  const tax = unreal > 0 ? unreal * rate : 0;
  return { ...pos, price, value, unreal, gross, tax, net: gross - tax };
}

// Portföyün gün gün geçmişi
export function portfolioHistory(funds, priceMap, usdPts, { taxRate = 0.175, end = todayISO() } = {}) {
  const all = funds.flatMap((f) => (f.txs || []).map((t) => t.date));
  if (!all.length) return [];
  const start = all.sort()[0];
  const dates = new Set([start, end]);
  for (const f of funds) for (const [d] of priceMap[f.code] || []) if (d >= start && d <= end) dates.add(d);
  for (const f of funds) for (const t of f.txs || []) dates.add(t.date);
  const out = [];
  for (const d of [...dates].sort()) {
    let value = 0, cost = 0, gross = 0, net = 0, invested = 0, costUsd = 0;
    const usd = valueAtOrFirst(usdPts, d);
    for (const f of funds) {
      const s = fundState(f, priceMap[f.code], d, taxRate);
      value += s.value; cost += s.cost; gross += s.gross; net += s.net; invested += s.invested;
    }
    // USD maliyet: her alımın kendi günündeki kurla
    for (const f of funds) for (const t of f.txs || []) {
      if (t.date > d) continue;
      const k = valueAtOrFirst(usdPts, t.date);
      if (!k) continue;
      const amt = t.qty * t.price;
      costUsd += t.type === 'sell' ? -amt / k : (amt + (Number(t.fee) || 0)) / k;
    }
    out.push({ date: d, value, cost, invested, gross, net, usd, valueUsd: usd ? value / usd : null, costUsd });
  }
  return out;
}

// Para akışlarını bir kıyas varlığa uygulayıp "aynı parayı oraya koysaydım" değeri
export function replicate(funds, benchPts, date) {
  let units = 0;
  const flows = funds.flatMap((f) => (f.txs || []).map((t) => ({ ...t }))).sort((a, b) => a.date.localeCompare(b.date));
  for (const t of flows) {
    if (t.date > date) break;
    // Kıyas verisi işlem gününü kapsamalı (en fazla 7 gün sonra başlıyorsa ilk değer kabul edilir)
    let p = valueAt(benchPts, t.date);
    if (p == null && benchPts?.length && daysBetween(t.date, benchPts[0][0]) <= 7) p = benchPts[0][1];
    if (!p) return null;
    const amt = t.qty * t.price + (t.type === 'sell' ? -(Number(t.fee) || 0) : Number(t.fee) || 0);
    units += t.type === 'sell' ? -amt / p : amt / p;
  }
  const now = valueAt(benchPts, date) ?? benchPts?.[benchPts.length - 1]?.[1];
  return now ? units * now : null;
}

// Kıyas verisi portföyden sonra başlayan varlıklar (ör. yeni halka arz) için: ilk veri gününde portföyün o günkü
// değeri tamamen o varlığa geçirilmiş, sonraki her alış/satış da aynı gün ona yapılmış gibi hesaplanır.
// Dönüş: varlıktaki değer ve o günden sonraki nakit akışları ([tarih, ±tutar], alış +)
export function replicateFrom(funds, benchPts, from, startVal, date) {
  const p0 = valueAt(benchPts, from) ?? benchPts?.[0]?.[1];
  if (!p0 || !(startVal > 0)) return null;
  let units = startVal / p0;
  const flows = [];
  const txs = funds.flatMap((f) => (f.txs || []).map((t) => ({ ...t }))).filter((t) => t.date > from && t.date <= date).sort((a, b) => a.date.localeCompare(b.date));
  for (const t of txs) {
    const p = valueAt(benchPts, t.date);
    if (!p) return null;
    const amt = t.qty * t.price + (t.type === 'sell' ? -(Number(t.fee) || 0) : Number(t.fee) || 0);
    const sgn = t.type === 'sell' ? -1 : 1;
    units += (sgn * amt) / p;
    flows.push([t.date, sgn * amt]);
  }
  const now = valueAt(benchPts, date) ?? benchPts[benchPts.length - 1][1];
  return { v: units * now, flows };
}

// Dönem getirisi: son değer / dönem başındaki değer - 1
export function periodReturn(pts, fromDate, toDate) {
  if (!pts?.length) return null;
  const end = valueAt(pts, toDate);
  if (fromDate < pts[0][0]) return null;
  const start = valueAt(pts, fromDate);
  return end != null && start ? end / start - 1 : null;
}

export function periodStart(key, today) {
  const y = +today.slice(0, 4);
  switch (key) {
    case '1H': return addDays(today, -7);
    case '1A': return addDays(today, -30);
    case '3A': return addDays(today, -91);
    case '6A': return addDays(today, -182);
    case 'YB': return `${y - 1}-12-31`;
    case '1Y': return addDays(today, -365);
    case '3Y': return addDays(today, -365 * 3);
    case '5Y': return addDays(today, -365 * 5);
    default: return '1900-01-01';
  }
}

export const annualize = (r, days) => (r == null || days <= 0 ? null : Math.pow(1 + r, 365 / days) - 1);
export const dailyRate = (r, days) => (r == null || days <= 0 ? null : Math.pow(1 + r, 1 / days) - 1);

// Senaryo: aylık bileşik büyüme + aylık ek yatırım
export function projectScenario({ start, annual, months, monthly = 0, taxRate = 0.175, costBase }) {
  const m = Math.pow(1 + annual, 1 / 12) - 1;
  let v = start, cost = costBase;
  const path = [[0, v]];
  for (let i = 1; i <= months; i++) {
    v = v * (1 + m) + monthly;
    cost += monthly;
    path.push([i, v]);
  }
  const gross = v - cost;
  return { value: v, cost, gross, net: gross > 0 ? gross * (1 - taxRate) : gross, path };
}

export function monthsToTarget({ start, annual, monthly = 0, target }) {
  if (start >= target) return 0;
  const m = Math.pow(1 + annual, 1 / 12) - 1;
  let v = start;
  for (let i = 1; i <= 600; i++) {
    v = v * (1 + m) + monthly;
    if (v >= target) return i;
  }
  return null;
}

// Aylık TÜFE endeksini günlük seriye çevirir. Her ayın değeri o ayın 15'ine yerleştirilir, aradaki günler
// bileşik (geometrik) olarak doldurulur. Son açıklanan aydan sonrası, son 3 ayın ortalama aylık artışıyla
// tahmin edilir (TÜİK veriyi bir sonraki ayın başında açıklar). Dönüş: { points, estimatedAfter }
export function cpiDaily(monthly, end = todayISO()) {
  if (!monthly || monthly.length < 2) return { points: [], estimatedAfter: null };
  const anchors = monthly.map(([d, v]) => [d.slice(0, 8) + '15', v]);
  const n = anchors.length;
  const k = Math.min(3, n - 1);
  const mRate = Math.pow(anchors[n - 1][1] / anchors[n - 1 - k][1], 1 / k); // aylık çarpan
  const dRate = Math.pow(mRate, 12 / 365);
  const out = [];
  for (let i = 0; i < n - 1; i++) {
    const [d0, v0] = anchors[i], [d1, v1] = anchors[i + 1];
    const span = daysBetween(d0, d1);
    const g = Math.pow(v1 / v0, 1 / span);
    for (let j = 0; j < span; j++) out.push([addDays(d0, j), v0 * Math.pow(g, j)]);
  }
  const [lastD, lastV] = anchors[n - 1];
  out.push([lastD, lastV]);
  for (let d = addDays(lastD, 1), v = lastV * dRate; d <= end; d = addDays(d, 1), v *= dRate) out.push([d, v]);
  return { points: out, estimatedAfter: lastD };
}

// Nakit çift sayımı: Diğer varlıklardaki bir "Nakit" değeri, o değerleme tarihinden sonraki 7 gün içinde yapılan
// fon/hisse alımlarının toplam maliyetine (%0,5 içinde) eşitse, aynı para iki kez sayılıyor demektir.
export function findCashDuplicates(others, funds, tol = 0.005) {
  const out = [];
  const cashIds = new Set((others?.assets || []).filter((a) => a.cat === 'Nakit').map((a) => a.id));
  for (const v of others?.vals || []) {
    let cost = 0;
    for (const f of funds || []) {
      if (f.pb && f.pb !== 'TRY') continue;
      for (const t of f.txs || []) {
        if (t.type !== 'sell' && t.date >= v.date && daysBetween(v.date, t.date) <= 7) cost += t.qty * t.price + (Number(t.fee) || 0);
      }
    }
    if (!(cost > 0)) continue;
    for (const id of cashIds) {
      const x = Number(v.values?.[id]);
      if (x > 0 && Math.abs(x - cost) / cost <= tol) out.push({ date: v.date, assetId: id, value: x, cost });
    }
  }
  return out;
}

// Tekrarı kaldırır: yalnızca çakışan değerlemedeki nakit değeri silinir; başka tarihte kullanılmayan nakit kalemi de kalkar
export function removeCashDuplicates(others, dups) {
  for (const d of dups) {
    const v = others.vals.find((x) => x.date === d.date);
    if (v) delete v.values[d.assetId];
  }
  const used = new Set(others.vals.flatMap((v) => Object.keys(v.values || {})));
  others.assets = others.assets.filter((a) => a.cat !== 'Nakit' || used.has(a.id));
  return others;
}

// Hafta sonunu atlayarak sonraki iş günü (resmi tatiller hariç)
export function nextBusinessDay(iso) {
  let d = addDays(iso, 1);
  while ([0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())) d = addDays(d, 1);
  return d;
}

// Değerleme yaması: belirli bir tarihteki diğer varlık değerlerini ada göre yazar (eksik kalem oluşturulur).
// patch = { tarih, usd?, kalemler: [{ ad, tur, deger }], sonrakilere?: true }
export function applyValuationPatch(others, patch, newId) {
  const norm = (s) => String(s || '').trim().toLocaleLowerCase('tr-TR');
  const byName = new Map(others.assets.map((a) => [norm(a.name), a]));
  const values = {};
  for (const k of patch.kalemler || []) {
    let a = byName.get(norm(k.ad));
    if (!a) { a = { id: newId(), name: k.ad, cat: k.tur || 'Diğer' }; others.assets.push(a); byName.set(norm(k.ad), a); }
    else if (k.tur) a.cat = k.tur;
    values[a.id] = Number(k.deger);
  }
  let v = others.vals.find((x) => x.date === patch.tarih);
  if (!v) { v = { date: patch.tarih, usd: patch.usd ?? null, values: {} }; others.vals.push(v); }
  if (patch.usd) v.usd = patch.usd;
  v.values = values; // o tarihin değerleri yamadakilerle birebir aynı olur
  if (patch.sonrakilere) for (const x of others.vals) if (x.date > patch.tarih) for (const [id, val] of Object.entries(values)) if (id in x.values) x.values[id] = val;
  others.vals.sort((a, b) => a.date.localeCompare(b.date));
  return others;
}
