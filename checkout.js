// Checkout-Rechner: bester legaler Weg mit den verbleibenden Darts.
// Bevorzugt wenige Darts, gängige Wege (T20/T19 zum Stellen) und gut spielbare
// Abschlussdoppel (D20, D16, D8, D10, D12 ...). Ohne Finish: optionaler Stellwurf.

import { fieldLabel, fieldValue } from './board.js';

const ALL_FIELDS = [];
for (let s = 1; s <= 20; s++) for (const m of [1, 2, 3]) ALL_FIELDS.push({ segment: s, multiplier: m });
ALL_FIELDS.push({ segment: 25, multiplier: 1 }, { segment: 25, multiplier: 2 });

// Kosten für das Abschlussdoppel (niedriger = besser)
const DOUBLE_PREF = {
  20: 0, 16: 0, 8: 0.15, 10: 0.2, 12: 0.25, 18: 0.35, 4: 0.4, 6: 0.5, 14: 0.5, 2: 0.6,
  25: 2.0, 1: 1.1,
};
const finishCost = (f) => DOUBLE_PREF[f.segment] ?? 0.8;

// Kosten eines Setup-Darts (nicht der letzte Dart)
const TREBLE_PREF = { 20: 0, 19: 0.1, 18: 0.3, 17: 0.3, 16: 0.4, 15: 0.5 };
function setupCost(f) {
  if (f.segment === 25) return f.multiplier === 2 ? 3.5 : 2.5;
  if (f.multiplier === 1) return 1 + (20 - f.segment) * 0.005;
  if (f.multiplier === 3) return 2 + (TREBLE_PREF[f.segment] ?? 0.6);
  return 3; // Doppel als Setup ungewöhnlich
}
// Abschluss bei Straight Out: einfache Singles bevorzugt
function straightFinishCost(f) {
  if (f.multiplier === 1 && f.segment !== 25) return 0.1;
  if (f.multiplier === 2) return f.segment === 25 ? 1.4 : 0.6 + finishCost(f) * 0.5;
  if (f.segment === 25) return 1.2;
  return 0.8; // Triple
}

const EXTRA_DART = 1.5;

function computeTable(outMode) {
  // best[d][score] = {cost, path}
  const best = [null, new Map(), new Map(), new Map()];
  const lastOk = (f) => (outMode === 'double' ? f.multiplier === 2 : true);
  const lastCost = outMode === 'double' ? finishCost : straightFinishCost;
  for (const f of ALL_FIELDS) {
    if (!lastOk(f)) continue;
    const v = fieldValue(f), c = lastCost(f);
    const cur = best[1].get(v);
    if (!cur || c < cur.cost) best[1].set(v, { cost: c, path: [f] });
  }
  for (let d = 2; d <= 3; d++) {
    // genau d Darts
    const m = new Map();
    for (const f of ALL_FIELDS) {
      const v = fieldValue(f), c = setupCost(f);
      for (const [rest, sub] of best[d - 1]) {
        if (sub.path.length !== d - 1) continue;
        const total = v + rest;
        const cost = c + sub.cost;
        const cur = m.get(total);
        if (!cur || cost < cur.cost - 1e-9) m.set(total, { cost, path: [f, ...sub.path] });
      }
    }
    best[d] = m;
  }
  // bis zu d Darts: weniger Darts bevorzugt (Strafkosten pro Zusatzdart)
  const upTo = [null, new Map(), new Map(), new Map()];
  for (let d = 1; d <= 3; d++) {
    for (let k = 1; k <= d; k++) {
      for (const [score, e] of best[k]) {
        const cost = e.cost + (k - 1) * EXTRA_DART;
        const cur = upTo[d].get(score);
        if (!cur || cost < cur.cost) upTo[d].set(score, { cost, path: e.path });
      }
    }
  }
  return upTo;
}

const TABLES = { double: computeTable('double'), straight: computeTable('straight') };

/**
 * Bester Checkout-Weg.
 * @returns {{path:object[], labels:string[], darts:number}|null}
 */
export function bestCheckout(score, dartsLeft = 3, outMode = 'double') {
  if (dartsLeft < 1 || score < 1) return null;
  const e = TABLES[outMode][Math.min(3, dartsLeft)].get(score);
  if (!e) return null;
  // Setup-Darts in gängiger Reihenfolge (z. B. T20 vor T19)
  const setup = e.path.slice(0, -1).sort((a, b) => (b.multiplier === 3) - (a.multiplier === 3) || setupCost(a) - setupCost(b));
  const path = [...setup, e.path[e.path.length - 1]];
  return { path, labels: path.map(fieldLabel), darts: path.length };
}

