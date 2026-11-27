// Dart-Erkennung mit EINER fest stehenden Kamera.
// Prinzip: Differenzbild gegen ein Referenzbild des Boards (mit den bereits steckenden
// Darts). Ein neuer Dart erscheint als längliche Region. Erst wenn das Bild einige Frames
// stabil ist (keine Bewegung, keine Hand), wird die Region ausgewertet:
//  - Achse per Hauptkomponentenanalyse
//  - Welches Ende ist die Spitze? (a) erwartete Richtung aus der Kamerapose: Der Dart ragt
//    vom Board zur Kamera hin, (b) Breitenprofil: Flights sind breit, die Spitze ist dünn.
//  - Ist die dünne Spitze selbst nicht sichtbar, wird der Eintrittspunkt entlang der Achse
//    geschätzt und als "geschätzt" markiert (größere Unsicherheit).
//  - Auftreffpunkt -> Homographie -> Boardkoordinaten -> Feld. Liegt der Punkt innerhalb
//    der Messunsicherheit an einer Feldgrenze, wird der Treffer NICHT geraten, sondern als
//    unsicher mit Kandidaten gemeldet.
// Danach wird das aktuelle Bild zur neuen Referenz: jeder Dart wird genau einmal gezählt.
// Reine Rechenlogik auf RGBA-Arrays – läuft im Browser und in Node (Tests).

import { applyH, invert3, mmPerPixel, estimatePose } from '../core/homography.js';
import { fieldAt, fieldsInDisc, RADII } from '../core/board.js';

export const DEFAULTS = {
  diffHigh: 28, // Pixeländerung (0..255), ab der ein Pixel sicher "neu" ist
  diffLow: 14, // Hysterese: schwächere Pixel, wenn sie an starke grenzen (dünne Spitze)
  motionThreshold: 20, // Änderung zum Vorframe = Bewegung
  stableFrames: 4, // so viele ruhige Frames, bevor ausgewertet wird
  maskRadiusMm: 228, // Auswertebereich (inkl. Zahlenring)
  occlusionFactor: 7, // Änderungsfläche > Faktor * erwartete Dartfläche = Verdeckung
  minAreaFactor: 0.12,
  tipSigmaPx: 1.6, // Lokalisierungsfehler sichtbarer Spitze
  estimatedTipSigmaPx: 4, // ... geschätzter Eintrittspunkt
  minBoundaryMarginMm: 1.2,
  uncertainShare: 0.06, // Kandidat zählt, wenn >= dieser Anteil der Unsicherheitsscheibe
  adaptRate: 0.04, // langsame Anpassung an Lichtänderungen bei Ruhe
  moveCheckEvery: 30, // Frames
  moveNccThreshold: 0.85, // Kantenkorrelation zum Kalibrierbild darunter = Kamera bewegt
  shadowSuppression: true,
  pointLengthMm: 22, // sichtbare Länge der Stahlspitze
  dartLengthMm: 130,
  barrelDiameterMm: 7,
};

const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

export class DartDetector {
  constructor(opts = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.H = null;
    this.state = 'uncalibrated';
    this.listeners = new Set();
  }

