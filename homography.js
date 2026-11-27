// Homographie (Board-Ebene in mm <-> Kamerabild in Pixeln) und Posenschätzung.
// Funktioniert bei beliebig schrägem Blickwinkel, solange das Board eben ist.

/** Löst A x = b (n x n) per Gauß mit Pivotisierung. */
export function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('Singuläres Gleichungssystem');
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

function normalizer(pts) {
  let mx = 0, my = 0;
  for (const [x, y] of pts) { mx += x; my += y; }
  mx /= pts.length; my /= pts.length;
  let d = 0;
  for (const [x, y] of pts) d += Math.hypot(x - mx, y - my);
  d /= pts.length;
  const s = d > 0 ? Math.SQRT2 / d : 1;
  return [s, 0, -s * mx, 0, s, -s * my, 0, 0, 1];
}

export function mul3(A, B) {
  const C = new Array(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) C[3 * i + j] += A[3 * i + k] * B[3 * k + j];
  return C;
}

export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) throw new Error('Matrix nicht invertierbar');
  const inv = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ];
  return inv.map((v) => v / det);
}

/**
 * Homographie aus >= 4 Punktpaaren (src -> dst), Least Squares mit Hartley-Normalisierung.
 * Rückgabe: 3x3-Matrix als Array(9), zeilenweise, H[8] = 1.
 */
export function computeHomography(src, dst) {
  if (src.length < 4 || src.length !== dst.length) throw new Error('Mindestens 4 Punktpaare nötig');
  const Ts = normalizer(src), Td = normalizer(dst);
  const ap = (T, [x, y]) => [T[0] * x + T[1] * y + T[2], T[3] * x + T[4] * y + T[5]];
  const s = src.map((p) => ap(Ts, p)), d = dst.map((p) => ap(Td, p));
  // Normalgleichungen für h (8 Unbekannte, h33 = 1)
  const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const Atb = new Array(8).fill(0);
  const addRow = (row, rhs) => {
    for (let i = 0; i < 8; i++) {
      Atb[i] += row[i] * rhs;
      for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j];
    }
  };
  for (let k = 0; k < s.length; k++) {
    const [x, y] = s[k], [u, v] = d[k];
    addRow([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    addRow([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  const h = solveLinear(AtA, Atb);
  const Hn = [...h, 1];
  let H = mul3(invert3(Td), mul3(Hn, Ts));
  H = H.map((v) => v / H[8]);
  return H;
}

export function applyH(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/** Mittlerer Rückprojektionsfehler (in dst-Einheiten). */
export function reprojectionError(H, src, dst) {
  let e = 0;
  for (let i = 0; i < src.length; i++) {
    const [u, v] = applyH(H, src[i][0], src[i][1]);
    e += Math.hypot(u - dst[i][0], v - dst[i][1]);
  }
  return e / src.length;
}

/** Lokale Skalierung: wie viele mm entspricht 1 Pixel an Bildpunkt (u,v)? (Hinv: Bild->Board) */
export function mmPerPixel(Hinv, u, v) {
  const [x0, y0] = applyH(Hinv, u, v);
  const [x1, y1] = applyH(Hinv, u + 1, v);
  const [x2, y2] = applyH(Hinv, u, v + 1);
  return Math.max(Math.hypot(x1 - x0, y1 - y0), Math.hypot(x2 - x0, y2 - y0));
}

/**
 * Schätzt aus der Homographie (Board mm -> Bild px) die Kamerapose.
 * Annahme: quadratische Pixel, Hauptpunkt in der Bildmitte. Brennweite wird geschätzt,
 * sonst Standardwert (typische Handy-Hauptkamera).
 * Rückgabe: { f, R:[r1,r2,r3], t, viewAngleDeg, project(x,y,z) }
 */
export function estimatePose(H, width, height) {
  const cx = width / 2, cy = height / 2;
  // H' = T * H, T verschiebt Hauptpunkt in den Ursprung
  const Hc = mul3([1, 0, -cx, 0, 1, -cy, 0, 0, 1], H);
  const col = (j) => [Hc[j], Hc[3 + j], Hc[6 + j]];
  const h1 = col(0), h2 = col(1), h3 = col(2);
  const cands = [];
  const den1 = h1[2] * h2[2];
  if (Math.abs(den1) > 1e-12) cands.push(-(h1[0] * h2[0] + h1[1] * h2[1]) / den1);
  const den2 = h2[2] * h2[2] - h1[2] * h1[2];
  if (Math.abs(den2) > 1e-12) cands.push((h1[0] ** 2 + h1[1] ** 2 - h2[0] ** 2 - h2[1] ** 2) / den2);
  const fDefault = 0.8 * Math.max(width, height);
  let f = fDefault;
  const valid = cands.filter((f2) => f2 > 0).map(Math.sqrt).filter((v) => v > 0.3 * width && v < 4 * width);
  if (valid.length) f = valid.reduce((a, b) => a + b, 0) / valid.length;
  const kinv = (v) => [v[0] / f, v[1] / f, v[2]];
  let a1 = kinv(h1), a2 = kinv(h2), a3 = kinv(h3);
  const n1 = Math.hypot(...a1), n2 = Math.hypot(...a2);
  let lam = 2 / (n1 + n2);
  if (a3[2] * lam < 0) lam = -lam; // Board muss vor der Kamera liegen (t.z > 0)
  const r1 = a1.map((v) => v * lam);
  const r2 = a2.map((v) => v * lam);
  const t = a3.map((v) => v * lam);
  let r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  const n3 = Math.hypot(...r3);
  r3 = r3.map((v) => v / n3);
  // r3 soll vom Board zur Kamera zeigen: Tiefe (z) nimmt ab
  if (r3[2] > 0) r3 = r3.map((v) => -v);
  const project = (x, y, z) => {
    const X = [0, 1, 2].map((i) => r1[i] * x + r2[i] * y + r3[i] * z + t[i]);
    return [cx + (f * X[0]) / X[2], cy + (f * X[1]) / X[2]];
  };
  // Blickwinkel: Winkel zwischen optischer Achse zur Boardmitte und Board-Normale
  const toCam = t.map((v) => -v);
  const nt = Math.hypot(...toCam);
  const cosA = (toCam[0] * r3[0] + toCam[1] * r3[1] + toCam[2] * r3[2]) / nt;
  const viewAngleDeg = (Math.acos(Math.max(-1, Math.min(1, cosA))) * 180) / Math.PI;
  return { f, fEstimated: valid.length > 0, r1, r2, r3, t, viewAngleDeg, distanceMm: nt, project };
}
