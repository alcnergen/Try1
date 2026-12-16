// VIX korku endeksi: Özet'te canlı gösterge çemberi.
// Anlık değer telefondan TradingView'den çekilir (dakikada bir, uygulama açık ve görünürken);
// çekilemezse günlük veri dosyasındaki son kapanış gösterilir. Kişisel veri kullanmaz.
import { fetchPrices } from './yorum.js';
import { lineChart } from './chart.js';

const SEMBOL = 'TVC:VIX';
const MIN = 10, MAX = 50;          // çember ölçeği (dışı kenara yapışır)
const A0 = 150, SPAN = 240;        // derece: sol alttan başlayıp üstten sağ alta
// Bölgeler: [alt, üst, ad, renk değişkeni, açıklama]
export const BOLGELER = [
  [MIN, 15, 'Sakin', '--vx1', 'Piyasa rahat, yatırımcı kaygısız. 12 altı aşırı rahatlık sayılır; böyle dönemlerin ardından ani sarsıntılar gelebilir.'],
  [15, 20, 'Normal', '--vx2', 'Olağan oynaklık; uzun vadeli ortalama bu civarda. Piyasa kendi seyrinde.'],
  [20, 25, 'Tedirgin', '--vx3', 'Endişe artıyor; günlük dalgalanmalar ortalamanın üstünde. Haber akışına duyarlı dönem.'],
  [25, 30, 'Gergin', '--vx4', 'Belirgin korku; %1–2\'lik sert günler sıklaşır. Kademeli alım düşünenler için izleme bölgesi.'],
  [30, 40, 'Korku', '--vx5', 'Yoğun korku. 30 üstü geçmişte sonraki aylar için çoğu zaman iyi alım fırsatı oldu.'],
  [40, MAX, 'Panik', '--vx6', 'Aşırı panik (2008, 2020 gibi). Tarihte nadir ve genelde kısa süreli; dip bölgelerine denk gelir.'],
];
export const bolge = (v) => BOLGELER.find(([a, b]) => v < b) || BOLGELER[BOLGELER.length - 1];

