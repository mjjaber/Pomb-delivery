// Markers that face the screen: who is who, where the bombs are, what the context button would do, and the rubber
// stamps at your feet. All of it is one batch of little pictures cut from one sheet, laid out in CSS pixels.
//
// The sheet is painted while the game loads and again at the start of each match, when the names are known. During play
// only a single tag ever changes, when somebody takes over a bot. A pin is a drop with its point towards something;
// what it is about is drawn upright on top of it.

import { program, fixed, vao, state, Stream, rounded, HEAD_H, HOLD_H, BOMB_R, DOOR_H, BOX_H } from './gl.js';
import { sees } from '../../shared/level.js';
import { rectDist } from '../../shared/match.js';
import { drawPower, drawEmote } from './faces.js';
import * as C from '../../shared/const.js';

const { EV } = C;
const TAU = Math.PI * 2;
const INK = '#1d1646', PAPER = '#ffffff', RED = '#f0304a', BLUE = '#2f6bff', GREEN = '#0fa75f', KRAFT = '#e3c08c', AMBER = '#d9983f', YELLOW = '#ffd23f', STEEL = '#c9d3df';
const UI = 'Fredoka, "Arial Narrow", "Roboto Condensed", system-ui, sans-serif';
const STENCIL = '"Lilita One", "Arial Narrow", Impact, sans-serif';

const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const PLAIN = [1, 1, 1], HOT = [0.90, 0.27, 0.21], SET = [0.56, 0.78, 1];
const TINTS = C.COLORS.map(c => rgb(c.hex)), BLACK = C.COLORS.findIndex(c => c.name === 'Black');

const OVER_HEAD = HEAD_H + 0.12, OVER_BOMB = HOLD_H + BOMB_R + 0.65; // where names go: above a bomb they stay clear of the fuse, which burns down

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (dt, rate) => 1 - Math.exp(-rate * dt);
const length = (x, y) => Math.sqrt(x * x + y * y);
/** Slapped on from above: starts big, lands at 1, `t` seconds after it began. */
const slap = (t) => 1 + 0.9 * clamp(1 - t / 0.12, 0, 1) ** 2;

const VS = `
in vec2 aQuad; in vec4 aAt; in vec4 aUv; in vec4 aTint; in vec4 aHow;
uniform vec2 uSize; out vec2 vUv; out vec4 vTint; out vec2 vLeft;
void main() {
  vec2 q = (aQuad - 0.5) * aAt.zw, p = aAt.xy + vec2(q.x * aHow.y - q.y * aHow.x, q.x * aHow.x + q.y * aHow.y);
  vUv = aUv.xy + aQuad * aUv.zw; vTint = aTint; vLeft = vec2(aQuad.x, aHow.z);
  gl_Position = vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, 0.0, 1.0);
}`;
const FS = `
in vec2 vUv; in vec4 vTint; in vec2 vLeft; uniform sampler2D uTex; out vec4 o;
const vec3 PAPER = vec3(1.0);
void main() {
  vec4 c = texture(uTex, vUv, -0.5);
  c.rgb *= vTint.rgb;
  c.rgb = mix(c.rgb, PAPER * c.a, 0.72 * smoothstep(vLeft.y - 0.01, vLeft.y + 0.01, vLeft.x)); // ink that has run dry
  o = c * vTint.a;
}`;

// --- the sheet -------------------------------------------------------------------------------------------------------

const SHEET_W = 512, SHEET_H = 512; // CSS px; painted at twice that
const DENSITY = 2;
const NAME_W = 124, NAME_H = 24;

/** Puts little pictures next to each other on one canvas. */
class Sheet {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = SHEET_W * DENSITY; this.canvas.height = SHEET_H * DENSITY;
    this.g = this.canvas.getContext('2d');
  }

  start() {
    const { g } = this;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.x = this.y = this.row = 0;
  }

  /** Finds a free spot of w by h CSS px and paints it. Returns the picture: what it takes to draw it, and to paint it again. */
  add(w, h, how) {
    if (this.x + w > SHEET_W) { this.x = 0; this.y += this.row; this.row = 0; }
    const { x, y } = this, s = { x, y, u: (x + 0.5) / SHEET_W, v: (y + 0.5) / SHEET_H, du: (w - 1) / SHEET_W, dv: (h - 1) / SHEET_H, w: w - 1, h: h - 1 };
    this.x += w; this.row = Math.max(this.row, h);
    this.paint(s, how);
    return s;
  }

  /** Calls how(g) with the origin in the middle of the picture's spot. */
  paint(s, how) {
    const { g } = this, w = s.w + 1, h = s.h + 1;
    g.setTransform(DENSITY, 0, 0, DENSITY, (s.x + w / 2) * DENSITY, (s.y + h / 2) * DENSITY);
    g.clearRect(-w / 2, -h / 2, w, h);
    g.save(); g.lineJoin = g.lineCap = 'round'; how(g); g.restore();
  }
}

