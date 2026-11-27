// Synthetischer Renderer für Tests: Dartboard unter beliebigem Kamerawinkel,
// Darts als 3D-Objekte (Spitze, Barrel, Schaft, Flights) mit Schatten, Rauschen,
// Helligkeitsschwankung, Hand-Verdeckung. Liefert RGBA-Frames wie ein Kamerabild.
// Dient NUR zum Testen der Erkennungslogik; ersetzt keinen Test am echten Board.

import { fieldAt, RADII, SEGMENTS } from '../src/core/board.js';

const norm = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Lochkamera, die auf die Boardmitte schaut. yaw: links/rechts, pitch: oben(+)/unten(-). */
export function makeCamera({ width = 960, height = 540, f, distance = 700, yawDeg = 35, pitchDeg = -10, rollDeg = 0, lookAt = [0, 0, 0] }) {
  f = f ?? 0.75 * width;
  const yaw = (yawDeg * Math.PI) / 180, pitch = (pitchDeg * Math.PI) / 180;
  const C = [distance * Math.sin(yaw) * Math.cos(pitch), distance * Math.sin(pitch), distance * Math.cos(yaw) * Math.cos(pitch)];
  const fwd = norm([lookAt[0] - C[0], lookAt[1] - C[1], lookAt[2] - C[2]]);
  let right = norm(cross(fwd, [0, 1, 0]));
  let down = cross(fwd, right);
  if (rollDeg) {
    const r = (rollDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    const r2 = right.map((v, i) => c * v + s * down[i]);
    const d2 = down.map((v, i) => -s * right[i] + c * v);
    right = r2; down = d2;
  }
  const cx = width / 2, cy = height / 2;
  const toCam = (X) => { const d = [X[0] - C[0], X[1] - C[1], X[2] - C[2]]; return [dot(right, d), dot(down, d), dot(fwd, d)]; };
  const project = (x, y, z) => { const P = toCam([x, y, z]); return [cx + (f * P[0]) / P[2], cy + (f * P[1]) / P[2]]; };
  const depth = (x, y, z) => toCam([x, y, z])[2];
  // Bildstrahl -> Boardebene (z=0)
  const unproject = (u, v) => {
    const dirCam = [(u - cx) / f, (v - cy) / f, 1];
    const dirW = [0, 1, 2].map((i) => right[i] * dirCam[0] + down[i] * dirCam[1] + fwd[i] * dirCam[2]);
    const lam = -C[2] / dirW[2];
    return [C[0] + lam * dirW[0], C[1] + lam * dirW[1]];
  };
  const viewAngleDeg = (Math.acos(C[2] / Math.hypot(...C)) * 180) / Math.PI;
  return { width, height, f, C, project, depth, unproject, viewAngleDeg };
}

export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function boardColor(x, y) {
  const r = Math.hypot(x, y);
  // Drähte
  const wires = [RADII.bullseye, RADII.bull, RADII.tripleIn, RADII.tripleOut, RADII.doubleIn, RADII.doubleOut];
  for (const w of wires) if (Math.abs(r - w) < 0.6) return [185, 185, 190];
  if (r <= RADII.bullseye) return [200, 30, 35];
  if (r <= RADII.bull) return [20, 130, 60];
  if (r <= RADII.doubleOut) {
    let ang = (Math.atan2(y, x) * 180) / Math.PI;
    let off = (((ang - 9) % 18) + 18) % 18;
    if (Math.min(off, 18 - off) * (Math.PI / 180) * r < 0.5) return [185, 185, 190];
    const f = fieldAt(x, y);
    const idx = SEGMENTS.indexOf(f.segment);
    const dark = idx % 2 === 0;
    if (f.multiplier === 1) return dark ? [28, 28, 30] : [232, 216, 178];
    return dark ? [200, 35, 40] : [25, 135, 65];
  }
  if (r <= RADII.boardEdge) {
    // Zahlenring: schwarz mit hellen "Zahlen"-Flecken
    const ang = (Math.atan2(y, x) * 180) / Math.PI;
    const off = (((ang - 0) % 18) + 18) % 18;
    if (r > 185 && r < 205 && Math.abs(off - 9) > 5 && Math.abs(off - 9) < 8) return [220, 220, 220];
    return [22, 22, 24];
  }
  return [150, 140, 128]; // Wand
}

/** Basisbild des leeren Boards (mit 2x2-Supersampling) – einmal pro Kamera berechnen. */
export function renderBoard(cam, { lightGradient = 0.15 } = {}) {
  const { width: W, height: H } = cam;
  const out = new Float32Array(W * H * 3);
  for (let v = 0; v < H; v++) {
    for (let u = 0; u < W; u++) {
      let acc = [0, 0, 0];
      for (const [du, dv] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const [x, y] = cam.unproject(u + du, v + dv);
        const c = boardColor(x, y);
        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
      }
      const light = 1 - lightGradient / 2 + lightGradient * (u / W);
      const i = (v * W + u) * 3;
      out[i] = (acc[0] / 4) * light; out[i + 1] = (acc[1] / 4) * light; out[i + 2] = (acc[2] / 4) * light;
    }
  }
  return out;
}

const FLIGHT_COLORS = [[30, 90, 230], [230, 200, 30], [230, 60, 160], [40, 200, 200]];

/** Geometrie eines Darts: Liste von {P (3D), r (mm), color}. */
export function dartPrimitives(dart) {
  const { x, y, tiltX = 0, tiltY = 0.2, color = 0, rotation = 0.3 } = dart;
  const d = norm([tiltX, tiltY, 1]);
  const e1 = norm(cross(d, [0, 0, 1]).some((v) => Math.abs(v) > 1e-6) ? cross(d, [0, 0, 1]) : [1, 0, 0]);
  const e2 = cross(d, e1);
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const v1 = e1.map((v, i) => c * v + s * e2[i]);
  const v2 = e1.map((v, i) => -s * v + c * e2[i]);
  const prims = [];
  const at = (t) => [x + d[0] * t, y + d[1] * t, d[2] * t];
  for (let t = 0; t <= 22; t += 0.4) prims.push({ P: at(t), r: 0.35 + 0.75 * Math.min(1, t / 8), color: [205, 205, 210] });
  for (let t = 22; t <= 67; t += 0.7) prims.push({ P: at(t), r: 3.4, color: (Math.floor(t / 3) % 2) ? [150, 150, 160] : [120, 120, 130] });
  for (let t = 67; t <= 100; t += 0.8) prims.push({ P: at(t), r: 2.2, color: [35, 35, 38] });
  const fc = FLIGHT_COLORS[color % FLIGHT_COLORS.length];
  for (let t = 96; t <= 134; t += 1.0) {
    const wmax = 4 + Math.min(1, (t - 96) / 14) * 13;
    for (let w = -wmax; w <= wmax; w += 1.0) {
      for (const e of [v1, v2]) {
        const p = at(t);
        prims.push({ P: [p[0] + e[0] * w, p[1] + e[1] * w, p[2] + e[2] * w], r: 0.8, color: fc });
      }
    }
  }
  return prims;
}

/**
 * Rendert ein Kamerabild. scene: { darts:[...], hand:{u,v,rx,ry}|null, shadow:{dir:[...]|null, strength},
 * noise (sigma), gain (Helligkeit), seed }
 */
export function renderFrame(cam, base, scene = {}) {
  const { width: W, height: H } = cam;
  const img = new Float32Array(base);
  const { darts = [], hand = null, shadow = { dir: [0.15, -0.6, -1], strength: 0.35 }, noise = 2.5, gain = 1, seed = 7 } = scene;
  const disc = (cu, cv, rad, fn) => {
    const r = Math.max(0.5, rad);
    const u0 = Math.max(0, Math.floor(cu - r - 1)), u1 = Math.min(W - 1, Math.ceil(cu + r + 1));
    const v0 = Math.max(0, Math.floor(cv - r - 1)), v1 = Math.min(H - 1, Math.ceil(cv + r + 1));
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const dd = Math.hypot(u + 0.5 - cu, v + 0.5 - cv);
      const cov = Math.max(0, Math.min(1, r + 0.5 - dd));
      if (cov > 0) fn((v * W + u) * 3, cov);
    }
  };
  // Schatten
  if (shadow && shadow.dir) {
    const L = norm(shadow.dir);
    const shade = new Float32Array(W * H);
    for (const dart of darts) {
      for (const p of dartPrimitives(dart)) {
        if (p.P[2] <= 0) continue;
        const lam = -p.P[2] / L[2];
        const S = [p.P[0] + lam * L[0], p.P[1] + lam * L[1], 0];
        const [u, v] = cam.project(...S);
        const rad = (p.r * cam.f) / cam.depth(...S) * 1.3;
        disc(u, v, rad, (i, cov) => { shade[i / 3] = Math.max(shade[i / 3], cov); });
      }
    }
    for (let i = 0; i < W * H; i++) if (shade[i] > 0) {
      const k = 1 - shadow.strength * shade[i];
      img[3 * i] *= k; img[3 * i + 1] *= k; img[3 * i + 2] *= k;
    }
  }
  // Darts (von hinten nach vorne)
  const allPrims = [];
  for (const dart of darts) for (const p of dartPrimitives(dart)) allPrims.push(p);
  for (const p of allPrims) p.depth = cam.depth(...p.P);
  allPrims.sort((a, b) => b.depth - a.depth);
  for (const p of allPrims) {
    const [u, v] = cam.project(...p.P);
    const rad = (p.r * cam.f) / p.depth;
    disc(u, v, rad, (i, cov) => {
      img[i] = img[i] * (1 - cov) + p.color[0] * cov;
      img[i + 1] = img[i + 1] * (1 - cov) + p.color[1] * cov;
      img[i + 2] = img[i + 2] * (1 - cov) + p.color[2] * cov;
    });
  }
  // Hand / Körper
  if (hand) {
    const hands = Array.isArray(hand) ? hand : [hand];
    for (const h of hands) {
      for (let v = Math.max(0, Math.floor(h.v - h.ry)); v < Math.min(H, h.v + h.ry); v++)
        for (let u = Math.max(0, Math.floor(h.u - h.rx)); u < Math.min(W, h.u + h.rx); u++) {
          if (((u - h.u) / h.rx) ** 2 + ((v - h.v) / h.ry) ** 2 <= 1) {
            const i = (v * W + u) * 3;
            img[i] = 215; img[i + 1] = 165; img[i + 2] = 135;
          }
        }
    }
  }
  const rnd = rng(seed);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0, j = 0; i < W * H * 3; i += 3, j += 4) {
    for (let k = 0; k < 3; k++) {
      let n = 0;
      if (noise) { const u1 = rnd() || 1e-9, u2 = rnd(); n = noise * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); }
      out[j + k] = img[i + k] * gain + n;
    }
    out[j + 3] = 255;
  }
  return { data: out, width: W, height: H };
}

/** Bildposition der Kalibrierpunkte (für Tests): Doppeldraht-Punkte + Bull. */
export function trueCalibrationPixels(cam, modelPoints) {
  return modelPoints.map(([x, y]) => cam.project(x, y, 0));
}
