import test from 'node:test';
import assert from 'node:assert/strict';
import { GameSession, replay } from '../src/core/rules.js';
import { parseField } from '../src/core/board.js';

const play = (g, ...labels) => { for (const l of labels) g.add(parseField(l)); return g.state; };

test('Standard: 501 Double Out, zwei Spieler', () => {
  const g = new GameSession();
  assert.equal(g.state.config.startScore, 501);
  assert.equal(g.state.config.outMode, 'double');
  assert.equal(g.state.players.length, 2);
  let s = play(g, 'T20', 'T20');
  assert.equal(s.players[0].remaining, 381);
  assert.equal(s.active, 0);
  assert.equal(s.dartsLeft, 1);
  s = play(g, 'T20');
  assert.equal(s.players[0].remaining, 321);
  assert.equal(s.active, 1, 'Wechsel nach drei Darts');
  assert.equal(s.lastOutcome.turnEnded, true);
  assert.equal(s.lastOutcome.turnScore, 180);
});

function gameAt(rest, { outMode = 'double' } = {}) {
  // Spieler 1 auf `rest` bringen, indem wir mit startScore = rest starten
  return new GameSession({ startScore: rest, outMode, players: ['A', 'B'] });
}

test('Double Out: Bust bei Überwerfen, setzt auf Stand vor der Aufnahme zurück', () => {
  const g = gameAt(40);
  let s = play(g, 'S20', 'T20');
  assert.equal(s.lastOutcome.type, 'bust');
  assert.equal(s.players[0].remaining, 40);
  assert.equal(s.active, 1);
});

test('Double Out: Rest 1 ist Bust', () => {
  const s = play(gameAt(41), 'S20', 'S20');
  assert.equal(s.lastOutcome.type, 'bust');
  assert.equal(s.players[0].remaining, 41);
  assert.equal(s.active, 1);
});

test('Double Out: 0 ohne Doppel ist Bust', () => {
  const s = play(gameAt(20), 'S20');
  assert.equal(s.lastOutcome.type, 'bust');
  assert.equal(s.players[0].remaining, 20);
});

test('Double Out: Bullseye zählt als Doppel 25', () => {
  const s = play(gameAt(50), 'Bull');
  assert.equal(s.lastOutcome.type, 'legWon');
  assert.equal(s.players[0].legsWon, 1);
});

test('Double Out: Triple auf 0 ist Bust', () => {
  const s = play(gameAt(60), 'T20');
  assert.equal(s.lastOutcome.type, 'bust');
});

test('Straight Out: jedes Feld darf beenden, Rest 1 erlaubt', () => {
  let s = play(gameAt(60, { outMode: 'straight' }), 'T20');
  assert.equal(s.lastOutcome.type, 'legWon');
  s = play(gameAt(41, { outMode: 'straight' }), 'S20', 'S20');
  assert.equal(s.lastOutcome.type, 'scored');
  assert.equal(s.players[0].remaining, 1);
  s = play(gameAt(30, { outMode: 'straight' }), 'S20', 'S20');
  assert.equal(s.lastOutcome.type, 'bust');
});

test('Leg-Gewinn: neues Leg, Anwurf wechselt, Scores zurückgesetzt', () => {
  const g = new GameSession({ startScore: 301, players: ['A', 'B', 'C'] });
  // A, B, C werfen je eine Aufnahme; dann checkt A 
  play(g, 'T20', 'T20', 'T20'); // A 121
  play(g, '0', '0', '0'); // B
  play(g, '0', '0', '0'); // C
  let s = play(g, 'T20', 'T7', 'D20'); // 60+21+40 = 121
  assert.equal(s.lastOutcome.type, 'legWon');
  assert.equal(s.leg, 2);
  assert.equal(s.active, 1, 'B wirft im zweiten Leg an');
  assert.ok(s.players.every((p) => p.remaining === 301));
  assert.equal(s.players[0].legsWon, 1);
});

test('Rückgängig und Korrektur rechnen alles konsistent neu', () => {
  const g = new GameSession({ startScore: 501 });
  play(g, 'T20', 'T20', 'T20'); // A 321, B dran
  play(g, 'S20');
  assert.equal(g.state.active, 1);
  g.undo(); // S20 von B weg
  assert.equal(g.state.active, 1);
  assert.equal(g.state.dartsInTurn, 0);
  g.undo(); // letzter Dart von A zurück -> A wieder dran, ein Dart übrig
  assert.equal(g.state.active, 0);
  assert.equal(g.state.dartsLeft, 1);
  assert.equal(g.state.players[0].remaining, 381);
  // Korrektur des ersten Darts: T20 -> S20
  const first = g.throws[0];
  g.correct(first.id, parseField('S20'));
  assert.equal(g.state.players[0].remaining, 421);
});

test('Korrektur kann Bust erzeugen und den Spielerwechsel verschieben', () => {
  const g = gameAt(40);
  play(g, 'S10', 'S10'); // Rest 20, A noch dran (1 Dart)
  assert.equal(g.state.active, 0);
  g.correct(g.throws[1].id, parseField('T10')); // 10 + 30 = 40 -> Rest 0 ohne Doppel -> Bust
  assert.equal(g.state.lastOutcome.type, 'bust');
  assert.equal(g.state.active, 1);
  assert.equal(g.state.players[0].remaining, 40);
  g.correct(g.throws[1].id, parseField('D15')); // 10 + 30 als Doppel -> Checkout
  assert.equal(g.state.lastOutcome.type, 'legWon');
});

test('Match endet bei legsToWin', () => {
  const g = new GameSession({ startScore: 40, players: ['A', 'B'], legsToWin: 1 });
  play(g, 'D20');
  assert.equal(g.state.matchWinner, 0);
  play(g, 'S20'); // wird ignoriert
  assert.equal(g.state.players[1].darts, 0);
});

test('Spieleranzahl frei, Namen frei', () => {
  const s = replay({ players: ['Mani', 'Andi', 'Kai', 'Lea'], startScore: 701 }, []);
  assert.equal(s.players.length, 4);
  assert.equal(s.players[2].name, 'Kai');
  assert.equal(s.players[0].remaining, 701);
});
