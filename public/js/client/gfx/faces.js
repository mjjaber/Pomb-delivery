// The little pictures of power-ups and emotes. Drawn round the origin, so labels, buttons, menus and the plain renderer can share them.

const TAU = Math.PI * 2, INK = '#1d1646';
const path = (g, ...p) => { g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); };
const disc = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, TAU); };

export const POWER_NAMES = ['Speed boost', 'Shield', 'Freeze'];
export const POWER_COLORS = ['#ffb01f', '#3f8cff', '#35d3f5'];

/** A shiny coin with a sign on it. r: its radius. */
export function drawPower(g, kind, r) {
  g.save(); g.scale(r / 30, r / 30); g.lineJoin = g.lineCap = 'round';
  disc(g, 0, 0, 29); g.fillStyle = INK; g.fill();
  disc(g, 0, 0, 25.5); g.fillStyle = '#fff'; g.fill();
  const s = g.createLinearGradient(0, -22, 0, 22);
  for (const [at, c] of [['#ffdc3e', '#ff8a14'], ['#6fb6ff', '#2a55f0'], ['#9df3ff', '#16a5e6']][kind].map((c, i) => [i, c])) s.addColorStop(at, c);
  disc(g, 0, 0, 22); g.fillStyle = s; g.fill();
  g.fillStyle = g.strokeStyle = '#fff';
  if (kind === 0) { path(g, 4, -17, -11, 3, -1.5, 3, -4, 17, 11, -4, 1.5, -4); g.closePath(); g.lineWidth = 6; g.strokeStyle = INK; g.stroke(); g.fill(); }
  else if (kind === 1) {
    g.beginPath(); g.moveTo(0, -15); g.quadraticCurveTo(7, -10, 13, -10.5); g.quadraticCurveTo(14, 8, 0, 16); g.quadraticCurveTo(-14, 8, -13, -10.5); g.quadraticCurveTo(-7, -10, 0, -15);
    g.lineWidth = 6; g.strokeStyle = INK; g.stroke(); g.fill();
    path(g, -5.5, 0, -1, 5, 6.5, -4); g.lineWidth = 4; g.strokeStyle = '#2a55f0'; g.stroke();
  } else {
    for (const [w, c] of [[8.5, INK], [3.8, '#fff']]) {
      g.lineWidth = w; g.strokeStyle = c;
      for (let i = 0; i < 6; i++) { g.save(); g.rotate(i * TAU / 6); path(g, 0, 0, 0, -15.5); g.stroke(); path(g, -4.5, -13, 0, -8.5, 4.5, -13); g.stroke(); g.restore(); }
    }
  }
  g.globalAlpha = 0.5; g.fillStyle = '#fff'; g.beginPath(); g.ellipse(-9, -14, 8, 3.6, -0.6, 0, TAU); g.fill();
  g.restore();
}

export const EMOTE_NAMES = ['Laugh', 'Angry', 'Scared', 'Cool'];

/** A round face. n: which one, r: its radius. */
export function drawEmote(g, n, r) {
  g.save(); g.scale(r / 30, r / 30); g.lineJoin = g.lineCap = 'round';
  const eye = (x, y, a, b) => { g.beginPath(); g.ellipse(x, y, a, b, 0, 0, TAU); };
  disc(g, 0, 0, 29); g.fillStyle = INK; g.fill();
  const s = g.createRadialGradient(-8, -12, 4, 0, 0, 27);
  const [a, b] = [['#fff07a', '#ffc21c'], ['#ff9d6b', '#f0342f'], ['#cfe6ff', '#7a9dff'], ['#fff07a', '#ffc21c']][n];
  s.addColorStop(0, a); s.addColorStop(1, b); disc(g, 0, 0, 25.5); g.fillStyle = s; g.fill();
  g.strokeStyle = g.fillStyle = INK; g.lineWidth = 4;
  if (n === 0) {
    for (const k of [-1, 1]) { path(g, k * 15, -9, k * 6, -5, k * 15, -1); g.stroke(); }
    g.beginPath(); g.moveTo(-14, 5); g.lineTo(14, 5); g.quadraticCurveTo(12, 20, 0, 20); g.quadraticCurveTo(-12, 20, -14, 5); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#ff5a6e'; eye(0, 16, 7, 4); g.fill();
    g.fillStyle = '#4cc3ff'; for (const k of [-1, 1]) { eye(k * 20, 3, 4, 6); g.fill(); }
  } else if (n === 1) {
    for (const k of [-1, 1]) { path(g, k * 17, -13, k * 5, -7); g.stroke(); eye(k * 10, -2, 3.6, 4.6); g.fill(); }
    path(g, -12, 14, -6, 9, 0, 14, 6, 9, 12, 14); g.stroke();
  } else if (n === 2) {
    for (const k of [-1, 1]) { eye(k * 9.5, -6, 7.5, 9); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 3; g.stroke(); g.fillStyle = INK; disc(g, k * 9.5, -5, 2.6); g.fill(); }
    eye(0, 13, 6, 7.5); g.fill();
  } else {
    path(g, -21, -9, 21, -9, 18, 3, 6, 3, 1.5, -5, -1.5, -5, -6, 3, -18, 3); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 2.4; path(g, -14, -6, -10, -1); g.stroke(); path(g, 9, -6, 13, -1); g.stroke();
    g.strokeStyle = INK; g.lineWidth = 4; g.beginPath(); g.moveTo(-9, 11); g.quadraticCurveTo(3, 18, 11, 8); g.stroke();
  }
  g.restore();
}
