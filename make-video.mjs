// Erzeugt ein synthetisches Kameravideo (Y4M) für den End-to-End-Test im Browser.
// Chromium kann es als "Kamera" abspielen (--use-file-for-fake-video-capture).
import fs from 'node:fs';
import { setupCamera, frames, polar } from './scenario.js';

export const E2E_FPS = 15;
export function e2eSteps() {
  const d = (r, a, extra = {}) => { const [x, y] = polar(r, a); return { add: { x, y, tiltY: 0.22, ...extra }, hold: 22 }; };
  return [
    { idle: 150 }, // 10 s leeres Board: Kalibrierung
    d(103, 90, { color: 0 }), // Spieler 1: T20
    d(130, 90 - 18 * 11 + 360, { color: 1 }), // S19
    d(166, 90 - 18 * 13 + 360, { color: 2 }), // D16
    { idle: 45 },
    { remove: true },
    { idle: 45 },
    d(99.4, 90, { color: 3 }), // Spieler 2: Grenze T20/S20 -> unsicher
    { occlude: 10 }, // Hand vor dem Board
    d(60, 90 - 18 * 8, { color: 0 }), // S2
    d(140, 90 - 18 * 15 + 360, { color: 1 }), // S11
    { idle: 300 },
  ];
}

if (process.argv[1] && process.argv[1].endsWith('make-video.mjs')) {
  const out = process.argv[2] || 'e2e-video.y4m';
  const { cam, base, pixels } = setupCamera({ width: 960, height: 540 });
  const fd = fs.openSync(out, 'w');
  fs.writeSync(fd, `YUV4MPEG2 W${cam.width} H${cam.height} F${E2E_FPS}:1 Ip A1:1 C420jpeg\n`);
  const W = cam.width, H = cam.height;
  let n = 0;
  for (const { frame } of frames(cam, base, e2eSteps())) {
    const Y = Buffer.alloc(W * H), U = Buffer.alloc((W / 2) * (H / 2)), V = Buffer.alloc((W / 2) * (H / 2));
    const d = frame.data;
    for (let i = 0; i < W * H; i++) Y[i] = Math.max(0, Math.min(255, 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2]));
    for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) {
      let r = 0, g = 0, b = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const i = 4 * ((2 * y + dy) * W + 2 * x + dx); r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      r /= 4; g /= 4; b /= 4;
      U[y * (W / 2) + x] = Math.max(0, Math.min(255, 128 - 0.168736 * r - 0.331264 * g + 0.5 * b));
      V[y * (W / 2) + x] = Math.max(0, Math.min(255, 128 + 0.5 * r - 0.418688 * g - 0.081312 * b));
    }
    fs.writeSync(fd, 'FRAME\n'); fs.writeSync(fd, Y); fs.writeSync(fd, U); fs.writeSync(fd, V);
    n++;
  }
  fs.closeSync(fd);
  fs.writeFileSync(out + '.json', JSON.stringify({ width: W, height: H, frames: n, calib: pixels.map(([u, v]) => [u / W, v / H]) }));
  console.log(`${n} Frames -> ${out}`);
}
