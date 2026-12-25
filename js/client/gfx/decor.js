// How each theme's ground, walls and surroundings are painted. Used by floor.js, which paints a piece at a time: whatever
// is drawn here has to come out the same each time, so all chance comes from the tile (see dice) or from a seed.

const TAU = Math.PI * 2;

/** The same number between 0 and 1 every time for the same tile. */
const dice = (x, y, k = 0) => { let h = Math.imul(x * 374761 + y * 668265 + k * 982451 + 77, 1274126177); h = Math.imul(h ^ (h >>> 15), 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
const each = (win, fn, m = 0) => { for (let y = Math.floor(win.y0) - m; y < win.y1 + m; y++) for (let x = Math.floor(win.x0) - m; x < win.x1 + m; x++) fn(x, y); };
const box = (c, color, x, y, w, h) => { c.fillStyle = color; c.fillRect(x, y, w, h); };
const dot = (c, color, x, y, r) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
const line = (c, color, wide, ...pts) => { c.strokeStyle = color; c.lineWidth = wide; c.beginPath(); for (let i = 0; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.stroke(); };
const leaf = (c, color, x, y, r, a) => { c.fillStyle = color; c.beginPath(); c.ellipse(x, y, r, r * 0.55, a, 0, TAU); c.fill(); };
const flower = (c, x, y, r, petal, heart) => { c.fillStyle = petal; for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(x + Math.cos(i * TAU / 5) * r, y + Math.sin(i * TAU / 5) * r, r * 0.72, 0, TAU); c.fill(); } dot(c, heart, x, y, r * 0.6); };
const plate = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
/** Mortar round big slabs, `n` tiles each, every other row shifted. */
const slabs = (c, win, w, h, dark, light, wide) => {
  for (let j = Math.floor(win.y0 / h) - 1; j * h < win.y1 + h; j++) {
    box(c, dark, win.x0, j * h, win.x1 - win.x0, wide); box(c, light, win.x0, j * h + wide, win.x1 - win.x0, wide * 0.6);
    for (let i = Math.floor(win.x0 / w) - 1; i * w < win.x1 + w; i++) { const x = (i + (j & 1) / 2) * w; box(c, dark, x, j * h, wide, h); box(c, light, x + wide, j * h, wide * 0.6, h); }
  }
};

/** The ground, over its plain colour. */
export const GROUND = {
  dock(c, win) { // poured concrete
    each(win, (x, y) => {
      box(c, `rgba(${dice(x >> 1, y >> 1) < 0.5 ? '255,255,255' : '40,70,90'},${0.03 + dice(x >> 1, y >> 1, 1) * 0.05})`, x, y, 1, 1);
      for (let k = 0; k < 5; k++) box(c, k % 2 ? 'rgba(255,255,255,.22)' : 'rgba(30,55,75,.16)', x + dice(x, y, k + 2), y + dice(x, y, k + 9), 0.045, 0.03);
    });
    slabs(c, win, 4, 2, 'rgba(38,62,80,.30)', 'rgba(255,255,255,.28)', 0.045);
  },
  depot(c, win) { // polished tiles, light and dark
    each(win, (x, y) => {
      if ((x + y) & 1) box(c, 'rgba(255,255,255,.13)', x, y, 1, 1);
      c.fillStyle = 'rgba(255,255,255,.10)'; c.beginPath(); c.moveTo(x + 0.12, y + 0.5); c.lineTo(x + 0.5, y + 0.12); c.lineTo(x + 0.66, y + 0.12); c.lineTo(x + 0.12, y + 0.66); c.fill();
      box(c, 'rgba(8,66,62,.18)', x, y, 1, 0.03); box(c, 'rgba(8,66,62,.18)', x, y, 0.03, 1);
    });
  },
  garden(c, win) { // mown lawn, with daisies and stepping stones
    each(win, (x, y) => { if ((y >> 1) & 1) box(c, 'rgba(255,255,190,.16)', x, y, 1, 1); });
    c.lineCap = 'round';
    each(win, (x, y) => {
      for (let k = 0; k < 7; k++) {
        const u = x + dice(x, y, k), v = y + dice(x, y, k + 20), h = 0.09 + dice(x, y, k + 40) * 0.1;
        line(c, k % 3 ? 'rgba(44,120,40,.32)' : 'rgba(240,255,170,.55)', 0.028, u - 0.04, v - h, u, v, u + 0.05, v - h * 0.8);
      }
      const d = dice(x, y, 60);
      if (d < 0.10) flower(c, x + 0.5, y + 0.5, 0.075, '#ffffff', '#ffc933'); else if (d < 0.15) flower(c, x + 0.4, y + 0.6, 0.075, '#ff9ecb', '#fff2a8');
      else if (d > 0.90) { c.fillStyle = 'rgba(40,90,50,.35)'; plate(c, x + 0.17, y + 0.2, 0.74, 0.7, 0.26); c.fill(); c.fillStyle = '#d9d6c0'; plate(c, x + 0.13, y + 0.13, 0.74, 0.7, 0.26); c.fill(); box(c, 'rgba(255,255,255,.5)', x + 0.3, y + 0.2, 0.34, 0.05); }
    }, 1);
  },
  cold(c, win) { // sheet ice: long scratches, trapped bubbles, shine
    each(win, (x, y) => box(c, `rgba(${dice(x >> 1, y >> 1, 4) < 0.5 ? '255,255,255' : '60,150,210'},${dice(x >> 1, y >> 1, 3) * 0.13})`, x, y, 1, 1));
    c.lineCap = 'round';
    each(win, (x, y) => {
      const d = dice(x, y);
      if (d < 0.22) { const a = dice(x, y, 1) * TAU, l = 0.5 + dice(x, y, 2) * 1.1, dx = Math.cos(a) * l, dy = Math.sin(a) * l; line(c, 'rgba(255,255,255,.75)', 0.03, x, y, x + dx * 0.5, y + dy * 0.5 + 0.1, x + dx, y + dy); line(c, 'rgba(255,255,255,.55)', 0.022, x + dx * 0.5, y + dy * 0.5 + 0.1, x + dx * 0.5 - dy * 0.4, y + dy * 0.5 + dx * 0.4); }
      else if (d < 0.36) { c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = 0.025; for (let k = 0; k < 3; k++) { c.beginPath(); c.arc(x + dice(x, y, k + 5), y + dice(x, y, k + 8), 0.04 + 0.03 * k, 0, TAU); c.stroke(); } }
    }, 2);
    c.fillStyle = 'rgba(255,255,255,.16)';
    for (let k = Math.floor((win.x0 + win.y0) / 5) - 1; k * 5 < win.x1 + win.y1 + 5; k++) { c.beginPath(); const s = k * 5; c.moveTo(s - win.y0, win.y0); c.lineTo(s + 1.1 - win.y0, win.y0); c.lineTo(s + 1.1 - win.y1, win.y1); c.lineTo(s - win.y1, win.y1); c.fill(); }
  },
  neon(c, win) { // dark glass with light in the joints
    each(win, (x, y) => {
      if ((x + y) & 1) box(c, 'rgba(255,255,255,.045)', x, y, 1, 1);
      const d = dice(x, y); if (d < 0.07) box(c, d < 0.035 ? 'rgba(64,232,255,.30)' : 'rgba(255,79,195,.28)', x + 0.05, y + 0.05, 0.9, 0.9);
    });
    for (const [wide, a] of [[0.13, 0.10], [0.035, 0.5]]) {
      for (let x = Math.floor(win.x0); x <= win.x1; x++) box(c, `rgba(${x % 4 ? '130,110,255' : '64,232,255'},${x % 4 ? a * 0.6 : a})`, x - wide / 2, win.y0, wide, win.y1 - win.y0);
      for (let y = Math.floor(win.y0); y <= win.y1; y++) box(c, `rgba(${y % 4 ? '130,110,255' : '64,232,255'},${y % 4 ? a * 0.6 : a})`, win.x0, y - wide / 2, win.x1 - win.x0, wide);
    }
  },
  boiler(c, win) { // chequer plate, bolted down
    each(win, (x, y) => {
      if (dice(x >> 1, y >> 1) < 0.5) box(c, 'rgba(255,220,190,.07)', x, y, 1, 1);
      c.strokeStyle = 'rgba(255,226,196,.26)'; c.lineWidth = 0.05; c.lineCap = 'round';
      for (let k = 0; k < 4; k++) { const u = x + 0.25 + (k & 1) * 0.5, v = y + 0.25 + (k >> 1) * 0.5, s = (k === 0 || k === 3) ? 1 : -1; c.beginPath(); c.moveTo(u - 0.1, v - 0.1 * s); c.lineTo(u + 0.1, v + 0.1 * s); c.stroke(); }
    });
    slabs(c, win, 2, 2, 'rgba(25,10,6,.55)', 'rgba(255,214,180,.20)', 0.05);
    each(win, (x, y) => { if (!((x | (y << 1)) & 1) && !(y & 1)) for (const [u, v] of [[0.17, 0.17], [1.83, 1.83], [0.17, 1.83], [1.83, 0.17]]) dot(c, 'rgba(30,14,8,.5)', x + u + ((y >> 1) & 1), y + v, 0.05); }, 2);
  },
  orbit(c, win) { // six-sided floor panels
    const s = 1.15, w = s * Math.sqrt(3), h = s * 1.5;
    for (let j = Math.floor(win.y0 / h) - 1; j * h < win.y1 + s; j++) for (let i = Math.floor(win.x0 / w) - 1; i * w < win.x1 + w; i++) {
      const x = (i + (j & 1) / 2) * w, y = j * h, d = dice(i, j), hexagon = (r) => { c.beginPath(); for (let k = 0; k < 6; k++) c.lineTo(x + Math.sin(k * TAU / 6) * r, y + Math.cos(k * TAU / 6) * r); c.closePath(); };
      hexagon(s); c.fillStyle = `rgba(${d < 0.5 ? '255,255,255' : '70,86,170'},${0.05 + dice(i, j, 1) * 0.12})`; c.fill();
      c.strokeStyle = 'rgba(58,70,140,.42)'; c.lineWidth = 0.05; c.stroke();
      hexagon(s - 0.07); c.strokeStyle = 'rgba(255,255,255,.38)'; c.lineWidth = 0.03; c.stroke();
      if (d > 0.88) { hexagon(s * 0.55); c.fillStyle = 'rgba(80,220,255,.32)'; c.fill(); hexagon(s * 0.55); c.strokeStyle = 'rgba(40,190,245,.85)'; c.lineWidth = 0.05; c.stroke(); }
    }
  },
};

/** Texture over the tops of the walls. */
export const ROOF = {
  dock(c, win) { each(win, (x, y) => { for (let k = 0; k < 4; k++) { box(c, 'rgba(0,0,0,.13)', x + k / 4 + 0.13, y, 0.1, 1); box(c, 'rgba(255,255,255,.18)', x + k / 4 + 0.03, y, 0.04, 1); } }); },
  depot(c, win) { each(win, (x, y) => { box(c, 'rgba(150,100,40,.16)', x, y, 0.03, 1); box(c, 'rgba(150,100,40,.16)', x, y, 1, 0.03); }); },
  garden(c, win) {
    const greens = ['#2c7f3a', '#4fb457', '#66c764', '#8adb72', '#378f45'];
    each(win, (x, y) => { for (let k = 0; k < 17; k++) leaf(c, greens[Math.floor(dice(x, y, k + 60) * 5)], x + dice(x, y, k), y + dice(x, y, k + 20), 0.13 + dice(x, y, k + 40) * 0.09, dice(x, y, k + 80) * TAU); }, 1);
    each(win, (x, y) => { const d = dice(x, y, 99); if (d < 0.2) flower(c, x + 0.5, y + 0.45, 0.1, ['#ff6fa8', '#ffffff', '#ffd23f'][Math.floor(d * 15)], d < 0.13 ? '#ffd23f' : '#ff9a2e'); });
  },
  cold(c, win) { each(win, (x, y) => { dot(c, 'rgba(120,190,230,.16)', x + dice(x, y), y + dice(x, y, 1), 0.16 + 0.2 * dice(x, y, 2)); for (let k = 0; k < 3; k++) dot(c, 'rgba(90,170,220,.35)', x + dice(x, y, k + 3), y + dice(x, y, k + 6), 0.022); }, 1); },
  neon(c, win) { each(win, (x, y) => { box(c, 'rgba(255,255,255,.05)', x + 0.04, y + 0.04, 0.92, 0.92); box(c, 'rgba(0,0,0,.28)', x, y, 0.035, 1); box(c, 'rgba(0,0,0,.28)', x, y, 1, 0.035); }); },
  boiler(c, win) { each(win, (x, y) => { dot(c, 'rgba(90,30,10,.18)', x + dice(x, y), y + dice(x, y, 1), 0.3 * dice(x, y, 2) + 0.08); box(c, 'rgba(60,20,8,.30)', x, y, 0.04, 1); box(c, 'rgba(255,210,170,.22)', x + 0.04, y, 0.03, 1); for (const v of [0.3, 0.7]) dot(c, 'rgba(60,20,8,.45)', x + 0.14, y + v, 0.04); }, 1); },
  orbit(c, win) { each(win, (x, y) => { if (dice(x, y) < 0.3) box(c, 'rgba(90,110,190,.12)', x, y, 1, 1); box(c, 'rgba(70,84,160,.25)', x, y, 0.03, 1); box(c, 'rgba(70,84,160,.25)', x, y, 1, 0.03); }); },
};

const fan = (c, r, back, blade) => { dot(c, back, 0, 0, r); for (let i = 0; i < 6; i++) { c.save(); c.rotate(i * TAU / 6); leaf(c, blade, r * 0.5, 0, r * 0.4, 0.5); c.restore(); } dot(c, back, 0, 0, r * 0.2); };
const stripes = (c, w, h) => { c.save(); c.beginPath(); c.rect(-w / 2, -h / 2, w, h); c.clip(); box(c, '#22201c', -w, -h, w * 2, h * 2); c.fillStyle = '#ffc72e'; c.beginPath(); for (let x = -w - h; x < w; x += 0.4) { c.moveTo(x, h / 2); c.lineTo(x + 0.2, h / 2); c.lineTo(x + 0.2 + h, -h / 2); c.lineTo(x + h, -h / 2); } c.fill(); c.restore(); };
const sign = (c, wide, color, draw) => { for (const [w, a] of [[0.26, 0.16], [0.15, 0.3], [0.07, 1]]) { c.lineWidth = w * wide; c.globalAlpha = a; c.strokeStyle = color; c.lineCap = c.lineJoin = 'round'; c.beginPath(); draw(c); c.stroke(); } c.globalAlpha = 1; c.lineWidth = 0.025 * wide; c.strokeStyle = '#fff'; c.beginPath(); draw(c); c.stroke(); };
const SIGNS = [
  (c) => { c.arc(-0.05, 0.12, 0.42, 0, TAU); c.moveTo(0.25, -0.2); c.quadraticCurveTo(0.35, -0.5, 0.6, -0.42); }, // a bomb
  (c) => { c.moveTo(-0.5, 0); c.lineTo(0.5, 0); c.moveTo(0.1, -0.4); c.lineTo(0.5, 0); c.lineTo(0.1, 0.4); },
  (c) => { for (let i = 0; i <= 10; i++) { const r = i % 2 ? 0.24 : 0.55, a = i * TAU / 10 - TAU / 4; if (i) c.lineTo(Math.cos(a) * r, Math.sin(a) * r); else c.moveTo(Math.cos(a) * r, Math.sin(a) * r); } },
  (c) => { c.moveTo(0.12, -0.55); c.lineTo(-0.25, 0.08); c.lineTo(0.05, 0.08); c.lineTo(-0.12, 0.55); c.lineTo(0.27, -0.1); c.lineTo(-0.02, -0.1); c.closePath(); },
];

/** What stands on a solid block of wall w by h, drawn round its middle. */
export const BLOCK = {
  dock(c, w, h) {
    for (const x of [-1, 1]) for (const y of [-1, 1]) box(c, 'rgba(12,30,44,.55)', x * (w / 2 - 0.42) - 0.12, y * (h / 2 - 0.42) - 0.12, 0.24, 0.24);
    c.fillStyle = 'rgba(255,255,255,.92)'; plate(c, -0.62, -0.42, 1.24, 0.84, 0.08); c.fill();
    c.fillStyle = '#1d3344'; c.beginPath(); c.moveTo(-0.32, 0.02); c.lineTo(0, -0.28); c.lineTo(0.32, 0.02); c.lineTo(0.13, 0.02); c.lineTo(0.13, 0.28); c.lineTo(-0.13, 0.28); c.lineTo(-0.13, 0.02); c.fill();
  },
  depot(c, w, h) {
    c.save(); c.translate(0, -h / 2 + 0.5); stripes(c, w - 0.8, 0.26); c.restore(); c.save(); c.translate(0, h / 2 - 0.5); stripes(c, w - 0.8, 0.26); c.restore();
    c.save(); c.scale(0.62, 0.62); fan(c, 0.9, '#3a5a5c', '#a9d3cc'); c.strokeStyle = '#1f3d40'; c.lineWidth = 0.12; c.beginPath(); c.arc(0, 0, 0.95, 0, TAU); c.stroke(); c.restore();
  },
  garden(c, w, h, rnd) {
    const n = Math.max(1, Math.round((w - 1) * (h - 1) / 2));
    for (let i = 0; i < n; i++) { // round bushes, lit from the upper left
      const x = n > 1 ? (rnd() - 0.5) * (w - 1.4) : 0, y = n > 1 ? (i / (n - 1) - 0.5) * (h - 1.5) : 0, r = 0.55 + rnd() * 0.14;
      dot(c, 'rgba(10,50,25,.45)', x + 0.12, y + 0.12, r); dot(c, '#2a7a38', x, y, r); dot(c, '#4db155', x - 0.08, y - 0.09, r * 0.76); dot(c, '#86d86e', x - 0.17, y - 0.19, r * 0.4);
      for (let k = 0; k < 5; k++) flower(c, x + (rnd() - 0.5) * r * 1.3, y + (rnd() - 0.5) * r * 1.3, 0.06, i % 2 ? '#fff' : '#ff86b8', '#ffd23f');
    }
  },
  cold(c, w, h, rnd) {
    for (let i = 0; i < 4; i++) { // blocks of clear ice, half buried in snow
      const x = (rnd() - 0.5) * (w - 1.1), y = (i / 3 - 0.5) * (h - 1.2), r = 0.3 + rnd() * 0.22; c.save(); c.translate(x, y); c.rotate(rnd() * TAU);
      box(c, 'rgba(40,110,160,.28)', -r + 0.07, -r + 0.07, r * 2, r * 2); box(c, '#a5defa', -r, -r, r * 2, r * 2); box(c, '#d9f3ff', -r, -r, r * 2, r * 0.5); box(c, 'rgba(255,255,255,.8)', -r * 0.7, -r * 0.7, r * 0.3, r * 1.1); c.restore();
    }
  },
  neon(c, w, h, rnd) {
    const i = Math.floor(rnd() * 4), k = Math.min(w, h) >= 3 ? 1.5 : 1;
    c.fillStyle = '#130e33'; plate(c, -0.82 * k, -0.78 * k, 1.64 * k, 1.56 * k, 0.16); c.fill();
    c.scale(k, k); sign(c, 1, ['#ff4fc3', '#40e8ff', '#ffd23f', '#7dff8a'][i], SIGNS[i]);
  },
  boiler(c, w, h) { // the boiler itself: a hatch with fire behind it
    const r = Math.min(w, h) / 2 - 0.36;
    dot(c, 'rgba(30,8,2,.5)', 0.07, 0.08, r + 0.08); dot(c, '#5b2a18', 0, 0, r + 0.05); dot(c, '#ff7a1c', 0, 0, r * 0.74); dot(c, '#ffc04a', 0, 0, r * 0.5); dot(c, '#fff2b8', 0, 0, r * 0.24);
    for (let i = 0; i < 4; i++) { c.save(); c.rotate(i * TAU / 8); box(c, '#5b2a18', -r * 0.8, -0.04, r * 1.6, 0.08); c.restore(); }
    for (let i = 0; i < 8; i++) dot(c, '#e8a070', Math.cos((i + 0.5) * TAU / 8) * r * 0.9, Math.sin((i + 0.5) * TAU / 8) * r * 0.9, 0.05);
  },
  orbit(c, w, h) { // solar cells round a dish
    if (h > 2) for (const s of [-1, 1]) for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const x = -0.62 + i * 0.63, y = s * (h / 2 - 0.55) + (j - 1) * 0.36 + 0.02; box(c, '#24348c', x, y, 0.6, 0.33); box(c, 'rgba(130,200,255,.6)', x, y, 0.6, 0.05); }
    const r = Math.min(0.62, h / 2 - 0.35);
    dot(c, 'rgba(30,40,100,.35)', 0.08, 0.09, r); dot(c, '#8e9bd0', 0, 0, r); dot(c, '#dfe6ff', -0.03, -0.03, r * 0.86); dot(c, '#aebae4', 0.03, 0.04, r * 0.6); dot(c, '#38c8ff', 0, 0, r * 0.2);
  },
};

/** Small things on walls one tile wide, drawn round the middle of a tile with the wall running left to right. */
export const DETAIL = {
  dock(c) { c.fillStyle = 'rgba(255,255,255,.85)'; plate(c, -0.3, -0.15, 0.6, 0.3, 0.05); c.fill(); box(c, '#1d3344', -0.2, -0.05, 0.4, 0.1); },
  depot(c) { stripes(c, 0.9, 0.24); },
  garden(c, rnd) { flower(c, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.2, 0.13, rnd() < 0.5 ? '#ff6fa8' : '#fff', '#ffd23f'); },
  cold(c) { c.save(); c.scale(0.8, 0.8); for (let i = 0; i < 3; i++) { c.rotate(TAU / 6); line(c, '#6fc4ee', 0.05, -0.28, 0, 0.28, 0); } c.restore(); },
  neon(c, rnd) { sign(c, 0.7, rnd() < 0.5 ? '#40e8ff' : '#ff4fc3', (q) => { for (const x of [-0.24, 0, 0.24]) { q.moveTo(x - 0.05, -0.13); q.lineTo(x + 0.08, 0); q.lineTo(x - 0.05, 0.13); } }); },
  boiler(c) { box(c, '#4a2214', -0.3, -0.18, 0.6, 0.36); for (const x of [-0.18, 0, 0.18]) box(c, '#ff9a35', x - 0.045, -0.13, 0.09, 0.26); },
  orbit(c, rnd) { box(c, 'rgba(60,74,150,.45)', -0.32, -0.12, 0.64, 0.24); for (const x of [-0.2, 0, 0.2]) dot(c, rnd() < 0.4 ? '#ffb347' : '#38c8ff', x, 0, 0.05); },
};

/** Sides of the walls, `h` tall and one tile wide, in greys: each arena gives them its own colour. */
export const FACE = {
  panel(c, h) { box(c, '#e9e9e9', -1, -1, 3, 4); box(c, 'rgba(0,0,0,.28)', -1, h * 0.62, 3, 0.035); box(c, 'rgba(255,255,255,.7)', -1, h * 0.62 + 0.035, 3, 0.02); box(c, 'rgba(0,0,0,.24)', 0, 0, 0.03, h); for (const x of [0.12, 0.88]) dot(c, 'rgba(0,0,0,.28)', x, h * 0.76, 0.03); },
  ribs(c, h) { box(c, '#e4e4e4', -1, -1, 3, 4); for (let x = 0; x < 1; x += 0.2) { box(c, 'rgba(0,0,0,.24)', x + 0.1, 0, 0.08, h); box(c, 'rgba(255,255,255,.55)', x + 0.02, 0, 0.03, h); } box(c, 'rgba(0,0,0,.2)', -1, 0.1, 3, 0.03); },
  leaf(c, h) { box(c, '#b5b5b5', -1, -1, 3, 4); for (let k = 0; k < 46; k++) { const g = 150 + Math.floor(dice(k, 1) * 105); for (const o of [-1, 0, 1]) leaf(c, `rgb(${g},${g},${Math.floor(g * 0.8)})`, dice(k, 2) + o, dice(k, 3) * h, 0.12, dice(k, 4) * TAU); } },
  ice(c, h) { box(c, '#ececec', -1, -1, 3, 4); c.fillStyle = 'rgba(255,255,255,.95)'; c.beginPath(); c.moveTo(-1, -1); c.lineTo(-1, 0.16); for (let k = -4; k < 8; k++) { c.lineTo(k / 4 + 0.125, 0.18 + 0.2 * dice((k + 4) % 4, 7)); c.lineTo(k / 4 + 0.25, 0.14); } c.lineTo(2, -1); c.fill(); c.fillStyle = 'rgba(255,255,255,.4)'; c.beginPath(); c.moveTo(0.5, h); c.lineTo(0.8, 0.2); c.lineTo(0.95, 0.2); c.lineTo(0.62, h); c.fill(); },
  plate(c, h) { box(c, '#e2e2e2', -1, -1, 3, 4); for (const y of [0.33, 0.7]) { box(c, 'rgba(0,0,0,.4)', -1, y * h, 3, 0.05); box(c, 'rgba(255,255,255,.4)', -1, y * h + 0.05, 3, 0.025); } for (let x = 0.125; x < 1; x += 0.25) for (const y of [0.24, 0.8]) { dot(c, 'rgba(0,0,0,.4)', x + 0.015, y * h + 0.015, 0.035); dot(c, '#fff', x, y * h, 0.028); } },
};

/** What an arena stands on: a square of `size` tiles that repeats. drift: tiles per second it moves by; deep: how far below it seems to lie. */
export const AROUND = {
  water: { drift: [0.16, 0.1], paint(c, size, rnd, put, sky) {
    box(c, sky, 0, 0, size, size); c.lineCap = 'round';
    for (let i = 0; i < 34; i++) { const r = 0.6 + rnd() * 1.6, a = 0.05 + rnd() * 0.08, up = rnd() < 0.6; put(rnd() * size, rnd() * size, 3, () => { c.fillStyle = up ? `rgba(150,240,250,${a})` : `rgba(4,50,100,${a * 1.4})`; c.beginPath(); c.ellipse(0, 0, r * 1.4, r * 0.7, 0.2, 0, TAU); c.fill(); }); }
    for (let i = 0; i < 74; i++) { const l = 0.25 + rnd() * 0.6, a = 0.25 + rnd() * 0.5, w = 0.04 + rnd() * 0.05; put(rnd() * size, rnd() * size, 2, () => { c.strokeStyle = `rgba(214,250,255,${a})`; c.lineWidth = w; c.beginPath(); c.moveTo(-l, 0); c.quadraticCurveTo(-l / 2, -l * 0.45, 0, 0); c.quadraticCurveTo(l / 2, -l * 0.45, l, 0); c.stroke(); }); }
  } },
  meadow: { paint(c, size, rnd, put, sky) {
    box(c, sky, 0, 0, size, size); c.lineCap = 'round';
    for (let i = 0; i < 30; i++) { const r = 0.8 + rnd() * 1.4, up = rnd() < 0.5; put(rnd() * size, rnd() * size, 3, () => dot(c, up ? 'rgba(190,240,110,.12)' : 'rgba(10,80,40,.13)', 0, 0, r)); }
    for (let i = 0; i < 420; i++) { const h = 0.12 + rnd() * 0.2, up = rnd() < 0.4; put(rnd() * size, rnd() * size, 1, () => line(c, up ? 'rgba(200,245,120,.6)' : 'rgba(20,96,44,.45)', 0.035, -0.06, -h, 0, 0, 0.07, -h * 0.8)); }
    for (let i = 0; i < 46; i++) { const k = Math.floor(rnd() * 4), r = 0.09 + rnd() * 0.07; put(rnd() * size, rnd() * size, 1, () => { dot(c, 'rgba(10,70,30,.3)', 0.05, 0.06, r * 1.7); flower(c, 0, 0, r, ['#ffffff', '#ff7fb3', '#ffd23f', '#b98cff'][k], k === 2 ? '#ff9a2e' : '#ffe27a'); }); }
  } },
  snow: { paint(c, size, rnd, put, sky) {
    box(c, sky, 0, 0, size, size);
    for (let i = 0; i < 40; i++) { const r = 0.8 + rnd() * 1.8, up = rnd() < 0.5; put(rnd() * size, rnd() * size, 4, () => { c.fillStyle = up ? 'rgba(255,255,255,.35)' : 'rgba(80,150,205,.14)'; c.beginPath(); c.ellipse(0, 0, r * 1.5, r * 0.6, -0.15, 0, TAU); c.fill(); }); }
    for (let i = 0; i < 90; i++) { const r = 0.02 + rnd() * 0.04; put(rnd() * size, rnd() * size, 1, () => dot(c, 'rgba(255,255,255,.95)', 0, 0, r)); }
    for (let i = 0; i < 7; i++) { const s = 0.5 + rnd() * 0.5, a = rnd() * TAU; put(rnd() * size, rnd() * size, 2, () => { c.rotate(a); c.fillStyle = '#8fd0f0'; c.beginPath(); c.moveTo(-s, 0.1); c.lineTo(-s * 0.2, -s * 0.6); c.lineTo(s, -0.1); c.lineTo(s * 0.2, s * 0.6); c.fill(); c.fillStyle = '#c9ecfc'; c.beginPath(); c.moveTo(-s, 0.1); c.lineTo(-s * 0.2, -s * 0.6); c.lineTo(s * 0.1, 0); c.fill(); }); }
  } },
  grid: { deep: 0.35, paint(c, size, rnd, put, sky) {
    box(c, sky, 0, 0, size, size);
    for (let i = 0; i < 16; i++) { const r = 1 + rnd() * 2, k = rnd() < 0.5; put(rnd() * size, rnd() * size, 3, () => { const g = c.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, k ? 'rgba(255,60,190,.20)' : 'rgba(50,130,255,.20)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(-r, -r, 2 * r, 2 * r); }); }
    for (const [w, a] of [[0.22, 0.10], [0.11, 0.18], [0.04, 0.85]]) for (let k = 0; k < size; k += 2) for (const o of k ? [0] : [0, size]) { box(c, `rgba(255,79,195,${a})`, 0, k + o - w / 2, size, w); box(c, `rgba(80,140,255,${a})`, k + o - w / 2, 0, w, size); }
  } },
  lava: { drift: [0.07, 0.05], paint(c, size, rnd, put, sky) {
    box(c, '#ff8a1f', 0, 0, size, size);
    for (let i = 0; i < 30; i++) { const r = 0.5 + rnd() * 1; put(rnd() * size, rnd() * size, 2, () => dot(c, 'rgba(255,226,110,.30)', 0, 0, r)); }
    const n = 7, at = (i, j, k) => (dice((i + n) % n, (j + n) % n, k) - 0.5) * 0.62; // slabs of crust with fire between them
    for (let j = -1; j <= n; j++) for (let i = -1; i <= n; i++) {
      const s = size / n, x = (i + 0.5 + at(i, j, 1)) * s, y = (j + 0.5 + at(i, j, 2)) * s, pts = [];
      for (let k = 0; k < 9; k++) { const a = k * TAU / 9, r = s * (0.44 + 0.17 * dice((i + n) % n, (j + n) % n, k + 5)); pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); }
      const shape = (g) => { c.beginPath(); for (const [u, v] of pts) c.lineTo(x + (u - x) * g, y + (v - y) * g); c.closePath(); };
      shape(1.08); c.fillStyle = 'rgba(200,40,8,.55)'; c.fill(); shape(1); c.fillStyle = '#5e1c12'; c.fill(); shape(0.86); c.fillStyle = sky; c.fill(); shape(0.45); c.fillStyle = 'rgba(255,255,255,.05)'; c.fill();
    }
  } },
  space: { deep: 0.72, drift: [0.05, 0.02], paint(c, size, rnd, put, sky) {
    box(c, sky, 0, 0, size, size);
    for (let i = 0; i < 22; i++) { const r = 1.4 + rnd() * 2.4, k = ['120,60,220', '40,110,240', '230,70,170'][i % 3], a = 0.10 + rnd() * 0.13; put(rnd() * size, rnd() * size, 4, () => { const g = c.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, `rgba(${k},${a})`); g.addColorStop(1, `rgba(${k},0)`); c.fillStyle = g; c.fillRect(-r, -r, 2 * r, 2 * r); }); }
    for (let i = 0; i < 260; i++) { const r = 0.012 + rnd() * rnd() * 0.05, a = 0.4 + rnd() * 0.6; put(rnd() * size, rnd() * size, 1, () => dot(c, `rgba(255,255,255,${a})`, 0, 0, r)); }
    for (let i = 0; i < 9; i++) { const l = 0.18 + rnd() * 0.2, warm = rnd() < 0.4; put(rnd() * size, rnd() * size, 1, () => { c.fillStyle = warm ? '#ffe7a8' : '#c8ecff'; c.beginPath(); for (let k = 0; k < 8; k++) { const a = k * TAU / 8, r = k % 2 ? l * 0.16 : l; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.fill(); }); }
    put(size * 0.3, size * 0.62, 2, () => { const g = c.createRadialGradient(-0.35, -0.35, 0.1, 0, 0, 1.1); g.addColorStop(0, '#ffd9a0'); g.addColorStop(0.6, '#f08a5a'); g.addColorStop(1, '#7a2f58'); dot(c, g, 0, 0, 1.05); c.strokeStyle = 'rgba(255,220,180,.75)'; c.lineWidth = 0.12; c.beginPath(); c.ellipse(0, 0, 1.75, 0.42, -0.3, 0.12 * TAU - 0.55, TAU * 0.62); c.stroke(); });
    put(size * 0.78, size * 0.2, 1, () => { dot(c, '#cfd6f0', 0, 0, 0.5); dot(c, '#a4add6', 0.15, 0.1, 0.13); dot(c, '#a4add6', -0.2, -0.12, 0.09); dot(c, '#a4add6', -0.08, 0.26, 0.07); });
  } },
};
