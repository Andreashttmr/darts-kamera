// Kontrollüberlagerung: Bull, Ringe, Segmentdrähte, Zahlen – per Homographie ins Bild projiziert.
import { applyH } from '../core/homography.js';
import { RADII, SEGMENTS } from '../core/board.js';

export function drawBoardOverlay(ctx, H, { lineWidth = 1.5, alpha = 0.9, highlight20 = true } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineWidth = lineWidth;
  const circle = (r, color) => {
    ctx.beginPath();
    for (let k = 0; k <= 96; k++) {
      const a = (k / 96) * 2 * Math.PI;
      const [u, v] = applyH(H, r * Math.cos(a), r * Math.sin(a));
      k ? ctx.lineTo(u, v) : ctx.moveTo(u, v);
    }
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  circle(RADII.doubleOut, '#00e5ff');
  circle(RADII.doubleIn, '#00e5ff');
  circle(RADII.tripleOut, '#ffd400');
  circle(RADII.tripleIn, '#ffd400');
  circle(RADII.bull, '#7CFF6B');
  circle(RADII.bullseye, '#ff4d6d');
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 20; i++) {
    const a = ((90 - 18 * i - 9) * Math.PI) / 180;
    const [u0, v0] = applyH(H, RADII.bull * Math.cos(a), RADII.bull * Math.sin(a));
    const [u1, v1] = applyH(H, RADII.doubleOut * Math.cos(a), RADII.doubleOut * Math.sin(a));
    ctx.beginPath(); ctx.moveTo(u0, v0); ctx.lineTo(u1, v1); ctx.stroke();
  }
  const fs = Math.max(11, Math.min(22, Math.hypot(...sub(applyH(H, 0, 0), applyH(H, 0, 20)))));
  ctx.font = `700 ${fs}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  SEGMENTS.forEach((seg, i) => {
    const a = ((90 - 18 * i) * Math.PI) / 180;
    const [u, v] = applyH(H, 195 * Math.cos(a), 195 * Math.sin(a));
    const is20 = seg === 20 && highlight20;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.strokeText(String(seg), u, v);
    ctx.fillStyle = is20 ? '#ffd400' : '#ffffff';
    ctx.fillText(String(seg), u, v);
  });
  ctx.restore();
}

function sub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }

export function drawMarker(ctx, u, v, { color = '#ff2d55', r = 7, label } = {}) {
  ctx.save();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#000';
  ctx.beginPath(); ctx.arc(u, v, r + 1.5, 0, 2 * Math.PI); ctx.stroke();
  ctx.strokeStyle = color;
  ctx.beginPath(); ctx.arc(u, v, r, 0, 2 * Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(u - r - 5, v); ctx.lineTo(u - 2, v); ctx.moveTo(u + 2, v); ctx.lineTo(u + r + 5, v);
  ctx.moveTo(u, v - r - 5); ctx.lineTo(u, v - 2); ctx.moveTo(u, v + 2); ctx.lineTo(u, v + r + 5); ctx.stroke();
  if (label) {
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.fillStyle = color;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3;
    ctx.strokeText(label, u + r + 6, v - r - 4);
    ctx.fillText(label, u + r + 6, v - r - 4);
  }
  ctx.restore();
}