const aci = (v) => A0 + (SPAN * (Math.min(MAX, Math.max(MIN, v)) - MIN)) / (MAX - MIN);
const nokta = (a, r) => { const t = (a * Math.PI) / 180; return [100 + r * Math.cos(t), 100 + r * Math.sin(t)]; };
const yay = (a0, a1, r) => { const [x0, y0] = nokta(a0, r), [x1, y1] = nokta(a1, r); return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
const nf = (d) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const n2 = nf(2), n1 = nf(1), n0 = nf(0);
const saat = (d) => d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
const gunTR = (iso) => iso.split('-').reverse().join('.');

/** Çember SVG'si: v değer, ara {min,max} son 1 yıl, gun {dusuk,yuksek} gün içi */
export function cember(v, { ara, gun, sec = null } = {}) {
  const ak = aci(v);
  const zones = BOLGELER.map(([a, b, , c], i) => {
    const s = aci(a) + (a === MIN ? 0 : 1.2), e = aci(b) - (b === MAX ? 0 : 1.2);
    const dolu = v >= a;
    // yalnızca iki dış uç yuvarlak; bölge sınırları düz kesilir. Saydamlık grupta: uç ile yay üst üste binip koyulaşmaz
    const uc = a === MIN ? nokta(A0, 84) : b === MAX ? nokta(A0 + SPAN, 84) : null;
    // dokunma alanı: görünmez, kalın yay (parmakla rahat seçilsin)
    return `<g class="${dolu ? 'dolu' : 'bos'}${sec === i ? ' sec' : ''}" data-z="${i}"><path d="${yay(s, e, 84)}" stroke="var(${c})"/>${uc ? `<circle cx="${uc[0].toFixed(2)}" cy="${uc[1].toFixed(2)}" r="6" fill="var(${c})"/>` : ''}<path class="vx-hit" d="${yay(aci(a), aci(b), 84)}"/></g>`;
  }).join('');
  const etiket = [10, 20, 30, 40, 50].map((t) => { const [x, y] = nokta(aci(t), 66); return `<text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}">${t}</text>`; }).join('');
  const aralik = ara ? `<path class="vx-ara" d="${yay(aci(ara.min), Math.max(aci(ara.max), aci(ara.min) + 0.5), 74)}"/>` : '';
  const gunIci = gun && gun.yuksek > gun.dusuk ? `<path class="vx-gun" d="${yay(aci(gun.dusuk), Math.max(aci(gun.yuksek), aci(gun.dusuk) + 0.5), 84)}"/>` : '';
  const [kx, ky] = nokta(ak, 84);
  return `<svg class="vx-svg" viewBox="0 0 200 156" role="img" aria-label="VIX ${n2.format(v)}, ${bolge(v)[2]}">
    <g class="vx-zon">${zones}</g>${gunIci}${aralik}<g class="vx-tick">${etiket}</g>
    <circle class="vx-knob" cx="${kx.toFixed(2)}" cy="${ky.toFixed(2)}" r="8" style="--c:var(${bolge(v)[3]})"/>
  </svg>`;
}

// ---------- veri ----------
let gunluk = null;   // [[tarih, kapanış], …]
let canli = null;    // { fiyat, yuksek, dusuk, degisim, zaman }
let secili = null;
let ndx = null;      // Nasdaq 100 günlük kapanış (geçmiş analizi için)
let ufuk = 63;       // analiz ufku (işlem günü)
let donem = '1y';    // karşılaştırma dönemi: 1y / 10y / all
export const DONEMLER = [['1y', '1 yıl', 252], ['10y', '10 yıl', 2520], ['all', 'Tümü', Infinity]];
const donemBilgi = () => DONEMLER.find(([k]) => k === donem);
let analizOnbellek = null;   // dokunulan bölgenin sırası; null = anlık değerin bölgesi
async function gunlukYukle() {
  if (gunluk) return gunluk;
  try { const r = await fetch('data/series/G_VIX.json'); if (r.ok) gunluk = (await r.json()).points || null; } catch { /* çevrimdışı */ }
  return gunluk;
}
async function ndxYukle() {
  if (ndx) return ndx;
  try { const r = await fetch('data/series/NDX.json'); if (r.ok) ndx = (await r.json()).points || null; } catch { /* çevrimdışı */ }
  return ndx;
}
async function canliCek() {
  try {
    const p = (await fetchPrices([SEMBOL]))[SEMBOL];
    if (p && Number.isFinite(p.fiyat)) canli = { ...p, zaman: new Date() };
  } catch { /* bağlantı yok */ }
  return canli;
}

function istatistik(pts, v) {
  if (!pts?.length) return null;
  const son = pts[pts.length - 1][0];
  const yilGeri = (n) => String(+son.slice(0, 4) - n) + son.slice(4);
  const bas = donem === '1y' ? yilGeri(1) : donem === '10y' ? yilGeri(10) : '';
  const sec = pts.filter(([d]) => d >= bas);
  const xs = sec.map(([, x]) => x), sirali = [...xs].sort((a, b) => a - b);
  const iMin = xs.indexOf(sirali[0]), iMax = xs.indexOf(sirali[sirali.length - 1]);
  return {
    ara: { min: sirali[0], max: sirali[sirali.length - 1], minT: sec[iMin][0], maxT: sec[iMax][0] },
    yuzde: xs.filter((x) => x < v).length / xs.length,
    medyan: sirali[Math.floor(sirali.length / 2)],
    seri: sec,
    ilk: sec[0][0],
    dunku: pts[pts.length - 1][1],
    sonTarih: son,
  };
}

// ---------- Geçmiş analizi: VIX bugünkü yüzdelikteyken Nasdaq 100 sonra ne yaptı ----------
export const UFUKLAR = [[21, '1 ay'], [63, '3 ay'], [126, '6 ay'], [252, '1 yıl']];
const SERT = 0.10, BANT = 0.04;
/** Her gün için VIX'in önceki 252 günün yüzde kaçından yüksek olduğu ve Nasdaq kapanışı */
function hazirla(vixPts, ndxPts, pencere) {
  const nd = new Map(ndxPts);
  const rows = vixPts.filter(([d]) => nd.has(d)).map(([d, x]) => ({ d, x, n: nd.get(d), p: null }));
  // "Tümü": o güne kadarki tüm geçmiş (en az 1 yıl birikince başlar)
  const ilk = Number.isFinite(pencere) ? pencere : 252;
  for (let i = ilk; i < rows.length; i++) {
    let alt = 0; const x = rows[i].x, j0 = Number.isFinite(pencere) ? i - pencere : 0;
    for (let j = j0; j < i; j++) if (rows[j].x < x) alt++;
    rows[i].p = alt / (i - j0);
  }
  return rows;
}
function ozet(rows, sec, h) {
  const r = [], dus = [], yuk = [];
  for (const i of sec) {
    if (i + h >= rows.length) continue;
    const p0 = rows[i].n; let lo = Infinity, hi = -Infinity;
    for (let k = i + 1; k <= i + h; k++) { const v = rows[k].n; if (v < lo) lo = v; if (v > hi) hi = v; }
    r.push(rows[i + h].n / p0 - 1); dus.push(lo / p0 - 1); yuk.push(hi / p0 - 1);
  }
  if (!r.length) return null;
  const s = [...r].sort((a, b) => a - b);
  return { adet: r.length, medyan: s[Math.floor(s.length / 2)], pozitif: r.filter((x) => x > 0).length / r.length,
    sertDus: dus.filter((x) => x <= -SERT).length / r.length, sertYuk: yuk.filter((x) => x >= SERT).length / r.length,
    enKotu: s[0], enIyi: s[s.length - 1], p10: s[Math.floor(s.length * 0.1)], p90: s[Math.floor(s.length * 0.9)] };
}
function analiz(yuzde) {
  if (!gunluk || !ndx) return null;
  const rk = `${gunluk.length}|${ndx.length}|${donem}`;
  const key = `${rk}|${Math.round(yuzde * 100)}|${ufuk}`;
  if (analizOnbellek?.key === key) return analizOnbellek.v;
  const rows = analizOnbellek?.rows && analizOnbellek.rowsKey === rk ? analizOnbellek.rows : hazirla(gunluk, ndx, donemBilgi()[2]);
  const benzer = [], tum = [];
  rows.forEach((r, i) => { if (r.p == null) return; tum.push(i); if (Math.abs(r.p - yuzde) <= BANT) benzer.push(i); });
  // birbirinden 20 işlem gününden uzak başlangıçlar ayrı dönem sayılır
  const baslar = []; let son = -99;
  for (const i of benzer) { if (i - son > 20) baslar.push(i); son = i; }
  const sonuc = (i) => {
    if (i + ufuk >= rows.length) { const k = rows.length - 1; return { d: rows[i].d, getiri: rows[k].n / rows[i].n - 1, bitmedi: true }; }
    return { d: rows[i].d, getiri: rows[i + ufuk].n / rows[i].n - 1 };
  };
  const v = { benzer: ozet(rows, benzer, ufuk), tum: ozet(rows, tum, ufuk), gun: benzer.length, donem: baslar.length,
    ilk: rows.find((r) => r.p != null)?.d, sonDonemler: baslar.slice(-6).reverse().map(sonuc),
    bant: [Math.max(0, yuzde - BANT), Math.min(1, yuzde + BANT)] };
  analizOnbellek = { key, v, rows, rowsKey: rk };
  return v;
}
const ayYil = (iso) => { const [y, m] = iso.split('-'); return `${['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'][+m - 1]} ${y}`; };
const yz = (x, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}%${nf(d).format(Math.abs(x * 100))}`;
const yo = (x) => `%${n0.format(x * 100)}`;
function analizHTML(st) {
  const a = analiz(st.yuzde);
  if (!a || !a.benzer) return ndx ? '' : '<p class="muted small">Geçmiş analizi için Nasdaq verisi yükleniyor…</p>';
  const b = a.benzer, t = a.tum, uad = UFUKLAR.find(([h]) => h === ufuk)[1];
  // benzer değer olağandan belirgin farklıysa renklendirilir (iyi yöne yeşil, kötü yöne kırmızı)
  const renk = (x, y, iyi) => (Math.abs(x - y) < 0.03 || iyi == null ? '' : (x > y) === iyi ? 'up' : 'down');
  const ok = (x, y) => (Math.abs(x - y) < 0.03 ? '' : x > y ? ' ▲' : ' ▼');
  const satir = (ad, bx, tx, f, iyi) => `<div class="vg-sat"><span>${ad}</span><b class="${renk(bx, tx, iyi)}">${f(bx)}${iyi == null ? '' : ok(bx, tx)}</b><span class="muted">${f(tx)}</span></div>`;
  // aralık çubuğu: %10–%90 bandı ve ortanca, benzer ile tüm günler
  const lo = Math.min(b.p10, t.p10, 0), hi = Math.max(b.p90, t.p90, 0), w = hi - lo || 1;
  const x = (v) => ((v - lo) / w) * 100;
  const cubuk = (o, sinif, ad) => `<div class="vg-cubuk ${sinif}"><span class="vg-ad">${ad}</span><span class="vg-iz"><i style="left:${x(o.p10)}%;width:${x(o.p90) - x(o.p10)}%"></i><b style="left:${x(o.medyan)}%"></b></span><span class="vg-m">${yz(o.medyan)}</span></div>`;
  return `<div class="vx-gecmis">
    <h3>Geçmişte benzer dönemler</h3>
    <p class="small">VIX'in ${donem === '1y' ? 'önceki bir yılın' : donem === '10y' ? 'önceki 10 yılın' : 'o güne kadarki tüm geçmişin'} <b>${yo(a.bant[0])}–${yo(a.bant[1])}</b> günden yüksek olduğu zamanlar ${a.ilk.slice(0, 4)}'dan beri <b>${n0.format(a.gun)} gün</b>, <b>${a.donem} ayrı dönem</b>. Sonrasında Nasdaq 100:</p>
    <div class="seg full vg-seg" role="group" aria-label="Süre">${UFUKLAR.map(([h, ad]) => `<button type="button" data-uf="${h}" class="${h === ufuk ? 'on' : ''}">${ad}</button>`).join('')}</div>
    <div class="vg-cubuklar">${cubuk(b, 'b', 'Benzer günler')}${cubuk(t, 't', 'Tüm günler')}<div class="vg-olcek muted"><span>${yz(lo, 0)}</span><span>0</span><span>${yz(hi, 0)}</span></div></div>
    <div class="vg-tablo"><div class="vg-sat vg-bas muted"><span>${uad} sonra</span><span>Benzer</span><span>Olağan</span></div>
      ${satir('Ortanca getiri', b.medyan, t.medyan, (v) => yz(v), true)}
      ${satir('Yükselmiş olma', b.pozitif, t.pozitif, yo, true)}
      ${satir(`%${SERT * 100}+ sert düşüş`, b.sertDus, t.sertDus, yo, false)}
      ${satir(`%${SERT * 100}+ sert yükseliş`, b.sertYuk, t.sertYuk, yo, true)}
      ${satir('En kötü', b.enKotu, t.enKotu, (v) => yz(v, 0), null)}
      ${satir('En iyi', b.enIyi, t.enIyi, (v) => yz(v, 0), null)}
    </div>
    <p class="muted small">"Olağan": ${a.ilk.slice(0, 4)}'dan beri tüm günler. "Sert düşüş/yükseliş": ${uad} içinde herhangi bir anda Nasdaq'ın başlangıca göre %${SERT * 100} ya da daha fazla düşmüş/yükselmiş olması.</p>
    <h3 class="vg-alt">Son benzer dönemler</h3>
    <div class="vg-liste">${a.sonDonemler.map((o) => `<div><span>${ayYil(o.d)}</span><b class="${o.getiri > 0 ? 'up' : 'down'}">${yz(o.getiri)}</b><span class="muted">${o.bitmedi ? 'şimdiye kadar' : `${uad} sonra`}</span></div>`).join('')}</div>
    <p class="muted small">Benzer günler birbirine yakın ve iç içe olduğundan sonuçlar bağımsız değildir; geçmiş gelecek için söz değildir. Yatırım tavsiyesi değildir.</p>
  </div>`;
}

function ciz(el) {
  const pts = gunluk;
  const v = canli?.fiyat ?? pts?.[pts.length - 1]?.[1];
  if (v == null) { el.querySelector('.vx-govde').innerHTML = '<p class="muted small">VIX verisi henüz yok.</p>'; return; }
  const st = istatistik(pts, v);
  const dAd = donem === '1y' ? 'Son 1 yıl' : donem === '10y' ? 'Son 10 yıl' : 'Tüm geçmiş';
  const [, , ad, renk] = bolge(v);
  const simdi = BOLGELER.indexOf(bolge(v));
  const gi = secili ?? simdi;
  const [ga, gb, gad, grenk, gacik] = BOLGELER[gi];
  const aralikYazi = ga === MIN ? `${gb} altı` : gb === MAX ? `${ga} üstü` : `${ga} – ${gb}`;
  // Günlük değişim: TradingView'in verdiği; yoksa son günlük kapanışa göre
  const deg = canli?.degisim ?? (st && canli ? v / st.dunku - 1 : null);
  const fark = deg != null ? v - v / (1 + deg) : null;
  const yon = fark == null ? '' : fark > 0 ? 'down' : fark < 0 ? 'up' : ''; // VIX yükselişi = korku artışı
  el.querySelector('.vx-govde').innerHTML = `
    <div class="vx-kadran">
      ${cember(v, { ara: st?.ara, gun: canli ? { dusuk: canli.dusuk, yuksek: canli.yuksek } : null, sec: secili })}
      <div class="vx-orta">
        <b class="vx-deger">${n2.format(v)}</b>
        <span class="vx-bolge" style="color:var(${renk})">${ad}</span>
        ${fark != null ? `<span class="vx-deg ${yon}">${fark > 0 ? '▲' : fark < 0 ? '▼' : '•'} ${n2.format(Math.abs(fark))} · %${n2.format(Math.abs(deg * 100))}</span>` : ''}
      </div>
    </div>
    <div class="vx-lejant" role="group" aria-label="VIX bölgeleri">${BOLGELER.map(([a, b, bad, c], i) => `<button type="button" data-z="${i}" class="${i === gi ? 'on' : ''}${i === simdi ? ' simdi' : ''}" style="--c:var(${c})" aria-pressed="${i === gi}"><i></i>${bad}<small>${a === MIN ? '<' + b : b === MAX ? a + '+' : a + '–' + b}</small></button>`).join('')}</div>
    <p class="vx-not" style="--c:var(${grenk})" aria-live="polite"><b>${gad} · ${aralikYazi}${gi === simdi ? ' <span class="vx-burada">şu an burada</span>' : ''}</b>${gacik}</p>
    ${st ? `<div class="row between vx-dn-bas"><span class="small"><b>${dAd}</b>${donem === 'all' ? ` <span class="muted">· ${st.ilk.slice(0, 4)}'dan beri</span>` : ''}</span><div class="seg vx-dn" role="group" aria-label="Dönem">${DONEMLER.map(([k, ad]) => `<button type="button" data-dn="${k}" class="${k === donem ? 'on' : ''}">${ad}</button>`).join('')}</div></div>
    <div class="vx-bilgi">
      <div><span class="label">Aralık</span><b>${n1.format(st.ara.min)} – ${n1.format(st.ara.max)}</b><span class="muted">en yüksek ${gunTR(st.ara.maxT).slice(3)}</span></div>
      <div><span class="label">Bugün</span><b>%${n0.format(st.yuzde * 100)}</b><span class="muted">günden yüksek</span></div>
      <div><span class="label">Ortanca</span><b>${n1.format(st.medyan)}</b><span class="muted">olağan seviye</span></div>
    </div>
    <div class="vx-grafik" aria-label="VIX geçmişi"></div>${analizHTML(st)}` : ''}`;
  const gr = el.querySelector('.vx-grafik');
  if (gr && st) {
    // uzun dönemlerde haftalık seyreltme (grafik hızlı kalsın)
    const adim = Math.max(1, Math.floor(st.seri.length / 600));
    const pts = st.seri.filter((_, i) => i % adim === 0 || i === st.seri.length - 1);
    requestAnimationFrame(() => lineChart(gr, [{ name: 'VIX', color: 'var(--vx4)', area: true, points: pts }], { height: 130, fmtY: (x) => n0.format(x), fmtTip: (x) => n2.format(x) }));
  }
  const durum = el.querySelector('.vx-durum');
  durum.innerHTML = canli
    ? `<span class="vx-nabiz" aria-hidden="true"></span>Anlık · ${saat(canli.zaman)} güncellendi`
    : st ? `Günlük kapanış · ${gunTR(st.sonTarih)}` : '';
}

/** Özet'e eklenecek kart */
export const kart = () => `<section class="card vix" id="vix">
  <h2>Korku endeksi (VIX)</h2><div class="vx-durum muted small"></div>
  <div class="vx-govde"><div class="vx-kadran">${cember(MIN)}</div></div>
  <details class="fold"><summary><h3>Nasıl okunur?</h3></summary><p class="muted small">VIX, S&amp;P 500 opsiyonlarından hesaplanan, önümüzdeki 30 gün için beklenen oynaklıktır; piyasa korktukça yükselir. Çemberdeki renkler bölgeleri gösterir; bir bölgeye ya da altındaki etiketlere dokununca ne anlama geldiği yazar. İnce gri yay seçilen dönemde (1 yıl, 10 yıl ya da tüm geçmiş) görülen aralığı, kalın açık yay bugünün gün içi aralığını gösterir. Değer uygulama açıkken dakikada bir TradingView'den yenilenir (birkaç dakika gecikmeli olabilir) ve yaklaşık TSİ 11:15 – 00:15 arasında değişir; diğer saatlerde son değer görünür. VIX yükselişi kırmızı, düşüşü yeşil gösterilir. Yatırım tavsiyesi değildir.</p></details>
</section>`;

let zamanlayici = null;
/** Kart DOM'a eklendikten sonra çağrılır: önce eldekini çizer, sonra veriyi tazeler ve dakikada bir yeniler */
export async function bagla(root) {
  const el = root.querySelector('#vix');
  if (!el) return;
  // Bölgeye (çemberde ya da altındaki etiketlerde) dokununca açıklaması; aynısına tekrar dokununca anlık bölgeye döner
  el.addEventListener('click', (e) => {
    const dn = e.target.closest('[data-dn]');
    if (dn) { donem = dn.dataset.dn; ciz(el); return; }
    const u = e.target.closest('[data-uf]');
    if (u) { ufuk = +u.dataset.uf; ciz(el); return; }
    const z = e.target.closest('[data-z]');
    if (!z) return;
    const i = +z.dataset.z;
    secili = secili === i ? null : i;
    ciz(el);
  });
  if (gunluk || canli) ciz(el);
  await Promise.all([gunlukYukle(), ndxYukle()]);
  if (!el.isConnected) return;
  ciz(el);
  if (!canli || Date.now() - canli.zaman > 55e3) { await canliCek(); if (el.isConnected) ciz(el); }
  clearInterval(zamanlayici);
  zamanlayici = setInterval(async () => {
    const guncel = document.querySelector('#vix');
    if (!guncel) { clearInterval(zamanlayici); zamanlayici = null; return; }
    if (document.hidden) return;
    await canliCek();
    const g = document.querySelector('#vix'); if (g) ciz(g);
  }, 60e3);
}
