// Erkennungstests mit SYNTHETISCHEN Kamerabildern (gerendertes Board + 3D-Darts,
// Schatten, Rauschen, Hand-Verdeckung). Prüft die Logik der Erkennung, nicht die
// Bildqualität einer echten Handykamera.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DartDetector } from '../src/vision/detector.js';
import { computeHomography } from '../src/core/homography.js';
import { fieldLabel, fieldAt } from '../src/core/board.js';
import { renderFrame, rng } from '../tools/synth.js';
import { frames, setupCamera, polar } from '../tools/scenario.js';

function runScenario(steps, camOpts = {}, { calibNoisePx = 0, seed = 3, shadow } = {}) {
  const { cam, base, model, pixels } = setupCamera(camOpts);
  const r = rng(seed);
  const noisy = pixels.map(([u, v]) => [u + (r() - 0.5) * 2 * calibNoisePx, v + (r() - 0.5) * 2 * calibNoisePx]);
  const H = computeHomography(model, noisy);
  const det = new DartDetector();
  det.setCalibration(H, cam.width, cam.height);
  const events = [];
  det.on((e) => { if (e.type !== 'state') events.push(e); });
  det.setEmptyReference(renderFrame(cam, base, { seed: 1 }));
  for (const { frame } of frames(cam, base, steps, shadow !== undefined ? { shadow } : {})) det.process(frame);
  return { events, det, cam };
}

const darts = (events) => events.filter((e) => e.type === 'dart');
const err = (e, x, y) => Math.hypot(e.board[0] - x, e.board[1] - y);

test('Drei Darts nacheinander: jeder genau einmal, richtiges Feld', () => {
  const targets = [polar(103, 90), polar(60, 18), polar(166, -54)]; // T20, S13, D2
  const { events } = runScenario(targets.map(([x, y], i) => ({ add: { x, y, color: i, tiltY: 0.25, tiltX: 0.05 * i } })));
  const d = darts(events);
  assert.equal(d.length, 3, JSON.stringify(events.map((e) => e.type)));
  d.forEach((e, i) => {
    const [x, y] = targets[i];
    assert.ok(err(e, x, y) < 3, `Dart ${i}: Fehler ${err(e, x, y).toFixed(1)} mm, reasons=${e.reasons}`);
    assert.equal(fieldLabel(e.field), fieldLabel(fieldAt(x, y)));
    assert.equal(e.uncertain, false, `Dart ${i} unsicher: ${e.reasons}`);
  });
});

test('Eng gruppierte Darts im Triple 20 (3. Dart fast ganz verdeckt)', () => {
  const targets = [polar(103, 90), polar(103, 87.5), polar(102, 92.5)];
  const { events } = runScenario(targets.map(([x, y], i) => ({ add: { x, y, color: i, tiltY: 0.2 + 0.05 * i, tiltX: -0.05 + 0.05 * i } })));
  const d = darts(events);
  assert.equal(d.length, 3);
  const labels = d.map((e) => (e.uncertain ? '?' : fieldLabel(e.field)));
  // Jeder erkannte Treffer ist entweder korrekt oder als unsicher markiert – nie falsch geraten
  d.forEach((e, i) => {
    // Verdeckte Darts dürfen nicht geraten werden: entweder korrekt oder als unsicher markiert
    if (!e.uncertain) assert.equal(fieldLabel(e.field), 'T20', `Dart ${i}`);
  });
  assert.ok(labels.filter((l) => l === 'T20').length >= 2, 'mindestens zwei sicher erkannt: ' + labels);
});

test('Treffer nahe Ring- und Segmentgrenzen: entweder korrekt oder unsicher mit richtigem Kandidaten', () => {
  const targets = [polar(100.0, 90), polar(106.2, 90), polar(130, 99.6), polar(169.3, 0), polar(161.0, 45), polar(16.8, 30)];
  const { events } = runScenario(targets.map(([x, y], i) => ({ add: { x, y, color: i, tiltY: 0.2 } })).flatMap((s, i) => (i % 3 === 2 ? [s, { remove: true }] : [s])));
  const d = darts(events);
  assert.equal(d.length, targets.length);
  let wrong = 0, unsure = 0;
  d.forEach((e, i) => {
    const truth = fieldLabel(fieldAt(...targets[i]));
    if (e.uncertain) {
      unsure++;
      // reiner Grenzfall (Spitze sichtbar): richtiges Feld muss unter den Vorschlägen sein
      if (!e.reasons.some((r) => r.includes('verdeckt'))) assert.ok(e.candidates.some((c) => fieldLabel(c.field) === truth), `Dart ${i}: ${truth} nicht in Kandidaten ${e.candidates.map((c) => fieldLabel(c.field))}`);
    } else if (fieldLabel(e.field) !== truth) wrong++;
  });
  assert.equal(wrong, 0, 'kein sicher gemeldeter Treffer darf falsch sein');
  assert.ok(unsure >= 2, 'Grenztreffer sollten als unsicher gemeldet werden');
});

