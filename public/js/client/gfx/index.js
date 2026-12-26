// The renderer. Owns the canvas, the camera, the resolution and the order in which the layers draw:
//
//   fog      what you cannot see, as a small top-down texture          fog.js
//   arena    floor, walls, doors, boxes, pads, tape, conveyors, table   arena.js
//   under    on the floor: shadows, blast zones, tick rings, scorches   fx.js (under)
//   movers   couriers, decoys, bombs                                    movers.js
//   fx       in the air: particles, streaks, blasts                     fx.js (draw)
//   labels   name tags, markers around you, stamps at your feet         labels.js
//
// Nothing is created while a match runs: everything is built and drawn once during loading.

import { hex } from './gl.js';
import { themeOf } from './themes.js';
import { Fog } from './fog.js';
import { Arena } from './arena.js';
import { Movers } from './movers.js';
import { Fx } from './fx.js';
import { Labels } from './labels.js';
import { Post } from './post.js';
import { EV, COUNT, PLAY, COLORS } from '../../shared/const.js';

const FOV = 30 * Math.PI / 180; // vertical
const TILT = 58 * Math.PI / 180; // how far above the horizon the camera sits
const SIN = Math.sin(TILT), COS = Math.cos(TILT);
const TIERS = { high: 1, medium: 0.85, low: 0.72 };
// How close your courier may come to the edge of the screen, in CSS pixels: sides, top, bottom. Thumbs and the clock need room.
const KEEP = { upright: [96, 186, 340], sideways: [250, 110, 120], pc: [150, 150, 130] };
const EDGE = 1.4; // a courier never gets closer than this to the rim of the arena, in tiles

