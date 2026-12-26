// The arena: an open shipping box on a blue packing table. In drawing order:
//
//   boxes    box stacks and door posts, one instanced cuboid
//   doors    roller shutters, bent in the vertex shader so that they really unroll
//   parts    what never moves: sides of the walls, edges of the flaps, everything that lies on the table
//   board    floor, tops of the walls and flaps, all on one painted sheet (see floor.js)
//   wood     the table, with every shadow that falls on it
//   marks    flat pictures: conveyor chevrons, shadows of what can move, tape, pads, badges of the doors
//
// All but the last are solid and go front to back. The sheets are painted a piece per frame; until a piece is there its
// spot is plain kraft or plain blue. Once `done` is true, nothing is created and no picture is uploaded any more.

import { program, fixed, vao, state, Stream, hex, LIGHT, SHADOW, WALL_H, BOX_H, DOOR_H } from './gl.js';
import { Sheet, Board, PARTS, groundOf, driftOf, FLAP, PAIRS, KRAFT, BLUE, easel, whenTyped, beltsOf, outlines, inset, once } from './floor.js';
import { themeOf, shadeOf, blocksOf } from './themes.js';
import { COLORS, WALL, VOID, DOOR_LOCK, DOOR_CD, PAD_CD, PAD_CHASE, BELT_SPEED } from '../../shared/const.js';
import { rng32 } from '../../shared/match.js';

const TABLE = -0.12; // height of the table: the box has a bottom, too
const FAR = 44; // how far the table reaches beyond the box
const TAU = Math.PI * 2;

const RGB = COLORS.map(c => hex(c.hex)), PAIR = PAIRS.map(hex), BLACK = COLORS.findIndex(c => c.name === 'Black');
const PLAIN_KRAFT = hex(KRAFT);
const WHITE = [1, 1, 1], READY = hex(BLUE), RESTING = hex('#7d8791'), SOOT = [0.23, 0.13, 0.05], RUBBER = [0.93, 0.87, 0.76];

/** Where each part is on its sheet: x, y, width, height from 0 to 1. Strips are cut in three: end, middle, end. */
const PIC = (() => {
  const { w, h, at } = PARTS, out = {}, cut = (p, from, to) => [(p.x + p.w * from) / w, p.y / h, p.w * (to - from) / w, p.h / h];
  for (const [name, p] of Object.entries(at)) out[name] = cut(p, 0, 1);
  for (const name of ['bare', 'chevron', 'chevronInk', 'solid', 'track']) out[name] = [[0, 0.25], [0.25, 0.75], [0.75, 1]].map(([a, b]) => cut(at[name], a, b));
  return out;
})();
const DIGITS = [...'0123456789'].map(d => PIC['digit' + d]), SYMBOLS = [0, 1, 2].map(i => PIC['symbol' + i]), PADS = [0, 1, 2].map(i => PIC['pad' + i]);

// --- shaders -------------------------------------------------------------------------------------------------

/** What you cannot see is darker, cooler and greyer. uMood: flash, and how well lit the table around the box is. */
const FINISH = `
uniform sampler2D uTex, uFog; uniform vec2 uMood; uniform vec3 uDark;
uniform vec4 uLamps[4]; uniform vec3 uShine[4]; // x, y, one over its reach, unused; colour times strength
/** Real light from bombs, blasts and dashes, on floors, walls and boxes alike. */
vec3 lamplight(vec3 at, float lit) {
  vec3 sum = vec3(1.0);
  for (int i = 0; i < 4; i++) { vec3 d = (at - vec3(uLamps[i].x, 1.0, uLamps[i].y)) * uLamps[i].z; float a = max(0.0, 1.0 - dot(d, d)); sum += uShine[i] * (a * a * lit); }
  return sum;
}
float seen(vec2 at) { return smoothstep(0.25, 0.75, texture(uFog, at).r); }
vec3 finish(vec3 c, float lit, float a) {
  vec3 dark = mix(c, dot(c, vec3(0.30, 0.59, 0.11)) * uDark, 0.28) * uDark * 0.58;
  return mix(mix(dark, c, lit), vec3(a), uMood.x);
}`;

const STILL = [`
  in vec3 aPos; in vec2 aUv, aFog; in vec4 aCol;
  uniform mat4 uVP; uniform vec2 uDrift;
  out vec2 vUv, vFog; out vec4 vCol; out vec3 vAt;
  void main() { vAt = aPos; vUv = aUv + uDrift; vFog = aFog; vCol = aCol; gl_Position = uVP * vec4(aPos, 1.0); }`,
`${FINISH}
  in vec2 vUv, vFog; in vec4 vCol; in vec3 vAt; uniform vec2 uWave; // alpha 1: outside the box, where nobody in it can look
  uniform vec3 uPlain; out vec4 o;
  void main() {
    vec4 t = texture(uTex, vUv + uWave.x * vec2(sin(vUv.y * 44.0 + uWave.y), cos(vUv.x * 37.7 + uWave.y)), -0.5);
    float lit = seen(vFog);
    o = vec4(finish((t.rgb + uPlain * (1.0 - t.a)) * vCol.rgb * lamplight(vAt, max(lit, vCol.a)), mix(lit, uMood.y, vCol.a), 1.0), 1.0);
  }`, ['aPos', 'aUv', 'aFog', 'aCol']];

/** Light on things that stand on the floor, and the picture on them. */
const STANDING = `
const vec3 SUN = vec3(${LIGHT.join(', ')});
vec3 light(vec3 n) { return vec3(0.62, 0.58, 0.64) + vec3(0.50, 0.50, 0.44) * max(dot(n, SUN), 0.0); }`;
const SOLID = `${FINISH}
  in vec2 vUv, vFog; in vec3 vCol, vAt; uniform vec3 uPlain; out vec4 o;
  void main() { vec4 t = texture(uTex, vUv, -0.5); float lit = seen(vFog); o = vec4(finish((t.rgb + uPlain * (1.0 - t.a)) * vCol * lamplight(vAt, lit), lit, 1.0), 1.0); }`;

