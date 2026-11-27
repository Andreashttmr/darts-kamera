import test from 'node:test';
import assert from 'node:assert/strict';
import { GameSession } from '../src/core/rules.js';
import { parseField } from '../src/core/board.js';
import { fieldSpeech, outcomeSpeech } from '../src/core/announce.js';

test('Trefferansage', () => {
  assert.equal(fieldSpeech(parseField('T20')), 'Triple 20, 60 Punkte');
  assert.equal(fieldSpeech(parseField('D16')), 'Doppel 16, 32 Punkte');
  assert.equal(fieldSpeech(parseField('Bull')), 'Bullseye, 50 Punkte');
  assert.equal(fieldSpeech(parseField('25')), 'Bull, 25 Punkte');
  assert.equal(fieldSpeech(parseField('0')), 'Kein Treffer');
});

test('Ansage Bust, nächster Spieler und Leggewinn', () => {
  const g = new GameSession({ startScore: 40, players: ['Mani', 'Andi'] });
  g.add(parseField('T20'));
  assert.equal(outcomeSpeech(g.state), 'Triple 20, 60 Punkte. Überworfen! Andi, noch 40.');
  g.add(parseField('D20'));
  assert.match(outcomeSpeech(g.state), /Game Shot! Leg für Andi/);
});