export class Gfx {
  /**
   * quality: 'auto' | 'high' | 'medium' | 'low'   calm: no shake, no flashes. Throws when WebGL2 is missing.
   * onready: the first arena is painted and portraits can be had   onfail: this phone says it can do WebGL2 but cannot
   */
  constructor(canvas, { quality = 'auto', calm = false, touch = false, onready, onfail } = {}) {
    this.canvas = canvas; this.calm = calm; this.touch = touch; this.onready = onready; this.onfail = onfail;
    this.opts = { alpha: false, antialias: true, depth: true, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false };
    this.gl = canvas.getContext('webgl2', this.opts);
    if (!this.gl) throw new Error('no WebGL2');
    this.lost = false; this.ready = false; this.dark = 0;
    this.w = this.h = 1; this.scale = 1; this.dirty = true;
    this.setQuality(quality);
    this.shake = 0; this.flash = 0; this.lift = this.side = 0; this.warm = 0;
    this.stats = { fps: 60, ms: 0, scale: 1, tier: this.tier, calls: 0 };
    this.frame = {
      view: null, now: 0, dt: 0, vp: new Float32Array(16), eye: new Float32Array(3), right: new Float32Array([1, 0, 0]), up: new Float32Array([0, COS, -SIN]),
      px: 32, w: 1, h: 1, scale: 1, fog: null, flash: 0, calm, low: false, L: null, lamps: new Float32Array(16), shine: new Float32Array(12),
    };
    this.probe = null; this.blasts = Array.from({ length: 3 }, () => ({ x: 0, y: 0, at: -9 })); this.blown = 0;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; this.ready = false; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.build(); });
    this.build();
  }

  /** Create every GL object. Runs again if the phone took the graphics context away while we were in the background. */
  build() {
    const { gl } = this;
    gl.clearColor(0.13, 0.22, 0.34, 1);
    gl.frontFace(gl.CCW); gl.cullFace(gl.BACK); gl.depthFunc(gl.LEQUAL);
    this.near = 1; this.sky = [0.13, 0.22, 0.34]; this.frame.L = null; this.layers = []; this.warm = 0; this.ready = false;
    // One part per frame: shaders take a phone a moment, and a tap on Play should not have to wait for all of them.
    this.parts = [
      () => { this.fog = new Fog(gl); },
      () => { this.layers.push(this.arena = new Arena(gl)); },
      () => { this.layers.push(this.movers = new Movers(gl)); },
      () => { this.layers.push(this.fx = new Fx(gl)); },
      () => { this.layers.push(this.labels = new Labels(gl)); },
      () => { this.post = new Post(gl); },
    ];
  }

  setQuality(q) { this.quality = q; this.tier = q === 'auto' ? remembered() : q; this.dirty = true; }
  setCalm(b) { this.calm = b; }

  /** Get an arena ready ahead of time (a few milliseconds per call until it returns true). */
  prepare(L) { return this.lost || this.parts.length ? false : this.arena.prepare(L); }

  enter(L) {
    if (this.frame.L === L) return;
    this.frame.L = L; this.sky = hex(themeOf(L).sky);
    this.fog.level(L);
    for (const l of this.layers) l.level?.(L);
  }

  resize() { this.dirty = true; }

  measure() {
    this.dirty = false; this.dense = window.devicePixelRatio;
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    // Enough pixels to look crisp, never more than the phone's budget. On tablets and huge monitors the floor decides, so it moves with the tier.
    const budget = this.touch ? 1.0e6 : 3.0e6, floor = (this.touch ? 1 : 0.7) * TIERS[this.tier];
    const top = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(budget / (this.w * this.h)));
    this.scale = Math.max(Math.min(floor, window.devicePixelRatio || 1), top * TIERS[this.tier]);
    const cw = Math.round(this.w * this.scale), ch = Math.round(this.h * this.scale);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
  }

  /** A tile is about 42 CSS pixels on a phone, and the short side never shows more than 12 tiles. */
  camera(view) {
    const f = this.frame, short = Math.min(this.w, this.h), tall = this.h > this.w;
    const tiles = Math.min(this.touch || short < 600 ? 9.2 : 12, Math.max(7.6, short / 39));
    const a = this.w / this.h, tan = Math.tan(FOV / 2);
    // Half the height of the picture at the focus, measured square to the view.
    const wideHalf = tall ? tiles / 2 / a : (tiles * SIN) / 2;
    const win = view.mode === 'play' && view.winner >= 0; // the last one standing gets a close-up
    this.near += ((win ? 0.66 : 1) - this.near) * (view.winner < 0 ? 1 : 1 - Math.exp(-view.dt * 2.6));
    const half = wideHalf * this.near, d = half / tan;
    // Upright phones: thumbs cover the bottom, so your courier sits a little above the middle. Behind the title the chase
    // goes where the label and the buttons leave room for it: below the label, or to the right of it.
    const title = view.mode === 'attract', wide = !tall && this.w >= 900, ease = this.warm ? 1 - Math.exp(-view.dt * 5) : 1;
    this.lift += ((tall ? (title ? -0.16 : 0.17) : 0.02) - this.lift) * ease; this.side += ((title && wide ? 0.38 : 0) - this.side) * ease;
    const lift = this.lift, side = this.side;
    let sx = 0, sy = 0;
    if (this.shake > 0 && !this.calm) { const t = view.now * 38; sx = Math.sin(t * 1.3) * this.shake; sy = Math.cos(t * 1.7) * this.shake; }
    // Near the rim the camera stays behind, so that the picture shows the arena rather than the table around it. Not behind
    // the title: there the chase has to stay in the gap.
    const L = view.level, px = this.h / 2 / half, deep = half / SIN, K = this.touch ? (tall ? KEEP.upright : KEEP.sideways) : KEEP.pc;
    const l0 = (1 + side) * half * a - K[0] / px + EDGE, l1 = (1 - side) * half * a - K[0] / px + EDGE;
    const t0 = (1 - lift) * deep - K[1] / (px * SIN) + EDGE, t1 = (1 + lift) * deep - K[2] / (px * SIN) + EDGE;
    const cx = (title ? view.cam.x : keep(view.cam.x, l0, L.w - l1)) + sx, cz = (title ? view.cam.y : keep(view.cam.y, t0, L.h - t1)) + sy;
    const ex = cx, ey = d * SIN, ez = cz + d * COS;
    f.eye[0] = ex; f.eye[1] = ey; f.eye[2] = ez;
    const near = Math.max(1, d - 26), far = d + 40;
    const fy = 1 / tan, fx = fy / a, zz = (far + near) / (near - far), zw = (2 * far * near) / (near - far);
    // view rows: right (1,0,0), up (0,COS,-SIN), back (0,SIN,COS)
    const m = f.vp, tx = -ex, ty = -(COS * ey - SIN * ez), tz = -(SIN * ey + COS * ez);
    // lens shift: adding side * w to clip x and lift * w to clip y moves the picture without bending it (w = -view z)
    m[0] = fx; m[4] = -side * SIN; m[8] = -side * COS; m[12] = fx * tx - side * tz;
    m[1] = 0; m[5] = fy * COS - lift * SIN; m[9] = -fy * SIN - lift * COS; m[13] = fy * ty - lift * tz;
    m[2] = 0; m[6] = zz * SIN; m[10] = zz * COS; m[14] = zz * tz + zw;
    m[3] = 0; m[7] = -SIN; m[11] = -COS; m[15] = -tz;
    f.px = this.h / 2 / half; f.w = this.w; f.h = this.h; f.scale = this.scale;
  }

  /** Ground point (h tiles up) -> CSS pixels in the canvas. out: { x, y, on } where on = inside the picture. */
  project(x, y, h, out) {
    const m = this.frame.vp;
    const w = m[7] * h + m[11] * y + m[15] || 1e-6;
    out.x = ((m[0] * x + m[4] * h + m[8] * y + m[12]) / w * 0.5 + 0.5) * this.w;
    out.y = (0.5 - (m[1] * x + m[5] * h + m[9] * y + m[13]) / w * 0.5) * this.h;
    out.on = w > 0 && out.x >= 0 && out.y >= 0 && out.x <= this.w && out.y <= this.h;
    return out;
  }

  /** CSS pixels in the canvas -> the spot on the floor under them. out: { x, y } in tiles. */
  unproject(px, py, out) {
    const m = this.frame.vp, nx = px / this.w * 2 - 1, ny = 1 - py / this.h * 2;
    const z = (m[13] - ny * m[15]) / (ny * m[11] - m[9]), w = m[11] * z + m[15];
    out.y = z; out.x = (nx * w - m[8] * z - m[12]) / m[0];
    return out;
  }

  draw(view) {
    if (this.lost) { // some phones never give the graphics back: three seconds in the dark are enough. By the clock: view.dt stands still in a pause
      const t = performance.now(); this.dark += Math.min(100, t - (this.lastT || t)); this.lastT = t;
      if (this.dark > 3000) { this.dark = 0; this.onfail?.(new Error('graphics lost for good')); } // and again, if the file with the plain drawing could not be had
      return;
    }
    this.dark = 0;
    if (this.parts.length) { try { this.parts.shift()(); } catch (e) { this.lost = true; this.onfail?.(e); } return; }
    if (!view.level || !view.dyn) return;
    const { gl, frame: f } = this;
    if (this.dirty || this.dense !== window.devicePixelRatio) this.measure(); // a window moved to a finer screen gets no resize event
    if (f.L !== view.level) this.enter(view.level);
    this.feel(view);
    this.camera(view);
    f.view = view; f.now = view.now; f.dt = view.dt; f.flash = this.calm ? 0 : this.flash; f.calm = this.calm; f.low = this.tier === 'low';
    const me = view.chars.find(isMe) || null;
    this.fog.draw(view, me ? me.x : view.cam.x, me ? me.y : view.cam.y);
    f.fog = this.fog.tex; this.light(view);
    const post = this.tier === 'high' && this.post.begin(this.canvas.width, this.canvas.height);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.depthMask(true);
    gl.clearColor(...this.sky, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.arena.draw(f);
    this.fx.under(f);
    this.movers.draw(f);
    this.fx.draw(f);
    this.labels.draw(f);
    if (post) this.post.end(this.calm ? 0.6 : 1);
    this.pace(view);
    if (!this.ready && ++this.warm > 2 && this.arena.done !== false) { this.ready = true; this.onready?.(); }
  }

  /** The four lights that matter most right now: blasts, then bombs in sight, then dashes, then a soft one that is always mine. */
  light(v) {
    const { lamps, shine } = this.frame, calm = this.calm ? 0.45 : 1; let n = 0;
    const lamp = (x, y, reach, k, r, g, b) => { if (n > 3) return; lamps[n * 4] = x; lamps[n * 4 + 1] = y; lamps[n * 4 + 2] = 1 / reach; shine[n * 3] = r * k; shine[n * 3 + 1] = g * k; shine[n * 3 + 2] = b * k; n++; };
    lamps.fill(0); shine.fill(0);
    for (const e of v.events) if (e.type === EV.BOOM) { const b = this.blasts[this.blown++ % 3]; b.x = e.x; b.y = e.y; b.at = v.now; }
    for (const b of this.blasts) { const t = (v.now - b.at) / 0.8; if (t >= 0 && t < 1) lamp(b.x, b.y, 8.5, 2.6 * calm * (1 - t) * (1 - t), 1, 0.62, 0.25); }
    for (const b of v.bombs) for (const c of v.chars) if (b.on && !c.decoy && c.slot === b.show && c.vis > 0.05) {
      const beat = Math.exp(-Math.max(0, v.now - b.last) * 6) * calm;
      lamp(c.x, c.y, 3.6 + b.heat, (0.25 + 0.3 * b.heat + 0.75 * beat) * c.vis, 1, 0.62 - 0.4 * b.heat, 0.25 - 0.15 * b.heat);
    }
    for (const g of v.gifts) if (Math.abs(g.x - v.cam.x) + Math.abs(g.y - v.cam.y) < 11) lamp(g.x, g.y, 2.6, 0.6, ...COIN[g.kind]);
    for (const c of v.chars) if (c.dash && c.vis > 0.3 && c.here) { const [r, g, b] = PAINT[c.color]; lamp(c.x, c.y, 2.8, 0.7 * calm, r, g, b); }
    for (const c of v.chars) if (isMe(c) && c.here) lamp(c.x, c.y, 4.6, 0.2, 1, 0.97, 0.88);
  }

  /** Things the whole picture feels: a blast shakes it, harder when close. */
  feel(view) {
    for (const e of view.events) {
      if (e.type !== EV.BOOM) continue;
      const d = Math.hypot(e.x - view.cam.x, e.y - view.cam.y);
      this.shake = Math.max(this.shake, 0.24 * Math.max(0, 1 - d / 16));
      this.flash = Math.max(this.flash, 0.35 * Math.max(0, 1 - d / 12));
    }
    this.shake *= Math.exp(-view.dt * 9); if (this.shake < 0.003) this.shake = 0;
    this.flash *= Math.exp(-view.dt * 11); if (this.flash < 0.004) this.flash = 0;
  }

  /**
   * Pick the resolution during the countdown, and go down once more if play turns out heavier than that. A phone that is
   * merely capped at 30 frames (low power mode) gains nothing from fewer pixels, so a step down that does not help is undone.
   */
  pace(view) {
    const t = performance.now(), gap = t - (this.lastT || t);
    this.lastT = t;
    if (gap > 0 && gap < 250) this.stats.fps += (1000 / gap - this.stats.fps) * 0.05;
    this.stats.scale = this.scale; this.stats.tier = this.tier;
    if (this.quality !== 'auto' || view.mode === 'attract') return;
    if (view.phase === COUNT) {
      if (this.arena.done === false) { this.probe = null; return; } // still painting: that says nothing about the match
      if (!this.probe || this.probe.turn !== view.turn) this.probe = { turn: view.turn, step: 0, at: t, gaps: [], from: this.tier, first: 0, cap: 0, stepped: false };
      const p = this.probe;
      if (gap > 0 && gap < 250) p.gaps.push(gap);
      if (t - p.at < 900 || p.step > 2) return;
      const med = median(p.gaps); p.gaps.length = 0; p.at = t;
      if (p.step === 0) { p.first = med; if (this.tier !== 'low' && med > 20 && view.count > 1) { this.tier = 'low'; this.dirty = true; p.step = 1; } else p.step = 9; }
      else if (p.step === 1) {
        p.step = 9; this.dirty = true;
        if (med > p.first * 0.9) { this.tier = p.from; p.cap = p.first; } else if (p.from === 'high') { this.tier = 'medium'; p.step = 2; } else remember(this.tier);
      } else { if (med > 20) { this.tier = 'low'; this.dirty = true; } p.step = 9; remember(this.tier); }
    } else if (view.phase === PLAY && this.probe && !this.probe.stepped && this.tier !== 'low') {
      // One step down per match at most, and only when many frames come later than this phone could show them.
      const p = this.probe, late = Math.max(25, p.cap * 1.5); p.gaps.push(gap); if (p.gaps.length < 120) return;
      const slow = p.gaps.filter(g => g > late).length; p.gaps.length = 0;
      if (slow > 30) { p.stepped = true; this.tier = this.tier === 'high' ? 'medium' : 'low'; this.dirty = true; remember(this.tier); }
    }
  }

  /** A small picture of a courier for menus, as a data URL ('' if it cannot be made). */
  portrait(color, hat, size = 96) { try { return this.lost || this.parts.length ? '' : this.movers.portrait(color, hat, size); } catch { return ''; } }
}

const COIN = [[1, 0.75, 0.2], [0.3, 0.6, 1], [0.4, 0.95, 1]];
const PAINT = COLORS.map(c => hex(c.hex));
const isMe = (c) => c.mine && !c.decoy;
/** v kept between lo and hi, slowing down softly on the way there. In the middle when there is no room between them. */
function keep(v, lo, hi) {
  if (lo >= hi) return (lo + hi) / 2;
  const r = Math.min(1.5, (hi - lo) / 2);
  if (v < lo + r) { const t = Math.max(0, (v - lo + r) / (2 * r)); return lo + r * t * t; }
  if (v > hi - r) { const t = Math.max(0, (hi + r - v) / (2 * r)); return hi - r * t * t; }
  return v;
}
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1] || 0; };
const KEY = 'bomb-delivery:gfx';
/** One step above where the last visit ended: one hot afternoon must not blur the game for good, and a phone too slow for it shows that within a second. */
function remembered() { try { const v = localStorage.getItem(KEY) === 'low' ? 'medium' : 'high'; remember(v); return v; } catch { return 'high'; } }
function remember(v) { try { localStorage.setItem(KEY, v); } catch { /* private window: fine */ } }
