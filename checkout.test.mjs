import test from 'node:test';
import assert from 'node:assert/strict';
import { bestCheckout, suggestion } from '../src/core/checkout.js';
import { fieldValue } from '../src/core/board.js';

const co = (s, d = 3, m = 'double') => bestCheckout(s, d, m)?.labels.join(' ');

test('Bekannte Checkouts (Double Out)', () => {
  assert.equal(co(170), 'T20 T20 Bull');
  assert.equal(co(167), 'T20 T19 Bull');
  assert.equal(co(160), 'T20 T20 D20');
  assert.equal(co(141), 'T20 T19 D12');
  assert.equal(co(100), 'T20 D20');
  assert.equal(co(80), 'T20 D10');
  assert.equal(co(60), 'S20 D20');
  assert.equal(co(40), 'D20');
  assert.equal(co(32), 'D16');
  assert.equal(co(50), 'Bull');
  assert.equal(co(2), 'D1');
  assert.equal(co(3), 'S1 D1');
});

test('Unmögliche Finishes', () => {
  for (const s of [169, 168, 166, 165, 163, 162, 159]) assert.equal(bestCheckout(s, 3), null, String(s));
  assert.equal(bestCheckout(171, 3), null);
  assert.equal(bestCheckout(1, 3), null);
  assert.equal(bestCheckout(100, 1), null);
  assert.equal(bestCheckout(111, 2), null);
  assert.equal(co(101, 2), 'T17 Bull');
});

test('Alle Wege sind legal und summieren korrekt (Double Out)', () => {
  for (let s = 2; s <= 170; s++) for (let d = 1; d <= 3; d++) {
    const c = bestCheckout(s, d);
    if (!c) continue;
    assert.ok(c.darts <= d);
    assert.equal(c.path.reduce((a, f) => a + fieldValue(f), 0), s);
    assert.equal(c.path[c.path.length - 1].multiplier, 2, `${s}: letzter Dart muss Doppel sein`);
  }
});

test('Jedes mögliche 3-Dart-Finish wird gefunden', () => {
  const impossible = [159, 162, 163, 165, 166, 168, 169];
  for (let s = 2; s <= 170; s++) {
    assert.equal(!!bestCheckout(s, 3), !impossible.includes(s), String(s));
  }
});

test('Neuberechnung mit weniger Darts nach Fehlwurf', () => {
  // 80 Rest, T20 verfehlt (S20) -> 60 Rest mit 2 Darts
  assert.equal(co(60, 2), 'S20 D20');
  // 80 Rest, nur noch 1 Dart -> kein Finish, Stellwurf
  const s = suggestion(80, 1);
  assert.equal(s.type, 'setup');
  assert.ok(s.text.startsWith('Stellwurf'));
});

test('Straight Out: jedes Feld beendet', () => {
  assert.equal(co(60, 1, 'straight'), 'T20');
  assert.equal(co(1, 1, 'straight'), 'S1');
  assert.equal(co(180, 3, 'straight'), 'T20 T20 T20');
});

test('Anzeige-Text wie gefordert', () => {
  assert.equal(suggestion(80, 3).text, 'T20 → D10');
  assert.equal(suggestion(1, 3).type, 'none');
  assert.equal(suggestion(501, 3).type, 'score');
  const st = suggestion(169, 3);
  assert.equal(st.type, 'setup');
  // Stellwurf darf nicht auf Rest 1 / Bust stellen
  assert.ok(st.leave >= 2);
});
