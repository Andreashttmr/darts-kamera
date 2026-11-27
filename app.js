// Steuerung der App: verbindet Kamera/Erkennung (src/vision) mit Spielregeln (src/core).
// Beide Teile sind getrennt: Die Erkennung meldet nur Treffervorschläge, die Spiellogik
// zählt ausschließlich bestätigte Würfe.

import { GameSession } from './rules.js';
import { suggestion } from './checkout.js';
import { outcomeSpeech, fieldSpeech } from './announce.js';
import { fieldLabel, parseField, MISS, calibrationModelPoints, CALIBRATION_TARGETS, SEGMENTS } from './board.js';
import { computeHomography, applyH, reprojectionError, estimatePose, mul3 } from './homography.js';
import { DartDetector } from './detector.js';
import { Camera, imageQuality } from './camera.js';
import { displayRect, autoCrop } from './crop.js';
import { drawBoardOverlay, drawMarker } from './overlay.js';
import { Speaker } from './speech.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const store = {
  get(k, d) { try { const v = localStorage.getItem('darts.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('darts.' + k, JSON.stringify(v)); } catch { /* privat/voll */ } },
};

const REASONS = {
  feldgrenze: 'Treffer liegt sehr nah an einer Feldgrenze.',
  spitze_verdeckt: 'Die Spitze ist von einem anderen Dart verdeckt.',
  teilweise_verdeckt: 'Der Dart ist nur teilweise sichtbar.',
  spitze_geschaetzt: 'Die Spitze war nicht sichtbar, Eintrittspunkt geschätzt.',
  richtung_unklar: 'Ausrichtung des Darts unklar.',
  zu_kurz: 'Erkannte Form ist zu kurz für einen Dart.',
  zu_lang: 'Erkannte Form ist zu lang (evtl. Schatten oder zwei Darts).',
  mehrere_regionen: 'Mehrere Veränderungen gleichzeitig erkannt.',
};

const settings = Object.assign({
  players: ['Spieler 1', 'Spieler 2'],
  startScore: 501,
  outMode: 'double',
  legsToWin: 0,
  sound: true,
  procWidth: 1280,
  zoom: 'auto', // '1' | '1.5' | '2' | '3' | 'auto'
  cameraId: null,
}, store.get('settings', {}));

const app = {
  screen: 'home',
  game: null,
  camera: null,
  detector: new DartDetector(),
  speaker: new Speaker(),
  calib: store.get('calib', null), // { points:[[nx,ny]...5], rotation }
  calibActive: false, // in dieser Sitzung bestätigt und Referenz aufgenommen
  useCamera: false,
  queue: [], // erkannte Treffer, die noch bestätigt/verbucht werden
  markers: new Map(), // throwId -> {nx, ny, label}
  removalDoneAt: 0,
  status: { state: 'aus' },
  lastProc: 0,
  fps: 0,
  prevFrame: null,
};
window.__darts = app; // für Tests / Fehlersuche

// ---------------------------------------------------------------- Navigation
function show(name) {
  app.screen = name;
  for (const s of $$('.screen')) s.classList.toggle('active', s.id === 'screen-' + name);
  const slot = document.querySelector(`[data-slot="${name}"]`);
  const stage = $('#stage');
  if (slot) { slot.appendChild(stage); stage.hidden = false; } else { document.body.appendChild(stage); stage.hidden = true; }
  const v = $('#video');
  if (v.srcObject && v.paused) v.play().catch(() => {});
  document.body.classList.remove('cam-big');
  $('#handles').hidden = name !== 'calib';
  $('#loupe').hidden = true;
  if (name === 'calib') enterCalib();
  if (name === 'game') renderGame();
  if (name === 'home') renderHome();
  requestAnimationFrame(resizeOverlay);
}
$$('[data-nav]').forEach((b) => b.addEventListener('click', () => show(b.dataset.nav)));

function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------------------------------------------------------------- Start
function renderHome() {
  const ol = $('#player-list');
  ol.innerHTML = '';
  settings.players.forEach((name, i) => {
    const li = document.createElement('li');
    const inp = document.createElement('input');
    inp.value = name;
    inp.maxLength = 20;
    inp.setAttribute('aria-label', `Name Spieler ${i + 1}`);
    inp.addEventListener('input', () => { settings.players[i] = inp.value; saveSettings(); });
    li.appendChild(inp);
    if (settings.players.length > 1) {
      const del = document.createElement('button');
      del.className = 'btn icon ghost';
      del.type = 'button';
      del.textContent = '×';
      del.setAttribute('aria-label', 'Spieler entfernen');
      del.onclick = () => { settings.players.splice(i, 1); saveSettings(); renderHome(); };
      li.appendChild(del);
    }
    ol.appendChild(li);
  });
  segSet('#seg-score', String(settings.startScore));
  segSet('#seg-out', settings.outMode);
  $('#sel-legs').value = String(settings.legsToWin);
  $('#chk-sound').checked = settings.sound;
  $('#calib-info').textContent = app.calib ? (app.calibActive ? 'Kamera bereit' : 'Kalibrierung gespeichert') : 'Kamera nicht eingerichtet';
  $('#btn-resume').hidden = !store.get('game', null);
}
function segSet(sel, v) { for (const b of $$(sel + ' button')) b.classList.toggle('on', b.dataset.v === v); }
function saveSettings() { store.set('settings', settings); }

$('#btn-add-player').onclick = () => { settings.players.push(`Spieler ${settings.players.length + 1}`); saveSettings(); renderHome(); };
$('#seg-score').onclick = (e) => { const v = e.target.dataset?.v; if (v) { settings.startScore = Number(v); saveSettings(); segSet('#seg-score', v); } };
$('#seg-out').onclick = (e) => { const v = e.target.dataset?.v; if (v) { settings.outMode = v; saveSettings(); segSet('#seg-out', v); } };
$('#sel-legs').onchange = (e) => { settings.legsToWin = Number(e.target.value); saveSettings(); };
$('#chk-sound').onchange = (e) => { settings.sound = e.target.checked; app.speaker.enabled = settings.sound; saveSettings(); };
app.speaker.enabled = settings.sound;

function newGame() {
  const players = settings.players.map((n, i) => n.trim() || `Spieler ${i + 1}`);
  app.game = new GameSession({ startScore: settings.startScore, outMode: settings.outMode, players, legsToWin: settings.legsToWin });
  app.markers.clear();
  app.queue = [];
  app.removalDoneAt = 0;
  saveGame();
}

$('#btn-start').onclick = async () => {
  app.speaker.unlock();
  newGame();
  app.useCamera = true;
  if (!app.calibActive) {
    // Kalibrierung prüfen/setzen; danach geht es automatisch ins Spiel
    app.afterCalib = 'game';
    await ensureCamera();
    show(app.calib ? 'calib' : 'setup');
    return;
  }
  show('game');
  announceTurnStart();
};
$('#btn-manual').onclick = () => { app.speaker.unlock(); newGame(); app.useCamera = false; show('game'); announceTurnStart(); };
$('#btn-setup').onclick = async () => { app.speaker.unlock(); app.afterCalib = 'home'; await ensureCamera(); show('setup'); };
$('#btn-resume').onclick = async () => {
  app.speaker.unlock();
  const g = store.get('game', null);
  if (!g) return;
  app.game = GameSession.fromJSON(g.session);
  app.removalDoneAt = g.removalDoneAt ?? app.game.throws.length;
  app.useCamera = app.calibActive;
  show('game');
};

function saveGame() {
  if (app.game) store.set('game', { session: app.game.toJSON(), removalDoneAt: app.removalDoneAt });
}

// ---------------------------------------------------------------- Kamera
async function ensureCamera() {
  if (app.camera?.ready) return true;
  app.camera = app.camera || new Camera($('#video'));
  app.camera.setMaxWidth(settings.procWidth);
  try {
    await app.camera.start(settings.cameraId);
  } catch (e) {
    try { await app.camera.start(null); } catch (e2) {
      stageMsg('Kein Kamerazugriff: ' + (e2.message || e2) + '\nBitte in den Einstellungen erlauben und die App über HTTPS öffnen.');
      return false;
    }
  }
  stageMsg(null);
  applyZoom();
  await fillCameraSelect();
  requestAnimationFrame(resizeOverlay);
  startLoop();
  return true;
}

async function fillCameraSelect() {
  const sel = $('#sel-camera');
  const cams = await Camera.listCameras();
  sel.innerHTML = '';
  cams.forEach((c, i) => {
    const o = document.createElement('option');
    o.value = c.deviceId;
    o.textContent = c.label || `Kamera ${i + 1}`;
    if (c.deviceId === app.camera.deviceId) o.selected = true;
    sel.appendChild(o);
  });
}
$('#sel-camera').onchange = async (e) => {
  settings.cameraId = e.target.value;
  saveSettings();
  app.calibActive = false;
  await app.camera.start(settings.cameraId);
  requestAnimationFrame(resizeOverlay);
};
$('#sel-proc').value = String(settings.procWidth);
$('#sel-proc').onchange = (e) => {
  settings.procWidth = Number(e.target.value);
  saveSettings();
  app.camera?.setMaxWidth(settings.procWidth);
  app.calibActive = false;
  toast('Bitte neu kalibrieren bzw. Kalibrierung übernehmen.');
};

function stageMsg(text) {
  const m = $('#stage-msg');
  m.hidden = !text;
  m.textContent = text || '';
}

// Bildschirm anlassen
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* nicht unterstützt */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
document.addEventListener('click', keepAwake, { once: true });

// ---------------------------------------------------------------- Darstellung Video <-> Koordinaten
// Rechteck des GESAMTEN Videobilds in der Bühne; bei Zoom ist es größer als die Bühne
// und so verschoben, dass der Ausschnitt die Bühne füllt.
function videoRect() {
  const st = $('#stage');
  const v = $('#video');
  const W = st.clientWidth, H = st.clientHeight;
  const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
  return displayRect(app.camera?.crop || { z: 1 }, vw, vh, W, H);
}

function layoutVideo() {
  const r = videoRect();
  const v = $('#video');
  v.style.left = r.x + 'px';
  v.style.top = r.y + 'px';
  v.style.width = r.w + 'px';
  v.style.height = r.h + 'px';
}

// ---------------------------------------------------------------- Zoom
function boardBoxNorm() {
  const pts = app.calib?.points;
  if (!pts || pts.some((p) => !p) || !app.camera?.ready) return null;
  const { vw, vh } = app.camera.videoSize;
  try {
    const H = homographyFor(pts, { w: vw, h: vh });
    const pose = estimatePose(H, vw, vh);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < 48; k++) {
      const a = (k / 48) * 2 * Math.PI;
      const pz = [applyH(H, 228 * Math.cos(a), 228 * Math.sin(a)), pose.project(228 * Math.cos(a), 228 * Math.sin(a), 120)];
      for (const [u, v] of pz) { x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
    }
    return { x0: Math.max(0, x0 / vw), y0: Math.max(0, y0 / vh), x1: Math.min(1, x1 / vw), y1: Math.min(1, y1 / vh) };
  } catch { return null; }
}

function computeCrop(zoom = settings.zoom) {
  const pts = app.calib?.points;
  if (zoom === 'auto') {
    const box = boardBoxNorm();
    return box ? autoCrop(box) : { cx: 0.5, cy: 0.5, z: 1 };
  }
  const bull = pts?.[4];
  return { cx: bull ? bull[0] : 0.5, cy: bull ? bull[1] : 0.5, z: Number(zoom) || 1 };
}

function applyZoom() {
  if (app.camera) app.camera.setCrop(computeCrop());
  for (const seg of $$('.seg-zoom')) for (const b of seg.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === settings.zoom);
  const z = app.camera?.crop?.z || 1;
  for (const el of $$('.zoom-info')) el.textContent = `Aktuell ${z.toFixed(1).replace('.', ',')}×` + (settings.zoom === 'auto' && !boardBoxNorm() ? ' (Auto greift nach der Kalibrierung)' : '');
  requestAnimationFrame(resizeOverlay);
  if (app.screen === 'calib') updateCalibUI();
}

for (const seg of $$('.seg-zoom')) seg.addEventListener('click', (e) => {
  const v = e.target.dataset?.v;
  if (!v) return;
  settings.zoom = v;
  saveSettings();
  app.calibActive = false; // Ausschnitt geändert: Kalibrierung muss neu übernommen werden
  applyZoom();
});
const normToDisp = ([nx, ny], r = videoRect()) => [r.x + nx * r.w, r.y + ny * r.h];
const dispToNorm = ([x, y], r = videoRect()) => [(x - r.x) / r.w, (y - r.y) / r.h];

function resizeOverlay() {
  const c = $('#overlay');
  const st = $('#stage');
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.max(1, st.clientWidth * dpr);
  c.height = Math.max(1, st.clientHeight * dpr);
  layoutVideo();
  layoutHandles();
}
window.addEventListener('resize', () => requestAnimationFrame(resizeOverlay));

function homographyFor(points, size) {
  const model = calibrationModelPoints(app.calib?.rotation || 0);
  const pts = points.map(([nx, ny]) => [nx * size.w, ny * size.h]);
  return computeHomography(model, pts);
}

function drawOverlay() {
  const c = $('#overlay');
  const ctx = c.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  if (!app.calib?.points || app.calib.points.length < 5 || app.calib.points.some((p) => !p)) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = videoRect();
  let H;
  try {
    H = mul3([1, 0, r.x, 0, 1, r.y, 0, 0, 1], homographyFor(app.calib.points, { w: r.w, h: r.h }));
  } catch { return; }
  const small = app.screen === 'game' && !document.body.classList.contains('cam-big');
  drawBoardOverlay(ctx, H, { lineWidth: small ? 1 : 1.5, alpha: app.screen === 'game' ? 0.55 : 0.9 });
  if (app.screen === 'game') {
    for (const m of app.markers.values()) {
      const [x, y] = normToDisp([m.nx, m.ny], r);
      drawMarker(ctx, x, y, { color: m.unsure ? '#ffd400' : '#ff2d55', r: small ? 5 : 8, label: small ? '' : m.label });
    }
  }
}

// ---------------------------------------------------------------- Verarbeitungsschleife
function startLoop() {
  if (app.loopRunning) return;
  app.loopRunning = true;
  const tick = (now) => {
    requestAnimationFrame(tick);
    drawOverlay();
    if (app.screen === 'calib' && app.drag) drawLoupe();
    if (!app.camera?.ready) return;
    if (now - app.lastProc < 66) return; // ~15 Bilder/s
    const t0 = performance.now();
    app.fps = 0.9 * app.fps + 0.1 * (1000 / Math.max(1, now - app.lastProc));
    app.lastProc = now;
    if (app.screen === 'setup') return setupTick();
    if (app.screen !== 'game' || !app.useCamera || !app.calibActive) return;
    const frame = app.camera.grab();
    if (!frame) return;
    const res = app.detector.process(frame);
    app.procMs = 0.9 * (app.procMs || 0) + 0.1 * (performance.now() - t0);
    updateCamStatus(res);
  };
  requestAnimationFrame(tick);
}

function setupTick() {
  const f = app.camera.grab();
  if (!f) return;
  const q = imageQuality(f, app.prevFrame);
  app.prevFrame = f.data.slice();
  const m = (label, value, cls) => `<div class="metric ${cls}">${label}<b>${value}</b></div>`;
  const bright = q.brightness < 60 ? ['zu dunkel', 'bad'] : q.brightness > 200 ? ['sehr hell', 'warn'] : ['gut', 'ok'];
  const over = q.overexposed > 0.03 ? ['überbelichtet', 'bad'] : ['gut', 'ok'];
  const sharp = q.sharpness > 60 ? ['scharf', 'ok'] : q.sharpness > 20 ? ['mittel', 'warn'] : ['unscharf', 'bad'];
  const still = q.motion < 0.005 ? ['ruhig', 'ok'] : q.motion < 0.03 ? ['leichte Bewegung', 'warn'] : ['Bewegung', 'bad'];
  $('#setup-metrics').innerHTML =
    m('Helligkeit', bright[0], bright[1]) + m('Lichter', over[0], over[1]) + m('Schärfe', sharp[0], sharp[1]) + m('Stabilität', still[0], still[1]) +
    m('Auflösung', `${$('#video').videoWidth}×${$('#video').videoHeight}`, 'ok') + m('Auswertung', `${app.camera.procSize.width} px · ${Math.round(app.fps)} fps`, 'ok');
}

function updateCamStatus(res) {
  const chip = $('#cam-status');
  let text = 'Kamera bereit', cls = 'ok';
  if (!app.useCamera) { text = 'Manuelle Eingabe'; cls = ''; }
  else if (app.detector.state === 'cameraMoved') { text = 'Kamera bewegt!'; cls = 'bad'; }
  else if (app.detector.state === 'waitRemoval') { text = 'Darts ziehen'; cls = 'warn'; }
  else if (res?.occluded) { text = 'Verdeckt'; cls = 'warn'; }
  else if (res?.status === 'bewegung' || res?.status === 'warte') { text = 'Bewegung…'; cls = 'warn'; }
  if (chip.textContent !== text) chip.textContent = text;
  chip.className = 'chip ' + cls;
  $('#debug-info').textContent = `Auswertung ${app.camera?.procSize.width}px, ${Math.round(app.fps)} fps, ${Math.round(app.procMs || 0)} ms/Bild`;
}

// ---------------------------------------------------------------- Kalibrierung
const STEP_LABELS = [...CALIBRATION_TARGETS.map((t) => t.label), 'Bullseye (Mitte)'];

function enterCalib() {
  if (!app.calib) app.calib = { points: [null, null, null, null, null], rotation: 0 };
  if (!app.calib.points) app.calib.points = [null, null, null, null, null];
  drawDiagram();
  if (!app.camera?.ready) ensureCamera(); else applyZoom();
  updateCalibUI();
}

function nextMissing() { return app.calib.points.findIndex((p) => !p); }

function updateCalibUI() {
  const k = nextMissing();
  const ins = $('#calib-instruction');
  if (k >= 0) ins.textContent = `Tippe auf Punkt ${k + 1} von 5: ${STEP_LABELS[k]}${k < 4 ? ', am äußeren Rand des Doppelrings' : ''}.`;
  else ins.textContent = 'Linien prüfen und Punkte bei Bedarf verschieben.';
  $('#btn-calib-save').disabled = k >= 0;
  layoutHandles();
  drawDiagram();
  const q = $('#calib-quality');
  if (k >= 0) { q.textContent = `${5 - (k < 0 ? 5 : app.calib.points.filter(Boolean).length)} Punkte fehlen`; q.className = 'chip'; return; }
  const ps = app.camera?.procSize || { width: 1280, height: 720 };
  try {
    const model = calibrationModelPoints(app.calib.rotation);
    const procPts = app.calib.points.map((p) => (app.camera?.ready ? app.camera.normToProc(p) : [p[0] * ps.width, p[1] * ps.height]));
    const H = computeHomography(model, procPts);
    const err = reprojectionError(H, model, procPts);
    const pose = estimatePose(H, ps.width, ps.height);
    const [a] = applyH(H, -170, 0), [b] = applyH(H, 170, 0);
    const [, c] = applyH(H, 0, -170), [, d] = applyH(H, 0, 170);
    const size = Math.round(Math.max(Math.abs(b - a), Math.abs(d - c)));
    const good = err < 2 && size > 300 && pose.viewAngleDeg < 65;
    q.textContent = `Abweichung ${err.toFixed(1)} px · Board ${size} px ausgewertet · Winkel ${Math.round(pose.viewAngleDeg)}° · Zoom ${(app.camera?.crop?.z || 1).toFixed(1).replace('.', ',')}×`;
    q.className = 'chip ' + (good ? 'ok' : err > 4 || size < 220 || pose.viewAngleDeg > 70 ? 'bad' : 'warn');
    app.calibQuality = { err, size, angle: pose.viewAngleDeg };
  } catch { q.textContent = 'Punkte ungültig'; q.className = 'chip bad'; }
}

function drawDiagram() {
  const svg = $('#calib-diagram');
  const k = nextMissing();
  let s = '<circle r="100" fill="#1d242d" stroke="#2a3340"/>';
  for (let i = 0; i < 20; i++) {
    const a = ((90 - 18 * i - 9) * Math.PI) / 180;
    s += `<line x1="0" y1="0" x2="${100 * Math.cos(a)}" y2="${-100 * Math.sin(a)}" stroke="#3a4555" stroke-width="1"/>`;
    const b = ((90 - 18 * i) * Math.PI) / 180;
    s += `<text x="${86 * Math.cos(b)}" y="${-86 * Math.sin(b) + 4}" font-size="11" text-anchor="middle" fill="${SEGMENTS[i] === 20 ? '#ffd400' : '#9aa6b2'}">${SEGMENTS[i]}</text>`;
  }
  s += '<circle r="74" fill="none" stroke="#00e5ff" stroke-width="2"/>';
  const pts = [...CALIBRATION_TARGETS.map((t) => [74 * Math.cos((t.angle * Math.PI) / 180), -74 * Math.sin((t.angle * Math.PI) / 180)]), [0, 0]];
  pts.forEach(([x, y], i) => {
    const done = app.calib?.points?.[i];
    s += `<circle cx="${x}" cy="${y}" r="${i === k ? 9 : 6}" fill="${i === k ? '#ffd400' : done ? '#2ee59d' : '#555'}"/><text x="${x}" y="${y + 4}" font-size="10" text-anchor="middle" fill="#000" font-weight="800">${i + 1}</text>`;
  });
  svg.innerHTML = s;
}

function layoutHandles() {
  const box = $('#handles');
  if (app.screen !== 'calib' || !app.calib?.points) { box.innerHTML = ''; return; }
  const r = videoRect();
  box.innerHTML = '';
  app.calib.points.forEach((p, i) => {
    if (!p) return;
    const h = document.createElement('div');
    h.className = 'handle';
    h.dataset.i = i;
    const [x, y] = normToDisp(p, r);
    h.style.left = x + 'px';
    h.style.top = y + 'px';
    h.innerHTML = `<span>${i + 1}</span>`;
    box.appendChild(h);
  });
}

// Tippen setzt fehlende Punkte, Ziehen verschiebt vorhandene (mit Lupe)
$('#stage').addEventListener('pointerdown', (e) => {
  if (app.screen !== 'calib') return;
  const st = $('#stage').getBoundingClientRect();
  const pos = [e.clientX - st.left, e.clientY - st.top];
  const r = videoRect();
  const handle = e.target.closest?.('.handle');
  let i;
  if (handle) i = Number(handle.dataset.i);
  else {
    i = nextMissing();
    if (i < 0) {
      // nächster Punkt in Reichweite?
      let best = -1, bd = 60;
      app.calib.points.forEach((p, k) => { const [x, y] = normToDisp(p, r); const d = Math.hypot(x - pos[0], y - pos[1]); if (d < bd) { bd = d; best = k; } });
      if (best < 0) return;
      i = best;
    } else {
      app.calib.points[i] = dispToNorm(pos, r);
      if (nextMissing() < 0 && settings.zoom !== '1') { applyZoom(); store.set('calib', app.calib); updateCalibUI(); return; }
    }
  }
  const [hx, hy] = normToDisp(app.calib.points[i], r);
  app.drag = { i, off: [hx - pos[0], hy - pos[1]], id: e.pointerId };
  $('#stage').setPointerCapture(e.pointerId);
  $('#loupe').hidden = false;
  $('#loupe').classList.toggle('right', pos[0] < r.W / 2 && pos[1] < 200);
  layoutHandles();
  e.preventDefault();
});
$('#stage').addEventListener('pointermove', (e) => {
  if (!app.drag || e.pointerId !== app.drag.id) return;
  const st = $('#stage').getBoundingClientRect();
  const pos = [e.clientX - st.left + app.drag.off[0], e.clientY - st.top + app.drag.off[1]];
  // Feinsteuerung: Bewegung gedämpft, damit Pixelgenauigkeit mit dem Finger möglich ist
  const r = videoRect();
  const n = dispToNorm(pos, r);
  app.calib.points[app.drag.i] = [Math.min(1, Math.max(0, n[0])), Math.min(1, Math.max(0, n[1]))];
  const h = $(`.handle[data-i="${app.drag.i}"]`);
  if (h) { const [x, y] = normToDisp(app.calib.points[app.drag.i], r); h.style.left = x + 'px'; h.style.top = y + 'px'; }
});
const endDrag = () => {
  if (!app.drag) return;
  app.drag = null;
  $('#loupe').hidden = true;
  app.calibActive = false;
  store.set('calib', app.calib);
  updateCalibUI();
};
$('#stage').addEventListener('pointerup', endDrag);
$('#stage').addEventListener('pointercancel', endDrag);

function drawLoupe() {
  const p = app.calib.points[app.drag.i];
  const v = $('#video');
  const L = $('#loupe');
  const ctx = L.getContext('2d');
  const zoom = 5;
  const sw = L.width / zoom, sh = L.height / zoom;
  const cx = p[0] * v.videoWidth, cy = p[1] * v.videoHeight;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, L.width, L.height);
  try { ctx.drawImage(v, cx - sw / 2, cy - sh / 2, sw, sh, 0, 0, L.width, L.height); } catch { /* noch kein Bild */ }
  // Overlay-Linien in der Lupe
  if (app.calib.points.every(Boolean)) {
    try {
      const H = homographyFor(app.calib.points, { w: v.videoWidth, h: v.videoHeight });
      const T = [zoom, 0, -zoom * (cx - sw / 2), 0, zoom, -zoom * (cy - sh / 2), 0, 0, 1];
      drawBoardOverlay(ctx, mul3(T, H), { lineWidth: 1, alpha: 0.8 });
    } catch { /* ignorieren */ }
  }
  ctx.strokeStyle = '#ffd400';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(L.width / 2, 0); ctx.lineTo(L.width / 2, L.height);
  ctx.moveTo(0, L.height / 2); ctx.lineTo(L.width, L.height / 2);
  ctx.stroke();
}

const rotate = (deg) => { app.calib.rotation = ((app.calib.rotation || 0) + deg) % 360; app.calibActive = false; store.set('calib', app.calib); updateCalibUI(); };
$('#btn-rot-left').onclick = () => rotate(18);
$('#btn-rot-right').onclick = () => rotate(-18);
$('#btn-fine-left').onclick = () => rotate(0.5);
$('#btn-fine-right').onclick = () => rotate(-0.5);
$('#btn-calib-reset').onclick = () => { app.calib = { points: [null, null, null, null, null], rotation: 0 }; app.calibActive = false; updateCalibUI(); };
$('#btn-to-calib').onclick = () => show('calib');

$('#btn-calib-save').onclick = async () => {
  if (!(await ensureCamera())) return;
  activateCalibration();
  toast('Kalibrierung übernommen');
  if (app.afterCalib === 'game' && app.game) { app.useCamera = true; show('game'); announceTurnStart(); } else show('home');
};

function activateCalibration() {
  app.camera.setCrop(computeCrop()); // Ausschnitt festlegen, dann in Ausschnitt-Pixel umrechnen
  const ps = app.camera.procSize;
  const model = calibrationModelPoints(app.calib.rotation || 0);
  const H = computeHomography(model, app.calib.points.map((p) => app.camera.normToProc(p)));
  app.detector.setCalibration(H, ps.width, ps.height);
  const frame = app.camera.grab();
  app.detector.setEmptyReference(frame);
  app.camera.lockExposure();
  app.calibActive = true;
  app.calib.savedAt = Date.now();
  store.set('calib', app.calib);
  hideAlert();
}

// ---------------------------------------------------------------- Erkennung -> Spiel
app.detector.on((ev) => {
  if (ev.type === 'dart') onDetection(ev);
  else if (ev.type === 'removed') onRemoved();
  else if (ev.type === 'partialRemoval') { /* einzelne Darts gezogen: nichts zählen */ }
  else if (ev.type === 'cameraMoved') showAlert('Die Kamera hat sich bewegt. Bitte neu kalibrieren, sonst stimmen die Felder nicht.', true);
  else if (ev.type === 'sceneChanged') showAlert('Das Bild hat sich stark verändert (Licht, Hand oder Kamera?).', false);
});

function onDetection(det) {
  if (app.screen !== 'game' || !app.game || app.game.state.matchWinner !== null) return;
  if (awaitingRemoval()) return;
  const [nx, ny] = app.camera.procToNorm(det.tip);
  const entry = { det, nx, ny, crop: makeCrop(det) };
  app.queue.push(entry);
  processQueue();
}

function processQueue() {
  while (app.queue.length) {
    const e = app.queue[0];
    if (e.det.uncertain) { showConfirm(e); return; }
    app.queue.shift();
    commitThrow(e.det.field, { source: 'kamera' }, e);
  }
  $('#sheet-confirm').hidden = true;
}

function makeCrop(det) {
  // Ausschnitt um den vermuteten Treffer (nur im Speicher, für den Bestätigungsdialog)
  const src = app.camera.canvas;
  const size = 90;
  const c = document.createElement('canvas');
  c.width = 240; c.height = 240;
  const ctx = c.getContext('2d');
  const [u, v] = det.tip;
  ctx.drawImage(src, u - size / 2, v - size / 2, size, size, 0, 0, 240, 240);
  const k = 240 / size;
  const H = mul3([k, 0, -k * (u - size / 2), 0, k, -k * (v - size / 2), 0, 0, 1], app.detector.H);
  drawBoardOverlay(ctx, H, { lineWidth: 1, alpha: 0.6, highlight20: false });
  drawMarker(ctx, 120, 120, { color: '#ff2d55', r: 9 });
  return c;
}

function showConfirm(entry) {
  const sh = $('#sheet-confirm');
  const d = entry.det;
  $('#confirm-title').textContent = `Unsicher: ${fieldLabel(d.field)}?`;
  $('#confirm-reason').textContent = d.reasons.filter((r) => r !== 'spitze_geschaetzt' || d.reasons.length === 1).map((r) => REASONS[r] || r).join(' ');
  const cv = $('#confirm-crop');
  cv.getContext('2d').drawImage(entry.crop, 0, 0);
  const box = $('#confirm-cands');
  box.innerHTML = '';
  const cands = d.candidates.length ? d.candidates : [{ field: d.field, share: 1 }];
  cands.slice(0, 4).forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'btn' + (i === 0 ? ' best' : '');
    b.type = 'button';
    b.textContent = fieldLabel(c.field);
    b.onclick = () => resolvePending(c.field);
    box.appendChild(b);
  });
  sh.hidden = false;
  if (!entry.announced) { entry.announced = true; app.speaker.say('Bitte bestätigen'); }
}

