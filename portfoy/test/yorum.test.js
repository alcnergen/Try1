import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLevel, parseLevels, durum, trackSeen, normalize, pazarOf } from '../js/yorum.js';

test('yorum: Türkçe sayı ve liste ayrıştırma', () => {
  assert.equal(parseLevel('11,20'), 11.2);
  assert.equal(parseLevel('1.120'), 1120);
  assert.equal(parseLevel('1.120,50'), 1120.5);
  assert.equal(parseLevel('4,567.8'), 4567.8);
  assert.equal(parseLevel(''), null);
  assert.deepEqual(parseLevels('12,5; 13'), [12.5, 13]);
  assert.deepEqual(parseLevels('12,5 13,20 / 14'), [12.5, 13.2, 14]);
});

test('yorum: hedef/stop durumu ve görülen fiyat', () => {
  const o = { yon: 'al', hedef: [12, 13], stop: 10 };
  assert.equal(durum(o, 11).etiket, 'acik');
  trackSeen(o, { fiyat: 11.5, yuksek: 12.1, dusuk: 11.2 });
  let d = durum(o, 11.5);
  assert.equal(d.etiket, 'kismi'); assert.equal(d.h1, 13);
  trackSeen(o, { fiyat: 10.5, yuksek: 11, dusuk: 9.8 });
  assert.equal(durum(o, 10.5).etiket, 'kismi'); // önce hedef görüldü
  const s = { yon: 'sat', hedef: [95, 90], stop: 110 };
  trackSeen(s, { fiyat: 100, yuksek: 111, dusuk: 99 });
  assert.equal(durum(s, 100).etiket, 'stop');
  assert.equal(durum({ yon: 'izle', hedef: [5] }, 4).etiket, 'acik');
});

test('yorum: normalize ve pazar', () => {
  const r = normalize({ tarih: '2026-12-07', ozet: ' x ', oneriler: [{ varlik: 'THYAO', sembol: 'bist:thyao', yon: 'kademeli', giris: '310,5', destek: [300, 290], direnc: '320; 330', hedef: [340], stop: null, vade: null, not: '' }, { varlik: '' }] });
  assert.equal(r.oneriler.length, 1);
  assert.deepEqual(r.oneriler[0], { varlik: 'THYAO', sembol: 'BIST:THYAO', yon: 'izle', giris: 310.5, destek: [290, 300], direnc: [320, 330], hedef: [340], stop: null, vade: null, not: '' });
  assert.equal(pazarOf('BIST:XU100'), 'turkey');
  assert.equal(pazarOf('TVC:GOLD'), 'cfd');
  assert.equal(pazarOf('XYZ:ABC'), null);
});