const BOXES = [`${STANDING}
  in vec3 aPos, aNor; in vec2 aFace; // a cuboid one tile wide, standing on 0
  in vec4 aAt, aSize, aTop, aSide; // x, height, y, turn; width, height, depth, brightness; spots on the sheet
  uniform mat4 uVP; uniform vec2 uSize;
  out vec2 vUv, vFog; out vec3 vCol, vAt;
  void main() {
    mat2 turn = mat2(cos(aAt.w), sin(aAt.w), -sin(aAt.w), cos(aAt.w));
    vec3 p = aPos * aSize.xyz, n = aNor;
    p.xz = turn * p.xz; n.xz = turn * n.xz; p += aAt.xyz;
    vec4 pic = aNor.y > 0.5 ? aTop : aSide;
    vUv = pic.xy + pic.zw * aFace; vCol = light(n) * aSize.w; vFog = (p.xz + n.xz * 0.15) / uSize;
    vAt = p; gl_Position = uVP * vec4(p, 1.0);
  }`, SOLID, ['aPos', 'aNor', 'aFace', 'aAt', 'aSize', 'aTop', 'aSide']];

// A shutter hangs over its doorway like a saddle: from the roller along the top, round a bend and down to the floor on
// both sides. It is one tile of door at a time. aCurve: along the door 0..1, along the shutter 0..1 (or round the
// roller), which side, 1 = the roller. aCell: middle of the tile, 1 = closes an up-down passage, how far it is shut.
const DOORS = [`${STANDING}
  in vec4 aCurve, aCell;
  uniform mat4 uVP; uniform vec2 uSize; uniform vec4 uSlats, uTube;
  out vec2 vUv, vFog; out vec3 vCol, vAt;
  const float TOP = ${DOOR_H.toFixed(2)}, HALF = 0.43, BEND = 0.24, FLAT = HALF - BEND, ARC = BEND * 1.5708, LONG = FLAT + ARC + TOP - BEND;
  void main() {
    vec2 p, n; // across the doorway, and up
    if (aCurve.w > 0.5) {
      float a = (aCurve.y - 0.5) * 3.1416;
      n = vec2(sin(a), cos(a)); p = vec2(0.0, TOP) + n * 0.11 * min(1.0, aCell.w * 5.0);
      vUv = uTube.xy + uTube.zw * aCurve.xy;
    } else {
      float s = aCurve.y * aCell.w * LONG;
      if (s < FLAT) { p = vec2(s, TOP); n = vec2(0.0, 1.0); }
      else if (s < FLAT + ARC) { float a = (s - FLAT) / BEND; n = vec2(sin(a), cos(a)); p = vec2(FLAT, TOP - BEND) + n * BEND; }
      else { p = vec2(HALF, TOP - BEND - (s - FLAT - ARC)); n = vec2(1.0, 0.0); }
      p.x *= aCurve.z; n.x *= aCurve.z;
      vUv = uSlats.xy + uSlats.zw * vec2(aCurve.x, 1.0 - (1.0 - aCurve.y) * aCell.w); // the sill leads, the slats follow
    }
    float along = aCurve.x - 0.5;
    vec3 q = aCell.z > 0.5 ? vec3(along, p.y, p.x) : vec3(-p.x, p.y, along), m = aCell.z > 0.5 ? vec3(0.0, n.y, n.x) : vec3(-n.x, n.y, 0.0);
    q.xz += aCell.xy; vCol = light(m); vFog = (q.xz + m.xz * 0.15) / uSize;
    vAt = q; gl_Position = uVP * vec4(q, 1.0);
  }`, SOLID, ['aCurve', 'aCell']];

// aAt: x, height, y, dial   aAxes: half the picture's width and height on the floor   aPic: spot on the sheet
// dial: below 0 none, 0..1 a ring that empties clockwise, 1..2 a ring that closes
const MARKS = [`
  in vec2 aQuad; in vec4 aAt, aAxes, aPic, aCol;
  uniform mat4 uVP; uniform vec2 uSize;
  out vec2 vUv, vFog, vP; out vec4 vCol; out float vDial;
  void main() {
    vec2 p = aAt.xz + aAxes.xy * aQuad.x + aAxes.zw * aQuad.y;
    vUv = aPic.xy + aPic.zw * (aQuad * 0.5 + 0.5); vP = aQuad; vDial = aAt.w; vCol = aCol; vFog = p / uSize;
    gl_Position = uVP * vec4(p.x, aAt.y, p.y, 1.0);
  }`,
`${FINISH}
  in vec2 vUv, vFog, vP; in vec4 vCol; in float vDial; out vec4 o;
  void main() {
    vec4 c = texture(uTex, vUv, -0.5);
    if (vDial < 0.0) c.rgb *= vCol.rgb;
    else {
      float r = length(vP), soft = fwidth(r), edge = soft / (6.2832 * max(r, 0.1)), turn = fract(atan(vP.x, -vP.y) / 6.2832 + 1.0);
      float ring = smoothstep(0.65 - soft, 0.65 + soft, r) * (1.0 - smoothstep(0.87 - soft, 0.87 + soft, r));
      float on = vDial > 1.0 ? 1.0 - smoothstep(-edge, edge, turn - vDial + 1.0) : smoothstep(-edge, edge, turn - 1.0 + vDial);
      c = mix(c, vec4(vCol.rgb, 1.0), ring * on);
    }
    c *= vCol.a;
    o = vec4(finish(c.rgb, seen(vFog), c.a), c.a);
  }`, ['aQuad', 'aAt', 'aAxes', 'aPic', 'aCol']];

const BOX = 16, CELL = 4, MARK = 16; // floats per instance
const MAX_BOXES = 360, MAX_CELLS = 64, MAX_MARKS = 420, MAX_CLOCKS = 32;
const ROUND = 24; // corners of a disc

// --- the renderer -----------------------------------------------------------------------------------------------

