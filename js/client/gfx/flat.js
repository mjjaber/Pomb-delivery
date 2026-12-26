// The plain renderer, for the few devices without WebGL2: the same arena seen straight from above, drawn with the
// browser's 2D canvas. Same methods as Gfx, same camera, the same information on screen, none of the lighting.
//
// Floor, walls, boxes, couriers and lettering are painted once and then only copied, so a frame costs little even where
// the processor has to do the drawing. One unit on the canvas is one tile, unless it says pixels.

import { EV, COLORS, HATS, PLAY, FLOOR, WALL, BLAST_R, PAD_CD, PAD_CHASE, DROP_TIME, BELT_SPEED, NO_RETURN, SCAN_EVERY, GHOST_CLEAR } from '../../shared/const.js';
import { drawPower, drawEmote } from './faces.js';
import { themeOf, shadeOf, blocksOf } from './themes.js';
import { BELT_X, BELT_Y, raycast, sees, visPoly } from '../../shared/level.js';

const TAU = Math.PI * 2, TOP = -TAU / 4;
const INK = '#1d1646', PAPER = '#ffffff', RED = '#f0304a', BLUE = '#2f6bff', NAVY = '#1f3a5f', SKY = '#8fc7ff', GOLD = '#ffd23f', ORANGE = '#ff7a1a';
const KRAFT = '#cfa46a', LIGHT = '#e9c997', DARK = '#a97c46', DEEP = '#6e4d28', TAPE = '#f4e3b4', RUBBER = '#3b3a36', GREY = '#8d8a80';
const TABLE = '#3f2fb8', NIGHT = '#101a26';
const UI = 'Fredoka, "Arial Narrow", sans-serif', STENCIL = '"Lilita One", "Arial Narrow", Impact, sans-serif';
const PAIRS = [['A', BLUE], ['B', '#1f8a4c'], ['C', '#6d4a9c']];
const FAKE = { text: 'FAKE', color: INK }, HIDDEN = { text: 'HIDDEN', color: BLUE }, KEEP_IT = { text: 'NO RETURNS', color: RED }; // rubber stamps
const drawPower2 = (g, kind) => drawPower(g, kind, 0.5), drawMood = (g, n) => drawEmote(g, n, 0.4);
const SOLID = [], DASHED = [0.26, 0.17], SIDES = [-1, 1];

const PIXELS = { auto: 1.5, high: 2, medium: 1.25, low: 1 }; // canvas pixels per CSS pixel, at most...
const FINE = 80; // ...and per tile: a huge screen need not mean a huge picture of the arena in memory
const KEEP = { upright: { side: 96, top: 186, bottom: 340 }, sideways: { side: 250, top: 110, bottom: 120 }, pc: { side: 150, top: 150, bottom: 130 } };
const RIM = 1.4; // the camera stops where a courier this far from the rim is that close to the edge of the screen, see index.js
const LEAN = 0.53; // the other renderer's camera leans: one tile up in the air is this much further up the screen

// --- shapes ----------------------------------------------------------------------------------------------------------

