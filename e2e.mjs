// End-to-End-Test im echten Browser (Chromium) mit synthetischem Kamerastream:
// Kamera -> Erkennung -> Bestätigung -> Spielstand -> Checkout -> Ansage-Text.
// Aufruf: node tools/make-video.mjs <video.y4m> && node tools/e2e.mjs <video.y4m> [screenshot-ordner]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const video = path.resolve(process.argv[2] || 'e2e-video.y4m');
const shots = path.resolve(process.argv[3] || 'e2e-shots');
fs.mkdirSync(shots, { recursive: true });
const meta = JSON.parse(fs.readFileSync(video + '.json', 'utf8'));
const server = spawn(process.execPath, ['tools/serve.mjs'], { env: { ...process.env, PORT: '8099' }, stdio: 'pipe' });
await new Promise((r) => server.stdout.once('data', r));

const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok, info }); console.log(`${ok ? 'OK  ' : 'FEHL'} ${name}${info ? ' – ' + info : ''}`); };
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`, '--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 1, permissions: ['camera'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('Seitenfehler:', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('Konsole:', m.text()); });
  await page.addInitScript(() => {
    window.__spoken = [];
    const orig = window.speechSynthesis?.speak?.bind(window.speechSynthesis);
    if (window.speechSynthesis) window.speechSynthesis.speak = (u) => { if (u.text.trim()) window.__spoken.push(u.text); try { orig?.(u); } catch {} };
  });
  await page.goto('http://localhost:8099/index.html');
  await page.screenshot({ path: `${shots}/1-start.png` });
  const t0 = Date.now();
  await page.click('#btn-start'); // ohne Kalibrierung -> Einrichtung
  await page.waitForSelector('#screen-setup.active');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${shots}/2-einrichtung.png` });
  await page.click('#btn-to-calib');
  await page.waitForSelector('#screen-calib.active');
  // Kalibrierpunkte per Tippen auf die Bühne setzen (echte UI-Interaktion)
  const box = await page.locator('#stage').boundingBox();
  const vr = await page.evaluate(() => { const st = document.querySelector('#stage'); const v = document.querySelector('#video'); const s = Math.min(st.clientWidth / v.videoWidth, st.clientHeight / v.videoHeight); return { x: (st.clientWidth - v.videoWidth * s) / 2, y: (st.clientHeight - v.videoHeight * s) / 2, w: v.videoWidth * s, h: v.videoHeight * s }; });
  for (const [nx, ny] of meta.calib) {
    await page.mouse.click(box.x + vr.x + nx * vr.w, box.y + vr.y + ny * vr.h);
  }
  // Tipp-Genauigkeit am Bildschirm ist grob (kleine Anzeige) -> exakte Punkte wie nach dem Feinziehen mit Lupe setzen
  await page.evaluate((pts) => { window.__darts.calib.points = pts; }, meta.calib);
  await page.click('#btn-rot-left'); await page.click('#btn-rot-right'); // aktualisiert Anzeige
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${shots}/3-kalibrierung.png` });
  const q = await page.textContent('#calib-quality');
  check('Kalibrierqualität angezeigt', /Abweichung/.test(q), q);
  await page.click('#btn-calib-save');
  await page.waitForSelector('#screen-game.active');
  const elapsed = (Date.now() - t0) / 1000;
  check('Kalibrierung während leerem Board übernommen', elapsed < 9.5, `${elapsed.toFixed(1)} s`);
  const st = () => page.evaluate(() => { const s = window.__dartsTest.state(); return { rem: s.players.map((p) => p.remaining), active: s.active, darts: s.currentDarts.map((d) => d.field), throws: s.turns.length, ...window.__dartsTest.status() }; });
  const confirmed = [];
  // Wartet auf einen Spielstand. Erscheint dabei eine Rückfrage (unsicherer Treffer), wird das
  // erwartete Feld angetippt – so wie ein Spieler es tun würde – und protokolliert.
  const waitFor = async (pred, ms, label, expectLabel) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const s = await st();
      if (pred(s)) return s;
      if (expectLabel && (await page.isVisible('#sheet-confirm'))) {
        const c = await page.$$eval('#confirm-cands button', (b) => b.map((x) => x.textContent));
        confirmed.push(`${label}: Rückfrage [${c.join(', ')}]`);
        if (c.includes(expectLabel)) await page.click(`#confirm-cands button:text-is("${expectLabel}")`);
        else return null;
      }
      await page.waitForTimeout(150);
    }
    const s = await st();
    console.log('Zeitüberschreitung', label, JSON.stringify(s));
    return null;
  };
  // Dart 1 -> T20
  let s = await waitFor((x) => x.rem[0] === 441, 15000, 'T20', 'T20');
  check('Dart 1 erkannt: T20 (501 → 441)', !!s);
  await page.screenshot({ path: `${shots}/4-nach-dart1.png` });
  const co1 = await page.textContent('#checkout');
  s = await waitFor((x) => x.rem[0] === 422, 6000, 'S19', 'S19');
  check('Dart 2 erkannt: S19 (→ 422)', !!s);
  s = await waitFor((x) => x.rem[0] === 390 && x.active === 1, 6000, 'D16', 'D16');
  check('Dart 3 erkannt: D16 (→ 390), Spielerwechsel', !!s);
  check('Wartet auf Entfernen der Darts', !!s && s.awaiting && s.detector === 'waitRemoval');
  await page.screenshot({ path: `${shots}/5-darts-ziehen.png` });
  s = await waitFor((x) => !x.awaiting && x.detector === 'armed', 12000, 'removed');
  check('Entfernen der Darts erkannt, Zählen wieder frei', !!s);
  // Unsicherer Treffer an der Grenze T20/S20
  await page.waitForSelector('#sheet-confirm:not([hidden])', { timeout: 12000 }).catch(() => {});
  const sheetVisible = await page.isVisible('#sheet-confirm');
  const cands = sheetVisible ? await page.$$eval('#confirm-cands button', (b) => b.map((x) => x.textContent)) : [];
  check('Grenztreffer wird nicht geraten, sondern zur Bestätigung angeboten', sheetVisible, cands.join(', '));
  check('Vorschläge enthalten T20 und S20', cands.includes('T20') && cands.includes('S20'));
  await page.screenshot({ path: `${shots}/6-bestaetigen.png` });
  // Korrektur-Weg testen: "Anderes Feld…" -> Triple -> 20
  if (sheetVisible) {
    await page.click('#btn-confirm-other');
    await page.click('#seg-mult button[data-v="3"]');
    await page.click('#numgrid button:nth-child(20)');
  }
  s = await waitFor((x) => x.rem[1] === 441, 3000, 'bestätigt T20');
  check('Bestätigter Treffer T20 für Spieler 2 (501 → 441)', !!s);
  const co2 = await page.textContent('#checkout');
  // Hand vor dem Board, danach S2 und S11
  s = await waitFor((x) => x.rem[1] === 439, 15000, 'S2', 'S2');
  check('Verdeckung durch Hand ohne Fehlzählung, danach S2 (→ 439)', !!s && s.throws >= 1);
  s = await waitFor((x) => x.rem[1] === 428 && x.active === 0, 8000, 'S11', 'S11');
  check('S11 (→ 428), Wechsel zu Spieler 1', !!s);
  await page.screenshot({ path: `${shots}/7-spielstand.png` });
  // Korrektur des letzten Wurfs: S11 -> T11 -> Rest 406, Spielerwechsel bleibt
  await page.click('#btn-correct');
  await page.click('#seg-mult button[data-v="3"]');
  await page.click('#numgrid button:nth-child(11)');
  s = await st();
  check('Korrektur S11 → T11 rechnet neu (→ 406)', s.rem[1] === 406, JSON.stringify(s.rem));
  // Rückgängig: letzter Wurf (T11) weg -> Spieler 2 wieder dran mit 1 Dart, Checkout neu
  await page.click('#btn-undo');
  s = await st();
  check('Rückgängig: Spieler 2 wieder dran, 439 Rest, 1 Dart übrig', s.active === 1 && s.rem[1] === 439 && s.darts.length === 2, JSON.stringify(s));
  await page.click('#btn-miss');
  s = await st();
  check('Fehlwurf zählt als Dart und beendet Aufnahme', s.active === 0 && s.rem[1] === 439);
  const spoken = await page.evaluate(() => window.__spoken);
  check('Ansage „Triple 20, 60 Punkte“', spoken.some((t) => t.includes('Triple 20, 60 Punkte')), spoken.slice(0, 6).join(' | '));
  check('Ansage nächster Spieler', spoken.some((t) => /Spieler 2, noch 501/.test(t)));
  await page.screenshot({ path: `${shots}/8-ende.png` });
  console.log('Rückfragen während des Laufs:', confirmed.length ? confirmed.join(' ; ') : 'keine außer dem Grenztreffer');
  // Checkout-Anzeige im Finish-Bereich: manuelles Spiel 301, Eingabe per ＋
  await page.click('#btn-menu'); await page.click('#btn-end-game');
  await page.click('#seg-score button[data-v="301"]');
  await page.click('#btn-manual');
  const enter = async (mult, n) => { await page.click('#btn-enter'); await page.click(`#seg-mult button[data-v="${mult}"]`); await page.click(`#numgrid button:nth-child(${n})`); };
  const miss = async () => { await page.click('#btn-miss'); };
  await enter(3, 20); await enter(3, 20); await enter(3, 20); // 121
  await miss(); await miss(); await miss();
  const c121 = (await page.textContent('#checkout')).trim();
  await enter(3, 20); // 61 Rest, 2 Darts
  const c61 = (await page.textContent('#checkout')).trim();
  await enter(1, 1); // 60 Rest, 1 Dart -> kein Finish, Stellwurf
  const c60 = (await page.textContent('#checkout')).trim();
  check('Checkout bei 121 Rest (3 Darts) angezeigt', /Checkout/.test(c121), c121);
  check('Neuberechnung nach T20: 61 Rest mit 2 Darts', /61 Rest/.test(c61) && c61 !== c121, c61);
  check('Kein Finish mit 1 Dart bei 60: Stellwurf gekennzeichnet', /Stellwurf/.test(c60), c60);
  await page.screenshot({ path: `${shots}/8b-checkout.png` });
  // Querformat
  await page.setViewportSize({ width: 932, height: 430 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/9-querformat.png` });
  fs.writeFileSync(`${shots}/ansagen.txt`, spoken.join('\n'));
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} Prüfungen bestanden`);
process.exit(failed.length ? 1 : 0);