function resolvePending(field) {
  const e = app.queue.shift();
  if (!e) return;
  $('#sheet-confirm').hidden = true;
  commitThrow(field, { source: 'bestätigt' }, e);
  processQueue();
}
$('#btn-confirm-miss').onclick = () => resolvePending(MISS);
$('#btn-confirm-other').onclick = () => openPicker({ mode: 'pending' });

function commitThrow(field, meta, entry) {
  const before = app.game.throws.length;
  app.game.add(field, meta);
  if (app.game.throws.length === before) return;
  const t = app.game.lastThrow;
  if (entry) app.markers.set(t.id, { nx: entry.nx, ny: entry.ny, label: fieldLabel(field), unsure: entry.det.uncertain });
  const st = app.game.state;
  app.speaker.say(outcomeSpeech(st));
  if (st.lastOutcome?.turnEnded) {
    // Weitere gleichzeitig erkannte Darts gehören nicht mehr zu dieser Aufnahme
    if (app.queue.length) { app.queue = []; toast('Weitere Erkennung verworfen – Aufnahme ist beendet.'); }
  }
  afterChange();
}

function awaitingRemoval() {
  const g = app.game;
  if (!app.useCamera) return false; // ohne Kamera muss nichts freigegeben werden
  return !!g && g.throws.length > 0 && g.state.dartsInTurn === 0 && app.removalDoneAt !== g.throws.length;
}