export class Arena {
  constructor(gl) {
    this.gl = gl;
    this.done = false;
    const coarse = matchMedia('(pointer: coarse)').matches;
    this.fine = coarse ? 64 : 96; // texels per tile of a board: as many as the picture ever shows (see Gfx.measure)
    this.keep = coarse ? 2 : 3; // painted arenas kept for the next match
    this.most = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.easel = easel();
    this.typed = false; whenTyped(() => { this.typed = true; });
    this.parts = new Sheet(gl, PARTS, coarse ? 96 : 128);
    this.around = new Map(); this.rough = coarse ? 42 : 64; // what arenas stand on, by its name and colour

    this.still = program(gl, 'arena still', ...STILL);
    this.boxes = program(gl, 'arena boxes', ...BOXES);
    this.doors = program(gl, 'arena doors', ...DOORS);
    this.marks = program(gl, 'arena marks', ...MARKS);
    for (const { p, u } of [this.still, this.boxes, this.doors, this.marks]) { gl.useProgram(p); gl.uniform1i(u.uTex, 0); gl.uniform1i(u.uFog, 1); }
    gl.useProgram(this.boxes.p); gl.uniform3fv(this.boxes.u.uPlain, PLAIN_KRAFT);
    gl.useProgram(this.doors.p); gl.uniform3fv(this.doors.u.uPlain, READY);
    gl.uniform4fv(this.doors.u.uSlats, PIC.slats); gl.uniform4fv(this.doors.u.uTube, PIC.tube);

    this.boxAt = new Stream(gl, MAX_BOXES * BOX);
    this.cellAt = new Stream(gl, MAX_CELLS * CELL);
    this.markAt = new Stream(gl, MAX_MARKS * MARK);
    this.clockAt = new Stream(gl, MAX_CLOCKS * MARK);
    const cuboid = cuboidMesh(), curve = shutterMesh(), quad = new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]);
    const four = (first) => [0, 1, 2, 3].map(i => [first + i, 4, i * 4]); // sixteen floats as four vec4
    const flat = (shape, stream) => vao(gl, [[fixed(gl, shape), 2, 0, [[0, 2, 0]]], [stream.b, MARK, 1, four(1)]]);
    this.cuboid = cuboid.length / 8; this.curve = curve.length / 4;
    this.boxVao = vao(gl, [[fixed(gl, cuboid), 8, 0, [[0, 3, 0], [1, 3, 3], [2, 2, 6]]], [this.boxAt.b, BOX, 1, four(3)]]);
    this.doorVao = vao(gl, [[fixed(gl, curve), 4, 0, [[0, 4, 0]]], [this.cellAt.b, CELL, 1, [[1, 4, 0]]]]);
    this.markVao = flat(quad, this.markAt);
    this.clockVao = flat(roundMesh(ROUND), this.clockAt);

    this.stages = []; this.stage = null; // what belongs to one arena each, the one used last at the end
    this.lit = 1;
    this.colorOf = new Int8Array(32); // slot -> colour
    this.rolling = PIC.run.slice(); // the window that slides over the picture of the chevrons
  }

  // --- getting ready ---

  /** Paint ahead for an arena that comes up later: a few milliseconds per call until it returns true. */
  prepare(L) { return this.work(this.stageFor(L)); }

  level(L) {
    const { gl } = this, floats = (n, v = 0) => new Float32Array(n).fill(v);
    this.stage = this.stageFor(L);
    this.done = this.painted(this.stage);
    this.boxAt.n = 0;
    this.stood = floats(L.crates.length, -1); // how far each stack stood up when it was last sent
    this.rest = floats(L.doors.length); this.dimmed = floats(L.doors.length, -1); // 1 = resting: now, and as last sent
    this.lids = floats(L.pads.length); // 1 = covered
    this.owner = new Int8Array(L.traps.length).fill(-1); this.pop = floats(L.traps.length); // 1 = this very moment
    for (const { p, u } of [this.boxes, this.doors, this.marks]) { gl.useProgram(p); gl.uniform2f(u.uSize, L.w, L.h); }
  }

  stageFor(L) {
    const { gl, stages } = this, at = stages.findIndex(s => s.L === L);
    if (at >= 0) { stages.push(...stages.splice(at, 1)); return stages[stages.length - 1]; }
    const board = new Board(L), scale = Math.min(this.fine, Math.floor(this.most / Math.max(board.w, board.h)));
    const theme = themeOf(L), name = theme.around + theme.sky;
    if (!this.around.has(name)) this.around.set(name, new Sheet(gl, groundOf(theme), this.rough, gl.REPEAT));
    const made = { L, theme, plain: hex(theme.floor), sky: hex(theme.sky), ground: this.around.get(name), ...driftOf(theme), sheet: new Sheet(gl, board, scale), ...standing(L), ...stillMesh(gl, L, board) };
    stages.push(made);
    while (stages.length > this.keep) {
      const old = stages.splice(stages.findIndex(s => s !== this.stage), 1)[0];
      old.sheet.free(); this.forget(old); gl.deleteVertexArray(old.vao); gl.deleteBuffer(old.corners); gl.deleteBuffer(old.index);
    }
    return made;
  }

  /** Drops the ground an old arena stood on, unless another one still does. */
  forget(old) {
    if (this.stages.some(s => s.ground === old.ground)) return;
    old.ground.free();
    for (const [name, sheet] of this.around) if (sheet === old.ground) this.around.delete(name);
  }

  painted(s) { return this.parts.ready && s.ground.ready && s.sheet.ready; }

  /** One step of whatever is still to be painted for this arena. True once nothing is. */
  work(s) {
    if (this.painted(s)) return true;
    const next = !this.parts.ready ? this.parts : !s.ground.ready ? s.ground : s.sheet;
    if (this.typed) next.step(this.easel);
    return this.painted(s);
  }

  // --- every frame ---

  draw(f) {
    const { gl, stage: s, still } = this;
    if (!this.done) this.done = this.work(s);
    this.lit += ((f.view.fog ? 0.74 : 1) - this.lit) * (1 - Math.exp(-f.dt * 6));
    this.stack(f.view, f.dt); this.unroll(f.view); this.lay(f);

    state(gl, {});
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, f.fog);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.parts.tex);
    this.use(this.boxes, f, this.boxVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, this.cuboid, this.boxAt.n / BOX);
    if (this.cellAt.n) { this.use(this.doors, f, this.doorVao); gl.drawArraysInstanced(gl.TRIANGLES, 0, this.curve, this.cellAt.n / CELL); }

    this.use(still, f, s.vao);
    gl.uniform3fv(still.u.uPlain, PLAIN_KRAFT); gl.uniform2f(still.u.uDrift, 0, 0); gl.uniform2f(still.u.uWave, 0, 0);
    gl.drawElements(gl.TRIANGLES, s.parts.count, gl.UNSIGNED_SHORT, s.parts.start);
    gl.bindTexture(gl.TEXTURE_2D, s.sheet.tex); gl.uniform3fv(still.u.uPlain, s.plain);
    gl.drawElements(gl.TRIANGLES, s.board.count, gl.UNSIGNED_SHORT, s.board.start);
    gl.bindTexture(gl.TEXTURE_2D, s.ground.tex); gl.uniform3fv(still.u.uPlain, s.sky);
    gl.uniform2f(still.u.uDrift, (f.eye[0] * s.deep + f.now * s.drift[0]) / 12 % 1, (f.eye[2] * s.deep + f.now * s.drift[1]) / 12 % 1);
    gl.uniform2f(still.u.uWave, f.calm ? 0 : s.wave, f.now * 1.1 % TAU);
    gl.drawElements(gl.TRIANGLES, s.wood.count, gl.UNSIGNED_SHORT, s.wood.start);

    gl.bindTexture(gl.TEXTURE_2D, this.parts.tex);
    if (this.clockAt.n) {
      // Solid as far as the rest of the frame is concerned: nothing drawn on the floor after this may run across a clock.
      state(gl, { blend: true }); this.use(this.marks, f, this.clockVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, ROUND, this.clockAt.n / MARK);
    }
    state(gl, { blend: true, write: false }); this.use(this.marks, f, this.markVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.markAt.n / MARK);
    gl.bindVertexArray(null);
  }

  use({ p, u }, f, shape) {
    const { gl } = this;
    gl.useProgram(p); gl.uniformMatrix4fv(u.uVP, false, f.vp); gl.uniform2f(u.uMood, f.flash, this.lit); if (u.uLamps) { gl.uniform4fv(u.uLamps, f.lamps); gl.uniform3fv(u.uShine, f.shine); } gl.uniform3fv(u.uDark, this.stage.theme.dark);
    gl.bindVertexArray(shape);
  }

  /** Box stacks and door posts. They rarely change, so they are only sent again when one did. */
  stack(v, dt) {
    const { stage: s, boxAt, stood, rest, dimmed } = this, { stacks, posts } = s, a = boxAt.a;
    let moved = false, n = 0;
    for (let i = 0; i < stood.length; i++) if (Math.abs(stood[i] - v.crates[i].k) > 0.002) { stood[i] = v.crates[i].k; moved = true; }
    for (let i = 0; i < rest.length; i++) {
      const d = v.doors[i];
      rest[i] += ((d.cd > 0 && !d.shut ? 1 : 0) - rest[i]) * (1 - Math.exp(-dt * 10));
      if (Math.abs(rest[i] - dimmed[i]) > 0.01) { dimmed[i] = rest[i]; moved = true; }
    }
    if (!moved) return;
    for (let j = 0; j < stacks.length && n < a.length; j += BOX + 1) {
      const c = v.crates[stacks[j]], k = c.k, q = k - 1;
      if (k < 0.02) continue;
      // Knocked over, a stack goes flat and flies apart. Coming back, it pops up a little too tall and settles.
      const tall = c.up ? 1 + 2.7 * q * q * q + 1.7 * q * q : k, wide = c.up ? 0.55 + 0.45 * tall : 1, apart = c.up ? wide : 1 - q * 0.8;
      for (let i = 0; i < BOX; i++) a[n + i] = stacks[j + 1 + i];
      a[n] = c.x + (a[n] - c.x) * apart; a[n + 1] *= tall; a[n + 2] = c.y + (a[n + 2] - c.y) * apart; a[n + 3] -= c.up ? 0 : q * 0.7;
      a[n + 4] *= wide; a[n + 5] *= tall; a[n + 6] *= wide;
      n += BOX;
    }
    for (let j = 0; j < posts.length && n < a.length; j += BOX + 1) {
      for (let i = 0; i < BOX; i++) a[n + i] = posts[j + 1 + i];
      a[n + 7] = 1 - 0.42 * dimmed[posts[j]];
      n += BOX;
    }
    boxAt.n = n; boxAt.send();
  }

  /** Shutters that are down, or on their way. */
  unroll(v) {
    const { stage: { cells }, cellAt } = this, a = cellAt.a;
    let n = 0;
    for (let j = 0; j < cells.length && n < a.length; j += 4) {
      const k = v.doors[cells[j]].k;
      if (k < 0.02) continue;
      a[n++] = cells[j + 1]; a[n++] = cells[j + 2]; a[n++] = cells[j + 3]; a[n++] = k;
    }
    cellAt.n = n;
    if (n) cellAt.send();
  }

  /** Everything flat, from the floor up. */
  lay(f) {
    const v = f.view, { doors, traps, pads } = this.stage, ease = 1 - Math.exp(-f.dt * 14);
    const beat = 0.5 + 0.5 * Math.sin((f.now * 0.75 % 1) * TAU); // one slow pulse for everything that waits for you
    this.markAt.n = this.clockAt.n = 0;
    this.layBelts(f.now * BELT_SPEED % 1);
    for (const c of v.crates) if (c.k > 0.02) this.mark(PIC.shade, c.x + 0.13, c.y + 0.12, 0.012, 0.98, 0, 0, 0.96, SOOT, 0.5 * Math.min(1, c.k));
    for (const d of v.doors) if (d.k > 0.02) { const g = doors[d.id]; this.mark(PIC.shade, g.x + 0.12, g.y + 0.1, 0.012, g.w + 0.12, 0, 0, g.h + 0.1, SOOT, 0.55 * d.k); }
    for (const c of v.chars) if (!c.decoy) this.colorOf[c.slot] = c.color;
    for (const t of v.traps) this.layTape(traps[t.id], t, v.me, ease);
    for (const d of v.doors) { if (d.k < 0.98) this.layBadge(doors[d.id], d, v.action, beat); if (d.k > 0.5) this.layClock(doors[d.id], d); }
    for (const p of v.pads) this.layPad(pads[p.id], p, v.holding, beat, (f.now * 0.6 + p.id * 0.37) % 1, ease);
    this.markAt.send();
    if (this.clockAt.n) this.clockAt.send();
  }

  /** The picture holds two chevrons one tile apart, and a window of a tile or less slides over it. */
  layBelts(phase) {
    const { stage: { rolls: a }, rolling } = this, tile = PIC.run[3] / 2;
    for (let j = 0; j < a.length; j += 8) {
      rolling[1] = PIC.run[1] + tile * ((phase + a[j + 6]) % 1); rolling[3] = tile * a[j + 7];
      this.mark(rolling, a[j], a[j + 1], 0.01, a[j + 2], a[j + 3], a[j + 4], a[j + 5], RUBBER, 0.42);
    }
  }

  /** A strip of tape: clear when bare, chevrons in its owner's colour when armed, solid with a tick when it is mine. */
  layTape(g, t, me, ease) {
    const { owner, pop } = this, i = t.id, color = this.colorOf[Math.max(0, t.owner)];
    if (owner[i] !== t.owner) { owner[i] = t.owner; pop[i] = 1; }
    pop[i] -= pop[i] * ease;
    const wide = 1 + 0.16 * pop[i], tick = 0.46 * wide;
    if (t.owner < 0) this.strip(g.strip, PIC.bare, WHITE, t.cd > 0 ? 0.35 : 1, wide);
    else if (t.owner === me) { this.strip(g.strip, PIC.solid, RGB[color], 1, wide); this.mark(PIC.tick, g.x, g.y, 0.016, tick, 0, 0, tick, WHITE, 1); }
    else if (color === BLACK) this.strip(g.strip, PIC.chevronInk, WHITE, 1, wide);
    else this.strip(g.strip, PIC.chevron, RGB[color], 1, wide);
  }

  /** An open door. Ready: a full ring and a padlock. Resting: grey, and the ring closes until it is ready again. */
  layBadge(g, d, action, beat) {
    const r = this.rest[d.id], open = 1 - d.k, mine = action && action.type === 'lock' && action.id === d.id, color = r > 0.5 ? RESTING : READY;
    const w = 0.42 * (mine ? 1.12 + 0.1 * beat : 1), icon = w * 0.58, halo = w * 1.3, y = g.across ? g.y : g.y - 0.3; // clear of the near post
    this.strip(g.strip, PIC.track, WHITE, open * (0.95 - 0.5 * r), 1);
    if (mine) this.mark(PIC.halo, g.x, y, 0.016, halo, 0, 0, halo, WHITE, 0.9 * open);
    this.mark(PIC.badge, g.x, y, 0.018, w, 0, 0, w, color, open, d.cd > 0 ? 2 - Math.min(1, d.cd / DOOR_CD) : 1);
    this.mark(mine && action.latched ? PIC.locked : PIC.unlocked, g.x, y, 0.02, icon, 0, 0, icon, color, open);
  }

  /** The clock on a shut door lies on its top, where nothing hides it. */
  layClock(g, d) {
    const w = 0.56 * d.k, h = w * 1.14, top = DOOR_H + 0.12;
    this.mark(PIC.badge, g.x, g.y, top, w, 0, 0, h, READY, 1, Math.min(1, d.left / DOOR_LOCK), this.clockAt);
    this.mark(DIGITS[Math.min(9, Math.max(0, Math.ceil(d.left)))], g.x, g.y, top + 0.002, w * 0.5, 0, 0, h * 0.66, WHITE, 1);
  }

  /** A pad: rings run outwards while it is open, a lid with a closing ring covers it while it is not. */
  layPad({ x, y }, p, holding, beat, ring, ease) {
    // Whoever carries a bomb may follow through a pad that is still closed to everybody else.
    const wait = Math.max(0, p.cd - (holding ? PAD_CD - PAD_CHASE : 0)), color = PAIR[p.pair];
    const lid = this.lids[p.id] += ((wait > 0 ? 1 : 0) - this.lids[p.id]) * ease;
    const size = 0.75 * (1 + 0.035 * beat * (1 - lid)), wave = 0.75 + 0.3 * ring, cover = 0.75 * (1.3 - 0.3 * lid);
    if (lid < 0.98) this.mark(PADS[p.pair], x, y, 0.014, size, 0, 0, size, WHITE, 1);
    if (lid < 0.5) this.mark(PIC.halo, x, y, 0.015, wave, 0, 0, wave, color, (1 - ring) * 0.75 * (1 - 2 * lid));
    if (lid < 0.02) return;
    this.mark(PIC.lid, x, y, 0.02, cover, 0, 0, cover, WHITE, lid, 2 - Math.min(1, wait / PAD_CD));
    this.mark(SYMBOLS[p.pair], x, y, 0.022, 0.36, 0, 0, 0.36, color, 0.75 * lid);
  }

  strip(a, pics, color, alpha, wide) {
    for (let j = 0; j < a.length; j += 7) this.mark(pics[a[j + 6]], a[j], a[j + 1], 0.014, a[j + 2], a[j + 3], a[j + 4] * wide, a[j + 5] * wide, color, alpha);
  }

  /** One flat picture around (x, y). (ux, uy) leads to the middle of its right edge, (vx, vy) to that of its lower edge. */
  mark(pic, x, y, height, ux, uy, vx, vy, color, alpha, dial = -1, to = this.markAt) {
    const { a, n } = to;
    if (n + MARK > a.length) return;
    a[n] = x; a[n + 1] = height; a[n + 2] = y; a[n + 3] = dial;
    a[n + 4] = ux; a[n + 5] = uy; a[n + 6] = vx; a[n + 7] = vy;
    a[n + 8] = pic[0]; a[n + 9] = pic[1]; a[n + 10] = pic[2]; a[n + 11] = pic[3];
    a[n + 12] = color[0]; a[n + 13] = color[1]; a[n + 14] = color[2]; a[n + 15] = alpha;
    to.n = n + MARK;
  }
}

