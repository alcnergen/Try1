// VIX korku endeksi: Özet'te canlı gösterge çemberi.
// Anlık değer telefondan TradingView'den çekilir (dakikada bir, uygulama açık ve görünürken);
// çekilemezse günlük veri dosyasındaki son kapanış gösterilir. Kişisel veri kullanmaz.
import { fetchPrices } from './yorum.js';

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
let secili = null;   // dokunulan bölgenin sırası; null = anlık değerin bölgesi
async function gunlukYukle() {
  if (gunluk) return gunluk;
  try { const r = await fetch('data/series/G_VIX.json'); if (r.ok) gunluk = (await r.json()).points || null; } catch { /* çevrimdışı */ }
  return gunluk;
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
  const yilOnce = new Date(new Date(son).getTime() - 365 * 864e5).toISOString().slice(0, 10);
  const yil = pts.filter(([d]) => d >= yilOnce).map(([, x]) => x);
  const on = pts.filter(([d]) => d >= String(+son.slice(0, 4) - 10) + son.slice(4)).map(([, x]) => x).sort((a, b) => a - b);
  return {
    ara: { min: Math.min(...yil), max: Math.max(...yil) },
    yuzde: yil.filter((x) => x < v).length / yil.length,
    medyan: on[Math.floor(on.length / 2)],
    dunku: pts[pts.length - 1][1],
    sonTarih: son,
  };
}

function ciz(el) {
  const pts = gunluk;
  const v = canli?.fiyat ?? pts?.[pts.length - 1]?.[1];
  if (v == null) { el.querySelector('.vx-govde').innerHTML = '<p class="muted small">VIX verisi henüz yok.</p>'; return; }
  const st = istatistik(pts, v);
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
    ${st ? `<div class="vx-bilgi">
      <div><span class="label">Son 1 yıl</span><b>${n1.format(st.ara.min)} – ${n1.format(st.ara.max)}</b><span class="muted">aralık</span></div>
      <div><span class="label">1 yıl içinde</span><b>%${n0.format(st.yuzde * 100)}</b><span class="muted">günden yüksek</span></div>
      <div><span class="label">10 yıl ortanca</span><b>${n1.format(st.medyan)}</b><span class="muted">olağan seviye</span></div>
    </div>` : ''}`;
  const durum = el.querySelector('.vx-durum');
  durum.innerHTML = canli
    ? `<span class="vx-nabiz" aria-hidden="true"></span>Anlık · ${saat(canli.zaman)} güncellendi`
    : st ? `Günlük kapanış · ${gunTR(st.sonTarih)}` : '';
}

/** Özet'e eklenecek kart */
export const kart = () => `<section class="card vix" id="vix">
  <h2>Korku endeksi (VIX)</h2><div class="vx-durum muted small"></div>
  <div class="vx-govde"><div class="vx-kadran">${cember(MIN)}</div></div>
  <details class="fold"><summary><h3>Nasıl okunur?</h3></summary><p class="muted small">VIX, S&amp;P 500 opsiyonlarından hesaplanan, önümüzdeki 30 gün için beklenen oynaklıktır; piyasa korktukça yükselir. Çemberdeki renkler bölgeleri gösterir; bir bölgeye ya da altındaki etiketlere dokununca ne anlama geldiği yazar. İnce gri yay son 1 yılda görülen aralığı, kalın açık yay bugünün gün içi aralığını gösterir. Değer uygulama açıkken dakikada bir TradingView'den yenilenir (birkaç dakika gecikmeli olabilir) ve yaklaşık TSİ 11:15 – 00:15 arasında değişir; diğer saatlerde son değer görünür. VIX yükselişi kırmızı, düşüşü yeşil gösterilir. Yatırım tavsiyesi değildir.</p></details>
</section>`;

let zamanlayici = null;
/** Kart DOM'a eklendikten sonra çağrılır: önce eldekini çizer, sonra veriyi tazeler ve dakikada bir yeniler */
export async function bagla(root) {
  const el = root.querySelector('#vix');
  if (!el) return;
  // Bölgeye (çemberde ya da altındaki etiketlerde) dokununca açıklaması; aynısına tekrar dokununca anlık bölgeye döner
  el.addEventListener('click', (e) => {
    const z = e.target.closest('[data-z]');
    if (!z) return;
    const i = +z.dataset.z;
    secili = secili === i ? null : i;
    ciz(el);
  });
  if (gunluk || canli) ciz(el);
  await gunlukYukle();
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