  /** H: Board(mm) -> Verarbeitungsbild(px) */
  setCalibration(H, width, height) {
    const o = this.opts;
    this.H = H;
    this.Hinv = invert3(H);
    this.w = width;
    this.h = height;
    this.pose = estimatePose(H, width, height);
    const N = width * height;
    // Board-Maske (Boardebene bis Außenrand) für Helligkeit/Bewegungsprüfung und
    // Analyse-Maske: zusätzlich der Bereich, in den herausragende Darts projiziert werden.
    this.boardMask = new Uint8Array(N);
    this.mask = new Uint8Array(N);
    const idx = [];
    const ext = [];
    for (let k = 0; k < 72; k++) {
      const a = (k * Math.PI) / 36;
      for (const z of [0, o.dartLengthMm + 15]) ext.push(this.pose.project(o.maskRadiusMm * Math.cos(a), o.maskRadiusMm * Math.sin(a), z));
    }
    let x0 = Math.max(0, Math.floor(Math.min(...ext.map((p) => p[0])))), x1 = Math.min(width - 1, Math.ceil(Math.max(...ext.map((p) => p[0]))));
    let y0 = Math.max(0, Math.floor(Math.min(...ext.map((p) => p[1])))), y1 = Math.min(height - 1, Math.ceil(Math.max(...ext.map((p) => p[1]))));
    for (let v = y0; v <= y1; v++) for (let u = x0; u <= x1; u++) {
      const i = v * width + u;
      this.mask[i] = 1;
      idx.push(i);
      const [x, y] = applyH(this.Hinv, u + 0.5, v + 0.5);
      if (Math.hypot(x, y) <= o.maskRadiusMm) this.boardMask[i] = 1;
    }
    this.boardIdx = Int32Array.from(idx.filter((i) => this.boardMask[i]));
    this.maskIdx = Int32Array.from(idx);
    this.bbox = { x0, y0, x1, y1 };
    const [cu, cv] = applyH(H, 0, 0);
    this.center = [cu, cv];
    this.pxPerMm = 1 / mmPerPixel(this.Hinv, cu, cv);
    const p0 = this.pose.project(0, 0, 0), p1 = this.pose.project(0, 0, o.dartLengthMm);
    this.expectedLenPx = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const barrelPx = o.barrelDiameterMm * this.pxPerMm;
    // erwartete Fläche eines Darts (grob, Flights breiter)
    this.expectedArea = Math.max(40, Math.max(this.expectedLenPx, 25 * this.pxPerMm) * barrelPx * 1.6);
    this.minArea = Math.max(12, this.expectedArea * o.minAreaFactor);
    this.occlusionArea = this.expectedArea * o.occlusionFactor;
    this.ref = null;
    this.emptyRef = null;
    this.prev = null;
    this.turnMask = new Uint8Array(N);
    this.stable = 0;
    this.frameNo = 0;
    this.state = 'needEmpty';
    this.largeStableSince = 0;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(ev) { for (const fn of this.listeners) fn(ev); }

  _planes(frame) {
    const { data } = frame;
    const N = this.w * this.h;
    // Zwei wiederverwendete Puffer im Wechsel (aktueller + vorheriger Frame), spart Speicher
    if (!this._pool || this._pool[0].y.length !== N) {
      const mk = () => ({ r: new Float32Array(N), g: new Float32Array(N), b: new Float32Array(N), y: new Float32Array(N) });
      this._pool = [mk(), mk()];
      this._poolIdx = 0;
    }
    this._poolIdx ^= 1;
    const p = this._pool[this._poolIdx];
    for (const i of this.maskIdx) {
      const j = 4 * i;
      const r = data[j], g = data[j + 1], b = data[j + 2];
      p.r[i] = r; p.g[i] = g; p.b[i] = b; p.y[i] = luma(r, g, b);
    }
    return p;
  }

  _copy(p) { return { r: p.r.slice(), g: p.g.slice(), b: p.b.slice(), y: p.y.slice() }; }

  /** Referenz für "leeres Board" setzen (nach Kalibrierung, Board ohne Darts). */
  setEmptyReference(frame) {
    const p = this._planes(frame);
    this.ref = this._copy(p);
    this.emptyRef = this._copy(p);
    this.calibEdges = this._edges(p.y);
    this.prev = p.y.slice();
    this.turnMask.fill(0);
    this.stable = 0;
    this.state = 'armed';
    this._emit({ type: 'state', state: this.state });
  }

  /** Nach beendeter Aufnahme: erst wieder zählen, wenn die Darts entfernt sind. */
  expectRemoval() {
    if (!this.ref) return;
    this.state = 'waitRemoval';
    this.stable = 0;
    this._emit({ type: 'state', state: this.state });
  }

  /** Manuelle Freigabe: aktuelles Bild wird Referenz, Zählen beginnt neu. */
  release() {
    if (!this.lastPlanes) return;
    this.ref = this._copy(this.lastPlanes);
    this.turnMask.fill(0);
    this.state = 'armed';
    this.stable = 0;
    this._emit({ type: 'state', state: this.state });
  }

  /** Aktuelles Bild als Referenz übernehmen (z. B. nach Lichtänderung). */
  acceptScene() { this.release(); }

  _gain(cur, ref) {
    const ratios = [];
    const idx = this.boardIdx;
    for (let k = 0; k < idx.length; k += 7) {
      const i = idx[k];
      if (ref.y[i] > 25) ratios.push(cur.y[i] / ref.y[i]);
    }
    if (!ratios.length) return 1;
    ratios.sort((a, b) => a - b);
    return ratios[ratios.length >> 1] || 1;
  }

  /** Differenzmaske: 2 = stark geändert, 1 = schwach geändert, 0 = gleich. */
  _diff(cur, ref, out) {
    const g = this._gain(cur, ref);
    const o = this.opts;
    let strong = 0;
    out.fill(0);
    for (const i of this.maskIdx) {
      const cr = cur.r[i] / g, cg = cur.g[i] / g, cb = cur.b[i] / g, cy = cur.y[i] / g;
      const d = Math.max(Math.abs(cy - ref.y[i]), 0.8 * Math.max(Math.abs(cr - ref.r[i]), Math.abs(cg - ref.g[i]), Math.abs(cb - ref.b[i])));
      if (d < o.diffLow) continue;
      if (o.shadowSuppression && cy < ref.y[i] - 2) {
        // Schatten: gleichmäßig dunkler bei gleicher Farbe (alle Kanäle ~ m * Referenz)
        const m = cy / Math.max(1, ref.y[i]);
        if (m > 0.4 && m < 0.93) {
          const tol = (x) => Math.max(7, 0.09 * x);
          if (Math.abs(cr - m * ref.r[i]) < tol(ref.r[i]) && Math.abs(cg - m * ref.g[i]) < tol(ref.g[i]) && Math.abs(cb - m * ref.b[i]) < tol(ref.b[i])) continue;
        }
      }
      if (d >= o.diffHigh) { out[i] = 2; strong++; } else out[i] = 1;
    }
    return { strong, gain: g };
  }

  _motion(cur) {
    if (!this.prev) return 0;
    let n = 0;
    const t = this.opts.motionThreshold;
    const idx = this.maskIdx;
    for (let k = 0; k < idx.length; k += 2) {
      const i = idx[k];
      if (Math.abs(cur.y[i] - this.prev[i]) > t) n++;
    }
    return n * 2;
  }

  /**
   * Einen Kameraframe verarbeiten. frame = {data: RGBA, width, height} im Verarbeitungsformat.
   * Gibt Status zurück; Ereignisse gehen an die Listener (on()).
   */
  process(frame) {
    if (!this.H) return { state: 'uncalibrated' };
    this.frameNo++;
    const cur = this._planes(frame);
    this.lastPlanes = cur;
    if (!this.ref) { this.prev = cur.y.slice(); return { state: 'needEmpty' }; }
    const motion = this._motion(cur);
    this.prev = cur.y; // gehört zum Puffer-Pool, wird erst übernächsten Frame überschrieben
    if (!this.diffBuf) this.diffBuf = new Uint8Array(this.w * this.h);
    const isRemovalWait = this.state === 'waitRemoval';
    const base = isRemovalWait ? this.emptyRef : this.ref;
    const { strong } = this._diff(cur, base, this.diffBuf);
    const moving = motion > Math.max(8, this.minArea * 0.5);
    const occluded = strong > this.occlusionArea;
    if (moving) this.stable = 0; else this.stable++;
    let status = this.state;
    const result = { state: this.state, motion, changed: strong, occluded, stable: this.stable };

    // Kamerabewegung prüfen (nur in Ruhe)
    if (!moving && this.frameNo % this.opts.moveCheckEvery === 0 && this.calibEdges) {
      const mv = this._checkMoved(cur);
      result.moveCheck = mv;
      if (mv.moved) { this.state = 'cameraMoved'; this._emit({ type: 'cameraMoved', ...mv }); }
    }
    if (this.state === 'cameraMoved') { result.state = 'cameraMoved'; return result; }

    if (this.stable < this.opts.stableFrames) {
      result.status = occluded ? 'verdeckt' : moving ? 'bewegung' : 'warte';
      return result;
    }

    if (isRemovalWait) {
      if (strong < this.minArea * 0.8) {
        this.ref = this._copy(cur);
        this.emptyRef = this._copy(cur);
        this.turnMask.fill(0);
        this.state = 'armed';
        this._emit({ type: 'removed' });
        result.state = 'armed';
      } else result.status = 'darts_entfernen';
      return result;
    }

    if (this.state !== 'armed') return result;

    if (strong < this.minArea) {
      // Ruhe: Referenz langsam an Licht angleichen (nur unveränderte Pixel)
      this._adapt(cur);
      this.largeStableSince = 0;
      result.status = 'bereit';
      return result;
    }
    if (occluded) {
      // Große, aber stabile Änderung: Hand ruht vor dem Board, Licht oder Kamera verändert
      this.largeStableSince++;
      if (this.largeStableSince === 45) this._emit({ type: 'sceneChanged', changed: strong });
      result.status = 'verdeckt';
      return result;
    }
    this.largeStableSince = 0;
    // Wurden Darts herausgezogen (Pixel sehen wieder aus wie das leere Board)?
    const rem = this._removalCheck(cur);
    if (rem.removedAll || rem.removedPart) {
      this.ref = this._copy(cur);
      if (rem.removedAll) { this.emptyRef = this._copy(cur); this.turnMask.fill(0); }
      this._emit({ type: rem.removedAll ? 'removed' : 'partialRemoval' });
      result.status = 'entfernt';
      return result;
    }
    const det = this.analyze(this.diffBuf);
    // Bild als neue Referenz: dieser Dart wird nicht noch einmal gezählt
    this.ref = this._copy(cur);
    if (det) {
      for (const i of det.pixels) this.turnMask[i] = 1;
      delete det.pixels;
      this._emit({ type: 'dart', ...det });
      result.dart = det;
    }
    return result;
  }

  /** Anteil der geänderten Pixel, die jetzt wieder dem leeren Board entsprechen. */
  _removalCheck(cur) {
    if (!this.emptyRef) return { removedAll: false, removedPart: false };
    const g = this._gain(cur, this.emptyRef);
    const e = this.emptyRef, o = this.opts;
    let changed = 0, backToEmpty = 0, totalVsEmpty = 0;
    for (const i of this.maskIdx) {
      const dEmpty = Math.abs(cur.y[i] / g - e.y[i]);
      if (dEmpty >= o.diffHigh) totalVsEmpty++;
      if (this.diffBuf[i] !== 2) continue;
      changed++;
      if (dEmpty < o.diffLow) backToEmpty++;
    }
    const frac = changed ? backToEmpty / changed : 0;
    return { removedAll: frac > 0.7 && totalVsEmpty < this.minArea * 0.8, removedPart: frac > 0.8, frac };
  }

  _adapt(cur) {
    const a = this.opts.adaptRate;
    const d = this.diffBuf;
    for (const i of this.maskIdx) {
      if (d[i]) continue;
      this.ref.r[i] += a * (cur.r[i] - this.ref.r[i]);
      this.ref.g[i] += a * (cur.g[i] - this.ref.g[i]);
      this.ref.b[i] += a * (cur.b[i] - this.ref.b[i]);
      this.ref.y[i] += a * (cur.y[i] - this.ref.y[i]);
    }
  }

  /** Zusammenhängende Regionen der starken Pixel, mit Hysterese auf schwache Pixel erweitert. */
  _components(diff) {
    const { w, h } = this;
    const { x0, y0, x1, y1 } = this.bbox;
    const label = new Int32Array(w * h);
    const comps = [];
    const stack = [];
    let next = 1;
    for (let v = y0; v <= y1; v++) for (let u = x0; u <= x1; u++) {
      const s = v * w + u;
      if (diff[s] !== 2 || label[s]) continue;
      // Rauschpixel ohne starke Nachbarn ignorieren
      let nb = 0;
      for (let dv = -1; dv <= 1; dv++) for (let du = -1; du <= 1; du++) {
        if (!du && !dv) continue;
        const uu = u + du, vv = v + dv;
        if (uu >= 0 && vv >= 0 && uu < w && vv < h && diff[vv * w + uu] === 2) nb++;
      }
      if (nb < 2) continue;
      const id = next++;
      const pix = [];
      label[s] = id;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop();
        pix.push(i);
        const iu = i % w, iv = (i - iu) / w;
        for (let dv = -2; dv <= 2; dv++) for (let du = -2; du <= 2; du++) {
          // 2-Pixel-Nachbarschaft überbrückt kleine Lücken (z. B. schwarzer Schaft auf schwarzem Feld)
          const uu = iu + du, vv = iv + dv;
          if (uu < 0 || vv < 0 || uu >= w || vv >= h) continue;
          const j = vv * w + uu;
          if (label[j] || !diff[j]) continue;
          if (diff[j] === 1 && (Math.abs(du) > 1 || Math.abs(dv) > 1)) continue;
          label[j] = id;
          stack.push(j);
        }
      }
      comps.push(pix);
    }
    comps.sort((a, b) => b.length - a.length);
    return comps;
  }