// Spielstand und Erkennung nach jeder Änderung abgleichen
function afterChange() {
  saveGame();
  if (app.useCamera && app.calibActive) {
    if (awaitingRemoval() && app.detector.state === 'armed') app.detector.expectRemoval();
    else if (!awaitingRemoval() && app.detector.state === 'waitRemoval') app.detector.release();
  }
  renderGame();
}

function onRemoved() {
  if (!app.game) return;
  const wasWaiting = awaitingRemoval();
  app.removalDoneAt = app.game.throws.length;
  app.markers.clear();
  if (wasWaiting) announceTurnStart();
  afterChange();
}

function announceTurnStart() {
  const st = app.game?.state;
  if (!st || st.matchWinner !== null) return;
  const p = st.players[st.active];
  const s = suggestion(p.remaining, st.dartsLeft, st.config.outMode);
  app.speaker.say(`${p.name}, ${p.remaining}${s.type === 'checkout' ? ', Checkout möglich' : ''}`);
}

$('#btn-release').onclick = () => {
  app.removalDoneAt = app.game.throws.length;
  app.markers.clear();
  if (app.calibActive) app.detector.release();
  announceTurnStart();
  afterChange();
};

$('#btn-miss').onclick = () => {
  if (!app.game) return;
  if (!$('#sheet-confirm').hidden) return resolvePending(MISS);
  if (awaitingRemoval()) return toast('Aufnahme beendet – erst Darts ziehen oder „Freigeben“.');
  commitThrow(MISS, { source: 'manuell' });
};

