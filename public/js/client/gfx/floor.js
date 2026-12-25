// Everything in the arena that is printed rather than modelled, painted by seeded code on a 2D canvas:
//
//   Board   one per arena: the opened box from above. Floor, tops of the walls and flaps, with the shadows baked in
//   PARTS   one for all: sides of walls and box stacks, tape, pads, door slats, digits, envelopes
//   ground  what an arena stands on, repeating: a table top, water, snow, stars (see groundOf)
//
// A whole picture is far too much work for one frame. So after a few chores (making paper, deciding what goes where) it
// is painted through one small canvas, a piece at a time, and every piece is copied straight into its texture. See
// Sheet. Painters work in tiles, and because each runs again for every piece it touches, it must draw exactly the same
// thing each time: all chance comes from seeded generators.

import { FLOOR, WALL, VOID } from '../../shared/const.js';
import { BELT_X, BELT_Y } from '../../shared/level.js';
import { rng32 } from '../../shared/match.js';
import { SHADOW, WALL_H, rounded } from './gl.js';
import { themeOf, shadeOf, blocksOf, PAIRS } from './themes.js';
import { GROUND, ROOF, BLOCK, DETAIL, FACE, AROUND } from './decor.js';

const TAU = Math.PI * 2, QUARTER = Math.PI / 2;
const PIECE = 512; // texels; the largest amount of painting a slow phone does in one frame
const STENCIL = '900 100px "Big Shoulders Stencil", "Arial Narrow", Impact, sans-serif', CAP = 80; // cap height at 100 px
const PRINT = '700 100px "Barlow Semi Condensed", "Arial Narrow", sans-serif', PRINT_CAP = 70;

export const KRAFT = '#e4bf8c', BLUE = '#2b5a94';
const INK = '#1b1a17', PAPER = '#fbf6ea', PALE = '#f0d8ae';
const SEPIA = '#6b4420'; // printing ink on kraft
let ink = SEPIA; // what is printed with right now: each arena has its own
export { PAIRS };

/** Canvas text does not load fonts by itself. Calls back once both typefaces are there, or after 2.5 s without them. */
export function whenTyped(then) {
  const fonts = [STENCIL, PRINT];
  if (fonts.every(f => document.fonts.check(f, 'AZ09'))) { then(); return; }
  const late = new Promise((done) => setTimeout(done, 2500));
  Promise.race([Promise.all(fonts.map(f => document.fonts.load(f, 'AZ09'))), late]).then(then, then);
}

// --- a texture painted piece by piece ----------------------------------------------------------------------

export class Sheet {
  /** Shows w by h tiles starting at (x, y), with `scale` texels per tile. paint(c, win) draws what touches win. */
  constructor(gl, { x = 0, y = 0, w, h, paint, chores = [] }, scale, wrap = gl.CLAMP_TO_EDGE) {
    Object.assign(this, { gl, x, y, w, h, scale, paint, chores: chores.slice() });
    this.pw = Math.round(w * scale); this.ph = Math.round(h * scale);
    this.cols = Math.ceil(this.pw / PIECE); this.pieces = this.cols * Math.ceil(this.ph / PIECE);
    this.next = 0; this.ready = false;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1 + Math.floor(Math.log2(Math.max(this.pw, this.ph))), gl.RGBA8, this.pw, this.ph);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); // no smaller copies until the last piece is in
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  }

  /** One chore, or one more piece painted on the shared canvas and uploaded. True once the whole picture is there. */
  step(c) {
    if (this.ready) return true;
    if (this.chores.length) { this.chores.shift()(); return false; }
    const { gl, scale } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (this.next === this.pieces) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      this.paint = null; // and with it goes all that was planned for this picture
      return this.ready = true;
    }
    const px = (this.next % this.cols) * PIECE, py = Math.floor(this.next / this.cols) * PIECE;
    const w = Math.min(PIECE, this.pw - px), h = Math.min(PIECE, this.ph - py);
    const x0 = this.x + px / scale, y0 = this.y + py / scale;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, PIECE, PIECE);
    c.save();
    c.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
    this.paint(c, { x0, y0, x1: x0 + w / scale, y1: y0 + h / scale, px, py, scale });
    c.restore();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, px, py, w, h, gl.RGBA, gl.UNSIGNED_BYTE, c.canvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.next++;
    return false;
  }

  free() { this.gl.deleteTexture(this.tex); }
}

/** The one canvas every sheet is painted on. */
export const easel = () => canvas(PIECE, PIECE).getContext('2d');

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/** Makes something the first time it is asked for, and then keeps handing out the same one. */
export function once(make) { let made = null; return () => made || (made = make()); }

const touches = (win, x0, y0, x1, y1) => x1 > win.x0 && x0 < win.x1 && y1 > win.y0 && y0 < win.y1;
const seedOf = (text) => { let h = 2166136261; for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };

// --- paper and ink -------------------------------------------------------------------------------------------

/** A square picture that repeats without a seam. draw(c, put, rnd): put(x, y, reach, fn) draws again across the edges. */
function repeating(size, seed, draw) {
  const cv = canvas(size, size), c = cv.getContext('2d');
  const put = (x, y, reach, fn) => {
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
      if (x + dx < -reach || y + dy < -reach || x + dx > size + reach || y + dy > size + reach) continue;
      c.save(); c.translate(x + dx, y + dy); fn(c); c.restore();
    }
  };
  draw(c, put, rng32(seed));
  return c.createPattern(cv, 'repeat');
}

const GRAIN = 96; // texels per tile of the paper itself

/** Kraft paper, four tiles before it repeats. */
const paper = once(() => repeating(4 * GRAIN, 11, (c, put, rnd) => {
  const u = GRAIN / 64, size = 4 * GRAIN, flute = GRAIN / 4;
  for (let x = 0; x < size; x += flute) { // the flutes inside the board show through as the faintest stripes
    const g = c.createLinearGradient(x, 0, x + flute, 0);
    g.addColorStop(0, 'rgba(90,50,15,0)'); g.addColorStop(0.5, 'rgba(90,50,15,.055)'); g.addColorStop(1, 'rgba(90,50,15,0)');
    c.fillStyle = g; c.fillRect(x, 0, flute, size);
  }
  c.lineCap = 'round';
  for (let i = 0; i < 950; i++) {
    const long = (3 + rnd() * 12) * u, bend = (rnd() - 0.5) * 5 * u, light = rnd() < 0.55, turn = rnd() * Math.PI, wide = (0.5 + rnd() * 0.8) * u;
    const ink = light ? `rgba(255,240,208,${0.08 + rnd() * 0.16})` : `rgba(96,56,20,${0.05 + rnd() * 0.11})`;
    put(rnd() * size, rnd() * size, 16 * u, () => {
      c.rotate(turn); c.lineWidth = wide; c.strokeStyle = ink;
      c.beginPath(); c.moveTo(-long / 2, 0); c.quadraticCurveTo(0, bend, long / 2, 0); c.stroke();
    });
  }
  for (let i = 0; i < 70; i++) { // flecks of whatever was recycled
    c.fillStyle = `rgba(70,40,18,${0.12 + rnd() * 0.2})`;
    c.fillRect(rnd() * size, rnd() * size, (0.8 + rnd() * 1.4) * u, (0.8 + rnd()) * u);
  }
}));

