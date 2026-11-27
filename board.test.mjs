import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldAt, fieldLabel, parseField, boundaryDistance, fieldsInDisc } from '../src/core/board.js';

const polar = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
const L = (r, deg) => fieldLabel(fieldAt(...polar(r, deg)));

test('Feldzuordnung: Segmente, Ringe, Bull', () => {
  assert.equal(L(0, 0), 'Bull');
  assert.equal(L(10, 45), '25');
  assert.equal(L(103, 90), 'T20');
  assert.equal(L(166, 90), 'D20');
  assert.equal(L(130, 90), 'S20');
  assert.equal(L(60, 90), 'S20');
  assert.equal(L(103, 0), 'T6');
  assert.equal(L(166, -90), 'D3');
  assert.equal(L(166, 180), 'D11');
  assert.equal(L(103, 72), 'T1');
  assert.equal(L(103, 108), 'T5');
  assert.equal(L(166, 90 - 18 * 4), 'D13');
  assert.equal(L(175, 90), '0');
  assert.equal(L(120, 99.5), 'S5');
  assert.equal(L(120, 98.5), 'S20');
});

test('Alle 20 Segmente im Uhrzeigersinn', () => {
  const order = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  order.forEach((seg, i) => assert.equal(L(130, 90 - 18 * i), 'S' + seg));
});

test('Label-Parser', () => {
  for (const s of ['T20', 'D16', 'S5', '25', 'Bull', '0']) assert.equal(fieldLabel(parseField(s)), s);
});

test('Grenzabstand und Kandidaten an Feldgrenzen', () => {
  assert.ok(boundaryDistance(...polar(103, 90)) > 3);
  assert.ok(boundaryDistance(...polar(99.5, 90)) < 0.6);
  const c = fieldsInDisc(...polar(107.5, 90), 1.5);
  const labels = c.map((e) => fieldLabel(e.field));
  assert.ok(labels.includes('T20') && labels.includes('S20'));
  const one = fieldsInDisc(...polar(130, 90), 1.5);
  assert.equal(one.length, 1);
});