// --- shapes that are drawn many times --------------------------------------------------------------------------------

/** A cuboid without the faces the camera never sees: x -0.5..0.5, standing on 0. Position, normal, spot on its picture. */
function cuboidMesh() {
  const out = [];
  const face = (from, u, v, n) => {
    for (const [a, b] of [[0, 1], [1, 1], [1, 0], [0, 1], [1, 0], [0, 0]]) out.push(...from.map((o, i) => o + u[i] * a + v[i] * b), ...n, a, b);
  };
  face([-0.5, 1, -0.5], [1, 0, 0], [0, 0, 1], [0, 1, 0]);
  face([-0.5, 1, 0.5], [1, 0, 0], [0, -1, 0], [0, 0, 1]);
  face([0.5, 1, 0.5], [0, 0, -1], [0, -1, 0], [1, 0, 0]);
  face([-0.5, 1, -0.5], [0, 0, 1], [0, -1, 0], [-1, 0, 0]);
  return new Float32Array(out);
}

/** One tile of shutter, both sides, and the roller above it. See DOORS. */
function shutterMesh() {
  const out = [];
  const quad = (t0, t1, side, tube) => {
    const p = [[0, t0], [0, t1], [1, t1], [1, t0]], order = side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const i of order) out.push(p[i][0], p[i][1], side, tube);
  };
  for (const side of [1, -1]) for (let i = 0; i < 14; i++) quad(i / 14, (i + 1) / 14, side, 0);
  for (let i = 0; i < 6; i++) quad(i / 6, (i + 1) / 6, 1, 1);
  return new Float32Array(out);
}

