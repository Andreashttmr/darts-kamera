// Digitaler Zoom: Ein Ausschnitt des vollen Kamerabilds wird in voller Kameraauflösung
// ausgewertet. Kalibrierpunkte bleiben in Koordinaten des Gesamtbilds (0..1) gespeichert,
// deshalb muss nach einem Zoomwechsel nicht neu kalibriert werden – nur neu übernommen.

/** Ausschnitt {cx, cy, z}: Mitte (normiert) und Zoomfaktor. Wird so verschoben, dass er im Bild bleibt. */
export function clampCrop({ cx = 0.5, cy = 0.5, z = 1 }) {
  z = Math.max(1, Math.min(4, z));
  const h = 0.5 / z;
  return { cx: Math.min(1 - h, Math.max(h, cx)), cy: Math.min(1 - h, Math.max(h, cy)), z };
}

/** Ausschnitt in Videopixeln. */
export function cropRect(crop, vw, vh) {
  const c = clampCrop(crop);
  const w = vw / c.z, h = vh / c.z;
  return { x: (c.cx - 0.5 / c.z) * vw, y: (c.cy - 0.5 / c.z) * vh, w, h };
}

/** Größe der Verarbeitung: Ausschnitt in Originalpixeln, aber höchstens maxWidth breit (nie hochskaliert). */
export function procSizeFor(crop, vw, vh, maxWidth) {
  const r = cropRect(crop, vw, vh);
  const s = Math.min(1, maxWidth / r.w);
  return { width: Math.round(r.w * s), height: Math.round(r.h * s), scale: s };
}

export function normToProc([nx, ny], crop, vw, vh, proc) {
  const r = cropRect(crop, vw, vh);
  return [((nx * vw - r.x) / r.w) * proc.width, ((ny * vh - r.y) / r.h) * proc.height];
}

export function procToNorm([u, v], crop, vw, vh, proc) {
  const r = cropRect(crop, vw, vh);
  return [(r.x + (u / proc.width) * r.w) / vw, (r.y + (v / proc.height) * r.h) / vh];
}

/**
 * Zoom, der das Board (inkl. Zahlenring und herausragender Darts) gerade einpasst.
 * boardBoxNorm: {x0,y0,x1,y1} in normierten Koordinaten.
 */
export function autoCrop(box, margin = 0.06) {
  const w = box.x1 - box.x0, h = box.y1 - box.y0;
  const z = 1 / Math.max(w * (1 + 2 * margin), h * (1 + 2 * margin), 1e-3);
  return clampCrop({ cx: (box.x0 + box.x1) / 2, cy: (box.y0 + box.y1) / 2, z: Math.max(1, Math.min(4, z)) });
}

/** Anzeige: Rechteck des GESAMTEN Videobilds in der Bühne, sodass der Ausschnitt die Bühne füllt (contain). */
export function displayRect(crop, vw, vh, W, H) {
  const c = clampCrop(crop);
  const rw = vw / c.z, rh = vh / c.z;
  const s = Math.min(W / rw, H / rh);
  const dw = vw * s, dh = vh * s;
  return {
    x: (W - rw * s) / 2 - (c.cx - 0.5 / c.z) * dw,
    y: (H - rh * s) / 2 - (c.cy - 0.5 / c.z) * dh,
    w: dw, h: dh, W, H,
  };
}