/** Stroke the current path in ink and fill it. */
function inked(g, fill, edge = 2.5) { g.lineWidth = edge * 2; g.strokeStyle = INK; g.stroke(); g.fillStyle = fill; g.fill(); }
const disc = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, TAU); };
const line = (g, ...p) => { g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); };

const PIN = 16, TIP = 25; // a pin: radius of its head, how far its point reaches
function pin(g) {
  const a = Math.acos(PIN / TIP) * 0.9;
  g.beginPath(); g.arc(0, 0, PIN, a, TAU - a); g.lineTo(TIP, 0); g.closePath();
  inked(g, PAPER);
}

function bombIcon(g) {
  g.lineWidth = 2.6; g.strokeStyle = INK;
  g.beginPath(); g.moveTo(3, -5); g.quadraticCurveTo(5, -10, 9, -8.5); g.stroke();
  g.fillStyle = INK; g.save(); g.translate(2.5, -5); g.rotate(0.45); g.fillRect(-3.6, -3, 7.2, 5); g.restore();
  disc(g, -1.5, 3, 9); g.fill();
  g.strokeStyle = PAPER; g.lineWidth = 2; g.beginPath(); g.arc(-1.5, 3, 5.6, Math.PI * 1.05, Math.PI * 1.45); g.stroke();
  g.beginPath(); for (let i = 0; i < 12; i++) { const r = i % 2 ? 2.2 : 4.8, a = (i / 12) * TAU; g.lineTo(9.5 + r * Math.cos(a), -8.5 + r * Math.sin(a)); } g.closePath(); inked(g, YELLOW, 1.2);
}

function padlock(g, open) {
  g.save();
  if (open) { g.translate(4.5, -1); g.rotate(0.5); g.translate(-4.5, -1); }
  const hoop = () => { g.beginPath(); g.moveTo(-4.5, 0); g.lineTo(-4.5, -4); g.arc(0, -4, 4.5, Math.PI, 0); g.lineTo(4.5, open ? -3 : 0); g.stroke(); };
  g.strokeStyle = INK; g.lineWidth = 6; hoop(); g.strokeStyle = STEEL; g.lineWidth = 2.4; hoop();
  g.restore();
  g.beginPath(); rounded(g, -8, -1, 16, 11.5, 2); inked(g, YELLOW, 1.7);
  g.fillStyle = INK; disc(g, 0, 3.6, 1.9); g.fill(); g.fillRect(-1, 4, 2, 4);
}

function tapeRoll(g) {
  g.beginPath(); g.moveTo(0, 9.5); g.lineTo(11, 9.5); g.lineTo(11, 5.5); g.lineTo(0, 5.5); inked(g, AMBER, 1.7);
  disc(g, -1, 0, 9.5); inked(g, AMBER, 1.7);
  disc(g, -1, 0, 4.4); inked(g, PAPER, 1.7);
}

function boxIcon(g) {
  g.beginPath(); g.rect(-9, -5, 18, 13); inked(g, KRAFT, 1.7);
  g.beginPath(); g.moveTo(-9, -5); g.lineTo(-6, -9.5); g.lineTo(6, -9.5); g.lineTo(9, -5); g.closePath(); inked(g, '#cfa46a', 1.7);
  g.fillStyle = PAPER; g.fillRect(-2, -9, 4, 9);
}

function eyes(g) {
  for (const s of [-1, 1]) {
    g.beginPath(); g.ellipse(s * 5.2, 0, 4.6, 6.2, 0, 0, TAU); inked(g, '#fff', 1);
    g.fillStyle = INK; g.beginPath(); g.ellipse(s * 5.2, 0.8, 2.5, 3.6, 0, 0, TAU); g.fill();
  }
}

/** One of the two stamps a courier starts with in a small match. */
function lifeIcon(g) {
  g.beginPath(); g.rect(-4.5, -5.5, 9, 11); inked(g, PAPER, 1.6);
  g.fillStyle = BLUE; g.fillRect(-2.6, -3.6, 5.2, 7.2);
}

/** A rubber stamp on a paper label. */
function stampOn(g, text, color, w, h) {
  g.beginPath(); rounded(g, -w / 2, -h / 2, w, h, 5); inked(g, PAPER, 1.6);
  g.strokeStyle = g.fillStyle = color; g.lineWidth = 2;
  g.beginPath(); rounded(g, -w / 2 + 3.5, -h / 2 + 3.5, w - 7, h - 7, 2.5); g.stroke();
  g.fillText(text, 0, 1.5);
}