/** Printing ink that did not take everywhere. */
const inks = new Map(), worn = () => { if (!inks.has(ink)) inks.set(ink, wornInk(ink)); return inks.get(ink); };
const wornInk = (color) => repeating(256, 23, (c, put, rnd) => {
  c.fillStyle = color; c.fillRect(0, 0, 256, 256);
  c.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 16; i++) {
    const r = 18 + rnd() * 40, a = 0.12 + rnd() * 0.2;
    put(rnd() * 256, rnd() * 256, r, () => {
      const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g; c.fillRect(-r, -r, 2 * r, 2 * r);
    });
  }
  for (let i = 0; i < 1100; i++) {
    c.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.6})`;
    c.beginPath(); c.arc(rnd() * 256, rnd() * 256, 0.3 + rnd() * rnd() * 2, 0, TAU); c.fill();
  }
});

/** Paper grain over whatever the current clip allows. */
function grain(c, win, alpha = 1) {
  const k = win.scale / GRAIN;
  c.save();
  c.setTransform(k, 0, 0, k, -win.px, -win.py);
  c.globalAlpha = alpha; c.fillStyle = paper();
  c.fillRect(win.px / k, win.py / k, PIECE / k, PIECE / k);
  c.restore();
}

/** Lettering centred on (x, y), `cap` tiles tall. */
function letter(c, text, x, y, cap, { turn = 0, alpha = 1, ink = SEPIA, plain = false, align = 'center' } = {}) {
  const high = plain ? PRINT_CAP : CAP;
  c.save();
  c.translate(x, y); c.rotate(turn); c.scale(cap / high, cap / high);
  c.font = plain ? PRINT : STENCIL; c.textAlign = align; c.textBaseline = 'alphabetic';
  c.globalAlpha *= alpha; c.fillStyle = plain || ink !== SEPIA ? ink : worn();
  c.fillText(text, 0, high / 2);
  c.restore();
}

/** Width of a stencilled text whose capitals are one tile tall. */
const ruler = once(() => canvas(1, 1).getContext('2d'));
const widthOf = (text) => { const c = ruler(); c.font = STENCIL; return c.measureText(text).width / CAP; };

/** Lettering bent round a circle, reading clockwise from the middle of the top. */
function around(c, text, r, cap, ink) {
  c.save();
  c.font = PRINT; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillStyle = ink;
  const k = cap / PRINT_CAP, widths = [...text].map(ch => c.measureText(ch).width * k * 1.06);
  c.rotate(-widths.reduce((a, b) => a + b, 0) / 2 / r);
  [...text].forEach((ch, i) => {
    c.rotate(widths[i] / 2 / r);
    c.save(); c.translate(0, -r); c.scale(k, k); c.fillText(ch, 0, 0); c.restore();
    c.rotate(widths[i] / 2 / r);
  });
  c.restore();
}

// --- symbols, all about one tile tall around (0, 0) ------------------------------------------------------------

const poly = (c, pts) => { c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.closePath(); };

const SYMBOLS = {
  up(c) {
    for (const x of [-0.3, 0.3]) poly(c, [x, -0.5, x + 0.25, -0.17, x + 0.1, -0.17, x + 0.1, 0.27, x - 0.1, 0.27, x - 0.1, -0.17, x - 0.25, -0.17]);
    c.rect(-0.55, 0.37, 1.1, 0.13);
  },
  glass(c) {
    c.moveTo(-0.27, -0.5); c.lineTo(0.27, -0.5); c.bezierCurveTo(0.32, -0.08, 0.17, 0.05, 0.055, 0.1);
    c.lineTo(0.055, 0.35); c.lineTo(0.25, 0.43); c.lineTo(0.25, 0.5); c.lineTo(-0.25, 0.5); c.lineTo(-0.25, 0.43); c.lineTo(-0.055, 0.35);
    c.lineTo(-0.055, 0.1); c.bezierCurveTo(-0.17, 0.05, -0.32, -0.08, -0.27, -0.5); c.closePath();
    poly(c, [0.13, -0.5, 0.04, -0.33, 0.12, -0.25, 0.02, -0.02, 0.05, -0.21, -0.04, -0.3, 0.05, -0.5]); // the crack
  },
  umbrella(c) {
    c.moveTo(-0.5, 0); c.bezierCurveTo(-0.48, -0.62, 0.48, -0.62, 0.5, 0);
    c.quadraticCurveTo(0.34, -0.13, 0.18, 0); c.quadraticCurveTo(0.1, -0.09, 0.045, -0.07); c.lineTo(0.045, 0.34);
    c.bezierCurveTo(0.045, 0.56, -0.24, 0.56, -0.24, 0.33); c.lineTo(-0.15, 0.33); c.bezierCurveTo(-0.15, 0.44, -0.045, 0.44, -0.045, 0.33);
    c.lineTo(-0.045, -0.07); c.quadraticCurveTo(-0.1, -0.09, -0.18, 0); c.quadraticCurveTo(-0.34, -0.13, -0.5, 0); c.closePath();
  },
  arrow(c) { poly(c, [0, -0.5, 0.34, -0.08, 0.13, -0.08, 0.13, 0.5, -0.13, 0.5, -0.13, -0.08, -0.34, -0.08]); },
};

function symbol(c, name, x, y, size, { turn = 0, alpha = 1, ink = SEPIA } = {}) {
  c.save();
  c.translate(x, y); c.rotate(turn); c.scale(size, size);
  c.globalAlpha *= alpha; c.beginPath(); SYMBOLS[name](c);
  c.scale(1 / 64, 1 / 64); c.fillStyle = ink === SEPIA ? worn() : ink; // 64 texels of worn ink to a symbol
  c.fill('evenodd');
  c.restore();
}

/** Bars, thick and thin, filling w by h from the top left corner. */
function barcode(c, x, y, w, h, rnd, ink = INK) {
  c.fillStyle = ink;
  for (let u = 0; u < w;) {
    const bar = w * (0.012 + rnd() * 0.035);
    if (u + bar <= w) c.fillRect(x + u, y, bar, h);
    u += bar + w * (0.014 + rnd() * 0.03);
  }
}

/** A white shipping label with somebody's address on it. Its longer side is `w`. */
function shippingLabel(c, x, y, w, h, turn, rnd) {
  c.save(); c.translate(x, y); c.rotate(turn);
  c.fillStyle = 'rgba(60,30,10,.28)'; c.fillRect(-w / 2 + 0.03, -h / 2 + 0.035, w, h);
  c.fillStyle = PAPER; c.fillRect(-w / 2, -h / 2, w, h);
  const m = h * 0.1, line = h * 0.055;
  c.fillStyle = INK; c.fillRect(-w / 2 + m, -h / 2 + m, w * 0.2, h * 0.24); // postage
  c.fillStyle = PAPER; c.beginPath(); c.arc(-w / 2 + m + w * 0.1, -h / 2 + m + h * 0.12, h * 0.07, 0, TAU); c.fill();
  c.fillStyle = 'rgba(27,26,23,.72)';
  for (let i = 0; i < 3; i++) c.fillRect(-w * 0.18, -h / 2 + m + i * line * 2, w * (0.34 + rnd() * 0.24), line);
  c.fillStyle = INK; c.fillRect(-w / 2, -h * 0.07, w, line * 0.6);
  barcode(c, -w / 2 + m, h * 0.02, w - 2 * m, h * 0.36, rnd);
  c.restore();
}

/** A round postmark with its wavy lines. */
function postmark(c, x, y, r, turn, town, alpha, ink = SEPIA) {
  c.save(); c.translate(x, y); c.rotate(turn); c.globalAlpha *= alpha;
  c.strokeStyle = ink; c.lineWidth = r * 0.07; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke();
  c.lineWidth = r * 0.04; c.beginPath(); c.arc(0, 0, r * 0.62, 0, TAU); c.stroke();
  around(c, town, r * 0.7, r * 0.19, ink);
  c.rotate(Math.PI); around(c, '* * *', r * 0.72, r * 0.15, ink); c.rotate(-Math.PI);
  letter(c, '60', 0, -r * 0.13, r * 0.38, { ink, plain: true }); letter(c, 'SEC', 0, r * 0.27, r * 0.2, { ink, plain: true });
  c.lineWidth = r * 0.05;
  for (let i = -2; i <= 2; i++) {
    const y0 = i * r * 0.27, x0 = Math.sqrt(r * r - y0 * y0) + r * 0.1;
    c.beginPath(); c.moveTo(x0, y0);
    for (let k = 0; k < 6; k++) c.quadraticCurveTo(x0 + r * (k * 0.3 + 0.15), y0 + (k % 2 ? 1 : -1) * r * 0.13, x0 + r * (k + 1) * 0.3, y0);
    c.stroke();
  }
  c.restore();
}

// --- the board of one arena ------------------------------------------------------------------------------------

export const FLAP = 5; // how far a flap reaches over the table
const RIM = 0.18; // width of the cut edge round the top of a wall
const LIGHT = 8; // texels per tile of the soft shadows

/** Closed loops of corners round every group of cells for which inside(x, y) holds, with the group on the right. */
export function outlines(w, h, inside) {
  const from = new Map(), key = (x, y) => y * (w + 1) + x;
  const edge = (x0, y0, x1, y1) => { const k = key(x0, y0); if (!from.has(k)) from.set(k, []); from.get(k).push({ x0, y0, x1, y1, dx: x1 - x0, dy: y1 - y0 }); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inside(x, y)) continue;
    if (!inside(x, y - 1)) edge(x, y, x + 1, y);
    if (!inside(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
    if (!inside(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
    if (!inside(x - 1, y)) edge(x, y + 1, x, y);
  }
  const loops = [];
  for (const start of from.values()) while (start.length) {
    const loop = [];
    let e = start.pop(), was = null;
    const first = e;
    do {
      if (!was || was.dx !== e.dx || was.dy !== e.dy) loop.push({ x: e.x0, y: e.y0 });
      was = e;
      const next = from.get(key(e.x1, e.y1));
      if (!next || !next.length) break;
      // Two groups touching at a corner stay two groups: turn right, round the same cell.
      const right = next.findIndex(n => n.dx === -was.dy && n.dy === was.dx);
      e = next.splice(right >= 0 && next.length > 1 ? right : 0, 1)[0];
    } while (e);
    if (was.dx === first.dx && was.dy === first.dy) loop.shift(); // started halfway along a side
    loops.push(loop);
  }
  return loops;
}

/** The same loops moved inwards by d. Every corner is square, so each moves by both of its sides' normals. */
export const inset = (loops, d) => loops.map(loop => loop.map((p, i) => {
  const a = loop[(i || loop.length) - 1], b = loop[(i + 1) % loop.length];
  const ax = Math.sign(p.x - a.x), ay = Math.sign(p.y - a.y), bx = Math.sign(b.x - p.x), by = Math.sign(b.y - p.y);
  return { x: p.x + d * (-ay - by), y: p.y + d * (ax + bx) };
}));

const trace = (c, loops) => {
  c.beginPath();
  for (const loop of loops) { loop.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath(); }
};

/** Which sides of the box have a flap folded out over the table: { side, a, b } from a to b along that side. */
function flapsOf(L) {
  if (themeOf(L).face !== 'card') return [];
  const at = (x, y) => L.cell[y * L.w + x] !== VOID;
  const longest = (n, on) => { // the longest stretch without a gap
    let best = { a: 0, b: 0 };
    for (let i = 0, from = 0; i <= n; i++) {
      if (i < n && on(i)) continue;
      if (i - from > best.b - best.a) best = { a: from, b: i };
      from = i + 1;
    }
    return best;
  };
  return [
    { side: 'south', ...longest(L.w, x => at(x, L.h - 1)) },
    { side: 'west', ...longest(L.h, y => at(0, y)) },
  ].filter(f => f.b - f.a >= 5);
}

export class Board {
  constructor(L) {
    this.L = L; this.theme = themeOf(L); this.card = this.theme.face === 'card'; this.blocks = blocksOf(L);
    this.flaps = flapsOf(L);
    const [south, west] = ['south', 'west'].map(side => (this.flaps.some(f => f.side === side) ? FLAP : 0));
    this.x = -west; this.y = 0; this.w = L.w + west; this.h = L.h + south;
    this.items = [];
    this.rnd = rng32(seedOf(L.id));
    this.paint = this.paint.bind(this);
    // Deciding what goes where needs the typefaces, so it waits until the painting starts.
    this.chores = [() => this.walled(), () => this.prints(), () => this.tops(), () => this.bake()];
  }

  walled() {
    const { L } = this;
    this.walls = outlines(L.w, L.h, (x, y) => this.cell(x, y) === WALL);
    this.inner = inset(this.walls, RIM);
    this.flutes();
    this.wear();
  }

  cell(x, y) { const { L } = this; return x < 0 || y < 0 || x >= L.w || y >= L.h ? VOID : L.cell[y * L.w + x]; }

  /** Something to paint: on the `floor`, on `top` of the walls or on a flap. draw(c, rnd) always gets the same luck. */
  add(on, x0, y0, x1, y1, draw) { this.items.push({ on, x0, y0, x1, y1, draw, seed: 1 + Math.floor(this.rnd() * 1e9) }); }

  show(c, win, on) {
    for (const i of this.items) if (i.on === on && touches(win, i.x0, i.y0, i.x1, i.y1)) { c.save(); i.draw(c, rng32(i.seed)); c.restore(); }
  }

  paint(c, win) {
    const { theme, card, L } = this, all = (color) => { c.fillStyle = color; c.fillRect(win.x0, win.y0, win.x1 - win.x0, win.y1 - win.y0); };
    ink = theme.ink; // the lettering
    all(theme.floor);
    if (card) grain(c, win); else { c.save(); GROUND[L.id]?.(c, win); c.restore(); }
    this.show(c, win, 'floor');
    this.show(c, win, 'belt');
    this.shadows(c);
    c.save();
    trace(c, this.walls); c.clip();
    if (Array.isArray(theme.wall)) {
      for (let y = Math.max(0, Math.floor(win.y0)); y < Math.min(L.h, win.y1); y++) for (let x = Math.max(0, Math.floor(win.x0)); x < Math.min(L.w, win.x1); x++) {
        const b = this.blocks[y * L.w + x]; if (b >= 0) { c.fillStyle = shadeOf(theme.wall, b); c.fillRect(x - 0.01, y - 0.01, 1.02, 1.02); }
      }
    } else all(theme.wall);
    if (card) grain(c, win, 0.8); else { c.save(); ROOF[L.id]?.(c, win); c.restore(); }
    this.show(c, win, 'top');
    if (card) this.rims(c, win); else this.edges(c);
    c.restore();
    for (const f of this.flaps) this.flap(c, win, f);
    ink = SEPIA;
  }

  // --- light ---

  /** Walls throw a shadow down and to the right that thins out towards its tip, and dim the floor all round their feet. */
  shadows(c) {
    c.fillStyle = this.theme.shade;
    const steps = 12;
    c.globalAlpha = 0.052;
    for (let i = 1; i <= steps; i++) {
      const h = WALL_H * i / steps;
      c.save(); c.translate(h * SHADOW[0], h * SHADOW[1]); trace(c, this.walls); c.fill(); c.restore();
    }
    c.globalAlpha = 1;
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(this.soft, 0, 0, this.L.w, this.L.h);
    c.globalCompositeOperation = 'screen'; c.drawImage(this.shine, 0, 0, this.L.w, this.L.h); c.globalCompositeOperation = 'source-over';
  }

  bake() {
    const { L } = this, w = L.w * LIGHT, h = L.h * LIGHT, dark = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (this.cell(x / LIGHT | 0, y / LIGHT | 0) !== FLOOR) dark[y * w + x] = 1;
    for (let i = 0; i < 3; i++) blur(dark, w, h, 2);
    // The far corner from the sun is a little darker than the near one, and no two boxes age the same.
    const rnd = rng32(seedOf(L.id) + 1), blot = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) blot[i] = rnd();
    for (let i = 0; i < 3; i++) blur(blot, w, h, 9);
    const cv = canvas(w, h), c = cv.getContext('2d'), out = c.createImageData(w, h);
    // Pools of light from lamps overhead, one per open spot, and whatever the walls themselves give off.
    const { theme } = this, lamp = rgb(theme.lamp), glow = theme.glow ? rgb(theme.glow) : null, lamps = this.lamps(), shade = rgb(theme.shade);
    const wide = glow && new Float32Array(dark); if (wide) for (let i = 0; i < 3; i++) blur(wide, w, h, 4);
    const picture = (at) => { const cv = canvas(w, h), c = cv.getContext('2d'), out = c.createImageData(w, h); for (let i = 0; i < w * h; i++) at(out.data, i * 4, i); c.putImageData(out, 0, 0); return cv; };
    const pool = new Float32Array(w * h);
    for (const [lx, ly, r] of lamps) {
      const R = r * LIGHT, X = lx * LIGHT, Y = ly * LIGHT;
      for (let y = Math.max(0, Math.floor(Y - R)); y < Math.min(h, Y + R); y++) for (let x = Math.max(0, Math.floor(X - R)); x < Math.min(w, X + R); x++) {
        const t = 1 - Math.hypot(x - X, y - Y) / R; if (t > 0) pool[y * w + x] = Math.max(pool[y * w + x], t * t * (3 - 2 * t));
      }
    }
    this.soft = picture((d, o, i) => {
      const slope = ((i % w) / w + (i / w | 0) / h) / 2;
      d[o] = shade[0]; d[o + 1] = shade[1]; d[o + 2] = shade[2];
      d[o + 3] = 255 * Math.min(0.62, dark[i] * 0.5 + slope * 0.07 + Math.max(0, (blot[i] - 0.5) * 1.6) + 0.13 * (1 - pool[i]));
    });
    this.shine = picture((d, o, i) => {
      const a = pool[i] * 0.2, b = glow ? wide[i] * 0.62 : 0;
      for (let k = 0; k < 3; k++) d[o + k] = Math.min(255, lamp[k] * a + (glow ? glow[k] * b : 0));
      d[o + 3] = 255;
    });
  }

  /** Where the lamps hang: over the most open floor, well apart. x, y, how far their light reaches. */
  lamps() {
    const { L } = this, out = [];
    const room = (x, y) => { let r = 1; for (; r < 4; r++) for (let k = 0; k < 8; k++) if (this.cell(Math.floor(x + Math.cos(k * TAU / 8) * r), Math.floor(y + Math.sin(k * TAU / 8) * r)) !== FLOOR) return r; return r; };
    const spots = [];
    for (let y = 1; y < L.h; y++) for (let x = 1; x < L.w; x++) if (this.cell(x, y) === FLOOR) spots.push([x, y, room(x, y)]);
    spots.sort((a, b) => b[2] - a[2]);
    for (const [x, y, r] of spots) if (out.every(o => Math.hypot(o[0] - x, o[1] - y) > 5.2)) out.push([x, y, 2.6 + r * 0.7]);
    return out;
  }

  // --- walls from above: pale board with its corrugated cut edge all round ---

  rims(c, win) {
    c.lineJoin = 'miter';
    // Inside the rim the lid sits a little lower, so the near rim shades it.
    c.save(); c.translate(0.05, 0.05); c.strokeStyle = 'rgba(110,66,24,.22)'; c.lineWidth = 0.1; trace(c, this.inner); c.stroke(); c.restore();
    c.strokeStyle = '#c3965e'; c.lineWidth = RIM * 2; trace(c, this.walls); c.stroke(); // the dark between the flutes
    this.show(c, win, 'rim');
    c.strokeStyle = '#f7e6c3'; c.lineWidth = 0.05; trace(c, this.inner); c.stroke();
    c.lineWidth = 0.13; trace(c, this.walls); c.stroke();
    c.strokeStyle = '#8a5c2d'; c.lineWidth = 0.05; trace(c, this.walls); c.stroke();
  }

  /** Every other kind of wall: a dark outline, light on the edges that face the sun, and a coloured line all round. */
  edges(c) {
    const { theme } = this, line = (loops, color, wide) => { c.strokeStyle = color; c.lineWidth = wide; trace(c, loops); c.stroke(); };
    c.lineJoin = 'miter';
    c.save(); c.translate(0.07, 0.07); line(this.walls, 'rgba(255,255,255,.55)', 0.14); c.restore();
    c.save(); c.translate(-0.06, -0.06); line(this.walls, 'rgba(0,0,0,.22)', 0.14); c.restore();
    if (theme.glow) { line(this.inner, theme.trim + '40', 0.3); line(this.inner, theme.trim + '66', 0.18); line(this.inner, theme.trim, 0.085); line(this.inner, 'rgba(255,255,255,.75)', 0.028); }
    else if (theme.face !== 'leaf') line(this.inner, theme.trim, 0.07);
    line(this.walls, theme.shade, 0.1);
  }

  /** The wave between the two papers, one item per straight stretch so that each piece only draws what it shows. */
  flutes() {
    if (!this.card) return;
    const d = 0.108, amp = 0.05, middle = inset(this.walls, d);
    for (const loop of middle) loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length], long = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      const n = Math.max(2, Math.round(long / 0.115)), ux = (b.x - a.x) / n, uy = (b.y - a.y) / n, s = 2 * amp / (long / n);
      this.add('rim', Math.min(a.x, b.x) - 0.2, Math.min(a.y, b.y) - 0.2, Math.max(a.x, b.x) + 0.2, Math.max(a.y, b.y) + 0.2, (c) => {
        c.strokeStyle = '#f3dfb9'; c.lineWidth = 0.036; c.lineJoin = 'round';
        c.beginPath(); c.moveTo(a.x, a.y);
        for (let k = 0; k < n; k++) {
          const f = k % 2 ? s : -s, half = k + 0.5;
          c.quadraticCurveTo(a.x + ux * half - uy * f, a.y + uy * half + ux * f, a.x + ux * (k + 1), a.y + uy * (k + 1));
        }
        c.stroke();
      });
    });
  }

  /** Nobody ever stands on a wall, so that is where the busy printing goes: labels and tape on blocks, marks on the rest. */
  tops() {
    const { L, rnd } = this, used = new Uint8Array(L.w * L.h), wall = (x, y) => this.cell(x, y) === WALL;
    const ring = (x, y) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => this.cell(x + dx, y + dy) === VOID);
    const free = (x, y) => wall(x, y) && !ring(x, y) && !used[y * L.w + x];
    for (;;) { // blocks of 2 by 2 and more, the biggest first
      let best = null;
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
        for (let h = 1, wide = 99; free(x, y + h - 1); h++) {
          let w = 0; while (w < wide && free(x + w, y + h - 1)) w++;
          wide = w;
          if (Math.min(w, h) >= 2 && (!best || w * h > best.w * best.h)) best = { x, y, w, h };
        }
      }
      if (!best) break;
      for (let y = 0; y < best.h; y++) for (let x = 0; x < best.w; x++) used[(best.y + y) * L.w + best.x + x] = 1;
      this.parcel(best);
    }
    const kinds = ['tape', 'up', 'code', 'tape', 'label', 'pair', 'tape', 'code'];
    let gap = 1, turn = 0;
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
      if (!wall(x, y) || used[y * L.w + x]) continue;
      const row = wall(x - 1, y) && wall(x + 1, y), col = wall(x, y - 1) && wall(x, y + 1);
      if (row === col || --gap > 0) continue; // corners, ends and crossings stay plain
      gap = 2 + Math.floor(rnd() * 3);
      this.mark(kinds[turn++ % kinds.length], x + 0.5, y + 0.5, col ? -QUARTER : 0);
    }
  }

  /** One small print or a wrap of tape on a wall that runs left to right (turn 0) or up and down. */
  mark(kind, x, y, turn) {
    const side = this.rnd() - 0.5;
    if (!this.card) { this.add('top', x - 0.6, y - 0.6, x + 0.6, y + 0.6, (c, rnd) => { c.translate(x, y); c.rotate(turn); DETAIL[this.L.id]?.(c, rnd); }); return; }
    this.add('top', x - 0.8, y - 0.8, x + 0.8, y + 0.8, (c, rnd) => {
      c.translate(x, y); c.rotate(turn);
      if (kind === 'tape') packing(c, side * 0.3, -0.6, side * 0.3 + 0.44, 0.6, rnd);
      else if (kind === 'up') symbol(c, 'up', 0, 0, 0.4, { alpha: 0.62 });
      else if (kind === 'pair') { symbol(c, 'glass', -0.2, 0, 0.42, { alpha: 0.62 }); symbol(c, 'umbrella', 0.24, 0, 0.42, { alpha: 0.62 }); }
      else if (kind === 'label') shippingLabel(c, 0, 0, 0.72, 0.46, (rnd() - 0.5) * 0.16, rnd);
      else letter(c, 'ABCDEFGH'[Math.floor(rnd() * 8)] + Math.floor(rnd() * 90 + 10), 0, 0, 0.36, { alpha: 0.62 });
    });
  }

  /** A solid block of wall is a parcel somebody never opened. */
  parcel({ x, y, w, h }) {
    const tall = h > w, cx = x + w / 2, cy = y + h / 2, big = Math.min(w, h) >= 3;
    if (!this.card) { this.add('top', x, y, x + w, y + h, (c, rnd) => { c.translate(cx, cy); if (w > h) { c.rotate(QUARTER); BLOCK[this.L.id]?.(c, h, w, rnd); } else BLOCK[this.L.id]?.(c, w, h, rnd); }); return; }
    this.add('top', x, y, x + w, y + h, (c, rnd) => {
      c.save(); c.translate(cx, cy); if (tall) c.rotate(QUARTER);
      const long = Math.max(w, h) / 2 + 0.2, wide = big ? 0.34 : 0.24;
      c.strokeStyle = 'rgba(90,50,15,.5)'; c.lineWidth = 0.035; // where its flaps meet
      c.beginPath(); c.moveTo(-long, 0); c.lineTo(long, 0); c.stroke();
      packing(c, -long, -wide, long, wide, rnd);
      c.restore();
      if (big) {
        shippingLabel(c, cx - w * 0.06, cy - h * 0.2, w * 0.56, w * 0.4, -0.05, rnd);
        symbol(c, 'glass', cx - w * 0.22, cy + h * 0.27, 0.8, { alpha: 0.7 }); symbol(c, 'up', cx + w * 0.2, cy + h * 0.27, 0.8, { alpha: 0.7 });
      } else {
        shippingLabel(c, cx + (rnd() - 0.5) * 0.3, cy - h * 0.15, 0.98, 0.64, (rnd() - 0.5) * 0.24, rnd);
        if (h > 2) symbol(c, rnd() < 0.5 ? 'up' : 'glass', cx, cy + h * 0.29, 0.56, { alpha: 0.66 });
      }
    });
  }

  // --- the floor, kept calm: everything here is one step darker or lighter than the board, no more ---

  prints() {
    const { L, rnd } = this, plan = new Plan(L), faint = { alpha: 0.25 };
    const middle = (x, y) => -Math.hypot(x - L.w / 2, y - L.h / 2);
    for (const p of L.pads) plan.block(p.x - 1, p.y - 1, 2, 2); // a pad is wider than its tile
    // The arena's name goes first, as large as it fits, near the middle.
    const name = L.name.toUpperCase(), words = name.split(' '), wide = widthOf(name), stacked = Math.max(...words.map(widthOf));
    const names = [];
    for (const cap of [1.5, 1.25, 1.05, 0.88, 0.72, 0.6]) {
      if (words.length > 1) names.push({ w: stacked * cap, h: cap * 1.2 * words.length, cap, lines: words });
      names.push({ w: wide * cap, h: cap, cap, lines: [name] });
    }
    for (const n of names) {
      const p = plan.take(n.w, n.h, middle, 0.35);
      if (!p) continue;
      this.print(p, (c) => n.lines.forEach((t, i) => letter(c, t, 0, (i - (n.lines.length - 1) / 2) * n.cap * 1.2, n.cap, faint)));
      break;
    }
    // Small rooms are numbered bays.
    let bay = 0;
    for (const room of roomsOf(L)) {
      const p = plan.take(1.9, 1.3, (x, y) => (room[Math.floor(y) * L.w + Math.floor(x)] ? 0 : -99) - Math.abs(x - room.x) - Math.abs(y - room.y), 0.2);
      if (!p || !room[Math.floor(p.y) * L.w + Math.floor(p.x)]) continue;
      const n = String(++bay);
      this.print(p, (c) => { letter(c, 'BAY', -0.52, 0, 0.42, { ...faint, turn: -QUARTER }); letter(c, n, 0.24, 0, 1.2, faint); });
    }
    this.lanes(plan);
    const arrows = (c) => { symbol(c, 'up', 0, -0.42, 1.45, faint); letter(c, 'THIS WAY UP', 0, 0.78, 0.42, faint); };
    const kinds = [
      { w: 4.7, h: 1.05, draw: (c) => { letter(c, 'FRAGILE', 0.5, 0, 1.05, faint); symbol(c, 'glass', -1.86, 0, 1.05, faint); } },
      { w: 2.2, h: 2.2, draw: arrows },
      { w: 1.9, h: 1.7, draw: (c, r) => postmark(c, -0.3, 0, 0.78, (r() - 0.5) * 0.7, 'BOMB DELIVERY', 0.25, this.theme.ink) },
      { w: 3.3, h: 1.6, draw: (c) => { letter(c, 'HANDLE', 0, -0.44, 0.7, faint); letter(c, 'WITH CARE', 0, 0.44, 0.7, faint); } },
      { w: 1.9, h: 1.7, draw: (c, r) => postmark(c, -0.3, 0, 0.78, (r() - 0.5) * 0.7, 'HANDLE LAST', 0.25, this.theme.ink) },
      { w: 3.1, h: 1.2, draw: (c) => { symbol(c, 'umbrella', -1, 0, 1, faint); letter(c, 'KEEP', 0.52, -0.31, 0.5, faint); letter(c, 'DRY', 0.52, 0.31, 0.5, faint); } },
    ];
    const apart = (x, y) => plan.nearest(x, y) + rnd() * 1.5;
    const count = Math.round(plan.open / 42);
    for (let i = 0, miss = 0; i < count && miss < 9; i++) {
      const kind = kinds[i % kinds.length];
      let done = false;
      for (const k of [1.2, 1, 0.8, 0.62]) for (const turn of [0, rnd() < 0.5 ? QUARTER : -QUARTER]) {
        if (done || (turn && kind.w < kind.h * 1.6)) continue; // only long texts are turned to fit a narrow place
        const p = turn ? plan.take(kind.h * k, kind.w * k, apart, 0.5) : plan.take(kind.w * k, kind.h * k, apart, 0.5);
        if (!p) continue;
        this.print({ ...p, turn, k }, kind.draw);
        done = true;
      }
      if (!done) miss++;
    }
  }

  /** Dashed lines down the middle of the longest corridors, and striped ground on both sides of every door. */
  lanes(plan) {
    const { L, rnd } = this;
    for (const d of L.doors) for (const s of [-1, 1]) {
      const x = d.across ? d.x0 : s < 0 ? d.x0 - 0.5 : d.x1, y = d.across ? (s < 0 ? d.y0 - 0.5 : d.y1) : d.y0;
      const w = d.across ? d.x1 - d.x0 : 0.5, h = d.across ? 0.5 : d.y1 - d.y0;
      plan.block(x, y, w, h);
      this.add('floor', x, y, x + w, y + h, (c) => {
        c.beginPath(); c.rect(x, y, w, h); c.clip(); c.fillStyle = `rgba(${this.theme.mark},.45)`; c.beginPath();
        for (let u = -Math.ceil(h); u < w + 1; u += 0.5) poly(c, [x + u, y + h, x + u + 0.24, y + h, x + u + 0.24 + h, y, x + u + h, y]);
        c.fill();
      });
    }
    for (let i = 0; i < 4; i++) {
      const lane = plan.lane(6);
      if (!lane) return;
      const { x, y, long, flat } = lane, back = rnd() < 0.5 ? -1 : 1;
      this.add('floor', x - 1, y - 1, x + (flat ? long : 0) + 1, y + (flat ? 0 : long) + 1, (c) => {
        c.translate(x, y); if (!flat) c.transform(0, 1, 1, 0, 0, 0);
        c.translate(long / 2, 0); c.scale(back, 1); c.fillStyle = 'rgba(107,68,32,.24)';
        const n = Math.floor((long - 2) / 0.9), end = n * 0.45;
        c.beginPath(); for (let k = 0; k < n; k++) c.rect(-end + k * 0.9, -0.055, 0.55, 0.11);
        poly(c, [end + 0.45, 0, end, -0.3, end, -0.055, end - 0.05, -0.055, end - 0.05, 0.055, end, 0.055, end, 0.3]);
        c.fill();
      });
    }
  }

  print({ x, y, turn = 0, k = 1 }, draw) {
    const tilt = (this.rnd() - 0.5) * 0.05, r = 6;
    this.add('floor', x - r, y - r, x + r, y + r, (c, rnd) => { c.translate(x, y); c.rotate(turn + tilt); c.scale(k, k); draw(c, rnd); });
  }

  /** What a box looks like after a few thousand deliveries. */
  wear() {
    const { L, rnd, card } = this, open = (x, y) => this.cell(Math.floor(x), Math.floor(y)) === FLOOR;
    // The bottom flaps meet in the middle under a strip of paper tape.
    const m = L.w / 2;
    if (card) this.add('floor', m - 1, 0, m + 1, L.h, (c) => {
      c.fillStyle = 'rgba(120,74,30,.13)'; c.fillRect(m - 0.62, 0, 1.24, L.h);
      c.strokeStyle = 'rgba(96,56,20,.22)'; c.lineWidth = 0.025; c.strokeRect(m - 0.62, -1, 1.24, L.h + 2);
      c.strokeStyle = 'rgba(96,56,20,.10)'; c.lineWidth = 0.02; c.beginPath(); // threads in the tape
      for (let y = -1; y < L.h + 1; y += 0.42) { c.moveTo(m - 0.62, y); c.lineTo(m + 0.62, y + 0.72); c.moveTo(m - 0.62, y + 0.72); c.lineTo(m + 0.62, y); }
      c.stroke();
      const line = (x, wide, ink) => { c.strokeStyle = ink; c.lineWidth = wide; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, L.h); c.stroke(); };
      line(m, 0.045, 'rgba(80,44,14,.30)'); line(m + 0.04, 0.03, 'rgba(255,240,205,.30)'); // the gap under it
    });
    // Where boxes stand and where tape goes is printed on the floor, so a gap still says what belongs there.
    for (const b of L.crates) this.add('floor', b.cx, b.cy, b.cx + 1, b.cy + 1, (c) => {
      c.strokeStyle = `rgba(${this.theme.mark},.75)`; c.lineWidth = 0.055; c.beginPath();
      for (const sx of [-0.4, 0.4]) for (const sy of [-0.4, 0.4]) { c.moveTo(b.x + sx, b.y + sy * 0.45); c.lineTo(b.x + sx, b.y + sy); c.lineTo(b.x + sx * 0.45, b.y + sy); }
      c.stroke();
    });
    for (const t of L.traps) this.add('floor', t.x0, t.y0, t.x1, t.y1, (c) => {
      c.strokeStyle = `rgba(${this.theme.mark},.7)`; c.lineWidth = 0.045; c.setLineDash([0.16, 0.12]);
      c.strokeRect(t.x0 + 0.05, t.y0 + 0.05, t.x1 - t.x0 - 0.1, t.y1 - t.y0 - 0.1);
    });
    const area = L.cell.reduce((n, v) => n + (v === FLOOR), 0);
    const spot = () => { for (;;) { const x = 1 + rnd() * (L.w - 2), y = 1 + rnd() * (L.h - 2); if (open(x, y)) return [x, y]; } };
    for (let i = 0; card && i < area / 26; i++) { // shoes that stopped in a hurry
      const [x, y] = spot(), a = rnd() * TAU, n = 1 + Math.floor(rnd() * 3);
      this.add('floor', x - 1.2, y - 1.2, x + 1.2, y + 1.2, (c, r) => {
        c.translate(x, y); c.rotate(a); c.lineCap = 'round';
        for (let k = 0; k < n; k++) {
          c.strokeStyle = `rgba(72,42,18,${0.07 + r() * 0.08})`; c.lineWidth = 0.05 + r() * 0.09;
          const y0 = (k - n / 2) * 0.2, long = 0.3 + r() * 0.55;
          c.beginPath(); c.moveTo(-long, y0); c.quadraticCurveTo(0, y0 + r() * 0.24, long, y0 + (r() - 0.5) * 0.1); c.stroke();
        }
      });
    }
    for (let i = 0; card && i < area / 90; i++) { // a trolley went round here
      const [x, y] = spot(), a = Math.floor(rnd() * 4) * QUARTER + (rnd() - 0.5) * 0.3, bend = (rnd() - 0.5) * 4, long = 3 + rnd() * 3;
      this.add('floor', x - 7, y - 7, x + 7, y + 7, (c) => {
        c.translate(x, y); c.rotate(a); c.setLineDash([0.13, 0.07]); c.strokeStyle = 'rgba(72,42,18,.085)'; c.lineWidth = 0.17;
        for (const o of [-0.42, 0.42]) { c.beginPath(); c.moveTo(-long, o); c.bezierCurveTo(-long / 3, o, long / 3, o + bend * 0.2, long, o + bend); c.stroke(); }
      });
    }
    for (let i = 0; card && i < 2 + area / 150; i++) { // somebody put down a cup
      const [x, y] = spot(), r = 0.42 + rnd() * 0.2;
      this.add('floor', x - 1, y - 1, x + 1, y + 1, (c, q) => {
        c.strokeStyle = 'rgba(108,62,22,.16)'; c.lineWidth = 0.075; c.beginPath(); c.arc(x, y, r, q() * TAU, q() * TAU + 4.4); c.stroke();
        c.strokeStyle = 'rgba(108,62,22,.10)'; c.lineWidth = 0.03; c.beginPath(); c.arc(x + 0.02, y + 0.03, r + 0.05, 0, TAU); c.stroke();
      });
    }
    for (const b of beltsOf(L)) this.belt(b);
  }

  /** A conveyor: rubber between two rails, with a roller at either end. Its chevrons move, so arena.js draws those. */
  belt(b) {
    this.add('belt', b.x0, b.y0, b.x1, b.y1, (c) => {
      const w = b.x1 - b.x0, h = b.y1 - b.y0, flat = b.dy === 0, long = flat ? w : h, wide = flat ? h : w;
      c.translate(b.x0, b.y0); if (!flat) c.transform(0, 1, 1, 0, 0, 0); // from here on it runs left to right
      c.fillStyle = '#5b5550'; c.fillRect(0, 0, long, wide);
      c.fillStyle = 'rgba(30,26,24,.16)'; for (let x = 0; x < long; x += 0.125) c.fillRect(x, 0, 0.045, wide); // ribs
      for (const x of [0, long - 0.2]) { // rollers
        const g = c.createLinearGradient(x, 0, x + 0.2, 0);
        g.addColorStop(0, '#2f3b4b'); g.addColorStop(0.4, '#8fa5bd'); g.addColorStop(1, '#2b3441');
        c.fillStyle = g; c.fillRect(x, 0, 0.2, wide);
      }
      for (const y of [0, wide - 0.09]) { c.fillStyle = '#3f6ea6'; c.fillRect(0, y, long, 0.09); c.fillStyle = 'rgba(255,255,255,.28)'; c.fillRect(0, y, long, 0.025); }
      c.fillStyle = '#1f3a5f'; for (let x = 0.5; x < long; x++) for (const y of [0.045, wide - 0.045]) { c.beginPath(); c.arc(x, y, 0.022, 0, TAU); c.fill(); }
    });
  }

  // --- the flaps ---

  /** Drawn as if it lay flat: the south one below the box, the west one to its left. */
  flap(c, win, { side, a, b }) {
    const south = side === 'south', L = this.L, long = b - a;
    const box = south ? [a, L.h - RIM, b, L.h + FLAP] : [-FLAP, a, RIM, b];
    if (!touches(win, ...box)) return;
    c.save();
    c.beginPath(); // on the wall itself it leaves the outer corners to the rims
    if (south) { c.rect(a, L.h, long, FLAP); c.rect(a, L.h - RIM, long - RIM, RIM); } else { c.rect(-FLAP, a, FLAP, long); c.rect(0, a + RIM, RIM, long - RIM); }
    c.clip();
    c.fillStyle = '#e2bf8d'; c.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    grain(c, win);
    // From here on u runs along the fold and v away from the box.
    if (south) c.translate(a, L.h); else c.transform(0, 1, -1, 0, 0, a);
    const rnd = rng32(seedOf(L.id + side));
    c.fillStyle = 'rgba(96,56,20,.05)'; for (let u = 0.1; u < long; u += 0.25) c.fillRect(u, 0, 0.1, FLAP);
    let g = c.createLinearGradient(0, -0.1, 0, 1.6); // light on the bend, shade below it
    g.addColorStop(0, 'rgba(255,240,205,.55)'); g.addColorStop(0.16, 'rgba(255,240,205,0)');
    g.addColorStop(0.2, 'rgba(96,56,20,.20)'); g.addColorStop(1, 'rgba(96,56,20,0)');
    c.fillStyle = g; c.fillRect(0, -RIM, long, 2);
    c.fillStyle = 'rgba(96,56,20,.55)'; c.fillRect(0, 0.025, long, 0.05); // the crease
    g = c.createLinearGradient(0, FLAP - 2, 0, FLAP); g.addColorStop(0, 'rgba(96,56,20,0)'); g.addColorStop(1, 'rgba(96,56,20,.16)');
    c.fillStyle = g; c.fillRect(0, FLAP - 2, long, 2);
    // The tape that once closed the box still hangs on its edge.
    packing(c, 0.4, FLAP - 0.72, long * 0.62, FLAP + 0.2, rnd);
    packing(c, long * 0.71, FLAP - 0.72, long - 0.4, FLAP + 0.2, rnd);
    c.translate(long / 2, FLAP * 0.47);
    if (!south) c.rotate(Math.PI);
    // A symbol, a line of text and the maker's seal, with the text as large as the room between the other two allows.
    const text = south ? 'OPEN OTHER END' : 'KEEP AWAY FROM HEAT', out = long / 2, strong = { alpha: 0.5 };
    symbol(c, south ? 'up' : 'umbrella', 1.5 - out, 0, 1.3, strong);
    seal(c, out - 2, 0, 1.3, 0.5);
    letter(c, text, -0.6, 0, Math.min(1.15, (long - 6.4) / widthOf(text)), strong);
    c.restore();
  }
}

/** The maker's certificate that every real shipping box has on a flap. */
function seal(c, x, y, r, alpha) {
  c.save(); c.translate(x, y); c.globalAlpha *= alpha; c.strokeStyle = SEPIA;
  c.lineWidth = r * 0.045; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke();
  c.lineWidth = r * 0.025; c.beginPath(); c.arc(0, 0, r * 0.7, 0, TAU); c.stroke();
  around(c, 'BOX CERTIFICATE', r * 0.78, r * 0.16, SEPIA);
  c.rotate(Math.PI); around(c, 'NO RETURNS', r * 0.78, r * 0.16, SEPIA); c.rotate(-Math.PI);
  const lines = ['BURSTING TEST', 'DAILY', 'GROSS WEIGHT', '10 COURIERS'];
  lines.forEach((t, i) => letter(c, t, 0, r * (-0.36 + i * 0.24), r * (i % 2 ? 0.15 : 0.1), { plain: true }));
  c.restore();
}

/** Brown packing tape from corner to corner of a box, torn off at its short ends, with the shine it has when it is new. */
function packing(c, x0, y0, x1, y1, rnd) {
  const flat = x1 - x0 > y1 - y0, long = flat ? x1 - x0 : y1 - y0, wide = flat ? y1 - y0 : x1 - x0;
  c.save(); c.translate(x0, y0); if (!flat) c.transform(0, 1, 1, 0, 0, 0);
  const teeth = Math.round(wide / 0.08);
  c.beginPath(); c.moveTo(0, 0); c.lineTo(long, 0);
  for (let i = 1; i <= teeth; i++) c.lineTo(long + (i % 2 && i < teeth ? 0.05 : 0), wide * i / teeth);
  for (let i = teeth; i >= 0; i--) c.lineTo(i % 2 ? -0.05 : 0, wide * i / teeth);
  c.fillStyle = 'rgba(176,122,62,.46)'; c.fill(); c.clip();
  c.fillStyle = 'rgba(255,244,214,.26)'; c.fillRect(0, wide * 0.14, long, wide * 0.17);
  c.fillStyle = 'rgba(255,244,214,.14)';
  for (let x = rnd(); x < long; x += 0.5 + rnd() * 1.6) {
    const k = 0.08 + rnd() * 0.2;
    c.beginPath(); poly(c, [x, 0, x + k, 0, x + k - 0.2, wide, x - 0.2, wide]); c.fill();
  }
  c.fillStyle = 'rgba(84,46,14,.34)'; c.fillRect(-0.1, wide - 0.03, long + 0.2, 0.03);
  c.fillStyle = 'rgba(255,244,214,.4)'; c.fillRect(-0.1, 0, long + 0.2, 0.025);
  c.restore();
}

/** Runs of conveyor that move the same way: { x0, y0, x1, y1, dx, dy }. */
export function beltsOf(L) {
  const out = [], seen = new Uint8Array(L.w * L.h);
  for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
    const kind = L.belt[y * L.w + x];
    if (!kind || seen[y * L.w + x]) continue;
    const same = (ax, ay) => ax < L.w && ay < L.h && L.belt[ay * L.w + ax] === kind && !seen[ay * L.w + ax];
    let x1 = x, y1 = y;
    while (same(x1, y)) x1++;
    const row = (ay) => { for (let ax = x; ax < x1; ax++) if (!same(ax, ay)) return false; return true; };
    while (row(y1)) y1++;
    for (let ay = y; ay < y1; ay++) for (let ax = x; ax < x1; ax++) seen[ay * L.w + ax] = 1;
    out.push({ x0: x, y0: y, x1, y1, dx: BELT_X[kind], dy: BELT_Y[kind] });
  }
  return out;
}

/** Small rooms with a door, tape or boxes in every way out: one Uint8Array of cells each, plus its middle. */
function roomsOf(L) {
  const seen = new Uint8Array(L.w * L.h), out = [];
  const plain = (i) => L.cell[i] === FLOOR && L.door[i] < 0 && L.crate[i] < 0 && L.trap[i] < 0;
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] || !plain(i)) continue;
    const room = new Uint8Array(seen.length), todo = [i];
    let n = 0, sx = 0, sy = 0;
    seen[i] = 1;
    while (todo.length) {
      const j = todo.pop();
      room[j] = 1; n++; sx += j % L.w + 0.5; sy += Math.floor(j / L.w) + 0.5;
      for (const k of [j - 1, j + 1, j - L.w, j + L.w]) if (!seen[k] && plain(k)) { seen[k] = 1; todo.push(k); }
    }
    if (n >= 9 && n <= 60) out.push(Object.assign(room, { x: sx / n, y: sy / n }));
  }
  return out;
}

/** Finds clear floor for prints, in steps of half a tile, and remembers what is taken. */
class Plan {
  constructor(L) {
    this.w = L.w * 2; this.h = L.h * 2; this.busy = new Uint8Array(this.w * this.h); this.sum = null; this.spots = []; this.open = 0;
    for (let i = 0; i < L.cell.length; i++) {
      const near = i + L.w; // a wall or a stack there hides this spot, so nothing is printed here either
      const plain = L.cell[i] === FLOOR && !L.belt[i] && L.door[i] < 0 && L.crate[i] < 0 && L.trap[i] < 0 && L.pad[i] < 0;
      if (plain && L.cell[near] !== WALL && !(L.crate[near] >= 0)) { this.open++; continue; }
      const x = (i % L.w) * 2, y = Math.floor(i / L.w) * 2;
      for (const j of [y * this.w + x, y * this.w + x + 1, (y + 1) * this.w + x, (y + 1) * this.w + x + 1]) this.busy[j] = 1;
    }
  }

  /** How much is taken above and to the left of every spot, which tells in four steps whether a rectangle is free. */
  add() {
    const W = this.w + 1, sum = this.sum = new Int32Array(W * (this.h + 1));
    for (let y = 0; y < this.h; y++) for (let x = 0, run = 0; x < this.w; x++) {
      run += this.busy[y * this.w + x];
      sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + run;
    }
    return sum;
  }

  /** Keep this rectangle clear. */
  block(x, y, w, h) {
    this.sum = null;
    for (let j = Math.max(0, Math.floor(y * 2)); j < Math.min(this.h, (y + h) * 2); j++) {
      for (let i = Math.max(0, Math.floor(x * 2)); i < Math.min(this.w, (x + w) * 2); i++) this.busy[j * this.w + i] = 1;
    }
  }

  /** The longest straight line that keeps half a tile away from everything, at least `least` tiles: { x, y, long, flat }. */
  lane(least) {
    let best = null;
    for (const flat of [true, false]) {
      const n = flat ? this.w : this.h, m = flat ? this.h : this.w, at = (i, j) => this.busy[flat ? j * this.w + i : i * this.w + j];
      for (let j = 2; j < m - 1; j += 2) for (let i = 0, from = 0; i <= n; i++) {
        const free = i < n && !at(i, j - 2) && !at(i, j - 1) && !at(i, j) && !at(i, j + 1);
        if (free) continue;
        const long = (i - from) / 2;
        if (long >= least && (!best || long > best.long)) best = flat ? { x: from / 2, y: j / 2, long, flat } : { x: j / 2, y: from / 2, long, flat };
        from = i + 1;
      }
    }
    if (best?.flat) this.block(best.x, best.y - 0.5, best.long, 1); else if (best) this.block(best.x - 0.5, best.y, 1, best.long);
    return best;
  }

  nearest(x, y) { let d = 12; for (const s of this.spots) d = Math.min(d, Math.hypot(s.x - x, s.y - y)); return d; }

  /** The clear spot for w by h tiles that score(x, y) likes best, or null. It is kept clear from then on, plus a margin. */
  take(w, h, score, margin) {
    const bw = Math.ceil((w + 0.3) * 2), bh = Math.ceil((h + 0.3) * 2), W = this.w + 1, sum = this.sum || this.add();
    let best = null, top = -Infinity;
    for (let y = 0; y + bh <= this.h; y++) for (let x = 0; x + bw <= this.w; x++) {
      if (sum[(y + bh) * W + x + bw] - sum[y * W + x + bw] - sum[(y + bh) * W + x] + sum[y * W + x]) continue;
      const cx = (x + bw / 2) / 2, cy = (y + bh / 2) / 2, s = score(cx, cy);
      if (s > top) { top = s; best = { x: cx, y: cy }; }
    }
    if (!best) return null;
    this.spots.push(best);
    this.block(best.x - bw / 4 - margin, best.y - bh / 4 - margin, bw / 2 + 2 * margin, bh / 2 + 2 * margin);
    return best;
  }
}

/** Box blur of radius r, both ways. Three of these look like a soft lens, and canvas filters are missing on iPhones. */
function blur(a, w, h, r) {
  const line = new Float32Array(Math.max(w, h));
  const pass = (n, start, step) => {
    const at = (i) => a[start + Math.max(0, Math.min(n - 1, i)) * step];
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += at(i);
    for (let i = 0; i < n; i++) { line[i] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
    for (let i = 0; i < n; i++) a[start + i * step] = line[i];
  };
  for (let y = 0; y < h; y++) pass(w, y * w, 1);
  for (let x = 0; x < w; x++) pass(h, x, w);
}

// --- the sheet of parts ----------------------------------------------------------------------------------------------

const BOX = '#d39a57'; // box stacks are a shade warmer than the walls you cannot run through
const GAP = 0.07; // spare paint around every part, so that small copies do not pick up their neighbours

const fill = (c, color, x, y, w, h) => { c.fillStyle = color; c.fillRect(x, y, w, h); };

/** Side of a wall, one tile wide and WALL_H tall: paper face, darker towards the floor. */
const wallSide = (mark) => (c, rnd, win) => {
  fill(c, '#d2a56d', -1, -1, 3, 4); grain(c, win);
  c.fillStyle = 'rgba(96,56,20,.10)'; for (let x = 0.05; x < 1; x += 0.2) c.fillRect(x, 0, 0.07, WALL_H);
  mark?.(c, rnd);
  const g = c.createLinearGradient(0, 0, 0, WALL_H);
  g.addColorStop(0, 'rgba(255,236,196,.30)'); g.addColorStop(0.3, 'rgba(255,236,196,0)');
  g.addColorStop(0.5, 'rgba(74,42,16,0)'); g.addColorStop(1, 'rgba(74,42,16,.42)');
  fill(c, g, -1, -1, 3, 4);
  fill(c, 'rgba(255,240,205,.55)', -1, 0, 3, 0.035);
};

/** Top and side of a stacked box. */
const boxTop = (labelAt, turn) => (c, rnd, win) => {
  fill(c, BOX, -1, -1, 3, 3); grain(c, win);
  fill(c, 'rgba(84,46,14,.5)', -1, 0.485, 3, 0.03);
  clearTape(c, -0.2, 0.36, 1.2, 0.64);
  shippingLabel(c, labelAt[0], labelAt[1], 0.44, 0.32, turn, rnd);
  c.strokeStyle = 'rgba(255,232,186,.75)'; c.lineWidth = 0.05; c.strokeRect(0.01, 0.01, 0.98, 0.98);
  c.strokeStyle = 'rgba(96,54,18,.55)'; c.lineWidth = 0.02; c.strokeRect(0, 0, 1, 1);
};
const boxSide = (mark) => (c, rnd, win) => {
  fill(c, BOX, -1, -1, 3, 3); grain(c, win);
  clearTape(c, 0.36, -0.1, 0.64, 0.2);
  if (mark) symbol(c, mark, 0.18, 0.3, 0.26, { alpha: 0.7 });
  const g = c.createLinearGradient(0, 0, 0, 0.5);
  g.addColorStop(0, 'rgba(255,236,196,.22)'); g.addColorStop(0.4, 'rgba(74,42,16,0)'); g.addColorStop(1, 'rgba(74,42,16,.36)');
  fill(c, g, -1, -1, 3, 3);
};

function clearTape(c, x0, y0, x1, y1) {
  fill(c, 'rgba(255,241,208,.62)', x0, y0, x1 - x0, y1 - y0);
  fill(c, 'rgba(255,255,255,.4)', x0, y0, x1 - x0, 0.03);
  fill(c, 'rgba(110,66,24,.3)', x0, y1 - 0.02, x1 - x0, 0.02);
}

/**
 * Tape on the floor. A strip is two tiles long here: the first and last half tile are its ends, the tile between them
 * repeats, so every pattern has a period of half a tile.
 */
const strip = (draw) => (c) => {
  c.beginPath(); c.moveTo(0.05, 0.05);
  c.lineTo(1.95, 0.05);
  for (let i = 1; i <= 10; i++) c.lineTo(i % 2 ? 1.89 : 1.95, 0.05 + i * 0.09);
  for (let i = 10; i >= 0; i--) c.lineTo(i % 2 ? 0.11 : 0.05, 0.05 + i * 0.09);
  c.closePath(); c.clip(); draw(c);
};
const chevrons = (back, front) => strip((c) => {
  const wide = 0.32; // more colour than gaps, so a black strip does not look like a white one
  fill(c, INK, 0, 0, 2, 1); fill(c, back, 0.13, 0.13, 1.74, 0.74);
  c.save(); c.beginPath(); c.rect(0.13, 0.13, 1.74, 0.74); c.clip();
  c.fillStyle = front; c.beginPath();
  for (let x = -0.5; x < 2.5; x += 0.5) poly(c, [x, 0.13, x + wide, 0.13, x + wide + 0.25, 0.5, x + wide, 0.87, x, 0.87, x + 0.25, 0.5]);
  c.fill(); c.restore();
});

const padlock = (open) => (c) => { // white, so that it can take any colour
  c.translate(0.25, 0.27); c.strokeStyle = c.fillStyle = '#fff'; c.lineWidth = 0.066;
  c.beginPath();
  if (open) { c.arc(0.105, -0.1, 0.105, Math.PI, 0); c.lineTo(0.21, -0.05); c.moveTo(0, -0.1); c.lineTo(0, 0); }
  else { c.moveTo(-0.105, 0); c.lineTo(-0.105, -0.09); c.arc(0, -0.09, 0.105, Math.PI, 0); c.lineTo(0.105, 0); }
  c.stroke();
  c.beginPath(); rounded(c, -0.175, -0.02, 0.35, 0.235, 0.035); c.moveTo(0.037, 0.07); c.arc(0, 0.07, 0.037, 0, TAU); c.rect(-0.016, 0.1, 0.032, 0.06); c.fill('evenodd');
};

/** The three pad symbols, `r` from the middle to the edge. */
const PAD_SYMBOLS = [
  (c, r) => c.arc(0, 0, r * 0.92, 0, TAU),
  (c, r) => poly(c, [0, -r * 1.12, r * 1.06, r * 0.72, -r * 1.06, r * 0.72]),
  (c, r) => c.rect(-r * 0.84, -r * 0.84, r * 1.68, r * 1.68),
];
const pad = (i) => (c) => {
  c.translate(0.75, 0.75);
  const disc = (r, color) => { c.fillStyle = color; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); };
  disc(0.7, 'rgba(74,42,16,.35)'); disc(0.68, PAPER); disc(0.61, PAIRS[i]); disc(0.45, PAPER);
  c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 0.03; c.beginPath(); c.arc(0, 0, 0.575, Math.PI * 0.95, Math.PI * 1.7); c.stroke();
  c.fillStyle = PAIRS[i]; c.beginPath(); PAD_SYMBOLS[i](c, 0.255); c.fill();
  c.strokeStyle = PAIRS[i]; c.lineWidth = 0.05; c.lineJoin = 'round'; c.stroke();
};

const envelope = (airmail) => (c, rnd) => {
  fill(c, airmail ? '#f4f1e6' : '#e9c994', 0, 0, 2.6, 1.7);
  if (airmail) {
    c.save(); c.beginPath(); c.rect(0, 0, 2.6, 1.7); c.rect(0.1, 1.6, 2.4, -1.5); c.clip();
    for (let i = 0; i < 14; i++) {
      const x = -1.83 + i * 0.34;
      c.fillStyle = i % 2 ? '#d79a2b' : BLUE; c.beginPath(); poly(c, [x, 1.7, x + 0.17, 1.7, x + 1.2, 0, x + 1.03, 0]); c.fill();
    }
    c.restore();
  } else { c.strokeStyle = 'rgba(96,56,20,.35)'; c.lineWidth = 0.02; c.beginPath(); c.moveTo(0, 0); c.lineTo(1.3, 0.86); c.lineTo(2.6, 0); c.stroke(); }
  c.strokeStyle = 'rgba(27,26,23,.7)'; c.lineWidth = 0.035; c.lineCap = 'round';
  for (let i = 0; i < 3; i++) { // an address nobody can read
    const y = 0.86 + i * 0.2, from = airmail ? 0.75 : 0.5, end = from + 1.1 - i * 0.22;
    c.beginPath(); c.moveTo(from, y);
    for (let x = from; x < end;) {
      const d = 0.05 + rnd() * 0.05;
      c.quadraticCurveTo(x + d / 2, y - 0.03 - rnd() * 0.09, x + d, y + (rnd() - 0.5) * 0.03); x += d;
      if (rnd() < 0.14) { x += 0.08; c.moveTo(x, y); }
    }
    c.stroke();
  }
  fill(c, '#fffdf6', 2, 0.18, 0.42, 0.5); fill(c, airmail ? '#d79a2b' : BLUE, 2.04, 0.22, 0.34, 0.42); // the stamp has a bomb on it
  c.fillStyle = c.strokeStyle = PAPER; c.lineWidth = 0.03;
  c.beginPath(); c.arc(2.19, 0.46, 0.1, 0, TAU); c.fill();
  c.beginPath(); c.moveTo(2.24, 0.38); c.quadraticCurveTo(2.27, 0.28, 2.34, 0.31); c.stroke();
  postmark(c, 1.62, 0.44, 0.25, -0.1, 'BOMB DELIVERY', 0.6, INK);
};

const slats = (c) => { // half a roller shutter from the top of the door (y = 0) to the hazard sill at its foot
  const n = 11, tall = (1.4 - 0.18) / n;
  fill(c, '#2c61a2', -1, -1, 3, 4);
  for (let i = -1; i < n; i++) {
    const y = i * tall, g = c.createLinearGradient(0, y, 0, y + tall);
    g.addColorStop(0, '#8fbcec'); g.addColorStop(0.16, '#4d89ce'); g.addColorStop(0.7, '#2f69ad'); g.addColorStop(0.86, '#1d4377'); g.addColorStop(1, '#163457');
    fill(c, g, -1, y, 3, tall);
  }
  hazard(c, 1.22, 0.3);
};
/** Black and yellow stripes from side to side, y to y + h. */
const hazard = (c, y, h) => {
  fill(c, INK, -1, y, 3, h);
  c.fillStyle = '#f6bd33'; c.beginPath();
  for (let x = -1; x < 2; x += 0.5) poly(c, [x, y + h, x + 0.25, y + h, x + 0.25 + h, y + 0.02, x + h, y + 0.02]);
  c.fill();
};

/** Every part: name -> [width, height, painter] in tiles. */
const PART = {
  ...Object.fromEntries(Object.entries(FACE).map(([name, draw]) => [name, [1, WALL_H, (c) => {
    draw(c, WALL_H);
    const g = c.createLinearGradient(0, 0, 0, WALL_H); g.addColorStop(0, 'rgba(255,255,255,.35)'); g.addColorStop(0.35, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.42)');
    fill(c, g, -1, -1, 3, 4); fill(c, 'rgba(255,255,255,.7)', -1, 0, 3, 0.04);
  }]])),
  wall0: [1, WALL_H, wallSide()], wall1: [1, WALL_H, wallSide()],
  wall2: [1, WALL_H, wallSide((c) => symbol(c, 'up', 0.5, 0.52, 0.56, { alpha: 0.75 }))],
  wall3: [1, WALL_H, wallSide((c) => symbol(c, 'glass', 0.5, 0.52, 0.6, { alpha: 0.75 }))],
  wall4: [1, WALL_H, wallSide((c, r) => shippingLabel(c, 0.5, 0.46, 0.66, 0.46, 0.06, r))],
  wall5: [1, WALL_H, wallSide((c, r) => packing(c, 0.28, -0.3, 0.72, 0.5, r))],
  wall6: [1, WALL_H, wallSide((c) => symbol(c, 'umbrella', 0.5, 0.52, 0.6, { alpha: 0.75 }))],
  wall7: [1, WALL_H, wallSide((c) => letter(c, 'No. 7', 0.5, 0.52, 0.32, { alpha: 0.75 }))],
  boxTop0: [1, 1, boxTop([0.27, 0.22], 0.05)], boxTop1: [1, 1, boxTop([0.7, 0.74], -0.08)],
  boxTop2: [1, 1, boxTop([0.68, 0.24], 0.1)], boxTop3: [1, 1, boxTop([0.32, 0.76], -0.04)],
  boxSide0: [1, 0.5, boxSide()], boxSide1: [1, 0.5, boxSide('up')], boxSide2: [1, 0.5, boxSide('glass')], boxSide3: [1, 0.5, boxSide('umbrella')],
  bare: [2, 1, strip((c) => { // clear tape: only its shine gives it away
    fill(c, 'rgba(255,250,234,.34)', 0, 0, 2, 1);
    c.fillStyle = 'rgba(255,255,255,.34)'; c.beginPath();
    for (let x = -1; x < 2.5; x += 0.5) poly(c, [x, 1, x + 0.12, 1, x + 0.42, 0, x + 0.3, 0]);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,.22)'; c.beginPath();
    for (let x = -1; x < 2.5; x += 0.5) poly(c, [x + 0.18, 1, x + 0.22, 1, x + 0.52, 0, x + 0.48, 0]);
    c.fill();
    fill(c, 'rgba(255,255,255,.75)', 0, 0.05, 2, 0.045); fill(c, 'rgba(107,68,32,.4)', 0, 0.915, 2, 0.035);
  })],
  chevron: [2, 1, chevrons(INK, '#fff')], chevronInk: [2, 1, chevrons('#fff', INK)], // white parts take the owner's colour
  solid: [2, 1, strip((c) => { fill(c, INK, 0, 0, 2, 1); fill(c, '#fff', 0.11, 0.11, 1.78, 0.78); })],
  tick: [0.9, 0.9, (c) => {
    c.lineJoin = 'round'; c.lineCap = 'round'; c.beginPath(); c.moveTo(0.2, 0.48); c.lineTo(0.38, 0.66); c.lineTo(0.7, 0.26);
    c.strokeStyle = INK; c.lineWidth = 0.27; c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = 0.14; c.stroke();
  }],
  track: [2, 0.44, (c) => { // where a shutter lands
    fill(c, 'rgba(74,42,16,.3)', -1, 0.03, 4, 0.44);
    fill(c, '#3a74b8', -1, 0.02, 4, 0.38); fill(c, '#7eaee0', -1, 0.02, 4, 0.03); fill(c, '#17355c', -1, 0.15, 4, 0.12);
    c.fillStyle = '#17355c'; for (let x = 0.25; x < 2; x += 0.5) for (const y of [0.09, 0.34]) { c.beginPath(); c.arc(x, y, 0.024, 0, TAU); c.fill(); }
  }],
  unlocked: [0.5, 0.5, padlock(true)], locked: [0.5, 0.5, padlock(false)],
  slats: [1, 1.4, slats],
  tube: [1, 0.2, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 0.2);
    g.addColorStop(0, '#9cc4ee'); g.addColorStop(0.45, '#4379bb'); g.addColorStop(1, '#1b3f6d'); fill(c, g, -1, -1, 3, 3);
  }],
  jamb: [1, 1.15, (c) => { // face of a door post: two steel angles, the dark slot the shutter runs in, a hazard foot
    let g = c.createLinearGradient(0, 0, 0, 1.15);
    g.addColorStop(0, '#5c95d6'); g.addColorStop(1, '#3a70b3'); fill(c, g, -1, -1, 3, 4);
    g = c.createLinearGradient(0.27, 0, 0.73, 0);
    g.addColorStop(0, '#0f2745'); g.addColorStop(0.25, '#1b3f6d'); g.addColorStop(1, '#25548e'); fill(c, g, 0.27, 0.1, 0.46, 2);
    fill(c, 'rgba(255,255,255,.45)', 0.73, 0.1, 0.025, 2); fill(c, 'rgba(255,255,255,.35)', 0, -1, 0.03, 4); fill(c, 'rgba(8,24,48,.35)', 0.97, -1, 1, 4);
    c.fillStyle = '#1b3f6d'; for (const x of [0.14, 0.87]) for (const y of [0.16, 0.5, 0.84]) { c.beginPath(); c.arc(x, y, 0.035, 0, TAU); c.fill(); }
    hazard(c, 0.97, 0.3);
  }],
  cap: [1, 0.2, (c) => { fill(c, '#6fa6e2', -1, -1, 3, 3); fill(c, '#a9cdf2', -1, -1, 3, 1.03); fill(c, 'rgba(15,39,69,.55)', 0.27, 0.06, 0.46, 0.09); }],
  badge: [1, 1, (c) => {
    const disc = (r, color) => { c.fillStyle = color; c.beginPath(); c.arc(0.5, 0.5, r, 0, TAU); c.fill(); };
    disc(0.48, INK); disc(0.435, '#c9c2b0'); disc(0.325, PAPER);
  }],
  pad0: [1.5, 1.5, pad(0)], pad1: [1.5, 1.5, pad(1)], pad2: [1.5, 1.5, pad(2)],
  halo: [1.5, 1.5, (c) => { c.strokeStyle = '#fff'; c.lineWidth = 0.075; c.beginPath(); c.arc(0.75, 0.75, 0.66, 0, TAU); c.stroke(); }],
  lid: [1.5, 1.5, (c, rnd, win) => {
    const disc = (x, y, r, color) => { c.fillStyle = color; c.beginPath(); c.arc(0.75 + x, 0.75 + y, r, 0, TAU); c.fill(); };
    disc(0.03, 0.03, 0.72, 'rgba(74,42,16,.5)'); disc(0, 0, 0.71, '#8f6331'); disc(-0.01, -0.014, 0.695, '#eccb9a');
    c.save(); c.beginPath(); c.arc(0.75, 0.75, 0.69, 0, TAU); c.clip(); grain(c, win);
    c.restore();
    c.strokeStyle = '#7d552a'; c.lineWidth = 0.165; c.beginPath(); c.arc(0.75, 0.75, 0.57, 0, TAU); c.stroke(); // groove for the closing ring
  }],
  run: [1, 2, (c) => { // chevrons of a conveyor
    c.fillStyle = '#fff'; c.beginPath();
    for (const y of [-1, 0, 1, 2]) poly(c, [0.12, y + 0.75, 0.5, y + 0.28, 0.88, y + 0.75, 0.88, y + 0.98, 0.5, y + 0.51, 0.12, y + 0.98]);
    c.fill();
  }],
  shade: [1.6, 1.6, (c) => { c.imageSmoothingEnabled = true; c.drawImage(softSquare(), 0, 0, 1.6, 1.6); }],
  cut: [1, 0.16, (c) => { // the edge of a board, with its flutes
    fill(c, '#b98a52', -1, -1, 3, 3);
    c.strokeStyle = '#f0dab2'; c.lineWidth = 0.028; c.beginPath(); c.moveTo(-1, 0.08);
    for (let i = 0; i < 24; i++) c.quadraticCurveTo(-1 + (i + 0.5) / 8, 0.08 + (i % 2 ? 0.1 : -0.1), -1 + (i + 1) / 8, 0.08);
    c.stroke();
    fill(c, '#f3dfb9', -1, -1, 3, 1.028); fill(c, '#e4c795', -1, 0.132, 3, 1);
  }],
  envelope0: [2.6, 1.7, envelope(true)], envelope1: [2.6, 1.7, envelope(false)],
  labels: [3, 1, (c, rnd) => {
    fill(c, '#d9e2e6', -1, -1, 5, 3);
    ['FRAGILE', 'THIS WAY UP', 'FRAGILE'].forEach((t, i) => {
      c.fillStyle = PAPER; c.beginPath(); rounded(c, i + 0.06, 0.1, 0.88, 0.8, 0.06); c.fill();
      c.strokeStyle = BLUE; c.lineWidth = 0.035; c.beginPath(); rounded(c, i + 0.11, 0.15, 0.78, 0.7, 0.04); c.stroke();
      symbol(c, i === 1 ? 'up' : 'glass', i + 0.5, 0.4, 0.36, { ink: BLUE });
      letter(c, t, i + 0.5, 0.72, i === 1 ? 0.088 : 0.11, { ink: BLUE, plain: true });
    });
  }],
  mug: [3, 1, (c) => {
    fill(c, '#f7f3e8', -1, -1, 5, 3); fill(c, BLUE, -1, -1, 5, 1.07); fill(c, BLUE, -1, 0.9, 5, 0.04);
    letter(c, 'No. 1 COURIER', 1.5, 0.5, 0.24, { ink: BLUE });
  }],
  white: [0.3, 0.3, (c) => fill(c, '#fff', -1, -1, 3, 3)],
};
for (let i = 0; i < 10; i++) PART['digit' + i] = [0.5, 0.66, (c) => letter(c, String(i), 0.25, 0.33, 0.52, { ink: INK, plain: true })];
for (let i = 0; i < 3; i++) PART['symbol' + i] = [0.8, 0.8, (c) => { c.translate(0.4, 0.4); c.fillStyle = '#fff'; c.beginPath(); PAD_SYMBOLS[i](c, 0.3); c.fill(); }];

/** The shadow under something square: solid in its middle tile, fading out over 0.3 tiles all round. */
const softSquare = once(() => {
  const n = 64, cv = canvas(n, n), c = cv.getContext('2d'), out = c.createImageData(n, n);
  const edge = (i) => { const t = Math.min(1, Math.min(i + 0.5, n - i - 0.5) / (n * 0.3 / 1.6)); return t * t * (3 - 2 * t); };
  for (let i = 0; i < n * n; i++) { out.data.fill(255, i * 4, i * 4 + 3); out.data[i * 4 + 3] = 255 * edge(i % n) * edge(Math.floor(i / n)); }
  c.putImageData(out, 0, 0);
  return cv;
});

/** All parts laid out in rows on one sheet: `at` says where each one is, in tiles. */
export const PARTS = (() => {
  const at = {}, w = 16;
  let x = GAP, y = GAP, row = 0;
  for (const [name, [pw, ph]] of Object.entries(PART).sort((a, b) => b[1][1] - a[1][1])) {
    if (x + pw + GAP > w) { x = GAP; y += row + 2 * GAP; row = 0; }
    at[name] = { x, y, w: pw, h: ph };
    x += pw + 2 * GAP; row = Math.max(row, ph);
  }
  const names = Object.keys(at), h = Math.ceil((y + row + GAP) * 8) / 8;
  return {
    w, h, at, chores: [paper, worn],
    paint(c, win) {
      names.forEach((name, i) => {
        const p = at[name];
        if (!touches(win, p.x - GAP, p.y - GAP, p.x + p.w + GAP, p.y + p.h + GAP)) return;
        c.save();
        c.beginPath(); c.rect(p.x - GAP, p.y - GAP, p.w + 2 * GAP, p.h + 2 * GAP); c.clip();
        c.translate(p.x, p.y); PART[name][2](c, rng32(100 + i), win);
        c.restore();
      });
    },
  };
})();

// --- the table -------------------------------------------------------------------------------------------------------------

const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

/** Blue laminated planks, repeating every 12 tiles both ways. */
const wood = (sky) => ({
  w: 12, h: 12,
  paint(c, win) {
    const rnd = rng32(77), size = 12;
    fill(c, sky, 0, 0, size, size);
    for (let p = 0; p < 3; p++) { // planks run left to right, four tiles wide
      const y0 = p * 4, tone = (rnd() - 0.5) * 0.09;
      fill(c, tone > 0 ? `rgba(120,170,220,${tone})` : `rgba(5,15,35,${-tone * 2})`, 0, y0, size, 4);
      c.save(); c.beginPath(); c.rect(0, y0, size, 4); c.clip();
      c.lineCap = 'round';
      for (let i = 0; i < 64; i++) { // grain: long waves that leave on the right and come back on the left
        const y = y0 + rnd() * 4, a = 0.05 + rnd() * 0.13, k = 1 + Math.floor(rnd() * 2), ph = rnd() * TAU;
        c.strokeStyle = rnd() < 0.62 ? `rgba(10,26,50,${0.10 + rnd() * 0.16})` : `rgba(140,185,228,${0.05 + rnd() * 0.09})`;
        c.lineWidth = 0.02 + rnd() * 0.05;
        c.beginPath();
        for (let x = -0.5; x <= size + 0.5; x += 0.5) c.lineTo(x, y + Math.sin(x / size * TAU * k + ph) * a);
        c.stroke();
      }
      c.restore();
      fill(c, 'rgba(8,20,40,.62)', 0, y0, size, 0.07); fill(c, 'rgba(150,195,235,.22)', 0, y0 + 0.07, size, 0.04);
      const joint = 2 + rnd() * 8; fill(c, 'rgba(8,20,40,.5)', joint, y0, 0.05, 4); fill(c, 'rgba(150,195,235,.18)', joint + 0.05, y0, 0.03, 4);
    }
    c.lineCap = 'round';
    for (let i = 0; i < 26; i++) { // knife marks, kept away from the edges
      const x = 1 + rnd() * 10, y = 1 + rnd() * 10, a = rnd() * Math.PI, long = 0.2 + rnd() * 0.8;
      c.strokeStyle = `rgba(170,205,238,${0.06 + rnd() * 0.12})`; c.lineWidth = 0.018;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * long, y + Math.sin(a) * long); c.stroke();
    }
  },
});

/** What an arena of this theme stands on. */
export function groundOf({ around, sky }) {
  if (around === 'wood') return wood(sky);
  const size = 12, { paint } = AROUND[around];
  return { w: size, h: size, paint(c, win) {
    const put = (x, y, reach, fn) => { // draws again across the edges, so that no seam shows
      for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
        if (!touches(win, x + dx - reach, y + dy - reach, x + dx + reach, y + dy + reach)) continue;
        c.save(); c.translate(x + dx, y + dy); fn(); c.restore();
      }
    };
    paint(c, size, rng32(91), put, sky);
  } };
}
export const driftOf = ({ around }) => ({ drift: AROUND[around]?.drift || [0, 0], deep: AROUND[around]?.deep || 0 });