/** Bewertung eines Rests für die nächste Aufnahme (niedriger = besser). */
function leaveQuality(rest, outMode) {
  if (outMode === 'double' && rest === 1) return Infinity;
  const one = bestCheckout(rest, 1, outMode);
  if (one) return 0 + TABLES[outMode][1].get(rest).cost * 0.5;
  const two = bestCheckout(rest, 2, outMode);
  if (two) return 2 + TABLES[outMode][2].get(rest).cost * 0.3;
  const three = bestCheckout(rest, 3, outMode);
  if (three) return 5 + TABLES[outMode][3].get(rest).cost * 0.3;
  return 10 + rest / 60; // kein Finish nächste Runde: je weniger Rest, desto besser
}

const SETUP_CANDIDATES = [
  { segment: 20, multiplier: 3 }, { segment: 19, multiplier: 3 }, { segment: 18, multiplier: 3 },
  { segment: 17, multiplier: 3 }, { segment: 16, multiplier: 3 },
  ...Array.from({ length: 20 }, (_, i) => ({ segment: i + 1, multiplier: 1 })),
  { segment: 25, multiplier: 1 },
];

/** Planung ohne Finish in dieser Aufnahme: beste Folge, die einen guten Rest hinterlässt. */
function planSetup(score, d, outMode, memo) {
  const key = score + ':' + d;
  if (memo.has(key)) return memo.get(key);
  let res;
  const co = d > 0 ? TABLES[outMode][d].get(score) : null;
  if (co) res = { q: -10 + co.cost * 0.3, path: [] };
  else if (d === 0) res = { q: leaveQuality(score, outMode), path: [] };
  else {
    res = null;
    for (const f of SETUP_CANDIDATES) {
      const rest = score - fieldValue(f);
      if (rest < (outMode === 'double' ? 2 : 1)) continue;
      const sub = planSetup(rest, d - 1, outMode, memo);
      const q = sub.q + setupCost(f) * 0.3;
      if (!res || q < res.q) res = { q, path: [f, ...sub.path] };
    }
    if (!res) res = { q: Infinity, path: [] };
  }
  memo.set(key, res);
  return res;
}

/**
 * Vorschlag, wenn in dieser Aufnahme kein Finish möglich ist ("Stellwurf").
 * Bei hohem Rest: Punkten (T20). Sonst: so stellen, dass ein gutes Finish bleibt,
 * ohne dass die empfohlenen Darts einen Bust ergeben.
 */
export function setupSuggestion(score, dartsLeft = 3, outMode = 'double') {
  if (score <= 1 && outMode === 'double') return null;
  if (score > 230) return { kind: 'score', field: { segment: 20, multiplier: 3 }, label: 'T20', leave: score - 60, plan: [] };
  const plan = planSetup(score, dartsLeft, outMode, new Map());
  if (!plan.path.length) return null;
  const leave = score - plan.path.reduce((a, f) => a + fieldValue(f), 0);
  return { kind: 'setup', field: plan.path[0], label: fieldLabel(plan.path[0]), plan: plan.path.map(fieldLabel), leave };
}

/**
 * Anzeige-Vorschlag für den aktiven Spieler.
 * z. B. { type:'checkout', text:'T20 → D10' } oder { type:'setup', text:'Stellwurf: S16 → 32 Rest' }
 */
export function suggestion(score, dartsLeft, outMode = 'double') {
  const co = bestCheckout(score, dartsLeft, outMode);
  if (co) return { type: 'checkout', path: co.path, labels: co.labels, text: co.labels.join(' → ') };
  if (outMode === 'double' && score === 1) return { type: 'none', text: 'Kein Finish möglich' };
  const st = setupSuggestion(score, dartsLeft, outMode);
  if (!st) return { type: 'none', text: 'Kein Finish möglich' };
  if (st.kind === 'score') return { type: 'score', field: st.field, labels: [st.label], text: 'Punkten: ' + st.label };
  return { type: 'setup', field: st.field, labels: st.plan, leave: st.leave, text: `Stellwurf: ${st.plan.join(' → ')} · ${st.leave} Rest` };
}
