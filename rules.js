// Spielregeln X01 (301/501/701), Double Out / Straight Out, beliebig viele Spieler.
// Ereignisbasiert: Der Spielstand wird IMMER vollständig aus der Liste der bestätigten
// Würfe neu berechnet. Dadurch sind Rückgängig und Korrektur automatisch konsistent
// (Restscore, Bust, Spielerwechsel, Legs, Checkout).

import { fieldValue, MISS } from './board.js';

export const DEFAULT_CONFIG = Object.freeze({
  startScore: 501,
  outMode: 'double', // 'double' | 'straight'
  players: ['Spieler 1', 'Spieler 2'],
  legsToWin: 0, // 0 = endlos
});

export function isBust(remainingBefore, field, outMode) {
  const rest = remainingBefore - fieldValue(field);
  if (rest < 0) return true;
  if (outMode === 'double') {
    if (rest === 1) return true;
    if (rest === 0 && field.multiplier !== 2) return true;
  }
  return false;
}

/**
 * Berechnet den Spielstand aus der Wurfliste.
 * @param {object} config
 * @param {{id?:any, segment:number, multiplier:number}[]} throws
 */
export function replay(config, throws) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const n = cfg.players.length;
  if (n < 1) throw new Error('Mindestens ein Spieler nötig');
  const players = cfg.players.map((name) => ({ name, remaining: cfg.startScore, legsWon: 0, scored: 0, darts: 0 }));
  const state = {
    config: cfg,
    players,
    leg: 1,
    legStarter: 0,
    active: 0,
    turn: null, // laufende Aufnahme
    turns: [], // abgeschlossene Aufnahmen
    lastOutcome: null,
    matchWinner: null,
  };
  const newTurn = () => ({ player: state.active, leg: state.leg, startRemaining: players[state.active].remaining, darts: [] });

  for (const t of throws) {
    if (state.matchWinner !== null) break;
    if (!state.turn) state.turn = newTurn();
    const p = players[state.active];
    const field = { segment: t.segment, multiplier: t.multiplier };
    const value = fieldValue(field);
    const bust = isBust(p.remaining, field, cfg.outMode);
    const dart = { id: t.id, field, value, bust, remainingBefore: p.remaining };
    state.turn.darts.push(dart);
    p.darts += 1;
    let outcome;
    if (bust) {
      p.scored -= state.turn.startRemaining - p.remaining; // Punkte dieser Aufnahme zurücknehmen
      p.remaining = state.turn.startRemaining;
      outcome = { type: 'bust', player: state.active, dart };
    } else {
      p.remaining -= value;
      p.scored += value;
      if (p.remaining === 0) outcome = { type: 'legWon', player: state.active, dart };
      else outcome = { type: 'scored', player: state.active, dart };
    }
    dart.remainingAfter = p.remaining;
    const turnOver = outcome.type !== 'scored' || state.turn.darts.length >= 3;
    if (turnOver) {
      const tu = state.turn;
      tu.bust = outcome.type === 'bust';
      tu.checkout = outcome.type === 'legWon';
      tu.scored = tu.bust ? 0 : tu.startRemaining - p.remaining;
      tu.endRemaining = p.remaining;
      state.turns.push(tu);
      state.turn = null;
      outcome.turnEnded = true;
      outcome.turnScore = tu.scored;
      if (outcome.type === 'legWon') {
        p.legsWon += 1;
        outcome.legWinner = state.active;
        if (cfg.legsToWin > 0 && p.legsWon >= cfg.legsToWin) {
          state.matchWinner = state.active;
          outcome.matchWon = true;
        } else {
          state.leg += 1;
          state.legStarter = (state.legStarter + 1) % n;
          for (const pl of players) pl.remaining = cfg.startScore;
          state.active = state.legStarter;
        }
      } else {
        state.active = (state.active + 1) % n;
      }
      outcome.nextPlayer = state.matchWinner === null ? state.active : null;
    }
    state.lastOutcome = outcome;
  }
  for (const p of players) p.average = p.darts ? (p.scored / p.darts) * 3 : 0;
  state.dartsInTurn = state.turn ? state.turn.darts.length : 0;
  state.dartsLeft = 3 - state.dartsInTurn;
  state.currentDarts = state.turn ? state.turn.darts : [];
  return state;
}

/** Hält Konfiguration + Wurfliste und bietet Hinzufügen, Rückgängig, Korrektur. */
export class GameSession {
  constructor(config = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config, players: [...(config.players || DEFAULT_CONFIG.players)] };
    this.throws = [];
    this._nextId = 1;
    this._state = replay(this.config, this.throws);
  }
  get state() { return this._state; }
  _recompute() { this._state = replay(this.config, this.throws); return this._state; }
  /** Bestätigten Wurf hinzufügen. field = {segment, multiplier}; Fehlwurf = MISS */
  add(field, meta = {}) {
    if (this._state.matchWinner !== null) return this._state;
    const t = { id: this._nextId++, segment: field.segment, multiplier: field.multiplier, ...meta };
    this.throws.push(t);
    return this._recompute();
  }
  addMiss(meta) { return this.add(MISS, meta); }
  undo() {
    const t = this.throws.pop();
    this._recompute();
    return t;
  }
  correct(id, field) {
    const t = this.throws.find((x) => x.id === id);
    if (!t) throw new Error('Wurf nicht gefunden');
    t.segment = field.segment;
    t.multiplier = field.multiplier;
    t.corrected = true;
    return this._recompute();
  }
  get lastThrow() { return this.throws[this.throws.length - 1] || null; }
  toJSON() { return { config: this.config, throws: this.throws, nextId: this._nextId }; }
  static fromJSON(o) {
    const g = new GameSession(o.config);
    g.throws = o.throws || [];
    g._nextId = o.nextId || g.throws.length + 1;
    g._recompute();
    return g;
  }
}
