import test from 'node:test';
import assert from 'node:assert/strict';
import { computeHomography, applyH, invert3, estimatePose, reprojectionError } from '../src/core/homography.js';
import { makeCamera } from '../tools/synth.js';

test('Homographie aus 4 Punkten reproduziert Punkte exakt', () => {
  const src = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const dst = [[10, 20], [210, 40], [190, 230], [5, 200]];
  const H = computeHomography(src, dst);
  for (let i = 0; i < 4; i++) {
    const [u, v] = applyH(H, ...src[i]);
    assert.ok(Math.hypot(u - dst[i][0], v - dst[i][1]) < 1e-6);
  }
  const Hi = invert3(H);
  const [x, y] = applyH(Hi, ...applyH(H, 37, 61));
  assert.ok(Math.abs(x - 37) < 1e-6 && Math.abs(y - 61) < 1e-6);
});

test('Schräge Kamera: Homographie + Posenschätzung (Brennweite, Blickwinkel)', () => {
  for (const yaw of [0, 25, 45, 60]) {
    const cam = makeCamera({ width: 1280, height: 720, f: 1000, distance: 1100, yawDeg: yaw, pitchDeg: -15 });
    const src = [[170, 0], [0, 170], [-170, 0], [0, -170], [0, 0], [120, 120]];
    const dst = src.map(([x, y]) => cam.project(x, y, 0));
    const H = computeHomography(src, dst);
    assert.ok(reprojectionError(H, src, dst) < 1e-6);
    const pose = estimatePose(H, 1280, 720);
    if (yaw >= 25) assert.ok(Math.abs(pose.f - 1000) < 30, `f=${pose.f} bei yaw ${yaw}`);
    // Projektion eines Punktes vor dem Board (Dartflight) stimmt mit Kamera überein
    const p = pose.project(50, 30, 100);
    const q = cam.project(50, 30, 100);
    if (yaw >= 25) assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 6, `Abweichung ${p} vs ${q}`);
    assert.ok(Math.abs(pose.viewAngleDeg - cam.viewAngleDeg) < 4, `Winkel ${pose.viewAngleDeg} vs ${cam.viewAngleDeg}`);
  }
});