/** A disc of n corners as one strip, zigzagging from its near edge to the far one. Just large enough for a badge. */
function roundMesh(n) {
  const out = [], r = 0.965 / Math.cos(Math.PI / n);
  for (let i = 0; i < n; i++) { const t = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * TAU / n; out.push(Math.sin(t) * r, Math.cos(t) * r); }
  return new Float32Array(out);
}

// --- what can move, and where it stands ----------------------------------------------------------------------------------

/** Kinds of box stack. Each box: x, height, y, then width, height, depth. Every stack turns and mirrors one of these. */
const STACKS = [
  [[0, 0, 0, 0.94, 0.8, 0.94]], [[0, 0, 0, 0.94, 0.8, 0.94]],
  [[0, 0, 0, 0.94, 0.56, 0.94], [-0.08, 0.56, 0.03, 0.62, 0.3, 0.62]],
];

/** Numbers for the instances of one arena: stacks and posts (whose, then a BOX), cells, rolls; and where the flat things lie. */
function standing(L) {
  const rnd = rng32(L.w * 1000 + L.h), any = (list) => list[Math.floor(rnd() * list.length)], tall = BOX_H / 0.8;
  const tops = [0, 1, 2, 3].map(i => PIC['boxTop' + i]), sides = [0, 1, 2, 3].map(i => PIC['boxSide' + i]);
  const stacks = [], posts = [], cells = [], rolls = [], cell = cellOf(L), wall = (x, y) => (cell(Math.floor(x), Math.floor(y)) === WALL ? 1 : 0);
  for (const c of L.crates) {
    const mirror = any([1, -1]);
    any(STACKS).forEach(([x, up, y, w, h, d], i) => {
      const turn = (rnd() - 0.5) * (i ? 0.5 : 0.07); // the lowest stands straight, the rest were thrown on
      stacks.push(c.id, c.x + x * mirror, up * tall, c.y + y, turn, w, h * tall, d, 0.95 + rnd() * 0.12, ...any(tops), ...any(sides));
    });
  }
  for (const d of L.doors) {
    for (let y = d.y0; y < d.y1; y++) for (let x = d.x0; x < d.x1; x++) cells.push(d.id, x + 0.5, y + 0.5, d.across ? 1 : 0);
    const ends = d.across ? [[d.x0 - 0.03, d.y], [d.x1 + 0.03, d.y]] : [[d.x, d.y0 - 0.03], [d.x, d.y1 + 0.03]]; // half in the wall
    for (const [x, y] of ends) posts.push(d.id, x, 0, y, 0, d.across ? 0.2 : 0.96, WALL_H + 0.05, d.across ? 0.96 : 0.2, 1, ...PIC.cap, ...PIC.jamb);
  }
  for (const { x0, y0, x1, y1, dx, dy } of beltsOf(L)) {
    const long = dx ? x1 - x0 : y1 - y0, wide = dx ? y1 - y0 : x1 - x0, x = (x0 + x1) / 2, y = (y0 + y1) / 2;
    for (let i = 0; i < long; i++) { // one tile of chevrons each, less at the ends to leave the rollers alone
      const from = Math.max(0.2, i), to = Math.min(long - 0.2, i + 1), half = (to - from) / 2, d = (from + to - long) / 2;
      rolls.push(x + dx * d, y + dy * d, -dy * wide / 2, dx * wide / 2, -dx * half, -dy * half, Math.ceil(to) - to, to - from);
    }
  }
  return {
    stacks: new Float32Array(stacks), posts: new Float32Array(posts), cells: new Float32Array(cells), rolls: new Float32Array(rolls),
    doors: L.doors.map(d => ({ x: d.x, y: d.y, across: d.across, w: (d.x1 - d.x0) * 0.8, h: (d.y1 - d.y0) * 0.8, strip: stripOf(d, d.across, 0.22) })),
    traps: L.traps.map(t => ({ x: t.x, y: t.y, strip: stripOf(t, t.x1 - t.x0 >= t.y1 - t.y0, 0.5) })),
    pads: L.pads.map(({ x, y }) => ({ x: x + 0.2 * (wall(x - 1, y) - wall(x + 1, y)), y: y + 0.2 * (wall(x, y - 1) - wall(x, y + 1)) })), // clear of the walls
  };
}