  /** Analyse der geänderten Region -> Treffer (oder null bei Rauschen). */
  analyze(diff) {
    const o = this.opts;
    const comps = this._components(diff).filter((c) => c.length >= Math.max(6, this.minArea * 0.15));
    if (!comps.length) return null;
    const w = this.w;
    const xy = (i) => [i % w, Math.floor(i / w)];
    const pca = (pix) => {
      let mx = 0, my = 0;
      for (const i of pix) { const [u, v] = xy(i); mx += u; my += v; }
      mx /= pix.length; my /= pix.length;
      let sxx = 0, syy = 0, sxy = 0;
      for (const i of pix) { const [u, v] = xy(i); sxx += (u - mx) ** 2; syy += (v - my) ** 2; sxy += (u - mx) * (v - my); }
      sxx /= pix.length; syy /= pix.length; sxy /= pix.length;
      const tr = sxx + syy, det = sxx * syy - sxy * sxy;
      const l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = Math.max(1e-6, tr - l1);
      let ax = [sxy, l1 - sxx];
      if (Math.hypot(...ax) < 1e-9) ax = sxx >= syy ? [1, 0] : [0, 1];
      const n = Math.hypot(...ax);
      return { c: [mx, my], u: [ax[0] / n, ax[1] / n], l1, l2 };
    };
    // Hauptregion + nahe Nebenregionen (Flight, Barrel und Spitze können durch Lücken getrennt
    // sein, z. B. schwarzer Schaft vor schwarzem Segment)
    const bboxOf = (c) => {
      let a = Infinity, b = Infinity, cc = -Infinity, d = -Infinity;
      for (const i of c) { const x = i % w, y = (i - x) / w; if (x < a) a = x; if (y < b) b = y; if (x > cc) cc = x; if (y > d) d = y; }
      return [a, b, cc, d];
    };
    const gapPx = Math.max(8, 0.3 * this.expectedLenPx);
    let pix = comps[0];
    let bb = bboxOf(pix);
    const reasons = [];
    const others = [];
    let pending = comps.slice(1).map((c) => ({ c, bb: bboxOf(c) }));
    let mergedSomething = true;
    while (mergedSomething) {
      mergedSomething = false;
      const rest = [];
      for (const o2 of pending) {
        const gx = Math.max(0, o2.bb[0] - bb[2], bb[0] - o2.bb[2]);
        const gy = Math.max(0, o2.bb[1] - bb[3], bb[1] - o2.bb[3]);
        if (Math.hypot(gx, gy) <= gapPx) {
          pix = pix.concat(o2.c);
          bb = [Math.min(bb[0], o2.bb[0]), Math.min(bb[1], o2.bb[1]), Math.max(bb[2], o2.bb[2]), Math.max(bb[3], o2.bb[3])];
          mergedSomething = true;
        } else rest.push(o2);
      }
      pending = rest;
    }
    for (const o2 of pending) if (o2.c.length > this.minArea) others.push(o2.c);
    let P = pca(pix);
    if (others.length) reasons.push('mehrere_regionen');
    // Projektion auf Achse
    const u = P.u, vv = [-u[1], u[0]];
    let tmin = Infinity, tmax = -Infinity;
    const ts = new Float32Array(pix.length), ss = new Float32Array(pix.length);
    pix.forEach((i, k) => {
      const [x, y] = xy(i);
      const t = (x - P.c[0]) * u[0] + (y - P.c[1]) * u[1];
      const s = (x - P.c[0]) * vv[0] + (y - P.c[1]) * vv[1];
      ts[k] = t; ss[k] = s;
      if (t < tmin) tmin = t; if (t > tmax) tmax = t;
    });
    const len = tmax - tmin;
    // Breitenprofil an beiden Enden
    const widthAt = (from, to) => {
      const lo = Math.min(from, to), hi = Math.max(from, to);
      let n = 0, smin = Infinity, smax = -Infinity;
      for (let k = 0; k < ts.length; k++) if (ts[k] >= lo && ts[k] <= hi) { n++; if (ss[k] < smin) smin = ss[k]; if (ss[k] > smax) smax = ss[k]; }
      return { area: n / Math.max(1, hi - lo), span: n ? smax - smin + 1 : 0 };
    };
    const endSeg = Math.max(3, len * 0.22);
    const wA = widthAt(tmin, tmin + endSeg), wB = widthAt(tmax - endSeg, tmax);
    const endPoint = (t0, dir) => {
      // Mittellinie am äußersten Ende (Median der Querkoordinate der letzten Pixel)
      const sel = [];
      for (let k = 0; k < ts.length; k++) if (dir > 0 ? ts[k] >= t0 - 2.5 : ts[k] <= t0 + 2.5) sel.push(ss[k]);
      sel.sort((a, b) => a - b);
      const s = sel.length ? sel[sel.length >> 1] : 0;
      return [P.c[0] + t0 * u[0] + s * vv[0], P.c[1] + t0 * u[1] + s * vv[1]];
    };
    const A = endPoint(tmin, -1), B = endPoint(tmax, 1);
    // Richtungshinweis aus der Pose: vom Eintrittspunkt zeigt der Dart zur Kamera
    const expectedDir = (pt) => {
      const [bx, by] = applyH(this.Hinv, pt[0], pt[1]);
      const p0 = this.pose.project(bx, by, 0), p1 = this.pose.project(bx, by, 60);
      const d = [p1[0] - p0[0], p1[1] - p0[1]];
      const n = Math.hypot(...d);
      return { d: n > 1e-6 ? [d[0] / n, d[1] / n] : [0, 0], lenPx: (n * o.dartLengthMm) / 60, ptPx: (n * o.pointLengthMm) / 60 };
    };
    const eA = expectedDir(A), eB = expectedDir(B);
    const dirAB = [(B[0] - A[0]) / (len || 1), (B[1] - A[1]) / (len || 1)];
    const cosA = eA.d[0] * dirAB[0] + eA.d[1] * dirAB[1]; // A als Spitze: Dart zeigt A->B
    const cosB = -(eB.d[0] * dirAB[0] + eB.d[1] * dirAB[1]);
    const dirWeight = Math.min(1, eA.lenPx / 40); // bei frontaler Sicht kaum aussagekräftig
    const widthCue = (wB.area - wA.area) / Math.max(1e-6, wB.area + wA.area); // >0: A schmaler -> A Spitze
    const scoreA = dirWeight * cosA + 0.8 * widthCue;
    const scoreB = dirWeight * cosB - 0.8 * widthCue;
    const tipIsA = scoreA >= scoreB;
    let tip = tipIsA ? A : B;
    const tipW = tipIsA ? wA : wB;
    const exp = tipIsA ? eA : eB;
    const margin = Math.abs(scoreA - scoreB);
    if (margin < 0.35) reasons.push('richtung_unklar');
    // Längenplausibilität
    if (exp.lenPx > 20) {
      if (len < 0.3 * exp.lenPx) reasons.push('zu_kurz');
      if (len > 1.9 * exp.lenPx + 10) reasons.push('zu_lang');
    }
    // Ist die dünne Stahlspitze sichtbar? Breitenprofil vom Spitzenende her: Die Spitze ist
    // deutlich schmaler als das Barrel. Fehlt dieser schmale Abschnitt, wird der Eintrittspunkt
    // entlang der Achse um die erwartete Spitzenlänge verlängert (geschätzt).
    const barrelPx = Math.max(2, o.barrelDiameterMm * this.pxPerMm);
    const binW = 1.5;
    const nb = Math.max(1, Math.ceil(len / binW) + 1);
    const lo = new Float32Array(nb).fill(Infinity), hi = new Float32Array(nb).fill(-Infinity);
    for (let k = 0; k < ts.length; k++) {
      const b = Math.min(nb - 1, Math.floor((tipIsA ? ts[k] - tmin : tmax - ts[k]) / binW));
      if (ss[k] < lo[b]) lo[b] = ss[k];
      if (ss[k] > hi[b]) hi[b] = ss[k];
    }
    const spanOf = (b) => (hi[b] >= lo[b] ? hi[b] - lo[b] + 1 : 0);
    const mid = [];
    for (let b = Math.floor(nb * 0.2); b < Math.max(Math.floor(nb * 0.2) + 1, Math.floor(nb * 0.5)); b++) if (spanOf(b) > 0) mid.push(spanOf(b));
    mid.sort((a, b) => a - b);
    const barrelSpan = mid.length ? mid[mid.length >> 1] : barrelPx;
    const thin = Math.max(2.5, 0.65 * Math.max(barrelSpan, 0.8 * barrelPx));
    let run = 0;
    for (let b = 0; b < nb; b++) { const sp = spanOf(b); if (sp > 0 && sp <= thin) run += binW; else if (sp > thin) break; else run += binW; }
    let estimated = false;
    if (exp.ptPx > 2 && run < 0.35 * exp.ptPx) {
      const away = tipIsA ? [-dirAB[0], -dirAB[1]] : dirAB; // vom Dart weg Richtung Board
      const ext = Math.max(0, exp.ptPx - run);
      tip = [tip[0] + away[0] * ext, tip[1] + away[1] * ext];
      estimated = true;
      reasons.push('spitze_geschaetzt');
    }
    // Spitze verdeckt durch frühere Darts dieser Aufnahme? Prüft den sichtbaren Endpunkt und
    // (bei geschätzter Spitze) die Strecke bis zum geschätzten Eintrittspunkt.
    const blobEnd = tipIsA ? A : B;
    const r = Math.ceil(Math.max(3, 1.5 * this.pxPerMm));
    const nearOldAt = (p) => {
      let n = 0;
      for (let dv = -r; dv <= r; dv++) for (let du = -r; du <= r; du++) {
        const uu = Math.round(p[0]) + du, vy = Math.round(p[1]) + dv;
        if (uu >= 0 && vy >= 0 && uu < this.w && vy < this.h && this.turnMask[vy * this.w + uu]) n++;
      }
      return n;
    };
    let nearOld = nearOldAt(blobEnd);
    if (estimated) for (let k = 1; k <= 4; k++) nearOld += nearOldAt([blobEnd[0] + ((tip[0] - blobEnd[0]) * k) / 4, blobEnd[1] + ((tip[1] - blobEnd[1]) * k) / 4]);
    if (nearOld > 2 && (estimated || margin < 0.5)) reasons.push('spitze_verdeckt');
    // Geschätzte Spitze nur akzeptieren, wenn der Dart fast vollständig sichtbar ist
    if (estimated && exp.lenPx > 20 && len < 0.6 * exp.lenPx && !reasons.includes('zu_kurz')) reasons.push('teilweise_verdeckt');
    // In Boardkoordinaten umrechnen
    const [bx, by] = applyH(this.Hinv, tip[0], tip[1]);
    const mmpp = mmPerPixel(this.Hinv, tip[0], tip[1]);
    const sigmaMm = mmpp * (estimated ? o.estimatedTipSigmaPx : o.tipSigmaPx);
    const discR = Math.max(o.minBoundaryMarginMm, 1.5 * sigmaMm);
    const cands = fieldsInDisc(bx, by, discR).filter((c) => c.share >= o.uncertainShare);
    const field = fieldAt(bx, by);
    if (cands.length > 1) reasons.push('feldgrenze');
    const blocking = reasons.filter((x) => x !== 'spitze_geschaetzt' || cands.length > 1);
    const uncertain = blocking.length > 0;
    const confidence = Math.max(0, Math.min(1, (cands[0]?.share ?? 1) * (estimated ? 0.8 : 1) * Math.min(1, 0.5 + margin)));
    return {
      tip, board: [bx, by], radiusMm: Math.hypot(bx, by), field,
      candidates: cands.map((c) => ({ field: c.field, share: c.share })),
      uncertain, reasons, estimated, confidence, sigmaMm,
      axis: { a: A, b: B, tipEnd: tipIsA ? 'a' : 'b' }, area: pix.length, pixels: pix,
      outsideBoard: Math.hypot(bx, by) > RADII.doubleOut,
    };
  }

