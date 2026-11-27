// Geometrie eines Standard-Steeldartboards (Maße in mm, Ursprung = Bullmitte,
// x nach rechts, y nach oben, 20 oben). Reine Mathematik, keine Browser-Abhängigkeit.

export const SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

// Radien nach WDF/PDC-Norm (Mitte der Drähte, gerundet)
export const RADII = {
  bullseye: 6.35,
  bull: 15.9,
  tripleIn: 99,
  tripleOut: 107,
  doubleIn: 162,
  doubleOut: 170,
  boardEdge: 225, // Außenrand des Boards (Zahlenring), nur für Maske/Anzeige
};

export const MISS = Object.freeze({ segment: 0, multiplier: 0 });

/** Winkel (Grad, mathematisch, gegen Uhrzeigersinn ab +x) der Mitte von Segment-Index i. */
export function segmentCenterAngle(i) {
  return 90 - 18 * i;
}

/** Winkel des Drahts zwischen SEGMENTS[i] und SEGMENTS[i+1] (im Uhrzeigersinn). */
export function wireAngle(i) {
  return 90 - 18 * i - 9;
}

function normDeg(a) {
  a %= 360;
  if (a < 0) a += 360;
  return a;
}

/** Feld an einem Punkt der Boardoberfläche. */
export function fieldAt(x, y) {
  const r = Math.hypot(x, y);
  if (r <= RADII.bullseye) return { segment: 25, multiplier: 2 };
  if (r <= RADII.bull) return { segment: 25, multiplier: 1 };
  if (r > RADII.doubleOut) return { ...MISS };
  const ang = normDeg((Math.atan2(y, x) * 180) / Math.PI);
  // Index: Segment 20 überdeckt 81°..99°. Im Uhrzeigersinn gezählt.
  const idx = Math.floor(normDeg(99 - ang) / 18) % 20;
  const segment = SEGMENTS[idx];
  let multiplier = 1;
  if (r >= RADII.tripleIn && r <= RADII.tripleOut) multiplier = 3;
  else if (r >= RADII.doubleIn) multiplier = 2;
  return { segment, multiplier };
}

export function fieldValue(f) {
  return f.segment * f.multiplier;
}

export function sameField(a, b) {
  return a.segment === b.segment && a.multiplier === b.multiplier;
}

export function isDouble(f) {
  return f.multiplier === 2; // inkl. Bullseye (D25)
}

/** Kurzbezeichnung, z. B. T20, D16, S5, 25, Bull, 0 */
export function fieldLabel(f) {
  if (f.multiplier === 0 || f.segment === 0) return '0';
  if (f.segment === 25) return f.multiplier === 2 ? 'Bull' : '25';
  return (f.multiplier === 3 ? 'T' : f.multiplier === 2 ? 'D' : 'S') + f.segment;
}

/** Aus Kurzbezeichnung zurück in ein Feld (für Tests/Tabellen). */
export function parseField(s) {
  s = String(s).trim().toUpperCase();
  if (s === '0' || s === 'MISS') return { ...MISS };
  if (s === 'BULL' || s === 'D25' || s === 'DB') return { segment: 25, multiplier: 2 };
  if (s === '25' || s === 'S25' || s === 'SB') return { segment: 25, multiplier: 1 };
  const m = /^([SDT]?)(\d{1,2})$/.exec(s);
  if (!m) throw new Error('Unbekanntes Feld: ' + s);
  const mult = m[1] === 'T' ? 3 : m[1] === 'D' ? 2 : 1;
  const seg = Number(m[2]);
  if (seg < 1 || seg > 20) throw new Error('Unbekanntes Feld: ' + s);
  return { segment: seg, multiplier: mult };
}

/**
 * Abstand (mm) eines Punktes zur nächsten Feldgrenze (Ring- oder Segmentdraht).
 */
export function boundaryDistance(x, y) {
  const r = Math.hypot(x, y);
  const rings = [RADII.bullseye, RADII.bull, RADII.tripleIn, RADII.tripleOut, RADII.doubleIn, RADII.doubleOut];
  let d = Infinity;
  for (const rr of rings) d = Math.min(d, Math.abs(r - rr));
  if (r > RADII.bull && r <= RADII.doubleOut + 5) {
    const ang = normDeg((Math.atan2(y, x) * 180) / Math.PI);
    // Abstand zum nächsten Draht (Drähte bei 9° + k*18°)
    const off = normDeg(ang - 9) % 18;
    const dAng = Math.min(off, 18 - off);
    d = Math.min(d, r * Math.sin((dAng * Math.PI) / 180));
  }
  return d;
}

/**
 * Alle Felder innerhalb eines Kreises mit Radius `radius` (mm) um (x,y),
 * mit Anteil der Stichproben. Sortiert nach Häufigkeit (wahrscheinlichstes zuerst),
 * das Feld am Mittelpunkt hat Vorrang bei Gleichstand.
 */
export function fieldsInDisc(x, y, radius) {
  const center = fieldAt(x, y);
  const counts = new Map();
  const key = (f) => f.segment + ':' + f.multiplier;
  let n = 0;
  const add = (f, w = 1) => {
    const k = key(f);
    const e = counts.get(k) || { field: f, weight: 0 };
    e.weight += w;
    counts.set(k, e);
    n += w;
  };
  add(center, 2);
  const rings = 3;
  for (let ri = 1; ri <= rings; ri++) {
    const rr = (radius * ri) / rings;
    const steps = 8 * ri;
    for (let k = 0; k < steps; k++) {
      const a = (2 * Math.PI * k) / steps;
      add(fieldAt(x + rr * Math.cos(a), y + rr * Math.sin(a)));
    }
  }
  const list = [...counts.values()].map((e) => ({ field: e.field, share: e.weight / n }));
  list.sort((a, b) => b.share - a.share || (sameField(b.field, center) ? 1 : 0) - (sameField(a.field, center) ? 1 : 0));
  return list;
}

/** Kalibrier-Referenzpunkte (Boardkoordinaten): äußerer Doppeldraht an vier Segmentdrähten + Bull. */
export const CALIBRATION_TARGETS = [
  { id: 'p1', label: 'Draht zwischen 20 und 1 (oben)', angle: 81 },
  { id: 'p2', label: 'Draht zwischen 6 und 10 (rechts)', angle: -9 },
  { id: 'p3', label: 'Draht zwischen 3 und 19 (unten)', angle: -99 },
  { id: 'p4', label: 'Draht zwischen 11 und 14 (links)', angle: 171 },
];

export function calibrationModelPoints(rotationDeg = 0) {
  const pts = CALIBRATION_TARGETS.map((t) => {
    const a = ((t.angle + rotationDeg) * Math.PI) / 180;
    return [RADII.doubleOut * Math.cos(a), RADII.doubleOut * Math.sin(a)];
  });
  pts.push([0, 0]); // Bull
  return pts;
}