/** Cuts a run of tiles into two ends of half a tile and whole tiles between: x, y, ux, uy, vx, vy, which of the three. */
function stripOf({ x0, y0, x1, y1 }, flat, half) {
  const long = flat ? x1 - x0 : y1 - y0, rows = flat ? y1 - y0 : x1 - x0, out = [];
  for (let row = 0.5; row < rows; row++) for (let i = 0; i <= long; i++) {
    const end = i === 0 ? 0 : i === long ? 2 : 1, size = end === 1 ? 0.5 : 0.25, at = i + (1 - end) * 0.25;
    if (flat) out.push(x0 + at, y0 + row, size, 0, 0, half, end); else out.push(x0 + row, y0 + at, 0, size, -half, 0, end);
  }
  return new Float32Array(out);
}

// --- what stays where it is ----------------------------------------------------------------------------------------------

const VIEW = [0, 0.848, 0.53]; // towards the camera, whose angle never changes
const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
const tint = (color, k) => [color[0] * k, color[1] * k, color[2] * k];

/**
 * Corners and triangles. A corner is seven numbers (x, height, y, spot on the picture, where it reads the fog) and four
 * bytes (colour with the light already in it, 255 = lies outside the box).
 */
class Mesh {
  constructor() { this.num = []; this.col = []; this.tri = []; }
  get size() { return this.num.length / 7; }

  /** Adds a corner and returns its number. */
  add(x, h, y, u, w, color, out = 0, fogX = 0, fogY = 0) {
    this.num.push(x, h, y, u, w, fogX, fogY);
    this.col.push(byte(color[0]), byte(color[1]), byte(color[2]), out * 255);
    return this.size - 1;
  }

  quad(a, b, c, d) { this.tri.push(a, b, c, a, c, d); }

  /** The same thing again, this one moved by (x, y). */
  join(m, x, y) {
    const first = this.size;
    for (let i = 0; i < m.num.length; i += 7) this.num.push(m.num[i] + x, m.num[i + 1], m.num[i + 2] + y, m.num[i + 3], m.num[i + 4], 0, 0);
    for (const c of m.col) this.col.push(c);
    for (const t of m.tri) this.tri.push(first + t);
  }

  /** Which way a triangle looks: x, height, y. */
  facing(a, b, c) {
    const { num } = this, ax = num[a * 7], ah = num[a * 7 + 1], ay = num[a * 7 + 2];
    const ux = num[b * 7] - ax, uh = num[b * 7 + 1] - ah, uy = num[b * 7 + 2] - ay, wx = num[c * 7] - ax, wh = num[c * 7 + 1] - ah, wy = num[c * 7 + 2] - ay;
    const x = uh * wy - uy * wh, h = uy * wx - ux * wy, y = ux * wh - uh * wx, l = Math.hypot(x, h, y) || 1;
    return [x / l, h / l, y / l];
  }