  // ---- Kamerabewegung: Kantenbild-Korrelation gegen den Kalibrierzeitpunkt ----
  _edges(y) {
    const { w, h } = this;
    const { x0, y0, x1, y1 } = this.bbox;
    const e = new Float32Array(w * h);
    for (let v = Math.max(1, y0); v < Math.min(h - 1, y1); v++) for (let u = Math.max(1, x0); u < Math.min(w - 1, x1); u++) {
      const i = v * w + u;
      if (!this.boardMask[i]) continue;
      const gx = y[i + 1] - y[i - 1], gy = y[i + w] - y[i - w];
      e[i] = Math.hypot(gx, gy);
    }
    return e;
  }

  _checkMoved(cur) {
    const E = this._edges(cur.y), R = this.calibEdges;
    const { w } = this;
    const { x0, y0, x1, y1 } = this.bbox;
    const S = 4, step = 2;
    const ncc = (dx, dy) => {
      let sab = 0, saa = 0, sbb = 0;
      for (let v = y0 + S; v <= y1 - S; v += step) for (let u = x0 + S; u <= x1 - S; u += step) {
        const i = v * w + u;
        if (!this.boardMask[i]) continue;
        const a = R[i], b = E[i + dy * w + dx];
        sab += a * b; saa += a * a; sbb += b * b;
      }
      return sab / Math.sqrt(saa * sbb + 1e-9);
    };
    const c0 = ncc(0, 0);
    let best = { dx: 0, dy: 0, c: c0 };
    for (let dy = -S; dy <= S; dy++) for (let dx = -S; dx <= S; dx++) {
      if (!dx && !dy) continue;
      const c = ncc(dx, dy);
      if (c > best.c) best = { dx, dy, c };
    }
    const shift = Math.hypot(best.dx, best.dy);
    const moved = (shift >= 2 && best.c - c0 > 0.03) || c0 < this.opts.moveNccThreshold;
    return { moved, shift, dx: best.dx, dy: best.dy, ncc0: c0, nccBest: best.c };
  }
}
