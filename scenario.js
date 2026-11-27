// Szenarien für synthetische Kamerasequenzen (Tests und E2E-Video).
import { makeCamera, renderBoard, renderFrame } from './synth.js';
import { calibrationModelPoints } from '../src/core/board.js';

const polar = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
export { polar };

/**
 * Baut eine Frame-Folge. steps: Liste von
 *  { add: {x,y,...dart} } -> Hand/Bewegung 3 Frames, danach Dart steckt (hold Frames)
 *  { occlude: n }          -> Hand vor dem Board für n Frames
 *  { remove: true }        -> Hand, dann alle Darts weg
 *  { idle: n }
 *  { gain: g }             -> Helligkeit ab jetzt
 */
export function* frames(cam, base, steps, { hold = 7, noise = 2.5, shadow } = {}) {
  let darts = [];
  let gain = 1;
  let seed = 100;
  const sc = (extra = {}) => ({ darts, noise, gain, seed: seed++, ...(shadow !== undefined ? { shadow } : {}), ...extra });
  const handOver = (k) => ({ u: cam.width * (0.35 + 0.1 * k), v: cam.height * (0.55 + 0.05 * k), rx: cam.width * 0.12, ry: cam.height * 0.25 });
  for (const st of steps) {
    if (st.gain) gain = st.gain;
    if (st.idle) for (let i = 0; i < st.idle; i++) yield { frame: renderFrame(cam, base, sc()), step: st };
    if (st.throwMotion !== false && st.add) {
      // Wurf: kurze Bewegung (Dart im Flug als Unschärfe/Hand nicht nötig) -> ein Bewegungsframe
      yield { frame: renderFrame(cam, base, sc({ hand: { u: cam.width * 0.9, v: cam.height * 0.2, rx: 30, ry: 30 } })), step: st };
    }
    if (st.add) {
      darts = [...darts, st.add];
      for (let i = 0; i < (st.hold ?? hold); i++) yield { frame: renderFrame(cam, base, sc()), step: st, dartsNow: darts.length };
    }
    if (st.occlude) {
      for (let i = 0; i < st.occlude; i++) yield { frame: renderFrame(cam, base, sc({ hand: handOver(i % 3) })), step: st };
      for (let i = 0; i < hold; i++) yield { frame: renderFrame(cam, base, sc()), step: st };
    }
    if (st.remove) {
      for (let i = 0; i < 4; i++) yield { frame: renderFrame(cam, base, sc({ hand: handOver(i % 3) })), step: st };
      darts = [];
      for (let i = 0; i < hold + 2; i++) yield { frame: renderFrame(cam, base, sc()), step: st };
    }
  }
}

export function setupCamera(opts = {}) {
  const cam = makeCamera({ width: 960, height: 540, distance: 650, yawDeg: 35, pitchDeg: -12, ...opts });
  const base = renderBoard(cam);
  const model = calibrationModelPoints(0);
  const pixels = model.map(([x, y]) => cam.project(x, y, 0));
  return { cam, base, model, pixels };
}