  /** Without the triangles that look so far away from the camera that no spot in the picture can ever show them. */
  shown() {
    const { num, col, tri } = this, out = new Mesh(), kept = new Map();
    for (let i = 0; i < tri.length; i += 3) {
      const [x, h, y] = this.facing(tri[i], tri[i + 1], tri[i + 2]);
      if (x * VIEW[0] + h * VIEW[1] + y * VIEW[2] < -0.5) continue;
      for (let k = i; k < i + 3; k++) {
        const j = tri[k];
        if (!kept.has(j)) { kept.set(j, out.size); for (let n = 0; n < 7; n++) out.num.push(num[j * 7 + n]); for (let n = 0; n < 4; n++) out.col.push(col[j * 4 + n]); }
        out.tri.push(kept.get(j));
      }
    }
    return out;
  }
}

/** What corners `from` to `to` of a mesh shade on the table, as the outline [x, y] of a rubber band round their shadows. */
function shade({ num, size }, from = 0, to = size) {
  const at = [], half = (list) => {
    const out = [], left = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0.002;
    for (const p of list) { while (out.length > 1 && !left(out[out.length - 2], out[out.length - 1], p)) out.pop(); out.push(p); }
    out.pop();
    return out;
  };
  for (let i = from * 7; i < to * 7; i += 7) { const up = num[i + 1] - TABLE; at.push([num[i] + up * SHADOW[0], num[i + 2] + up * SHADOW[1]]); }
  at.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return [...half(at), ...half(at.reverse())];
}

const cellOf = (L) => (x, y) => (x < 0 || y < 0 || x >= L.w || y >= L.h ? VOID : L.cell[y * L.w + x]);

function stillMesh(gl, L, sheet) {
  const board = new Mesh(), parts = new Mesh(), wood = new Mesh(), shadows = [];
  layBoard(board, L, sheet);
  raiseWalls(parts, L);
  for (const flap of sheet.flaps) shadows.push(foldFlap(board, parts, L, sheet, flap));
  layTable(wood, L, shadows);
  return upload(gl, { parts, board, wood });
}

/** Floor and tops of the walls look straight up, each at its own spot on the sheet. */
function layBoard(m, L, sheet) {
  const cell = cellOf(L);
  /** Where along one side the plan changes: only there does it need a cut. */
  const cuts = (long, wide, on) => {
    const out = [0];
    for (let i = 1; i < long; i++) for (let j = 0; j < wide; j++) if (on(i, j) !== on(i - 1, j)) { out.push(i); break; }
    return [...out, long];
  };
  for (const [h, on] of [[WALL_H, (x, y) => cell(x, y) === WALL], [0, (x, y) => cell(x, y) !== VOID]]) {
    const xs = cuts(L.w, L.h, on), ys = cuts(L.h, L.w, (y, x) => on(x, y));
    const net = new Map(); // neighbours share their corners, so no light gets through between them
    const corner = (i, j) => {
      const key = j * 100 + i, x = xs[i], y = ys[j];
      if (!net.has(key)) net.set(key, m.add(x, h, y, (x - sheet.x) / sheet.w, (y - sheet.y) / sheet.h, WHITE, 0, x / L.w, y / L.h));
      return net.get(key);
    };
    for (let j = 0; j + 1 < ys.length; j++) for (let i = 0; i + 1 < xs.length; i++) {
      if (on(xs[i], ys[j])) m.quad(corner(i, j + 1), corner(i + 1, j + 1), corner(i + 1, j), corner(i, j));
    }
  }
}

/** Sides of the walls that can be seen, one tile at a time, dimmer in inner corners, with a mark here and there. */
function raiseWalls(m, L) {
  const cell = cellOf(L), wall = (x, y) => cell(x, y) === WALL, rnd = rng32(L.w * 31 + L.h);
  const SOUTH = [0.78, 0.74, 0.7], EAST = [0.7, 0.67, 0.66], WEST = [0.98, 0.95, 0.9]; // how much sun each side gets
  const theme = themeOf(L), card = theme.face === 'card', blocks = blocksOf(L), tube = theme.tube && hex(theme.tube);
  const marks = [PIC.wall2, PIC.wall5, PIC.wall3, PIC.wall4, PIC.wall7, PIC.wall5, PIC.wall6];
  let gap = 2, turn = 0;
  const side = (x0, y0, x1, y1, nx, ny, sun, left, right, block) => {
    let pic = !card ? PIC[theme.face] : rnd() < 0.5 ? PIC.wall0 : PIC.wall1;
    if (card && --gap < 0) { pic = marks[turn++ % marks.length]; gap = 1 + Math.floor(rnd() * 4); }
    const foot = cell(Math.floor((x0 + x1) / 2 + nx * 0.5), Math.floor((y0 + y1) / 2 + ny * 0.5)) === VOID ? TABLE : 0;
    if (!card) sun = hex(shadeOf(theme.side, block)).map((v, i) => v * (sun[i] + 0.16));
    const a = tint(sun, left ? 0.8 : 1), b = tint(sun, right ? 0.8 : 1), low = (c) => tint(c, 0.66); // darker towards the ground
    const at = (x, y, h, u, w, color) => m.add(x, h, y, pic[0] + pic[2] * u, pic[1] + pic[3] * w, color, 0, (x + nx * 0.15) / L.w, (y + ny * 0.15) / L.h);
    m.quad(at(x0, y0, foot, 0, 1, low(a)), at(x1, y1, foot, 1, 1, low(b)), at(x1, y1, WALL_H, 1, 0, b), at(x0, y0, WALL_H, 0, 0, a));
    if (!tube) return;
    // A glowing tube along the wall. It lights itself, so the dark hardly touches it.
    const glow = (x, y, h, k) => m.add(x + nx * 0.012, h, y + ny * 0.012, PIC.white[0] + PIC.white[2] / 2, PIC.white[1] + PIC.white[3] / 2, tint(tube, k), 0.8, (x + nx * 0.15) / L.w, (y + ny * 0.15) / L.h);
    for (const [low, high, k] of [[0.72, 0.9, 0.62], [0.775, 0.845, 1]]) m.quad(glow(x0, y0, low, k), glow(x1, y1, low, k), glow(x1, y1, high, k), glow(x0, y0, high, k));
  };
  for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
    if (!wall(x, y)) continue;
    if (!wall(x, y + 1)) side(x, y + 1, x + 1, y + 1, 0, 1, SOUTH, wall(x - 1, y + 1), wall(x + 1, y + 1), blocks[y * L.w + x]);
    if (!wall(x + 1, y) && x + 1 < L.w) side(x + 1, y + 1, x + 1, y, 1, 0, EAST, wall(x + 1, y + 1), wall(x + 1, y - 1), blocks[y * L.w + x]);
    if (!wall(x - 1, y) && x > 0) side(x, y, x, y + 1, -1, 0, WEST, wall(x - 1, y - 1), wall(x - 1, y + 1), blocks[y * L.w + x]);
  }
}

