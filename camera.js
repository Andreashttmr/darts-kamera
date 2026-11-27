import { clampCrop, cropRect, procSizeFor, normToProc, procToNorm } from './crop.js';

// Kamerazugriff im Browser (Safari/iOS, Chrome/Android). Bilder bleiben im Speicher des
// Geräts – es wird nichts gespeichert oder übertragen.

export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.maxWidth = 1280;
    this.crop = { cx: 0.5, cy: 0.5, z: 1 };
  }

  static async listCameras() {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      return devs.filter((d) => d.kind === 'videoinput');
    } catch { return []; }
  }

  async start(deviceId) {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Dieser Browser erlaubt keinen Kamerazugriff (HTTPS nötig).');
    const video = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 3840 }, height: { ideal: 2160 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } };
    // Hohe Auflösung anfordern: Beim Zoomen wird der Ausschnitt in Originalpixeln ausgewertet.
    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    this.video.srcObject = this.stream;
    this.video.setAttribute('playsinline', '');
    this.video.muted = true;
    await this.video.play();
    await new Promise((res) => {
      if (this.video.videoWidth) return res();
      this.video.onloadedmetadata = () => res();
    });
    this.track = this.stream.getVideoTracks()[0];
    this.deviceId = this.track?.getSettings?.().deviceId;
    this._resize();
    return { width: this.video.videoWidth, height: this.video.videoHeight };
  }

  _resize() {
    const p = procSizeFor(this.crop, this.video.videoWidth, this.video.videoHeight, this.maxWidth);
    this.canvas.width = p.width;
    this.canvas.height = p.height;
  }

  setMaxWidth(w) { this.maxWidth = w; if (this.video.videoWidth) this._resize(); }
  setCrop(crop) { this.crop = clampCrop(crop); if (this.video.videoWidth) this._resize(); }

  get procSize() { return { width: this.canvas.width, height: this.canvas.height }; }
  get ready() { return !!(this.stream && this.video.videoWidth); }
  get videoSize() { return { vw: this.video.videoWidth, vh: this.video.videoHeight }; }

  /** Normierte Gesamtbild-Koordinaten <-> Verarbeitungspixel (Ausschnitt). */
  normToProc(p) { return normToProc(p, this.crop, this.video.videoWidth, this.video.videoHeight, this.procSize); }
  procToNorm(p) { return procToNorm(p, this.crop, this.video.videoWidth, this.video.videoHeight, this.procSize); }

  /** Aktueller Ausschnitt im Verarbeitungsformat (RGBA). */
  grab() {
    if (!this.ready) return null;
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    const want = procSizeFor(this.crop, vw, vh, this.maxWidth);
    if (this.canvas.width !== want.width || this.canvas.height !== want.height) this._resize();
    const { width, height } = this.canvas;
    const r = cropRect(this.crop, vw, vh);
    this.ctx.drawImage(this.video, r.x, r.y, r.w, r.h, 0, 0, width, height);
    const img = this.ctx.getImageData(0, 0, width, height);
    return { data: img.data, width, height };
  }

  /** Belichtung/Fokus festhalten, wo der Browser es erlaubt (Android-Chrome; iOS ignoriert es). */
  async lockExposure() {
    try {
      const caps = this.track?.getCapabilities?.() || {};
      const adv = {};
      if (caps.exposureMode?.includes('manual')) adv.exposureMode = 'manual';
      if (caps.whiteBalanceMode?.includes('manual')) adv.whiteBalanceMode = 'manual';
      if (caps.focusMode?.includes('manual')) adv.focusMode = 'manual';
      if (Object.keys(adv).length) await this.track.applyConstraints({ advanced: [adv] });
      return Object.keys(adv);
    } catch { return []; }
  }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
  }
}

/** Einfache Bildqualitätswerte für die Einrichtung. */
export function imageQuality(frame, prev) {
  const { data, width, height } = frame;
  const x0 = Math.floor(width * 0.2), x1 = Math.floor(width * 0.8);
  const y0 = Math.floor(height * 0.15), y1 = Math.floor(height * 0.85);
  let sum = 0, n = 0, over = 0, under = 0, lap = 0, lap2 = 0, motion = 0;
  const L = (i) => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
    const i = 4 * (y * width + x);
    const l = L(i);
    sum += l; n++;
    if (l > 248) over++;
    if (l < 12) under++;
    const lp = 4 * l - L(i - 4) - L(i + 4) - L(i - 4 * width) - L(i + 4 * width);
    lap += lp; lap2 += lp * lp;
    if (prev && Math.abs(l - (0.299 * prev[i] + 0.587 * prev[i + 1] + 0.114 * prev[i + 2])) > 20) motion++;
  }
  const mean = sum / n;
  const lapVar = lap2 / n - (lap / n) ** 2;
  return { brightness: mean, overexposed: over / n, underexposed: under / n, sharpness: lapVar, motion: prev ? motion / n : 0 };
}