$('#btn-undo').onclick = () => {
  if (!app.game?.throws.length) return toast('Nichts rückgängig zu machen.');
  const t = app.game.undo();
  app.markers.delete(t.id);
  // Wurde dadurch eine beendete Aufnahme wieder geöffnet, stecken die Darts noch: weiterzählen
  if (app.removalDoneAt > app.game.throws.length) app.removalDoneAt = app.game.throws.length;
  app.speaker.cancel();
  app.speaker.say('Rückgängig. ' + nextSpeech());
  afterChange();
};

function nextSpeech() {
  const st = app.game.state;
  const p = st.players[st.active];
  return `${p.name}, noch ${p.remaining}.`;
}

$('#btn-correct').onclick = () => {
  if (!app.game?.throws.length) return toast('Noch kein Wurf zum Korrigieren.');
  openPicker({ mode: 'correct' });
};
$('#btn-enter').onclick = () => {
  if (awaitingRemoval()) return toast('Aufnahme beendet – erst Darts ziehen oder „Freigeben“.');
  openPicker({ mode: 'add' });
};

// ---------------------------------------------------------------- Feldauswahl
let picker = null;
function openPicker(opts) {
  picker = { mult: 1, ...opts };
  const title = { add: 'Treffer eingeben', correct: 'Wurf korrigieren', pending: 'Richtiges Feld wählen' }[opts.mode];
  $('#picker-title').textContent = title;
  const pd = $('#picker-darts');
  pd.innerHTML = '';
  if (opts.mode === 'correct') {
    // Darts der laufenden Aufnahme, sonst der letzten Aufnahme
    const st = app.game.state;
    const darts = st.dartsInTurn > 0 ? st.currentDarts : st.turns[st.turns.length - 1]?.darts || [];
    picker.targetId = darts[darts.length - 1]?.id;
    darts.forEach((d, i) => {
      const b = document.createElement('button');
      b.className = 'btn' + (d.id === picker.targetId ? ' on' : '');
      b.type = 'button';
      b.textContent = `Dart ${i + 1}: ${fieldLabel(d.field)}`;
      b.onclick = () => { picker.targetId = d.id; for (const x of pd.children) x.classList.remove('on'); b.classList.add('on'); };
      pd.appendChild(b);
    });
  }
  segSet('#seg-mult', '1');
  $('#sheet-picker').hidden = false;
}
$('#seg-mult').onclick = (e) => { const v = e.target.dataset?.v; if (v) { picker.mult = Number(v); segSet('#seg-mult', v); } };
(() => {
  const g = $('#numgrid');
  for (let n = 1; n <= 20; n++) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.type = 'button';
    b.textContent = n;
    b.onclick = () => pickField({ segment: n, multiplier: picker.mult });
    g.appendChild(b);
  }
})();
$$('#sheet-picker [data-field]').forEach((b) => (b.onclick = () => pickField(parseField(b.dataset.field))));
$('#btn-picker-cancel').onclick = () => { $('#sheet-picker').hidden = true; };