/** A flap: folded over the edge and down to the table, with the flutes showing where the board was cut. Returns what it shades. */
function foldFlap(board, parts, L, sheet, { side, a, b }) {
  const south = side === 'south', long = b - a, STEPS = 4, END = TABLE + 0.2, flap = new Mesh();
  const spot = (u, v) => (south ? [a + u, L.h + v] : [-v, a + u]); // u along the fold, v away from the box
  const drop = (t) => WALL_H + (END - WALL_H) * (1 - (1 - t) ** 1.25), taper = (t) => 0.05 + Math.max(0, t) * 0.3;
  const at = (t, u) => {
    const [x, y] = spot(u, t * FLAP), k = 1.02 - t * 0.07;
    return flap.add(x, drop(Math.max(0, t)) - (t < 0 ? 0.01 : 0), y, (x - sheet.x) / sheet.w, (y - sheet.y) / sheet.h, [k, k, k], 1);
  };
  const edge = (from, to) => { // [x, height, y] each: a strip of flutes hanging down from here
    const corner = ([x, h, y], u, w) => parts.add(x, h - w * 0.17, y, PIC.cut[0] + PIC.cut[2] * u, PIC.cut[1] + PIC.cut[3] * w, [0.92, 0.88, 0.82], 1);
    parts.quad(corner(from, 0, 1), corner(to, 1, 1), corner(to, 1, 0), corner(from, 0, 0));
  };
  const rows = [-0.01]; // it starts a little way under the top of the wall
  for (let i = 0; i <= STEPS; i++) rows.push(i / STEPS);
  rows.forEach((t, i) => {
    if (!i) return;
    const t0 = rows[i - 1];
    flap.quad(at(t0, taper(t0)), at(t, taper(t)), at(t, long - taper(t)), at(t0, long - taper(t0)));
    if (!south) edge([-t * FLAP, drop(t), b - taper(t)], [-t0 * FLAP, drop(Math.max(0, t0)), b - taper(t0)]); // its near end faces us
  });
  if (south) for (let i = 0; i < long; i++) { const u = (q) => a + 0.35 + (long - 0.7) * q / long; edge([u(i), END, L.h + FLAP], [u(i + 1), END, L.h + FLAP]); }
  board.join(flap, 0, 0);
  return shade(flap);
}

/** The table gets darker far away. Its shadows are the same wood again, a hair higher and seen in the shade, so they never add up. */
function layTable(m, L, shadows) {
  const grain = (x, y, lift, color) => m.add(x, TABLE + lift, y, x / 12, y / 12, color, 1), SHADE = [0.47, 0.5, 0.56];
  const fade = [0.35, 0.8, 1, 1, 0.8, 0.35], ring = (n) => [-FAR, -14, -2, n + 2, n + 14, n + FAR];
  const space = themeOf(L).around === 'space', net = ring(L.h).map((y, j) => ring(L.w).map((x, i) => grain(x, y, 0, tint(WHITE, Math.min(fade[i], fade[j])))));
  for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) m.quad(net[j + 1][i], net[j + 1][i + 1], net[j][i + 1], net[j][i]);

  if (space) return; // nothing out there to throw a shadow on
  const cell = cellOf(L), box = outlines(L.w, L.h, (x, y) => cell(x, y) !== VOID), around = inset(box, -1.1), up = WALL_H - TABLE;
  box.forEach((loop, k) => loop.forEach((p, i) => {
    const j = (i + 1) % loop.length, q = loop[j], far = around[k], soft = [0.62, 0.66, 0.72];
    m.quad(grain(p.x, p.y, 0.006, soft), grain(q.x, q.y, 0.006, soft), grain(far[j].x, far[j].y, 0.006, WHITE), grain(far[i].x, far[i].y, 0.006, WHITE));
    if (q.y <= p.y && q.x >= p.x) return; // this side of the box faces the sun
    const fall = (c, h) => grain(c.x + h * SHADOW[0], c.y + h * SHADOW[1], 0.012, SHADE);
    m.quad(fall(p, 0), fall(q, 0), fall(q, up), fall(p, up));
  }));
  for (const outline of shadows) {
    const first = m.size;
    for (const [x, y] of outline) grain(x, y, 0.012, SHADE);
    for (let i = 2; i < outline.length; i++) m.tri.push(first, first + i, first + i - 1);
  }
}

/** All meshes in one pair of buffers. Returns { vao, corners, index } and { start, count } of each by its name. */
function upload(gl, meshes) {
  const all = Object.entries(meshes), sum = (of) => all.reduce((n, [, m]) => n + of(m), 0);
  const bytes = new ArrayBuffer(sum(m => m.size) * 32), num = new Float32Array(bytes), col = new Uint8Array(bytes), tri = new Uint16Array(sum(m => m.tri.length));
  const out = { vao: gl.createVertexArray(), corners: gl.createBuffer(), index: gl.createBuffer() };
  let first = 0, at = 0;
  for (const [name, m] of all) {
    for (let i = 0; i < m.size; i++) {
      for (let k = 0; k < 7; k++) num[(first + i) * 8 + k] = m.num[i * 7 + k];
      for (let k = 0; k < 4; k++) col[(first + i) * 32 + 28 + k] = m.col[i * 4 + k];
    }
    out[name] = { start: at * 2, count: m.tri.length };
    for (const t of m.tri) tri[at++] = first + t;
    first += m.size;
  }
  gl.bindVertexArray(out.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, out.corners); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, out.index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tri, gl.STATIC_DRAW);
  [[3, gl.FLOAT, 0], [2, gl.FLOAT, 12], [2, gl.FLOAT, 20], [4, gl.UNSIGNED_BYTE, 28]].forEach(([size, type, offset], i) => {
    gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, type, type !== gl.FLOAT, 32, offset);
  });
  gl.bindVertexArray(null);
  return out;
}