test('Kurzzeitige Verdeckung durch Hand zählt keinen Dart', () => {
  const [x, y] = polar(130, 90);
  const { events } = runScenario([{ occlude: 6 }, { add: { x, y } }, { occlude: 5 }, { idle: 5 }]);
  assert.equal(darts(events).length, 1);
});

test('Entfernen der Darts wird erkannt, danach wird wieder gezählt', () => {
  const steps = [
    { add: { x: polar(103, 90)[0], y: polar(103, 90)[1] } },
    { add: { x: polar(60, 0)[0], y: polar(60, 0)[1], color: 1 } },
    { expectRemoval: true },
    { remove: true },
    { add: { x: polar(166, 180)[0], y: polar(166, 180)[1], color: 2 } },
  ];
  const { cam, base, model, pixels } = setupCamera();
  const det = new DartDetector();
  det.setCalibration(computeHomography(model, pixels), cam.width, cam.height);
  const ev = [];
  det.on((e) => ev.push(e));
  det.setEmptyReference(renderFrame(cam, base, { seed: 1 }));
  for (const st of steps) {
    if (st.expectRemoval) { det.expectRemoval(); continue; }
    for (const { frame } of frames(cam, base, [st])) det.process(frame);
  }
  const types = ev.filter((e) => e.type !== 'state').map((e) => (e.type === 'dart' ? fieldLabel(e.field) : e.type));
  assert.deepEqual(types, ['T20', 'S6', 'removed', 'D11']);
});

test('Darts werden während "Darts entfernen" nicht gezählt', () => {
  const { cam, base, model, pixels } = setupCamera();
  const det = new DartDetector();
  det.setCalibration(computeHomography(model, pixels), cam.width, cam.height);
  const ev = [];
  det.on((e) => e.type === 'dart' && ev.push(e));
  det.setEmptyReference(renderFrame(cam, base, { seed: 1 }));
  for (const { frame } of frames(cam, base, [{ add: { x: 0, y: 130 } }])) det.process(frame);
  det.expectRemoval();
  for (const { frame } of frames(cam, base, [{ add: { x: 0, y: -130 } }])) det.process(frame);
  assert.equal(ev.length, 1);
});

test('Helligkeitsänderung (Auto-Belichtung) erzeugt keinen Treffer', () => {
  const { events } = runScenario([{ idle: 5 }, { gain: 1.12, idle: 8 }, { gain: 0.9, idle: 8 }]);
  assert.equal(darts(events).length, 0);
});

test('Kalibrierung mit ungenauen Punkten (±1,5 px) bleibt brauchbar', () => {
  const targets = [polar(120, 90), polar(40, 200), polar(150, 300)];
  const { events } = runScenario(targets.map(([x, y]) => ({ add: { x, y } })), {}, { calibNoisePx: 1.5 });
  const d = darts(events);
  assert.equal(d.length, 3);
  d.forEach((e, i) => assert.ok(err(e, ...targets[i]) < 5, `Fehler ${err(e, ...targets[i]).toFixed(1)}`));
});

test('Verschiedene Kamerawinkel (seitlich, von unten, steil)', () => {
  for (const camOpts of [{ yawDeg: -40, pitchDeg: -5 }, { yawDeg: 10, pitchDeg: -45 }, { yawDeg: 55, pitchDeg: 10 }]) {
    const targets = [polar(103, 72), polar(140, 234)];
    const { events } = runScenario(targets.map(([x, y], i) => ({ add: { x, y, color: i } })), camOpts);
    const d = darts(events);
    assert.equal(d.length, 2, JSON.stringify(camOpts));
    d.forEach((e, i) => {
      const truth = fieldLabel(fieldAt(...targets[i]));
      assert.ok(e.uncertain || fieldLabel(e.field) === truth, `${JSON.stringify(camOpts)} Dart ${i}: ${fieldLabel(e.field)} statt ${truth}`);
      assert.ok(err(e, ...targets[i]) < 4, `${JSON.stringify(camOpts)} Dart ${i}: Fehler ${err(e, ...targets[i]).toFixed(1)} mm`);
    });
  }
});

test('Kamera bewegt sich -> Neukalibrierung wird angefordert', () => {
  const { cam, base, model, pixels } = setupCamera();
  const det = new DartDetector();
  det.setCalibration(computeHomography(model, pixels), cam.width, cam.height);
  const ev = [];
  det.on((e) => ev.push(e.type));
  det.setEmptyReference(renderFrame(cam, base, { seed: 1 }));
  for (const { frame } of frames(cam, base, [{ idle: 32 }])) det.process(frame);
  assert.ok(!ev.includes('cameraMoved'), 'ohne Bewegung kein Alarm');
  const moved = setupCamera({ lookAt: [6, 4, 0] }); // Handy leicht verkippt
  for (const { frame } of frames(moved.cam, moved.base, [{ idle: 64 }])) det.process(frame);
  assert.ok(ev.includes('cameraMoved'), 'Bewegung muss erkannt werden: ' + ev.join(','));
});