function pickField(field) {
  $('#sheet-picker').hidden = true;
  if (picker.mode === 'add') commitThrow(field, { source: 'manuell' });
  else if (picker.mode === 'pending') resolvePending(field);
  else if (picker.mode === 'correct' && picker.targetId) {
    app.game.correct(picker.targetId, field);
    const m = app.markers.get(picker.targetId);
    if (m) { m.label = fieldLabel(field); m.unsure = false; }
    app.speaker.cancel();
    app.speaker.say(`Korrigiert: ${fieldSpeech(field)}. ${nextSpeech()}`);
    afterChange();
  }
}

// ---------------------------------------------------------------- Spielanzeige
function renderGame() {
  const g = app.game;
  if (!g) return;
  const st = g.state;
  const cfg = st.config;
  $('#game-info').textContent = `Leg ${st.leg} · ${cfg.startScore} ${cfg.outMode === 'double' ? 'Double Out' : 'Straight Out'}`;
  const p = st.players[st.active];
  const winner = st.matchWinner !== null ? st.players[st.matchWinner] : null;
  $('#active-name').textContent = winner ? `${winner.name} gewinnt!` : p.name;
  $('#active-legs').textContent = `Legs ${p.legsWon}${p.darts ? ' · Ø ' + p.average.toFixed(1) : ''}`;
  $('#active-rest').textContent = winner ? '0' : p.remaining;
  // Darts der laufenden (oder gerade beendeten) Aufnahme
  const waiting = awaitingRemoval();
  const lastTurn = st.turns[st.turns.length - 1];
  const showDarts = waiting && lastTurn ? lastTurn.darts : st.currentDarts;
  const td = $('#turn-darts');
  td.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const d = showDarts[i];
    const s = document.createElement('div');
    s.className = 'slot' + (d ? (d.bust ? ' bust' : '') : ' empty');
    s.textContent = d ? fieldLabel(d.field) : '–';
    td.appendChild(s);
  }
  if (app.queue.length) {
    const free = [...td.children].find((c) => c.classList.contains('empty'));
    if (free) { free.className = 'slot unsure'; free.textContent = '?'; }
  }
  // Checkout-Vorschlag (immer für den aktiven Spieler mit den verbleibenden Darts)
  const co = $('#checkout');
  if (winner) { co.className = 'checkout none'; co.textContent = 'Spiel beendet'; }
  else {
    const s = suggestion(p.remaining, st.dartsLeft, cfg.outMode);
    if (s.type === 'checkout') { co.className = 'checkout'; co.innerHTML = `<span class="lbl">Checkout · ${p.remaining} Rest</span>`; co.append(s.text); }
    else if (s.type === 'setup') { co.className = 'checkout setup'; co.innerHTML = '<span class="lbl">Kein Finish · Stellwurf</span>'; co.append(s.text.replace('Stellwurf: ', '')); }
    else if (s.type === 'score') { co.className = 'checkout setup'; co.innerHTML = '<span class="lbl">Punkten</span>'; co.append(s.labels[0]); }
    else { co.className = 'checkout none'; co.textContent = s.text; }
  }
  if (waiting && lastTurn) {
    const lp = st.players[lastTurn.player];
    const head = lastTurn.bust ? `${lp.name}: Überworfen` : lastTurn.checkout ? `${lp.name}: Game Shot!` : `${lp.name}: ${lastTurn.scored}`;
    $('#removal-banner span').textContent = `${head} – Darts ziehen, dann ist ${p.name} dran.`;
  }
  $('#removal-banner').hidden = !waiting || !!winner;
  // Andere Spieler
  const others = $('#others');
  others.innerHTML = '';
  st.players.forEach((pl, i) => {
    if (i === st.active && !winner) return;
    const row = document.createElement('div');
    row.className = 'other';
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = pl.name;
    const lg = document.createElement('span'); lg.className = 'lg'; lg.textContent = `Legs ${pl.legsWon}`;
    const rs = document.createElement('span'); rs.className = 'rs'; rs.textContent = pl.remaining;
    row.append(nm, lg, rs);
    others.appendChild(row);
  });
  if (!app.useCamera) updateCamStatus(null);
  $('#chk-sound-2').checked = settings.sound;
}

