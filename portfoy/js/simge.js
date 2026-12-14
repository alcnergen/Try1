// Varlık simgeleri: konuyu anlatan çizgi simgeler (bazıları Lucide, ISC lisanslı), uygulamaya gömülü.
// Renkli yuvarlak köşeli kutu içinde gösterilir; kutu rengi grafikteki çizgi rengiyle aynıdır.

const P = {
  chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  kod: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  kalkan: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  roket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  dna: '<path d="M2 15c6.667-6 13.333 0 20-6M9 22c1.8-2 2.52-4 2.81-6M15 2c-1.8 2-2.52 4-2.81 6M10 16l1.5 1.5M14 8l-1.5-1.5M16.5 10.5l1 1M6.5 12.5l1 1M17 6l-2.9-2.9M7 18l2.9 2.9"/>',
  grafik: '<path d="M22 7 13.5 15.5l-5-5L2 17"/><path d="M16 7h6v6"/>',
  kulce: '<path d="M2 20h9l-1.5-5h-6zM13 20h9l-1.5-5h-6zM7.5 13h9L15 8H9z"/>',
  sepet: '<path d="m15 11-1 9M19 11l-4-7M2 11h20M3.5 11l1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4M4.5 15.5h15M5 11l4-7M9 11l1 9"/>',
  banka: '<path d="M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2l8 5H4z"/>',
  dunya: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  kivilcim: '<path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z"/><path d="M19 15v4M17 17h4"/>',
  pasta: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
};

// id → çizgi simge ya da kısa yazı
const MAP = {
  PORT: 'pasta',
  SMH: 'chip', SOXX: 'chip', DRAM: 'chip', NVDA: 'chip',
  IGV: 'kod', ANT: 'kivilcim', CIBR: 'kalkan', NASA: 'roket', IBB: 'dna',
  QQQM: 'grafik', NDX: 'grafik', SPX: 'grafik',
  ALTIN: 'kulce', GUMUS: 'kulce', GOLD: 'kulce', SILVER: 'kulce',
  TUFE: 'sepet', MEVDUAT: 'banka', MSCIW: 'dunya',
  USD: { t: '$' }, EUR: { t: '€' }, XU100: { t: '₺' }, DAX: { t: 'DE' }, N225: { t: 'JP' },
  BTC: { t: '₿' }, ETH: { t: 'Ξ' }, XRP: { t: 'X' }, SOL: { t: 'S' },
};

// Fonlarda kurucu bankanın baş harfi (adından)
function fonHarf(ad) {
  const a = (ad || '').toLocaleUpperCase('tr');
  if (/GARANT/.test(a)) return 'G';
  if (/YAPI KRED/.test(a)) return 'YK';
  if (/İŞ PORT|IS PORT|İŞ YATIRIM/.test(a)) return 'İŞ';
  if (/AK PORT|AKBANK/.test(a)) return 'A';
  if (/ZİRAAT|ZIRAAT/.test(a)) return 'Z';
  if (/QNB|FİNANS/.test(a)) return 'Q';
  return null;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * @param {string} id   varlık / kıyas kodu
 * @param {string} renk CSS rengi (var(--sN))
 * @param {{ad?: string, tur?: string}} [o] fon adı ve türü (fon|hisse|etf)
 */
export function simge(id, renk, o = {}) {
  let m = MAP[id];
  if (!m && o.tur === 'fon') { const h = fonHarf(o.ad); m = h ? { t: h } : 'banka'; }
  if (!m) m = { t: String(id || '?').replace(/^K_/, '').slice(0, 2) };
  const ic = typeof m === 'string'
    ? `<svg viewBox="0 0 24 24" aria-hidden="true">${P[m]}</svg>`
    : `<span class="${m.t.length > 1 ? 'iki' : ''}">${esc(m.t)}</span>`;
  return `<span class="simge" style="--c:${renk || 'var(--muted)'}" aria-hidden="true">${ic}</span>`;
}