export class Labels {
  constructor(gl) {
    this.gl = gl;
    this.prog = program(gl, 'labels', VS, FS, ['aQuad', 'aAt', 'aUv', 'aTint', 'aHow']);
    this.sprites = new Stream(gl, 16 * 128);
    this.va = vao(gl, [[fixed(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1])), 2, 0, [[0, 2, 0]]],
      [this.sprites.b, 16, 1, [[1, 4, 0], [2, 4, 4], [3, 4, 8], [4, 4, 12]]]]);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.sheet = new Sheet();
    this.names = new Array(C.MAX_PLAYERS).fill(null); this.painted = new Array(C.MAX_PLAYERS).fill('');
    this.paint([]);
    // Fonts may arrive later than this: then it is painted again, but not in the middle of a match.
    const fonts = [`600 20px ${UI}`, `30px ${STENCIL}`].map(font => document.fonts?.load(font));
    Promise.all(fonts).then(() => { this.stale = true; }, () => { /* the fallback fonts will do */ });

    this.tags = Array.from({ length: C.MAX_PLAYERS + 4 }, () => ({ key: '', on: false, k: 0, up: 0, lift: 0, want: 0, x: 0, y: 0, w: 0, slot: 0, lives: 0, vis: 0, far: 0 }));
    this.order = this.tags.slice();
    this.pins = Array.from({ length: 6 }, () => ({ id: -1, on: false, k: 0, dx: 0, dy: 0, x: 0, y: 0, size: 1, heat: 0, last: 0 }));
    this.tint = [1, 1, 1]; this.cell = { x0: 0, y0: 0, x1: 0, y1: 0 };
    this.act = { on: false, k: 0, type: '', x: 0, y: 0, latched: false, t: 0 };
    this.x = this.y = 0; // where spot() found something
    this.moodT = new Float64Array(C.MAX_PLAYERS); this.moodN = new Uint8Array(C.MAX_PLAYERS);
    this.turn = -1; this.mode = ''; this.time = 0;
    this.sweep();
  }

  sweep() {
    for (const t of this.tags) { t.key = ''; t.k = 0; }
    for (const p of this.pins) { p.id = -1; p.k = 0; }
    this.moodT.fill(-9);
    this.act.k = this.hid = this.here = 0; this.over = false;
    this.youT = this.sentT = -9; this.youX = this.youY = this.sentX = this.sentY = 0;
  }

  // --- painting the sheet ----------------------------------------------------------------------------------------------

  /** Paints everything once. `chars`: whose names are needed. */
  paint(chars) {
    this.stale = false;
    const { gl, sheet } = this, icon = (fn, ...more) => sheet.add(30, 30, g => fn(g, ...more));
    sheet.start();
    this.pin = sheet.add(60, 40, pin);
    this.disc = sheet.add(40, 40, g => { disc(g, 0, 0, PIN); inked(g, PAPER); });
    this.bomb = icon(bombIcon); this.open = icon(padlock, true); this.shut = icon(padlock, false); this.tape = icon(tapeRoll); this.box = icon(boxIcon);
    this.eyes = sheet.add(28, 18, eyes); this.life = sheet.add(16, 18, lifeIcon);
    const stamp = (text, color) => {
      sheet.g.font = `25px ${STENCIL}`;
      const w = Math.ceil(sheet.g.measureText(text).width) + 20, h = 34;
      return sheet.add(w + 6, h + 6, g => { g.font = `25px ${STENCIL}`; g.textAlign = 'center'; g.textBaseline = 'middle'; stampOn(g, text, color, w, h); });
    };
    sheet.g.setTransform(1, 0, 0, 1, 0, 0);
    this.noReturns = stamp('NO RETURNS', RED); this.hiding = stamp('HIDDEN', BLUE); this.fake = stamp('FAKE', INK);
    this.sent = stamp('DELIVERED', GREEN); this.set = stamp('SET', BLUE);
    this.you = sheet.add(66, 62, g => {
      g.font = `32px ${STENCIL}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 7; g.strokeStyle = INK; g.fillStyle = PAPER;
      g.strokeText('YOU', 0, -13); g.fillText('YOU', 0, -13);
      line(g, -5, 5, 5, 5, 5, 13, 13, 13, 0, 27, -13, 13, -5, 13); g.closePath(); inked(g, PAPER, 2.8);
    });
    this.coins = [0, 1, 2].map(k => sheet.add(66, 66, g => drawPower(g, k, 31)));
    this.moods = [0, 1, 2, 3].map(n => sheet.add(56, 56, g => drawEmote(g, n, 26)));
    this.bubble = sheet.add(110, 110, g => {
      const s = g.createRadialGradient(0, 0, 26, 0, 0, 51);
      for (const [at, a] of [[0, 0.04], [0.6, 0.16], [0.9, 0.5], [1, 0.3]]) s.addColorStop(at, `rgba(96,180,255,${a})`);
      disc(g, 0, 0, 51); g.fillStyle = s; g.fill(); g.lineWidth = 3.5; g.strokeStyle = 'rgba(214,240,255,.95)'; g.stroke();
      g.lineWidth = 6; g.strokeStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(0, 0, 40, Math.PI * 1.12, Math.PI * 1.36); g.stroke(); disc(g, -14, -38, 3); g.fillStyle = '#fff'; g.fill();
    });
    this.ice = sheet.add(92, 100, g => {
      line(g, -34, -36, -8, -46, 30, -38, 40, 6, 34, 40, -6, 46, -38, 36, -42, -2); g.closePath();
      const s = g.createLinearGradient(-30, -40, 30, 40); s.addColorStop(0, 'rgba(225,250,255,.85)'); s.addColorStop(0.5, 'rgba(110,215,250,.5)'); s.addColorStop(1, 'rgba(60,170,240,.75)');
      g.fillStyle = s; g.fill(); g.lineWidth = 4; g.strokeStyle = '#eaffff'; g.stroke();
      g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.85)'; line(g, -26, -22, -14, -34); g.stroke(); line(g, -28, -8, -4, -32); g.stroke(); line(g, 16, 32, 28, 18); g.stroke();
    });
    this.names.fill(null);
    for (const c of chars) if (!c.decoy) this.nameTag(c);

    this.upload(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, sheet.canvas));
  }

  upload(send) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); send(); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  nameTag({ name, slot }) {
    const { sheet, names } = this;
    let wide = 0;
    const write = (g) => {
      g.font = `600 16px ${UI}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 5; g.strokeStyle = INK; g.fillStyle = PAPER;
      g.strokeText(name, 0, 0.5, NAME_W - 8); g.fillText(name, 0, 0.5, NAME_W - 8);
      wide = Math.min(NAME_W - 8, g.measureText(name).width);
    };
    if (names[slot]) sheet.paint(names[slot], write); else names[slot] = sheet.add(NAME_W, NAME_H, write);
    names[slot].text = wide; // the letters alone, without the empty space round them
    this.painted[slot] = name;
  }

  /** Somebody took over a bot in the middle of a match: one tag, one tiny upload. */
  rename(c) {
    const { gl, sheet } = this, { x, y } = this.names[c.slot], at = [x, y, NAME_W, NAME_H].map(n => n * DENSITY);
    this.nameTag(c);
    this.upload(() => gl.texSubImage2D(gl.TEXTURE_2D, 0, ...at, gl.RGBA, gl.UNSIGNED_BYTE, sheet.g.getImageData(...at)));
  }

  // --- every frame -----------------------------------------------------------------------------------------------------

  draw(f) {
    const { gl } = this, v = f.view, playing = v.phase === C.PLAY && v.mode === 'play';
    if (v.turn !== this.turn || v.mode !== this.mode || v.time < this.time - 1) { this.sweep(); this.youT = v.now + 2.5; } // a new match, or one I have just walked into
    this.turn = v.turn; this.mode = v.mode; this.time = v.time;
    let paint = this.stale && !playing;
    for (const c of v.chars) {
      if (c.decoy || c.name === this.painted[c.slot]) continue;
      if (playing && this.names[c.slot]) this.rename(c); else paint = true;
    }
    if (paint) this.paint(v.chars);
    this.f = f; this.sprites.n = 0;
    this.zoom = clamp(Math.sqrt(f.px / 40), 1, 1.3); // couriers are bigger on a big screen: so are their labels
    if (v.level && v.phase !== C.LOBBY) this.layToys(v, f);
    if (v.mode === 'play' && v.phase !== C.LOBBY) this.lay(v, f);
    else this.put(this.disc, -99, -99, 1, 0, 0, PLAIN); // keeps the shader warm behind the menus
    if (!this.sprites.n) return;
    state(gl, { blend: true, depth: false, write: false, cull: false });
    gl.useProgram(this.prog.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(this.prog.u.uTex, 0); gl.uniform2f(this.prog.u.uSize, f.w, f.h);
    this.sprites.send(); gl.bindVertexArray(this.va);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.sprites.n / 16);
    gl.bindVertexArray(null);
  }

  /** What is as large as its place in the arena: power-ups hovering, bubbles and ice round couriers. */
  layToys(v, f) {
    const k = f.px / this.zoom;
    for (const g of v.gifts) {
      const age = v.now - g.born, bob = f.calm ? 0 : Math.sin(v.now * 3.2 + g.spot);
      if (!this.spot(g.x, g.y, 0.72 + 0.1 * bob, 60)) continue;
      const pop = age < 0.35 ? 1.25 * Math.sin(Math.min(1, age / 0.35) * 2.2) / 1.01 : 1, coin = this.coins[g.kind], turn = f.calm ? 1 : 0.86 + 0.14 * Math.cos(v.now * 2.6 + g.spot);
      this.put(coin, this.x, this.y, 1.12 * k / coin.w * pop, 0.12 * bob, 1, PLAIN, 2, turn);
    }
    for (const c of v.chars) {
      if (c.decoy || !c.here || c.vis < 0.1) continue;
      if (c.shield > 0 && (c.shield > 1.6 || f.calm || Math.sin(v.now * 22) > -0.3) && this.spot(c.x, c.y, HEAD_H * 0.5, 60)) this.put(this.bubble, this.x, this.y, (2.05 + 0.05 * Math.sin(v.now * 5)) * k / this.bubble.w, 0, c.vis, PLAIN);
      if (c.frozen > v.now && this.spot(c.x, c.y, HEAD_H * 0.48, 60)) this.put(this.ice, this.x, this.y, 1.55 * k / this.ice.w * Math.min(1, (c.frozen - v.now) * 8), 0, c.vis, PLAIN);
    }
  }

  /** Faces over heads. */
  layMoods(v, f) {
    for (const c of v.chars) {
      const age = v.now - this.moodT[c.slot];
      if (c.decoy || !c.here || c.vis < 0.3 || age > 1.9) continue;
      this.spot(c.x, c.y, c.holder ? OVER_BOMB : OVER_HEAD);
      const size = Math.min(1, age / 0.1, (1.9 - age) / 0.12) * (1 + 0.35 * Math.max(0, 1 - age / 0.22));
      this.put(this.moods[this.moodN[c.slot]], this.x, this.y - (c.mine ? 24 : 44) * this.zoom, size, f.calm ? 0 : 0.14 * Math.sin(v.now * 9), 1, PLAIN);
    }
  }

  lay(v, f) {
    let me = null;
    for (const c of v.chars) if (c.mine && !c.decoy && c.here) me = c;
    const playing = v.phase === C.PLAY && v.winner < 0;
    this.listen(v);
    this.findMe(v, me, playing, f);
    this.layStamps(v, me, playing, f);
    this.layGhost(v, playing);
    this.layAction(v, f);
    if (me && playing) this.layBlips(v, me, f);
    this.layBombs(v, me, playing, f);
    if (this.here > 0.03) this.put(this.you, this.youX, this.youY - (f.calm ? 0 : 5 * Math.abs(Math.sin(v.now * 5))) * this.zoom, this.here, 0, 1, PLAIN);
    this.layNames(v, me, f);
    this.layMoods(v, f);
  }

  /** The YOU arrow: at the start, after a pad jump and when I am back from a blast. */
  findMe(v, me, playing, f) {
    const lost = me && (v.phase === C.COUNT || v.now < this.youT || (playing && v.time < 2.5));
    this.here += ((lost ? 1 : 0) - this.here) * ease(f.dt, 18);
    if (!me) { this.here = 0; return; }
    this.spot(me.x, me.y, me.holder ? OVER_BOMB : OVER_HEAD);
    this.youX = this.x; this.youY = this.y - 34 * this.zoom;
  }

  listen(v) {
    for (const e of v.events) {
      if (e.type === EV.TP && e.slot === v.me) this.youT = v.now + 1.2;
      else if (e.type === EV.EMOTE) { this.moodT[e.slot] = v.now; this.moodN[e.slot] = e.n; }
      else if (e.type === EV.BACK && e.slot === v.me) this.youT = v.now + 1.8;
      else if (e.type === EV.PASS && e.from === v.me) { this.sentT = v.now; this.sentX = e.x; this.sentY = e.y; }
    }
  }

  /** A spot h tiles above the floor, as CSS px in this.x, this.y. Returns whether it is on the screen, give or take `slack` px. */
  spot(x, y, h, slack = 0) {
    const { vp: m, w: W, h: H } = this.f, w = m[7] * h + m[11] * y + m[15] || 1e-6;
    this.x = ((m[0] * x + m[4] * h + m[8] * y + m[12]) / w * 0.5 + 0.5) * W;
    this.y = (0.5 - (m[1] * x + m[5] * h + m[9] * y + m[13]) / w * 0.5) * H;
    return w > 0 && this.x > -slack && this.y > -slack && this.x < W + slack && this.y < H + slack;
  }

  /** One picture with its middle at (x, y) px. left: how much of it still has ink, from the left; more than 1 = all of it. */
  put(s, x, y, size, ang, alpha, tint, left = 2, thin = 1) {
    const { a } = this.sprites, n = this.sprites.n, k = size * this.zoom;
    if (n + 16 > a.length || !s) return;
    a[n] = x; a[n + 1] = y; a[n + 2] = s.w * k * thin; a[n + 3] = s.h * k;
    a[n + 4] = s.u; a[n + 5] = s.v; a[n + 6] = s.du; a[n + 7] = s.dv;
    a[n + 8] = tint[0]; a[n + 9] = tint[1]; a[n + 10] = tint[2]; a[n + 11] = alpha;
    a[n + 12] = Math.sin(ang); a[n + 13] = Math.cos(ang); a[n + 14] = left; a[n + 15] = 0;
    this.sprites.n = n + 16;
  }

  // --- rubber stamps ---------------------------------------------------------------------------------------------------

  layStamps(v, me, playing, f) {
    // Where the feet of somebody end, and a stamp may begin.
    const z = this.zoom, under = 0.5 * f.px + 18 * z;
    if (playing) for (const c of v.chars) if (c.decoy && c.mine && this.spot(c.x, c.y, 0)) this.put(this.fake, this.x, this.y + under, 1, -0.1, c.vis, PLAIN);
    // Mine goes over my head while the context button has something to show at my feet.
    const over = !!(me && v.action && v.action.y > me.y && v.action.y < me.y + 4 && Math.abs(v.action.x - me.x) < 3);
    this.hid += ((me && playing && v.hidden > 0 && v.time > 2.5 && over === this.over ? 1 : 0) - this.hid) * ease(f.dt, 18);
    if (this.hid < 0.03) this.over = over;
    else if (me) {
      this.spot(me.x, me.y, this.over ? HEAD_H : 0);
      this.put(this.hiding, this.x, this.y + (this.over ? -26 * z : under), this.hid, -0.07, 1, PLAIN, 0.08 + 0.84 * v.hidden);
    }
    if (me && v.holding) for (const b of v.bombs) {
      const left = b.passT + C.NO_RETURN - v.time;
      if (b.slot !== v.me || b.giver < 0 || left <= 0) continue;
      for (const c of v.chars) {
        if (c.slot !== b.giver || c.decoy || !c.here || c.vis <= 0.3 || !this.spot(c.x, c.y, 0)) continue;
        const size = slap(C.NO_RETURN - left) * Math.min(1, left / 0.12);
        this.put(this.noReturns, this.x, this.y + under, size, 0.06, c.vis, PLAIN, 0.06 + 0.88 * left / C.NO_RETURN);
      }
    }
    const age = v.now - this.sentT;
    if (age < 1.1 && this.spot(this.sentX, this.sentY, 0)) this.put(this.sent, this.x, this.y + under + 6 * z, slap(age) * Math.min(1, (1.1 - age) / 0.12), -0.12, 1, PLAIN);
  }

  // --- what the context button does, and what a knocked-out courier could meddle with --------------------------------------

  layAction(v, f) {
    const s = this.act, a = v.action;
    if (a) { if (s.latched !== a.latched || a.x !== s.x || a.y !== s.y) s.t = v.now; s.type = a.type; s.x = a.x; s.y = a.y; s.latched = a.latched; }
    const lock = s.type === 'lock', shown = this.spot(s.x, s.y, lock ? DOOR_H + 0.1 : 0.1);
    const z = this.zoom, x = this.x, inTheWay = this.here > 0.5 && Math.abs(x - this.youX) < 54 * z && Math.abs(this.y - 28 * z - this.youY) < 60 * z; // of the YOU arrow
    s.k += ((a && !inTheWay ? 1 : 0) - s.k) * ease(f.dt, 18);
    if (s.k < 0.03 || !shown) return;
    const hop = f.calm || s.latched ? 0 : 7 * Math.abs(Math.sin(v.now * 5.5)), y = this.y - (28 + hop) * z, size = 1.1 * s.k * (s.latched ? slap(v.now - s.t) : 1);
    this.put(this.pin, x, y, size, Math.PI / 2, 1, s.latched ? SET : PLAIN);
    this.put(lock ? (s.latched ? this.shut : this.open) : this.tape, x, y, size, 0, 1, PLAIN);
    if (s.latched) this.put(this.set, x, y - 36 * z, size, -0.08, 1, PLAIN);
  }

  layGhost(v, playing) {
    if (v.ghost < 1 || !playing) return;
    const L = v.level, g = this.cell;
    for (const d of L.doors) if (!v.doors[d.id].shut && v.doors[d.id].cd <= 0 && this.free(v, d)) this.offer(v, d.x, d.y, DOOR_H, this.open, d.id);
    for (const t of L.traps) if (v.traps[t.id].owner < 0 && v.traps[t.id].cd <= 0 && this.free(v, t)) this.offer(v, t.x, t.y, 0, this.tape, t.id + 3);
    for (const c of L.crates) {
      g.x0 = c.cx; g.y0 = c.cy; g.x1 = c.cx + 1; g.y1 = c.cy + 1;
      if (!v.crates[c.id].up && this.free(v, g)) this.offer(v, c.x, c.y, BOX_H / 2, this.box, c.id + 5);
    }
  }

  /** The referee refuses to meddle where somebody is standing. */
  free(v, g) { for (const c of v.chars) if (c.here && !c.decoy && rectDist(g, c.x, c.y) < C.GHOST_CLEAR + 0.2) return false; return true; }

  offer(v, x, y, h, icon, seed) {
    if (!this.spot(x, y, h, 20)) return;
    const size = 1 + 0.07 * Math.sin(v.now * 4 + seed);
    this.put(this.disc, this.x, this.y, size, 0, 1, PLAIN); this.put(icon, this.x, this.y, size, 0, 1, PLAIN);
  }

  // --- the ring of markers round me ------------------------------------------------------------------------------------------

  layBombs(v, me, playing, f) {
    for (const p of this.pins) p.on = false;
    if (me && playing) {
      this.spot(me.x, me.y, 0.5); this.mx = this.x; this.my = this.y;
      for (const b of v.bombs) {
        if (!b.on || b.show === v.me || this.carrierSeen(v, b.show)) continue;
        this.spot(b.x, b.y, 0.7);
        let p = null; for (const q of this.pins) if (q.id === b.id) p = q;
        const dx = this.x - this.mx, dy = this.y - this.my, fresh = !p;
        if (!p) { for (const q of this.pins) if (!p || q.k < p.k) p = q; p.id = b.id; p.k = 0; }
        const k = fresh ? 1 : ease(f.dt, 20);
        p.dx += (dx - p.dx) * k; p.dy += (dy - p.dy) * k;
        const near = 1 - clamp((length(b.x - me.x, b.y - me.y) - 3) / 13, 0, 1);
        p.size = 0.85 + 0.5 * near; p.heat = b.heat; p.last = b.last; p.on = true;
      }
    }
    const { pins, tint, zoom } = this, ring = Math.min(0.33 * f.w, 0.30 * f.h);
    for (const p of pins) {
      if (p.id < 0) continue;
      p.k += ((p.on ? 1 : 0) - p.k) * ease(f.dt, 16);
      if (!p.on && p.k < 0.03) { p.id = -1; continue; }
      const d = length(p.dx, p.dy) || 1, far = clamp(d - TIP * p.size * zoom, 46, ring);
      p.x = this.mx + p.dx / d * far; p.y = this.my + p.dy / d * far;
      for (const q of pins) { // two bombs the same way off: their markers stand side by side
        if (q === p) break;
        const gap = length(p.x - q.x, p.y - q.y), tx = -p.dy / d, ty = p.dx / d;
        if (q.id < 0 || gap > 36 * zoom) continue;
        const push = (36 * zoom - gap) / 2 * ((p.x - q.x) * tx + (p.y - q.y) * ty < 0 ? -1 : 1);
        p.x += tx * push; p.y += ty * push; q.x -= tx * push; q.y -= ty * push;
      }
    }
    for (const p of pins) {
      if (p.id < 0) continue;
      const size = p.size * p.k * (1 + (0.12 + 0.12 * p.heat) * Math.exp(-9 * Math.max(0, v.now - p.last))); // jumps with every tick
      for (let i = 0; i < 3; i++) tint[i] = 1 + (HOT[i] - 1) * p.heat;
      this.put(this.pin, p.x, p.y, size, Math.atan2(p.dy, p.dx), 1, tint); this.put(this.bomb, p.x, p.y, size, 0, 1, PLAIN);
    }
  }

  /** Is there a bomb to be seen over this courier's head? A cardboard one will do: a marker for the real one would give it away. */
  carrierSeen(v, slot) { for (const c of v.chars) if (c.slot === slot && c.holder && c.vis > 0.5 && this.spot(c.x, c.y, 0.7, -14)) return true; return false; }

  /** What my scanner found: a face in the courier's colour, on the ring or, when it is nearer than that, right where they were. */
  layBlips(v, me, f) {
    if (!v.holding) return;
    this.spot(me.x, me.y, 0.5); this.mx = this.x; this.my = this.y;
    const ring = Math.min(0.33 * f.w, 0.30 * f.h);
    for (const b of v.blips) {
      const tiles = length(b.x - me.x, b.y - me.y), age = v.now - b.at - tiles / 20; // the sweep has to get there first
      if (age < 0 || age > C.SCAN_EVERY || this.known(v, me, b)) continue;
      this.spot(b.x, b.y, 0.5);
      const dx = this.x - this.mx, dy = this.y - this.my, d = length(dx, dy) || 1;
      const size = (0.62 + 0.3 * (1 - clamp((tiles - 2) / 12, 0, 1))) * (1 + 0.5 * Math.exp(-age * 12)), alpha = clamp((C.SCAN_EVERY - age) / 0.9, 0, 1);
      const far = d > ring + TIP * size * this.zoom, shape = far ? this.pin : this.disc, ang = far ? Math.atan2(dy, dx) : 0;
      const x = far ? this.mx + dx / d * ring : this.x, y = far ? this.my + dy / d * ring : this.y;
      if (b.color === BLACK) this.put(shape, x, y, size * 1.18, ang, alpha, PLAIN); // a paper rim, or it would be lost in the dark
      this.put(shape, x, y, size, ang, alpha, TINTS[b.color]); this.put(this.eyes, x, y, size, 0, alpha, PLAIN);
    }
  }

  /** Is that no news? The courier is in plain sight by now, or I can see that nobody is there any more. */
  known(v, me, b) {
    if (this.spot(b.x, b.y, 0.5) && sees(v.level, v.dyn, me.x, me.y, b.x, b.y)) return true;
    for (const c of v.chars) if (c.color === b.color && (c.decoy || c.here) && !c.mine && c.vis > 0.5 && this.spot(c.x, c.y, 0.5)) return true;
    return false;
  }

  // --- names ------------------------------------------------------------------------------------------------------------------

  layNames(v, me, f) {
    const x0 = me ? me.x : v.cam.x, y0 = me ? me.y : v.cam.y, all = v.phase !== C.PLAY, z = this.zoom, tall = 17 * z;
    for (const t of this.tags) t.on = false;
    for (const c of v.chars) {
      if (c.mine || !(c.decoy || c.here) || c.vis < 0.4 || !this.spot(c.x, c.y, HEAD_H, 12)) continue;
      let t = null; for (const q of this.tags) if (q.key === c.key) t = q;
      let loaded = c.holder; // or about to be
      if (!c.decoy) for (const b of v.bombs) if (!b.on && b.slot === c.slot) loaded = true;
      if (!t) {
        for (const q of this.tags) if (!q.on && (!t || q.k < t.k)) t = q;
        if (!t) continue;
        t.key = c.key; t.k = t.lift = 0; t.up = loaded ? 1 : 0;
      }
      t.up += ((loaded ? 1 : 0) - t.up) * ease(f.dt, 10);
      this.spot(c.x, c.y, OVER_HEAD + (OVER_BOMB - OVER_HEAD) * t.up);
      t.on = true; t.x = this.x; t.y = this.y - 10 * z; t.slot = c.slot; t.lives = v.stamps > 1 ? c.lives : 0; t.vis = c.vis;
      // Carriers first, then whoever is nearest; somebody who has a tag keeps it a little longer.
      t.far = loaded ? -1 : length(c.x - x0, c.y - y0) - (t.want ? 0.8 : 0);
    }
    const list = this.order;
    for (let i = 1; i < list.length; i++) { // it hardly changes from frame to frame, and sort() would make garbage
      const t = list[i]; let j = i;
      for (; j && before(t, list[j - 1]); j--) list[j] = list[j - 1];
      list[j] = t;
    }
    let room = 3;
    for (let i = 0; i < list.length; i++) {
      const t = list[i], s = this.names[t.slot];
      t.want = t.on && s && (all || t.far < 0 || room-- > 0) ? 1 : 0;
      t.k += (t.want - t.k) * ease(f.dt, 14);
      if (!t.on || t.k < 0.03 || !s) { if (!t.on) t.k = 0; continue; }
      t.w = (s.text + 6 + (t.lives ? 25 : 0)) * this.zoom;
      t.x = clamp(t.x, t.w / 2 + 4, f.w - t.w / 2 - 4); t.y = clamp(t.y, 14, f.h - 14);
      let lift = 0; // step up over a tag in the way; of two, the one that is up already does it, or else the less important one
      for (let j = 0; j < list.length; j++) {
        const q = list[j], up = t.lift - q.lift;
        if (!q.want || q === t || up < -1 || (up <= 1 && j > i)) continue;
        if (Math.abs(q.x - t.x) < (q.w + t.w) / 2 && Math.abs(q.y - q.lift - t.y + lift) < tall) lift = q.lift + t.y - q.y + tall;
      }
      t.lift += (lift - t.lift) * ease(f.dt, 14);
      const y = t.y - t.lift, x = t.x - (t.lives ? 12.5 * z : 0);
      this.put(s, x, y, 0.7 + 0.3 * t.k, 0, t.k * t.vis, PLAIN);
      if (t.lives) for (let n = 0; n < 2; n++) this.put(this.life, x + (s.text / 2 + 9.5 + n * 12.5) * z, y, t.k, 0, t.vis * (n < t.lives ? 1 : 0.3), PLAIN);
    }
  }
}

/** Which of two tags gets the better place? */
const before = (a, b) => (a.on === b.on ? a.far < b.far : a.on);