function showAlert(text, needsCalib) {
  const b = $('#alert-banner');
  b.innerHTML = '';
  const s = document.createElement('span'); s.textContent = text;
  const r = document.createElement('button'); r.className = 'btn'; r.textContent = 'Neu kalibrieren'; r.onclick = () => { app.afterCalib = 'game'; hideAlert(); show('calib'); };
  b.append(s, r);
  if (!needsCalib) {
    const a = document.createElement('button'); a.className = 'btn'; a.textContent = 'Bild übernehmen'; a.onclick = () => { app.detector.acceptScene(); hideAlert(); };
    b.append(a);
  }
  b.hidden = false;
  app.speaker.say(needsCalib ? 'Achtung, Kamera bewegt. Bitte neu kalibrieren.' : '');
}
function hideAlert() { $('#alert-banner').hidden = true; }

// ---------------------------------------------------------------- Menü
$('#btn-menu').onclick = () => { $('#sheet-menu').hidden = false; };
$('#btn-menu-close').onclick = () => { $('#sheet-menu').hidden = true; };
$('#chk-sound-2').onchange = (e) => { settings.sound = e.target.checked; app.speaker.enabled = settings.sound; if (!settings.sound) app.speaker.cancel(); saveSettings(); };
$('#btn-cam-big').onclick = () => { document.body.classList.toggle('cam-big'); $('#sheet-menu').hidden = true; requestAnimationFrame(resizeOverlay); };
$('#btn-recalib').onclick = async () => { $('#sheet-menu').hidden = true; app.afterCalib = 'game'; await ensureCamera(); show('calib'); };
$('#btn-accept-scene').onclick = () => { $('#sheet-menu').hidden = true; if (app.calibActive) { app.detector.acceptScene(); hideAlert(); toast('Referenzbild übernommen'); } };
$('#btn-end-game').onclick = () => { $('#sheet-menu').hidden = true; show('home'); };
// Kamerabild antippen: groß/klein
document.addEventListener('click', (e) => {
  if (app.screen === 'game' && e.target.closest?.('#stage')) { document.body.classList.toggle('cam-big'); requestAnimationFrame(resizeOverlay); }
});

// ---------------------------------------------------------------- Testschnittstelle (E2E)
window.__dartsTest = {
  setZoom(v) { settings.zoom = v; applyZoom(); },
  async calibrate(normPoints, rotation = 0) {
    await ensureCamera();
    app.calib = { points: normPoints, rotation };
    activateCalibration();
  },
  state: () => app.game?.state,
  status: () => ({ detector: app.detector.state, queue: app.queue.length, awaiting: awaitingRemoval(), screen: app.screen }),
};

// ---------------------------------------------------------------- Offline-Fähigkeit
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

show('home');
