// Deutsche Ansagetexte (reine Textlogik, die Sprachausgabe selbst liegt in der UI).
import { fieldValue } from './board.js';

export function fieldSpeech(f) {
  if (!f || f.multiplier === 0 || f.segment === 0) return 'Kein Treffer';
  const v = fieldValue(f);
  if (f.segment === 25) return f.multiplier === 2 ? 'Bullseye, 50 Punkte' : 'Bull, 25 Punkte';
  if (f.multiplier === 3) return `Triple ${f.segment}, ${v} Punkte`;
  if (f.multiplier === 2) return `Doppel ${f.segment}, ${v} Punkte`;
  return `${f.segment}`;
}

/** Ansage nach einem bestätigten Wurf, abgeleitet aus dem neuen Spielstand. */
export function outcomeSpeech(state, { announceNext = true } = {}) {
  const o = state.lastOutcome;
  if (!o) return '';
  const parts = [];
  const name = (i) => state.players[i]?.name ?? '';
  if (o.type === 'bust') {
    parts.push(fieldSpeech(o.dart.field) + '.', 'Überworfen!');
  } else if (o.type === 'legWon') {
    parts.push(fieldSpeech(o.dart.field) + '.', `Game Shot! Leg für ${name(o.player)}.`);
    if (o.matchWon) parts.push(`${name(o.player)} gewinnt das Spiel!`);
  } else {
    parts.push(fieldSpeech(o.dart.field) + '.');
    if (o.turnEnded) parts.push(`Aufnahme ${o.turnScore}.`);
  }
  if (o.turnEnded && announceNext && o.nextPlayer !== null && o.nextPlayer !== undefined) {
    const np = state.players[o.nextPlayer];
    parts.push(`${np.name}, noch ${np.remaining}.`);
  }
  return parts.join(' ');
}