function ink(g, fill, line = 0, color = INK) {
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (line) { g.lineWidth = line; g.strokeStyle = color; g.stroke(); }
}
function oval(g, x, y, rx, ry, fill, line, color) { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); ink(g, fill, line, color); }
function disc(g, x, y, r, fill, line, color) { oval(g, x, y, r, r, fill, line, color); }
function bar(g, x, y, w, h, fill, line, color) { g.beginPath(); g.rect(x, y, w, h); ink(g, fill, line, color); }
function star(g, x, y, n, out, inner, fill, line, color) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) { const a = i * Math.PI / n, r = i % 2 ? inner : out; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
  g.closePath(); ink(g, fill, line, color);
}
function letter(g, text, size, color, y) {
  g.fillStyle = color; g.font = `900 ${size}px ${STENCIL}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 0, y);
}
function sheet(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; }

const wall = (L, x, y) => x >= 0 && y >= 0 && x < L.w && y < L.h && L.cell[y * L.w + x] === WALL;
const each = (L, kind, fn) => { for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (L.cell[y * L.w + x] === kind) fn(x, y); };
const between = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));

// --- painted once ----------------------------------------------------------------------------------------------------

/** Hats from above, on a head that looks to the right. */
const HAT = {
  cap(g) { oval(g, -0.31, 0, 0.13, 0.19, NAVY, 0.04); disc(g, -0.08, 0, 0.25, BLUE, 0.045); disc(g, -0.08, 0, 0.045, PAPER); }, // worn backwards
  beanie(g) { disc(g, -0.08, 0, 0.28, '#2a8f86', 0.045); disc(g, -0.08, 0, 0.19, null, 0.05, '#7fd0c4'); disc(g, -0.08, 0, 0.1, PAPER, 0.035); },
  hardhat(g) { oval(g, -0.04, 0, 0.31, 0.27, GOLD, 0.045); for (const y of [-0.12, -0.02, 0.08]) bar(g, -0.26, y, 0.4, 0.04, '#c99a12'); },
  propeller(g) { disc(g, -0.08, 0, 0.26, '#1f8a4c', 0.045); star(g, -0.08, 0, 2, 0.26, 0.12, GOLD); oval(g, -0.08, 0, 0.055, 0.36, PAPER, 0.035); disc(g, -0.08, 0, 0.06, INK); },
  tophat(g) { disc(g, -0.08, 0, 0.31, '#3d3a35', 0.045); disc(g, -0.08, 0, 0.2, '#24221f', 0.05, PAPER); },
  headphones(g) { bar(g, -0.13, -0.36, 0.12, 0.72, '#e6e0d2', 0.04); for (const y of [-0.38, 0.38]) oval(g, -0.07, y, 0.15, 0.085, INK, 0.03, PAPER); },
  crown(g) { star(g, -0.08, 0, 7, 0.31, 0.2, GOLD, 0.045); disc(g, -0.08, 0, 0.13, '#a8780c', 0.035); },
  chef(g) { for (let a = 0; a < 6; a++) disc(g, -0.09 + Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0.13, PAPER, 0.04); disc(g, -0.09, 0, 0.17, PAPER); disc(g, -0.09, 0, 0.06, null, 0.03, '#c9bfa8'); },
  cone(g) { bar(g, -0.33, -0.26, 0.5, 0.52, ORANGE, 0.045); disc(g, -0.08, 0, 0.19, PAPER); disc(g, -0.08, 0, 0.12, ORANGE); disc(g, -0.08, 0, 0.045, INK); },
  cowboy(g) { oval(g, -0.08, 0, 0.24, 0.42, '#8a5a2b', 0.045); oval(g, -0.08, 0, 0.17, 0.16, '#b57e45', 0.035); bar(g, -0.18, -0.02, 0.2, 0.04, DEEP); },
};

function paintCourier(g, color, hat) {
  disc(g, 0, 0, 0.42, COLORS[color].hex, 0.065);
  for (const s of SIDES) { oval(g, 0.235, s * 0.15, 0.1, 0.125, '#fff', 0.03); disc(g, 0.275, s * 0.14, 0.055, INK); }
  HAT[HATS[hat]](g);
}
function paintBox(g) {
  bar(g, -0.44, -0.3, 0.88, 0.78, DARK, 0.05, DEEP); bar(g, -0.44, -0.45, 0.88, 0.78, '#dcb67f', 0.05, DEEP);
  bar(g, -0.12, -0.425, 0.22, 0.73, TAPE); bar(g, 0.12, 0.02, 0.22, 0.18, PAPER); bar(g, 0.15, 0.1, 0.16, 0.035, INK);
}
function paintPad(g, name, hue) { disc(g, 0, 0, 0.62, hue, 0.05, PAPER); disc(g, 0, 0, 0.46, PAPER); disc(g, 0, 0, 0.36, null, 0.05, hue); letter(g, name, 0.5, hue, 0.03); }
function paintPlate(g, n) { disc(g, 0, 0, 0.4, PAPER, 0.06); letter(g, n, 0.62, INK, 0.04); }

/** The ground in its arena's colour, with the walls' shadows on it. */
function paintFloor(g, L) {
  const theme = themeOf(L);
  g.fillStyle = 'rgba(12, 26, 40, .4)';
  for (const kind of [FLOOR, WALL]) each(L, kind, (x, y) => g.fillRect(x + 0.35, y + 0.5, 1, 1));
  each(L, FLOOR, (x, y) => { g.fillStyle = theme.floor; g.fillRect(x, y, 1, 1); if ((x + y) & 1) { g.fillStyle = 'rgba(255, 255, 255, .1)'; g.fillRect(x, y, 1, 1); } });
  each(L, FLOOR, (x, y) => {
    const d = L.belt[y * L.w + x], along = BELT_X[d] !== 0;
    if (d) { bar(g, x, y, 1, 1, RUBBER); for (const s of [0, 0.94]) bar(g, along ? x : x + s, along ? y + s : y, along ? 1 : 0.06, along ? 0.06 : 1, DARK); }
    g.fillStyle = 'rgba(70, 44, 16, .28)';
    if (wall(L, x, y - 1)) g.fillRect(x, y, 1, 0.42);
    if (wall(L, x - 1, y)) g.fillRect(x, y, 0.2, 1);
  });
}

/** Corrugated walls: a strip of their near side, pale tops, dark cut edges, and a stencil where there is room for one. */
function paintWalls(g, L) {
  const theme = themeOf(L), blocks = blocksOf(L), card = theme.face === 'card', of = (list, x, y) => shadeOf(list, blocks[y * L.w + x]);
  each(L, WALL, (x, y) => {
    if (wall(L, x, y + 1)) return;
    bar(g, x, y + 1, 1, 0.2, of(theme.side, x, y)); g.fillStyle = 'rgba(0, 0, 0, .3)'; g.fillRect(x, y + 1, 1, 0.2);
  });
  each(L, WALL, (x, y) => bar(g, x, y, 1, 1, of(theme.wall, x, y)));
  g.lineCap = 'square'; g.beginPath();
  each(L, WALL, (x, y) => {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (wall(L, x + dx, y + dy)) continue;
      const cx = x + 0.5 + dx * 0.455, cy = y + 0.5 + dy * 0.455;
      g.moveTo(cx - dy * 0.455, cy - dx * 0.455); g.lineTo(cx + dy * 0.455, cy + dx * 0.455);
    }
  });
  ink(g, null, 0.09, theme.trim);
  if (!card) return;
  const room = (x, y, w) => { for (let i = 0; i < w * 2; i++) if (!wall(L, x + i % w, y + (i / w | 0))) return false; return true; };
  g.globalAlpha = 0.5;
  each(L, WALL, (x, y) => {
    if (wall(L, x - 1, y) || wall(L, x, y - 1) || !room(x, y, 2)) return; // one per block, from its corner
    const wide = room(x, y, 4);
    g.save(); g.translate(x + (wide ? 2 : 1), y + 1); letter(g, wide ? 'FRAGILE' : '\u2191\u2191', wide ? 1.05 : 0.9, DARK, 0.05); g.restore();
  });
}

// --- signs that something just happened ----------------------------------------------------------------------------------

const ease = (u) => 1 - (1 - u) ** 3;
const ring = (color) => ({ life: 0.4, draw(g, m, u) { disc(g, m.x, m.y, 0.4 + 0.7 * ease(u), null, 0.18 - 0.16 * u, color); } });
const bits = (color) => ({ life: 0.35, over: true, draw(g, m, u) {
  for (let i = 0; i < 9; i++) {
    const r = (0.35 + 0.17 * (i % 4)) * (0.4 + 1.5 * ease(u)), s = 0.2 * (1 - 0.6 * u);
    bar(g, m.x + Math.cos(i * 2.4) * r - s / 2, m.y + Math.sin(i * 2.4) * r - s / 2, s, s * 0.7, color, 0.03);
  }
} });
const tick = { draw(g, m, u, view) { disc(g, m.x, m.y, 0.4 + 8.4 * (view.now - m.t), null, 0.055, PAPER); } };
const dash = { life: 0.3, draw(g, m, u, view) { // a tail that catches up with whoever left it
  const dx = Math.cos(m.ang), dy = Math.sin(m.ang), far = raycast(view.level, view.dyn, m.x, m.y, dx, dy, 2.6), from = far * u * u;
  const x = m.x + dx * far * ease(u), y = m.y + dy * far * ease(u);
  g.beginPath(); g.moveTo(m.x + dx * from, m.y + dy * from); g.lineTo(x - dy * 0.34, y + dx * 0.34); g.lineTo(x + dy * 0.34, y - dx * 0.34); ink(g, PAPER);
} };
const blast = { life: 0.5, over: true, draw(g, m, u, view, flat) { // over exactly the floor it reaches
  g.save(); flat.reach(view, m.x, m.y); g.clip(); g.globalAlpha = (1 - u) ** 1.5;
  disc(g, m.x, m.y, BLAST_R, ORANGE); disc(g, m.x, m.y, BLAST_R * ease(u), GOLD, 0.22, PAPER); g.restore();
  g.globalAlpha = 1 - u; star(g, m.x, m.y, 11, BLAST_R * (0.4 + 0.4 * ease(u)), BLAST_R * (0.25 + 0.2 * ease(u)), '#fff', 0.09, RED);
} };
const SIGNS = {
  [EV.PASS]: ring(GOLD), [EV.TP]: ring(PAPER), [EV.ARM]: ring(PAPER), [EV.SNARE]: ring(PAPER), [EV.BACK]: ring(PAPER), [EV.POWER]: ring(GOLD),
  [EV.DASH]: dash, [EV.SMASH]: bits(LIGHT), [EV.BASH]: bits(SKY), [EV.POP]: bits(PAPER), [EV.BOOM]: blast,
};

// --- the renderer ----------------------------------------------------------------------------------------------------

export class Flat {
  constructor(canvas, { quality = 'auto', calm = false, touch = false } = {}) {
    this.canvas = canvas; this.g = canvas.getContext('2d', { alpha: false });
    this.quality = quality; this.calm = calm; this.touch = touch;
    this.w = this.h = this.scale = 1; // the picture in CSS pixels, and canvas pixels to each of them
    this.k = this.ox = this.oy = 0; // canvas pixels per tile, and where tile (0, 0) begins
    this.dirty = true; this.ready = false; this.slow = 0; this.eased = false; this.lastT = 0; this.shake = 0;
    this.arenas = new Map(); this.pics = new Map(); this.painted = 0; // the size of a tile in these pictures
    this.poly = new Float32Array(1024); this.at = { x: 0, y: 0, on: false };
    this.marks = Array.from({ length: 32 }, () => ({ sign: tick, x: 0, y: 0, ang: 0, t: -9, life: 1 })); this.marked = 0;
    this.moodT = new Float64Array(10).fill(-9); this.moodN = new Uint8Array(10);
    this.scars = Array.from({ length: 10 }, () => ({ x: 0, y: 0, turn: -2 })); this.scarred = 0;
    this.loads = Array.from({ length: 12 }, () => ({ c: null, b: null, key: null, ticks: 0 })); this.loaded = 0;
    this.stats = { fps: 60, ms: 0, scale: 1, tier: quality, calls: 0 };
    document.fonts?.ready?.then(() => { this.painted = 0; this.dirty = true; }, () => {}); // paint the lettering again once the real fonts are in
  }

  setQuality(q) { this.quality = this.stats.tier = q; this.eased = false; this.dirty = true; }
  setCalm(on) { this.calm = on; }
  resize() { this.dirty = true; }

  /** As many tiles across as the other renderer shows, each a whole number of pixels, so that pictures are copied and not resampled. */
  measure() {
    const box = this.canvas.getBoundingClientRect(), short = Math.min(box.width, box.height) || 1;
    const tile = short / Math.min(this.touch || short < 600 ? 10.5 : 14, Math.max(8, short / 34)); // CSS pixels
    const fine = Math.min(window.devicePixelRatio || 1, this.eased ? 1 : PIXELS[this.quality] || 1.5, FINE / tile), k = Math.max(8, Math.round(tile * fine));
    this.dirty = false; this.w = Math.max(1, box.width); this.h = Math.max(1, box.height); this.scale = this.stats.scale = fine;
    this.canvas.width = Math.round(this.w * fine); this.canvas.height = Math.round(this.h * fine);
    this.k = k;
    if (k === this.painted) return;
    this.painted = k; this.pics.clear();
    for (const L of this.arenas.keys()) this.forget(L);
  }

  /** Paint an arena ahead of time. */
  prepare(L) { if (this.dirty) this.measure(); this.arena(L); return true; }

  arena(L) {
    let a = this.arenas.get(L);
    if (a) return a;
    if (this.arenas.size > 1) this.forget(this.arenas.keys().next().value);
    const { k } = this;
    const layer = (paint) => { const c = sheet((L.w + 2) * k, (L.h + 2) * k), g = c.getContext('2d'); g.setTransform(k, 0, 0, k, k, k); paint(g, L); return c; };
    this.arenas.set(L, a = { floor: layer(paintFloor), walls: layer(paintWalls), belts: [] });
    each(L, FLOOR, (x, y) => { const d = L.belt[y * L.w + x]; if (d) a.belts.push(x + 0.5, y + 0.5, BELT_X[d], BELT_Y[d]); });
    return a;
  }

  forget(L) { const a = this.arenas.get(L); a.floor.width = a.walls.width = 0; this.arenas.delete(L); } // phones are slow to take the memory back

  /** Put a small picture at (x, y), painted the first time it is needed. key: a number of its own; size in tiles. */
  pic(key, size, x, y, zoom, paint, a, b) {
    const { k, pics } = this;
    let c = pics.get(key);
    if (!c) {
      const n = Math.ceil(size * k / 2) * 2, g = (c = sheet(n, n)).getContext('2d');
      g.setTransform(k, 0, 0, k, n / 2, n / 2); paint(g, a, b); pics.set(key, c);
    }
    const s = c.width / k * zoom;
    this.g.drawImage(c, x - s / 2, y - s / 2, s, s);
  }

  /** Put a name or a rubber stamp under (x, y), in pixels. Returns where the next one may go. */
  print(what, x, y) {
    const { g, pics, scale: s } = this;
    let c = pics.get(what);
    if (!c) {
      const stamp = what.text, text = stamp || what;
      if (pics.size > 90) pics.clear(); // names come from other people: there is no end to them
      g.font = `700 ${15 * s}px ${UI}`;
      const q = (c = sheet(g.measureText(text).width + 14 * s, 22 * s)).getContext('2d'), w = c.width, h = c.height;
      q.font = g.font; q.textAlign = 'center'; q.textBaseline = 'middle'; q.lineJoin = 'round';
      if (stamp) { bar(q, s, s, w - 2 * s, h - 2 * s, PAPER, 2 * s); bar(q, 3 * s, 3 * s, w - 6 * s, h - 6 * s, null, 1.5 * s, what.color); }
      else { q.lineWidth = 4.5 * s; q.strokeStyle = INK; q.strokeText(text, w / 2, h / 2 + s); }
      q.fillStyle = stamp ? what.color : PAPER; q.fillText(text, w / 2, h / 2 + s);
      pics.set(what, c);
    }
    g.drawImage(c, x - (c.width >> 1), y);
    return y + c.height;
  }

  // --- camera ----------------------------------------------------------------------------------------------------------

  /**
   * On upright phones thumbs cover the bottom, so I sit a little above the middle. Near the rim the camera stays behind, to
   * show the arena rather than the table. Behind the title the chase goes where the label leaves room for it.
   */
  camera(view) {
    const { w, h, scale } = this, L = view.level, tile = this.k / scale, tall = h > w, title = view.mode === 'attract';
    let x = w / 2 * (title && !tall && w >= 900 ? 1.38 : 1) - view.cam.x * tile, y = h / 2 * (tall ? (title ? 1.16 : 0.83) : 0.98) - view.cam.y * tile;
    if (!title) {
      const keep = this.touch ? (tall ? KEEP.upright : KEEP.sideways) : KEEP.pc;
      x = between(x, w - keep.side + (RIM - L.w) * tile, keep.side - RIM * tile);
      y = between(y, h - keep.bottom + (RIM - L.h) * tile, keep.top - RIM * tile);
    }
    const s = this.calm ? 0 : this.shake * tile, t = view.now * 38;
    this.ox = Math.round((x - Math.sin(t * 1.3) * s) * scale); this.oy = Math.round((y - Math.cos(t * 1.7) * s) * scale);
  }

  project(x, y, h, out) {
    out.x = (x * this.k + this.ox) / this.scale; out.y = ((y - h * LEAN) * this.k + this.oy) / this.scale;
    out.on = out.x >= 0 && out.y >= 0 && out.x <= this.w && out.y <= this.h;
    return out;
  }

  unproject(px, py, out) { out.x = (px * this.scale - this.ox) / this.k; out.y = (py * this.scale - this.oy) / this.k; return out; }

  // --- one frame ---------------------------------------------------------------------------------------------------------

  draw(view) {
    const L = view.level, t0 = performance.now();
    if (!L || !view.dyn) return;
    if (this.dirty) this.measure();
    let me = null;
    for (const c of view.chars) if (c.mine && !c.decoy && c.here) me = c;
    this.gather(view);
    this.happened(view, me);
    this.camera(view);
    const { g, k, ox, oy } = this, art = this.arena(L);
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.lineJoin = 'round'; g.lineCap = 'butt'; g.setLineDash(SOLID);
    g.fillStyle = view.level ? themeOf(view.level).sky : TABLE; g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(art.floor, ox - k, oy - k);
    g.setTransform(k, 0, 0, k, ox, oy);
    this.floor(view, art);
    for (let i = 0; i < this.loaded; i++) this.zone(view, this.loads[i].c, this.loads[i].b.heat);
    if (view.fog) { // everything I cannot see goes dark, but the walls stay readable
      this.reach(view, (me || view.cam).x, (me || view.cam).y, 30);
      g.rect(0, 0, L.w, L.h); g.globalAlpha = 0.55; g.fillStyle = NIGHT; g.fill('evenodd'); g.globalAlpha = 1;
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(art.walls, ox - k, oy - k); g.setTransform(k, 0, 0, k, ox, oy);
    for (const c of view.crates) if (c.k > 0.02) this.pic(1100, 1, c.x, c.y, c.k, paintBox);
    for (const d of view.doors) this.door(L.doors[d.id], d);
    this.targets(view);
    for (const p of view.gifts) this.pic(1300 + p.kind, 1.3, p.x, p.y, 1 + 0.06 * Math.sin(view.now * 4), drawPower2, p.kind);
    this.signs(view, false);
    this.couriers(view, me);
    this.bombs(view);
    this.signs(view, true);
    for (const c of view.chars) if (!c.decoy && c.here && c.vis > 0.3 && view.now - this.moodT[c.slot] < 1.8) this.pic(1310 + this.moodN[c.slot], 0.9, c.x, c.y - 1.15, 1, drawMood, this.moodN[c.slot]);
    this.tags(view, me);
    if (me && view.phase === PLAY) this.pointers(view, me);
    this.pace(view, t0);
  }

  /** Where frames come late, fewer pixels. The title draws every other frame on purpose: that does not count. */
  pace(view, t0) {
    const s = this.stats, gap = t0 - this.lastT;
    this.lastT = t0; this.ready = true;
    s.ms += (performance.now() - t0 - s.ms) * 0.05;
    if (gap > 0 && gap < 250) s.fps += (1000 / gap - s.fps) * 0.05;
    this.slow = view.mode === 'play' && view.phase === PLAY && s.fps < 40 ? this.slow + 1 : 0;
    if (this.slow > 60 && this.quality === 'auto' && !this.eased) this.eased = this.dirty = true;
  }

  courier(view, slot) { for (const c of view.chars) if (c.slot === slot && !c.decoy) return c; return null; }

  /** Who carries what: the bombs, and the cardboard ones of decoys. */
  gather(view) {
    this.loaded = 0;
    for (const b of view.bombs) { const c = this.courier(view, b.show); if (b.on && c && c.here) this.load(c, b, b.id); }
    for (const c of view.chars) if (c.twin) this.load(c, c.twin, c.key);
  }

  load(c, b, key) {
    const o = this.loads[this.loaded];
    if (!o) return;
    this.loaded++;
    // Every tick sends out a ring, in sight or not: what can be heard can also be seen.
    if (o.key === key && o.ticks !== b.ticks && !(c.mine && c.decoy)) this.mark(tick, c.x, c.y, b.last, Math.min(0.55, 1.9 * Math.max(0.1, b.next - b.last)));
    o.c = c; o.b = b; o.key = key; o.ticks = b.ticks;
  }

  // --- what just happened --------------------------------------------------------------------------------------------------

  mark(sign, x, y, t, life, ang = 0) {
    const m = this.marks[this.marked = (this.marked + 1) % this.marks.length];
    m.sign = sign; m.x = x; m.y = y; m.t = t; m.life = life; m.ang = ang;
  }

  /** What happens out of my sight does not show. A blast does: it is heard everywhere too. */
  show(view, me, sign, x, y, ang) {
    if (!view.fog || !me || sign === blast || sees(view.level, view.dyn, me.x, me.y, x, y)) this.mark(sign, x, y, view.now, sign.life, ang);
  }

  happened(view, me) {
    const L = view.level;
    for (const e of view.events) {
      if (e.type === EV.EMOTE) { this.moodT[e.slot] = view.now; this.moodN[e.slot] = e.n; }
      const sign = SIGNS[e.type], at = L.doors[e.door] || L.traps[e.trap] || e;
      if (!sign) continue;
      this.show(view, me, sign, at.x, at.y, e.ang);
      if (e.type === EV.TP) this.show(view, me, sign, e.x2, e.y2);
      if (sign !== blast) continue;
      const s = this.scars[this.scarred = (this.scarred + 1) % this.scars.length]; s.x = e.x; s.y = e.y; s.turn = view.turn;
      this.shake = Math.max(this.shake, 0.24 * Math.max(0, 1 - Math.hypot(e.x - view.cam.x, e.y - view.cam.y) / 16));
    }
    this.shake *= Math.exp(-view.dt * 9); if (this.shake < 0.003) this.shake = 0;
  }

  /** over: those that lie above the couriers, or the others. */
  signs(view, over) {
    const { g } = this;
    for (const m of this.marks) {
      const u = (view.now - m.t) / m.life;
      if (!!m.sign.over !== over || u < 0 || u >= 1) continue;
      g.globalAlpha = 1 - u * u; m.sign.draw(g, m, u, view, this);
    }
    g.globalAlpha = 1;
  }

  // --- the floor -------------------------------------------------------------------------------------------------------------

  floor(view, art) {
    const { g } = this, L = view.level, on = ((view.now * BELT_SPEED) % 1 - 0.5) * 0.8;
    g.beginPath();
    for (let i = 0; i < art.belts.length; i += 4) {
      const dx = art.belts[i + 2], dy = art.belts[i + 3], x = art.belts[i] + dx * on, y = art.belts[i + 1] + dy * on;
      g.moveTo(x - dx * 0.13 + dy * 0.24, y - dy * 0.13 + dx * 0.24); g.lineTo(x + dx * 0.13, y + dy * 0.13); g.lineTo(x - dx * 0.13 - dy * 0.24, y - dy * 0.13 - dx * 0.24);
    }
    ink(g, null, 0.09, '#a29d8e');
    g.globalAlpha = 0.3;
    for (const s of this.scars) if (s.turn === view.turn) { star(g, s.x, s.y, 9, 0.95, 0.6, INK); star(g, s.x, s.y, 7, 0.6, 0.4, INK); }
    g.globalAlpha = 1;
    for (const p of view.pads) {
      const wait = p.cd - (view.holding ? PAD_CD - PAD_CHASE : 0); // whoever carries a bomb may follow long before the others
      if (wait <= 0) { this.pic(1000 + p.pair, 1.36, p.x, p.y, 1, paintPad, PAIRS[p.pair][0], PAIRS[p.pair][1]); continue; }
      disc(g, p.x, p.y, 0.6, DARK, 0.06, DEEP); // closed: a lid, with a clock on it that runs down
      g.beginPath(); g.arc(p.x, p.y, 0.4, TOP, TOP + TAU * Math.min(1, wait / PAD_CD)); ink(g, null, 0.13, PAPER);
    }
    for (const t of view.traps) this.tape(view, L.traps[t.id], t);
  }

  /** Bare tape is harmless, hazard stripes in somebody's colour will hold me, a tick means it is mine. */
  tape(view, s, t) {
    const { g } = this, w = s.x1 - s.x0 - 0.14, h = s.y1 - s.y0 - 0.14, x = s.x0 + 0.07, y = s.y0 + 0.07;
    if (t.owner < 0) { g.globalAlpha = t.cd > 0 ? 0.2 : 0.6; bar(g, x, y, w, h, TAPE, 0.03, DARK); g.globalAlpha = 1; return; }
    const color = this.courier(view, t.owner)?.color || 0;
    if (t.owner === view.me) {
      bar(g, x, y, w, h, COLORS[color].hex, 0.07); g.beginPath();
      for (let cy = s.y0; cy < s.y1; cy++) for (let cx = s.x0; cx < s.x1; cx++) { g.moveTo(cx + 0.28, cy + 0.52); g.lineTo(cx + 0.44, cy + 0.68); g.lineTo(cx + 0.74, cy + 0.34); }
      ink(g, null, 0.24); ink(g, null, 0.12, PAPER);
      return;
    }
    g.save(); bar(g, x, y, w, h, COLORS[color].hex); g.clip(); g.beginPath();
    for (let i = -h; i < w; i += 0.44) { g.moveTo(x + i, y + h); g.lineTo(x + i + h, y); }
    ink(g, null, 0.16, COLORS[color].name === 'Black' ? PAPER : INK); g.restore(); bar(g, x, y, w, h, null, 0.07);
  }

  /** The floor a blast at (x, y) reaches, or an eye there sees, as the current path. */
  reach(view, x, y, range = BLAST_R) {
    const { g, poly } = this, n = visPoly(view.level, view.dyn, x, y, range, poly);
    g.beginPath();
    for (let i = 0; i < n; i++) g.lineTo(poly[i * 2], poly[i * 2 + 1]);
    g.closePath();
  }

  /** Under everybody who carries a bomb, real or cardboard: stand off it and a blast cannot hurt you. */
  zone(view, c, heat) {
    const { g } = this;
    if (c.vis <= 0 || (c.mine && c.decoy)) return;
    this.reach(view, c.x, c.y);
    g.globalAlpha = (c.mine ? 0.06 + 0.06 * heat : 0.13 + 0.18 * heat) * c.vis; ink(g, INK);
    g.globalAlpha = (c.mine ? 0.5 : 1) * c.vis; ink(g, null, 0.1);
    g.setLineDash(DASHED); ink(g, null, 0.07, !c.mine && heat > 0.55 ? RED : PAPER); g.setLineDash(SOLID);
    g.globalAlpha = 1;
  }

  // --- standing on it ----------------------------------------------------------------------------------------------------------

  /** A blue roller shutter with the seconds it stays shut; open, only its two posts show, grey while it rests. */
  door(s, d) {
    const { g } = this, len = s.across ? s.x1 - s.x0 : s.y1 - s.y0, post = d.cd > 0 && !d.shut ? GREY : NAVY;
    g.save(); g.translate(s.across ? s.x0 : s.x, s.across ? s.y : s.y0); if (!s.across) g.rotate(TAU / 4); // now x runs along the doorway
    if (d.k > 0.03) {
      bar(g, 0, -0.27, len * d.k, 0.54, BLUE, 0.07); g.beginPath();
      for (let i = 0.25; i < len * d.k; i += 0.25) { g.moveTo(i, -0.2); g.lineTo(i, 0.2); }
      ink(g, null, 0.04, '#7ea3d0');
    }
    bar(g, 0, -0.34, 0.16, 0.68, post, 0.04); bar(g, len - 0.16, -0.34, 0.16, 0.68, post, 0.04);
    g.restore();
    if (d.shut && d.left > 0) { const n = Math.min(9, Math.ceil(d.left)); this.pic(1200 + n, 0.9, s.x, s.y, 1, paintPlate, n); }
  }

  /** What the context button would do gets a frame, blue once it is set to slam. Knocked out: rings on all I may meddle with. */
  targets(view) {
    const { g } = this, L = view.level, a = view.action, beat = Math.sin(view.now * 9);
    if (a) {
      const t = a.type === 'arm' ? L.traps[a.id] : L.doors[a.id], out = a.latched ? 0.12 : 0.1 + 0.05 * beat;
      bar(g, t.x0 - out, t.y0 - out, t.x1 - t.x0 + out * 2, t.y1 - t.y0 + out * 2, null, 0.15); ink(g, null, 0.08, a.latched ? SKY : PAPER);
    }
    if (view.ghost < 1 || view.phase !== PLAY) return;
    for (const d of view.doors) if (!d.shut && d.cd <= 0) this.offer(view, L.doors[d.id], beat);
    for (const t of view.traps) if (t.owner < 0 && t.cd <= 0) this.offer(view, L.traps[t.id], beat);
    for (const c of view.crates) if (!c.up) this.offer(view, c, beat);
  }

  /** A ring where a tap would do something. Not where somebody is standing: the referee refuses that. */
  offer(view, s, beat) {
    for (const c of view.chars) if (c.here && !c.decoy && Math.hypot(c.x - s.x, c.y - s.y) < GHOST_CLEAR + 1) return;
    disc(this.g, s.x, s.y, 0.5 + 0.05 * beat, 'rgba(251, 246, 234, .35)', 0.17); ink(this.g, null, 0.09, PAPER);
  }

  // --- couriers and bombs --------------------------------------------------------------------------------------------------------

  couriers(view, me) {
    const { g } = this;
    for (const c of view.chars) if ((c.decoy || c.here) && c.vis > 0) { g.globalAlpha = 0.3 * c.vis; oval(g, c.x + 0.12, c.y + 0.16, 0.44, 0.42, INK); }
    g.globalAlpha = 1;
    if (me) this.myRing(view, me);
    for (const c of view.chars) {
      if (!(c.decoy || c.here) || c.vis <= 0) continue;
      const run = Math.min(1, c.speed);
      g.globalAlpha = c.vis * (c.decoy && c.mine ? 0.65 : 1);
      g.save(); g.translate(c.x, c.y); g.rotate(c.ang + Math.sin(c.walk * 5) * 0.13 * run); g.scale(1 + 0.09 * run, 1 - 0.05 * run); // waddling along
      this.pic(c.color * 16 + c.hat, 1, 0, 0, 1, paintCourier, c.color, c.hat); g.restore();
      if (c.shield > 0) disc(g, c.x, c.y, 0.72, 'rgba(110, 190, 255, .3)', 0.09, '#cfeaff');
      if (c.frozen > view.now) { g.beginPath(); bar(g, c.x - 0.5, c.y - 0.5, 1, 1, 'rgba(150, 230, 255, .6)', 0.07, '#ecffff'); }
      if (c.stun) for (let i = 0; i < 3; i++) { const a = view.now * 5 + i * TAU / 3; star(g, c.x + Math.cos(a) * 0.42, c.y - 0.3 + Math.sin(a) * 0.16, 4, 0.13, 0.055, GOLD, 0.03); }
    }
    g.globalAlpha = 1;
  }

  /** I always stand on a pale ring. It fills up white as my dash comes back, and turns to marching red dashes where a blast would reach me. */
  myRing(view, me) {
    const { g } = this;
    let hot = false;
    for (let i = 0; i < this.loaded; i++) {
      const { c } = this.loads[i];
      if (!c.mine && Math.hypot(c.x - me.x, c.y - me.y) < BLAST_R && sees(view.level, view.dyn, c.x, c.y, me.x, me.y)) hot = true;
    }
    disc(g, me.x, me.y, 0.6, null, 0.18); ink(g, null, 0.11, hot ? RED : '#b9b2a0');
    if (hot) { g.setLineDash(DASHED); g.lineDashOffset = -view.now * 0.6; ink(g, null, 0.11, PAPER); g.setLineDash(SOLID); g.lineDashOffset = 0; }
    else { g.beginPath(); g.arc(me.x, me.y, 0.6, TOP, TOP + TAU * Math.min(1, view.dash)); ink(g, null, 0.11, PAPER); }
  }

  bombs(view) {
    const { g } = this;
    for (let i = 0; i < this.loaded; i++) {
      const { c, b } = this.loads[i], hand = COLORS[c.color].hex;
      if (c.vis <= 0) continue;
      g.globalAlpha = c.vis * (c.decoy && c.mine ? 0.65 : 1);
      disc(g, c.x - 0.34, c.y - 0.44, 0.12, hand, 0.045); disc(g, c.x + 0.34, c.y - 0.44, 0.12, hand, 0.045);
      this.bomb(view, b, c.x, c.y - 0.6);
    }
    for (const b of view.bombs) {
      const c = b.on ? null : this.courier(view, b.slot);
      if (!c || !c.here || c.vis <= 0) continue;
      const u = Math.min(1, b.drop / DROP_TIME); // on its way down: a target round whoever gets it, closing in
      g.globalAlpha = c.vis;
      g.setLineDash(DASHED); disc(g, c.x, c.y, 0.6 + 1.1 * u, null, 0.15); ink(g, null, 0.09, RED); g.setLineDash(SOLID);
      this.bomb(view, b, c.x, c.y - 0.6 - 7 * u * u);
    }
    g.globalAlpha = 1;
  }

  /** Swells with every tick. Hot: red label, red rim. In the silent beat: small, with a thick white rim. */
  bomb(view, b, x, y) {
    const { g } = this, beat = b.on && !b.fizz ? Math.max(0, 1 - (view.now - b.last) / 0.14) : 0, hot = b.heat > 0.55 || b.fizz, r = b.fizz ? 0.27 : 0.31 * (1 + 0.22 * beat);
    g.beginPath(); g.moveTo(x + r * 0.5, y - r * 0.8); g.quadraticCurveTo(x + r * 0.8, y - r * 1.5, x + r * 1.3, y - r * 1.35); ink(g, null, 0.12); ink(g, null, 0.055, TAPE);
    if (!b.fizz) star(g, x + r * 1.3, y - r * 1.35, 5, 0.17 + 0.05 * Math.sin(view.now * 40), 0.07, GOLD, 0.03, RED);
    disc(g, x, y, r, INK, b.fizz ? 0.12 : 0.06, b.fizz || beat > 0.3 ? '#fff' : hot ? RED : '#57524a');
    bar(g, x - r * 0.55, y - r * 0.12, r * 1.1, r * 0.62, hot ? RED : PAPER, 0.03); oval(g, x - r * 0.35, y - r * 0.55, r * 0.26, r * 0.16, PAPER);
  }

  // --- names and pointers, in pixels ---------------------------------------------------------------------------------------------------

  /** Under their feet: names, what is special about them, and the stamps they have left where there is more than one to lose. */
  tags(view, me) {
    const { g, scale } = this;
    let giver = -1; // who may not have my bomb back yet
    if (view.holding) for (const b of view.bombs) if (b.slot === view.me && view.time < b.passT + NO_RETURN) giver = b.giver;
    g.setTransform(1, 0, 0, 1, 0, 0);
    for (const c of view.chars) {
      if (!(c.decoy || c.here) || c.vis <= 0) continue;
      const x = Math.round(c.x * this.k + this.ox);
      let y = Math.round((c.y + 0.56) * this.k + this.oy);
      g.globalAlpha = c.vis;
      if (!c.mine && c.name) y = this.print(c.name, x, y);
      if (c.mine && c.decoy) y = this.print(FAKE, x, y);
      if (c.slot === giver && !c.decoy) y = this.print(KEEP_IT, x, y);
      if (c === me && view.hidden > 0 && view.time > 2.5) { // off their scanner, for as long as the bar lasts
        y = this.print(HIDDEN, x, y + 6 * scale);
        bar(g, x - 20 * scale, y, 40 * scale, 4 * scale, INK, 2 * scale); bar(g, x - 20 * scale, y, 40 * scale * view.hidden, 4 * scale, PAPER);
      }
      if (view.stamps > 1 && !c.decoy) for (let i = 0; i < c.lives; i++) disc(g, x + (i - (c.lives - 1) / 2) * 11 * scale, y + 10 * scale, 3.6 * scale, PAPER, 2 * scale);
    }
    g.globalAlpha = 1;
  }

  /** Pins on a ring round me: bombs I cannot see and, while I carry one, the couriers my scanner found. */
  pointers(view, me) {
    const { g, scale, at } = this;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    if (view.holding) for (const b of view.blips) {
      let plain = false; // no need for a pin on somebody in plain sight
      for (const c of view.chars) if (c.color === b.color && !c.mine && (c.decoy || c.here) && c.vis > 0.5) plain = true;
      if (plain) continue;
      g.globalAlpha = between((SCAN_EVERY - view.now + b.at) / 0.9, 0, 1);
      this.pin(me, b.x, b.y, 12, COLORS[b.color].hex);
      for (const s of SIDES) { disc(g, at.x + s * 4.5, at.y, 4, '#fff', 1.2); disc(g, at.x + s * 4.5, at.y, 1.8, INK); }
    }
    g.globalAlpha = 1;
    for (const b of view.bombs) {
      if (!b.on || b.show === view.me || this.spotted(b.show)) continue;
      this.pin(me, b.x, b.y, 15 + 3 * Math.max(0, 1 - (view.now - b.last) / 0.16), PAPER);
      g.save(); g.translate(at.x, at.y); g.scale(26, 26); this.bomb(view, b, 0, 0.06); g.restore();
    }
  }

  /** Do I see this courier with a bomb? A decoy will do: a pin on the real one would give it away. */
  spotted(slot) {
    for (let i = 0; i < this.loaded; i++) {
      const { c } = this.loads[i];
      if (c.slot === slot && c.vis > 0.5 && this.project(c.x, c.y, 0, this.at).on) return true;
    }
    return false;
  }

  /** A drop with its point towards (x, y). Leaves its own place in `at`. */
  pin(me, x, y, r, color) {
    const { g, at } = this, px = this.project(x, y, 0, at).x, py = at.y;
    this.project(me.x, me.y, 0, at);
    const a = Math.atan2(py - at.y, px - at.x), far = Math.max(46, Math.min(Math.hypot(px - at.x, py - at.y) - r - 9, this.w * 0.33, this.h * 0.3));
    at.x += Math.cos(a) * far; at.y += Math.sin(a) * far;
    g.beginPath(); g.moveTo(at.x + Math.cos(a) * (r + 9), at.y + Math.sin(a) * (r + 9)); g.arc(at.x, at.y, r, a + 0.8, a - 0.8 + TAU); g.closePath();
    ink(g, null, 6); ink(g, color, 3, PAPER);
  }

  /** The same courier for the menus, looking at you. '' if it cannot be made. */
  portrait(color, hat, size = 96) {
    try {
      const c = sheet(size, size), g = c.getContext('2d');
      g.translate(size / 2, size / 2); g.scale(size, size); g.rotate(TAU / 4); paintCourier(g, color, hat);
      return c.toDataURL();
    } catch { return ''; }
  }
}
