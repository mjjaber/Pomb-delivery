// Everything on the floor and in the air around the couriers, so that actions feel physical and danger reads without a word.
//
//   under(f)  before the couriers: shadows, scorch marks, a stamp for everyone who was blown up; kill zones; rings
//   draw(f)   after them: bits (card, tape, paper, sparks: flat pieces in 3D) and puffs (dust, fire, smoke: lumpy balls)
//
// Bits and puffs are solid, so they cost no blending and sort themselves; they leave by shrinking, never by fading.
// What a courier cannot see is not shown here either, with two exceptions: blasts, and the ripples of ticking bombs.

import { program, fixed, vao, state, texture, Stream, rounded, COMMON, SHADOW, HEAD_H, HOLD_H, WALL_H } from './gl.js';
import { solid, sees, visPoly } from '../../shared/level.js';
import * as C from '../../shared/const.js';
import { themeOf } from './themes.js';

const { EV, BLAST_R } = C;
const TAU = Math.PI * 2;
const SLOTS = C.MAX_PLAYERS;

const PAPER = 0xfbf6ea, RED = 0xd2362a, BLUE = 0x2b5a94, CREAM = 0xefe2c4, SKY = 0x8fcbff, YELLOW = 0xffd23f;
const KRAFT = [0xe3c08c, 0xcfa46a, 0xdab27a, 0xa97c46], TAPE = 0xf4e3b4, SMOKE = 0x9c8d78, SPARKS = [0xffffff, 0xffe27a, 0xffa42e];
const SPINS = [-8, 8], PEANUTS = [0xfbf6ea, 0xf7d9df, 0xe4efd6], POST = [0xfbf6ea, 0x2b5a94, 0xd2362a, 0xe3c08c, 0x1f8a4c, 0xffd23f];
const PAINT = C.COLORS.map(c => parseInt(c.hex.slice(1), 16));
// What a hat is made of; the rest are cloth in a deeper shade of their courier.
const HAT_PAINT = { hardhat: 0xffd21f, tophat: 0x3a3a48, headphones: 0x3a3a48, crown: 0xffc22e, cone: 0xff7417 };
const cloth = (c) => (((c >> 16) * 0.66) << 16) | ((((c >> 8) & 255) * 0.66) << 8) | ((c & 255) * 0.66);

const COINS = [0xffc21c, 0x57a4ff, 0x6fe6ff], BUBBLES = [0xe2f6ff, 0xbfe6ff, 0xffd9f2], PETALS = [0xff9ec6, 0xffc4dc, 0xffffff], RAINBOW = [0xff4d5e, 0xff9a2e, 0xffe03a, 0x3ddc72, 0x35a8ff, 0xb060ff];
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const length = (x, y) => Math.sqrt(x * x + y * y); // Math.hypot is ten times slower and leaves garbage

// --- shapes ------------------------------------------------------------------------------------------------------------
// Every bit is the same fan of 20 rim points round a middle; which outline it takes is chosen per piece.

const CARD = 0, PEANUT = 1, STAR = 2, BURST = 3, STAMP = 4, STREAK = 5, STRAND = 6, SPLAT = 7;
const RIM = 20;
const FACE = 8, BEAM = 16; // pieces spin in the air unless they face the camera or stretch from here to there
const PAD_LIGHT = [0x18b4ff, 0x35e070, 0xb060ff];
const mod = (a, n) => a - Math.floor(a / n) * n;
/** What drifts through an arena: how many, which way (tiles a second), how large, how fast it turns. */
const AIR = {
  dust: { n: 14, dx: 0.25, dy: 0.1, up: 0.1, sway: 0.3, size: 0.022, long: 1, spin: 0, kind: PEANUT + FACE, colors: [0xfff4d6] },
  petals: { n: 24, dx: 0.7, dy: 0.35, up: -0.35, sway: 0.5, size: 0.055, long: 1.6, spin: 2.6, kind: SPLAT, colors: [0xffa9cb, 0xffffff, 0xffd1e4] },
  snow: { n: 38, dx: 0.4, dy: 0.5, up: -0.8, sway: 0.35, size: 0.042, long: 1, spin: 0, kind: PEANUT + FACE, colors: [0xffffff] },
  sparks: { n: 22, dx: 0.1, dy: -0.1, up: 0.5, sway: 0.2, size: 0.032, long: 1, spin: 0, kind: CARD + FACE, colors: [0xff6fd0, 0x40e8ff, 0xb58cff] },
  embers: { n: 30, dx: 0.35, dy: -0.25, up: 0.9, sway: 0.4, size: 0.034, long: 1, spin: 0, kind: CARD + FACE, colors: [0xffb03a, 0xff6a1c, 0xffe08a] },
  stars: { n: 20, dx: -0.2, dy: 0.08, up: 0.12, sway: 0.1, size: 0.05, long: 1, spin: 0, kind: STAR + FACE, colors: [0xffffff, 0x9fe6ff] },
};
const HAT = 32; // + index into C.HATS: flies like a piece, but is one of the printed pictures

/** Any outline as exactly 20 points: the longest sides are split until there are enough. */
function outline(pts) {
  const p = pts.map(q => q.slice());
  while (p.length < RIM) {
    let at = 0, long = -1;
    p.forEach((a, i) => { const b = p[(i + 1) % p.length], d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d > long) { long = d; at = i; } });
    const a = p[at], b = p[(at + 1) % p.length];
    p.splice(at + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  return p;
}
const round = (n, f) => Array.from({ length: n }, (_, i) => f((i / n) * TAU, i));
const SHAPES = [
  [[-1, -0.92], [-0.2, -1], [1, -0.94], [0.96, 0.1], [1, 0.9], [0.55, 0.98], [0.2, 0.82], [-0.25, 1], [-0.94, 0.9]],
  round(RIM, t => [Math.cos(t), Math.sin(t) * (0.62 + 0.1 * Math.cos(2 * t)) + 0.3 * Math.cos(t) ** 2 - 0.1]),
  round(10, (t, i) => { const r = i % 2 ? 0.48 : 1; return [r * Math.sin(t), -r * Math.cos(t)]; }),
  round(RIM, (t, i) => { const r = i % 2 ? 0.58 : 1 - 0.09 * (i % 3); return [r * Math.cos(t), r * Math.sin(t)]; }),
  round(RIM, (t, i) => { const k = 1 / Math.max(Math.abs(Math.cos(t)), Math.abs(Math.sin(t))), r = (i % 2 ? 0.93 : 1.02) * k; return [r * Math.cos(t), r * Math.sin(t)]; }),
  [[-1, 0], [-0.2, -0.55], [0.6, -1], [0.9, -0.8], [1, 0], [0.9, 0.8], [0.6, 1], [-0.2, 0.55]],
  [[-1, -0.9], [-0.5, -0.55], [0, -0.45], [0.5, -0.6], [1, -1], [1, 1], [0.5, 0.6], [0, 0.45], [-0.5, 0.55], [-1, 0.9]],
  round(RIM, (t, i) => { const r = [1, 0.95, 0.62, 0.95][i % 4] * [1, 0.8, 0.95, 0.74, 0.88][Math.floor((i + 2) / 4) % 5]; return [r * Math.cos(t), r * Math.sin(t)]; }),
].map(outline);

/** A ball of even triangles, each of 20 split in four `passes` times: [points, indices]. */
function ball(passes) {
  const g = (1 + Math.sqrt(5)) / 2, pts = [], seen = new Map();
  const put = (x, y, z) => { const l = Math.hypot(x, y, z); pts.push([x / l, y / l, z / l]); return pts.length - 1; };
  for (const [x, y, z] of [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]]) put(x, y, z);
  let tri = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  const mid = (a, b) => { const k = a < b ? a * 1000 + b : b * 1000 + a; if (!seen.has(k)) seen.set(k, put(pts[a][0] + pts[b][0], pts[a][1] + pts[b][1], pts[a][2] + pts[b][2])); return seen.get(k); };
  for (let i = 0; i < passes; i++) {
    const next = [];
    for (let i = 0; i < tri.length; i += 3) { const [a, b, c] = tri.slice(i, i + 3), d = mid(a, b), e = mid(b, c), f = mid(c, a); next.push(a, d, f, b, e, d, c, f, e, d, e, f); }
    tri = next;
  }
  return [new Float32Array(pts.flat()), new Uint16Array(tri)];
}

// --- shaders -------------------------------------------------------------------------------------------------------------

const GLSL = `
const vec3 INK = vec3(0.106, 0.102, 0.090), PAPER = vec3(0.984, 0.965, 0.918), RED = vec3(0.824, 0.212, 0.165);
vec3 rgb(float c) { return vec3(floor(c / 65536.0), mod(floor(c / 256.0), 256.0), mod(c, 256.0)) / 255.0; }
// White hot, yellow, orange, red, then smoke.
vec3 fire(float h, vec3 smoke) {
  vec3 c = mix(smoke, vec3(0.80, 0.18, 0.10), smoothstep(0.08, 0.28, h));
  c = mix(c, vec3(1.0, 0.50, 0.10), smoothstep(0.28, 0.48, h));
  c = mix(c, vec3(1.0, 0.82, 0.25), smoothstep(0.50, 0.68, h));
  return mix(c, vec3(1.0, 0.97, 0.88), smoothstep(0.72, 0.86, h));
}
// What is out of sight is darker, cooler and greyer, just as the arena shows it.
uniform vec3 uDark;
vec3 dim(vec3 c, float lit) { return mix(mix(c, dot(c, vec3(0.30, 0.59, 0.11)) * uDark, 0.28) * uDark * 0.58, c, lit); }
`;
const SIGHT = `
uniform sampler2D uFog; uniform vec2 uSize;
float sight(vec2 at) { return smoothstep(0.25, 0.75, textureLod(uFog, at / uSize, 0.0).r); }
`;
const FLOOR = 0.03; // marks lie this high, clear of whatever is printed on the floor

// Printed marks. The sheet holds masks, not colours: red = how white, green = takes the mark's tint, blue = stamp red.
// They lie on the floor, or, with a height, stand up facing the camera.
const MARK_VS = `
in vec2 aQuad; in vec4 aAt; in vec4 aLook; in vec4 aUv;
uniform mat4 uVP; uniform vec3 uRight, uUp; out vec2 vUv; out vec2 vPos; out vec4 vTint;
${GLSL}
void main() {
  vec2 e = (aQuad * 2.0 - 1.0) * aAt.zw; float s = sin(aLook.x), c = cos(aLook.x);
  e = vec2(e.x * c - e.y * s, e.x * s + e.y * c);
  vec3 p = aLook.w > 0.0 ? vec3(aAt.x, aLook.w, aAt.y) + uRight * e.x - uUp * e.y : vec3(aAt.x + e.x, ${FLOOR.toFixed(3)}, aAt.y + e.y);
  vUv = aUv.xy + aQuad * aUv.zw; vPos = aAt.xy; vTint = vec4(rgb(aLook.z), aLook.y);
  if (aLook.w <= 0.0) vPos = p.xz;
  gl_Position = uVP * vec4(p, 1.0);
}`;
const MARK_FS = `
in vec2 vUv; in vec2 vPos; in vec4 vTint; uniform sampler2D uTex; out vec4 o;
${GLSL}${SIGHT}
void main() {
  vec4 m = texture(uTex, vUv);
  vec3 k = m.rgb / max(m.a, 0.004);
  vec3 c = mix(mix(PAPER, vTint.rgb, k.g), RED, k.b);
  c = dim(mix(INK, c, k.r), sight(vPos));
  float a = m.a * vTint.a;
  o = vec4(c * a, a);
}`;

// A kill zone is a fan of wedges, one per side of the polygon you can be hit in, plus thin strips along the sides of shadows.
const ZONE_VS = `
in vec2 aQuad; in vec4 aSide; in vec4 aMid; in vec4 aLook;
uniform mat4 uVP; uniform float uLine; out vec4 vPos; out vec2 vIn; out vec4 vLook;
void main() {
  vec2 a = aSide.xy, b = aSide.zw, side = b - a, p = mix(a, b, aQuad.x);
  float len = max(length(side), 1e-5), deep;
  vec2 n = vec2(-side.y, side.x) / len;
  if (aMid.z > 2.5) { deep = uLine * 1.6; p += n * deep * aQuad.y * aMid.w; }
  else { deep = abs(dot(aMid.xy - a, n)); p = mix(p, aMid.xy, aQuad.y); }
  vPos = vec4(p, p - aMid.xy); vIn = vec2(deep * aQuad.y, aMid.z); vLook = aLook;
  gl_Position = uVP * vec4(p.x, ${(FLOOR + 0.005).toFixed(3)}, p.y, 1.0);
}`;
const ZONE_FS = `
in vec4 vPos; in vec2 vIn; in vec4 vLook; uniform float uLine; out vec4 o;
${GLSL}
const float R = ${BLAST_R.toFixed(3)};
void main() {
  float r = length(vPos.zw), turn = atan(vPos.w, vPos.z) / ${TAU.toFixed(5)};
  bool arc = vIn.y < 0.5;
  float d = arc ? R - r : vIn.x, aa = fwidth(d) * 0.7;
  float along = arc ? turn * 32.0 : (vIn.y < 1.5 ? vPos.x : vIn.y < 2.5 ? vPos.y : r) / 0.432;
  float dash = smoothstep(0.30 + 0.06, 0.30 - 0.06, abs(fract(along) - 0.5));
  float edge = uLine * 0.24;
  float line = 1.0 - smoothstep(uLine - aa, uLine + aa, d);
  float core = smoothstep(edge - aa, edge + aa, d) * (1.0 - smoothstep(uLine - edge - aa, uLine - edge + aa, d));
  vec4 c = vec4(INK, 1.0) * (vIn.y > 2.5 ? 0.0 : vLook.x);
  float red = (1.0 - smoothstep(uLine * 1.55 - aa, uLine * 1.55 + aa, d)) * vLook.z;
  c = mix(c, vec4(RED, 1.0), red);
  c = mix(c, vec4(mix(INK, PAPER, core * dash), 1.0), line * vLook.y);
  if (vLook.w >= 0.0) { // the blast itself: fire runs over the same floor and stops at the same walls
    float t = vLook.w, far = r / R + 0.05 * sin(turn * 75.4 + 4.0) * sin(turn * 31.4);
    float front = 1.0 - pow(1.0 - min(t * 3.4, 1.0), 2.0);
    float on = (1.0 - smoothstep(front - 0.02, front + 0.02, far)) * (1.0 - smoothstep(0.55, 0.95, t + (1.0 - far) * 0.35));
    vec3 f = fire(1.08 - t * 1.05 - 0.22 * far, vec3(0.8, 0.18, 0.1));
    c = mix(c, vec4(f, 1.0), vIn.y > 2.5 ? 0.0 : on * 0.92);
  }
  o = c;
}`;

const RING_VS = `
in vec4 aRim; in vec4 aAt; in vec4 aHow; in vec4 aLook;
uniform mat4 uVP; out vec2 vAt; out vec2 vPos; out vec4 vHow; out vec3 vCol; out vec4 vGap;
${GLSL}
void main() {
  vec2 p = aAt.xy + aRim.xy * (aAt.z + aRim.z * aAt.w);
  vAt = vec2(aRim.z, aRim.w); vPos = p; vHow = aHow; vCol = rgb(aLook.x); vGap = vec4(rgb(max(aLook.y, 0.0)), aLook.y < 0.0 ? 0.0 : 1.0);
  gl_Position = uVP * vec4(p.x, ${(FLOOR + 0.01).toFixed(3)} + aLook.z, p.y, 1.0);
}`;
const RING_FS = `
in vec2 vAt; in vec2 vPos; in vec4 vHow; in vec3 vCol; in vec4 vGap; uniform float uInk; uniform vec2 uSize; out vec4 o;
${GLSL}
void main() {
  float px = (1.0 - abs(vAt.x)) / fwidth(vAt.x);
  float core = smoothstep(uInk - 0.5, uInk + 0.5, px);
  float dash = 1.0;
  if (vHow.y > 0.5) { float s = abs(fract(vAt.y * vHow.y + vHow.z) - 0.5), a = fwidth(vAt.y * vHow.y); dash = 1.0 - smoothstep(0.31 - a, 0.31 + a, s); }
  vec4 c = mix(vGap, vec4(vCol, 1.0), dash);
  if (vHow.w < 1.0) c = mix(vec4(0.60, 0.54, 0.45, 1.0), c, 1.0 - smoothstep(vHow.w - 0.004, vHow.w + 0.004, vAt.y));
  c = mix(vec4(INK, c.a), c, core);
  vec2 inside = step(vec2(0.0), vPos) * step(vPos, uSize); // not across the table outside
  c.a *= vHow.x * smoothstep(0.0, 0.8, px) * inside.x * inside.y;
  o = vec4(c.rgb * c.a, c.a);
}`;

// Light on the floor from things that burn or glow: added to what is there, and only where one can see.
const GLOW_VS = `
in vec2 aQuad; in vec4 aAt; in vec4 aLook;
uniform mat4 uVP; out vec2 vAt; out vec2 vPos; out vec3 vCol;
${GLSL}
void main() {
  vAt = aQuad * 2.0 - 1.0; vPos = aAt.xy + vAt * aAt.z; vCol = rgb(aLook.x) * aAt.w;
  gl_Position = uVP * vec4(vPos.x, ${(FLOOR + 0.015).toFixed(3)}, vPos.y, 1.0);
}`;
const GLOW_FS = `
in vec2 vAt; in vec2 vPos; in vec3 vCol; out vec4 o;
${SIGHT}
void main() { float t = max(0.0, 1.0 - dot(vAt, vAt)); o = vec4(vCol * t * t * (0.15 + 0.85 * sight(vPos)), 0.0); }`;

const BIT_VS = `
in vec4 aS0; in vec4 aAt; in vec4 aHow; in vec4 aLook; in vec4 aS1; in vec4 aS2; in vec4 aS3;
uniform mat4 uVP; uniform vec3 uEye, uRight, uUp; out vec3 vCol; out vec3 vRim;
${COMMON}${GLSL}${SIGHT}
void main() {
  float kind = mod(aAt.w, 8.0), turn = floor(aAt.w / 8.0);
  vec4 pair = kind < 1.5 ? aS0 : kind < 3.5 ? aS1 : kind < 5.5 ? aS2 : aS3;
  vec2 s = mod(kind, 2.0) < 0.5 ? pair.xy : pair.zw;
  vec3 p = aAt.xyz, eye = normalize(uEye - p), base = rgb(aLook.z), U, V, n = eye;
  float lit = sight(p.xz), glow = min(aHow.w, 1.0);
  if (turn < 0.5) { // yaw, then a flip round its own long side
    float sy = sin(aHow.x), cy = cos(aHow.x), sf = sin(aHow.y), cf = cos(aHow.y);
    vec3 side = vec3(-sy, 0.0, cy);
    U = vec3(cy, 0.0, sy) * aLook.x; V = (side * cf + vec3(0.0, sf, 0.0)) * aLook.y; n = vec3(0.0, cf, 0.0) - side * sf;
    if (dot(n, eye) < 0.0) { n = -n; base *= 0.80; } // the plain side of the card
  } else if (turn < 1.5) {
    float sr = sin(aHow.x), cr = cos(aHow.x);
    U = (uRight * cr + uUp * sr) * aLook.x; V = (uUp * cr - uRight * sr) * aLook.y;
  } else { U = aHow.xyz * 0.5; p += U; V = normalize(cross(aHow.xyz, eye)) * aLook.y; }
  if (aLook.w < 0.5) { U *= step(0.3, lit); V *= step(0.3, lit); }
  vec3 c = mix(mix(shade(base, n), base, 0.3), base, glow);
  vCol = aLook.w > 1.5 ? c : dim(c, lit);
  vRim = vec3(dot(s, s) > 1e-6 ? 1.0 : 0.0, step(1.5, aHow.w), kind == ${STAMP}.0 ? 1.0 : 0.0); // sparks have no outline, stamps a white border
  gl_Position = uVP * vec4(p + U * s.x + V * s.y, 1.0);
}`;
const BIT_FS = `
in vec3 vCol; in vec3 vRim; uniform float uInk; out vec4 o;
${GLSL}
void main() {
  float px = (1.0 - vRim.x) / fwidth(vRim.x); // pixels in from the outline
  vec3 c = mix(vCol, PAPER, vRim.z * (1.0 - smoothstep(uInk * 2.2, uInk * 2.2 + 1.0, px)));
  o = vec4(mix(INK, c, max(vRim.y, smoothstep(uInk - 0.5, uInk + 0.5, px))), 1.0);
}`;

// Drawn twice: first a slightly bigger ink ball seen from the inside, then the puff itself, so a heap shares one outline.
const PUFF_VS = `
in vec3 aPos; in vec4 aAt; in vec4 aLook;
uniform mat4 uVP; uniform float uGrow; out vec3 vNor; out vec4 vCol;
${GLSL}${SIGHT}
void main() {
  float lit = sight(aAt.xz), r = aAt.w * (aLook.w < 0.5 ? step(0.3, lit) : 1.0);
  const vec3 A = vec3(4.1, 3.3, 3.7), B = vec3(-6.3, 5.1, 4.9);
  float a = dot(aPos, A) + aLook.z, b = dot(aPos, B) + aLook.z * 1.7, lump = 1.0 + 0.07 * sin(a) + 0.03 * sin(b);
  vec3 slope = 0.07 * cos(a) * A + 0.03 * cos(b) * B;
  vNor = normalize(aPos * lump - (slope - aPos * dot(aPos, slope)));
  vec3 c = rgb(aLook.x);
  vCol = vec4(aLook.w > 1.5 ? c : dim(c, lit), aLook.y);
  gl_Position = uVP * vec4(aAt.xyz + aPos * r * lump + vNor * min(uGrow, r), 1.0);
}`;
const PUFF_FS = `
in vec3 vNor; in vec4 vCol; uniform float uGrow; out vec4 o;
${COMMON}${GLSL}
void main() {
  if (uGrow > 0.0) { o = vec4(mix(vCol.rgb * 0.40, INK, smoothstep(0.0, 0.2, vCol.a)), 1.0); return; } // dust has a softer edge than fire
  vec3 n = normalize(vNor); float l = dot(n, LIGHT), a = fwidth(l) + 0.01;
  float tone = 0.78 + 0.22 * smoothstep(-0.10 - a, 0.10 + a, l); // two flat tones, like print
  vec3 c = vCol.rgb * tone;
  if (vCol.a > 0.02) c = fire(vCol.a + 0.22 * (tone - 0.87) + 0.10 * n.y - 0.05, c);
  o = vec4(c, 1.0);
}`;

// --- the printed marks -----------------------------------------------------------------------------------------------------

const SOFT = 0, SCORCH = 1, TARGET = 2, STAMPED = 3, HATS = 4; // and one for every hat from there on
const SHEET_W = 1024, SHEET_H = 512; // four big marks on the left, sixteen small ones on the right
const cellAt = (i) => (i < HATS ? [(i % 2) * 256, Math.floor(i / 2) * 256, 256] : [512 + ((i - HATS) % 4) * 128, Math.floor((i - HATS) / 4) * 128, 128]);

/** Paints all marks as masks (see MARK_FS): #f00 white, #000 ink, #ff0 the tint, #f0f stamp red. */
function paintMarks() {
  const c = document.createElement('canvas'); c.width = SHEET_W; c.height = SHEET_H;
  const g = c.getContext('2d');
  const cell = (i, fn) => { const [x, y, size] = cellAt(i); g.save(); g.translate(x + size / 2, y + size / 2); fn(); g.restore(); };
  let seed = 7;
  const r = (a, b) => { seed = (seed * 16807) % 2147483647; return a + (seed / 2147483647) * (b - a); };
  const WHITE = '#f00', BLACK = '#000', TINT = '#ff0', STAMP_RED = '#f0f';
  const circle = (x, y, rad) => { g.beginPath(); g.arc(x, y, rad, 0, TAU); };

  cell(SOFT, () => {
    const s = g.createRadialGradient(0, 0, 0, 0, 0, 122);
    for (const [at, a] of [[0, 1], [0.35, 0.92], [0.6, 0.6], [0.8, 0.22], [1, 0]]) s.addColorStop(at, `rgba(0,0,0,${a})`);
    g.fillStyle = s; g.fillRect(-124, -124, 248, 248);
  });

  cell(SCORCH, () => {
    const s = g.createRadialGradient(0, 0, 30, 0, 0, 122);
    s.addColorStop(0, 'rgba(0,0,0,.55)'); s.addColorStop(0.6, 'rgba(0,0,0,.28)'); s.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = s; circle(0, 0, 122); g.fill();
    g.fillStyle = 'rgba(0,0,0,.72)';
    for (let i = 0; i < 26; i++) { // soot thrown outwards
      const a = (i / 26) * TAU + r(-0.08, 0.08), far = r(62, 118), w = r(0.05, 0.12);
      g.beginPath(); g.moveTo(Math.cos(a - w) * 30, Math.sin(a - w) * 30); g.lineTo(Math.cos(a) * far, Math.sin(a) * far); g.lineTo(Math.cos(a + w) * 30, Math.sin(a + w) * 30); g.fill();
    }
    g.beginPath(); for (let i = 0; i <= 40; i++) { const a = (i / 40) * TAU, q = 56 + 9 * Math.sin(a * 7) + r(-4, 4); g.lineTo(Math.cos(a) * q, Math.sin(a) * q); } g.fill();
    for (let i = 0; i < 22; i++) { const a = r(0, TAU), q = r(70, 120); circle(Math.cos(a) * q, Math.sin(a) * q, r(1.5, 4)); g.fill(); }
  });

  cell(TARGET, () => {
    const ring = (rad, w, col) => { g.lineWidth = w; g.strokeStyle = col; circle(0, 0, rad); g.stroke(); };
    g.lineCap = 'butt';
    ring(98, 22, BLACK); ring(98, 11, WHITE); ring(50, 18, BLACK); ring(50, 8, STAMP_RED);
    for (let i = 0; i < 4; i++) {
      g.save(); g.rotate((i / 4) * TAU);
      g.fillStyle = BLACK; g.beginPath(); g.moveTo(-15, -126); g.lineTo(15, -126); g.lineTo(9, -62); g.lineTo(-9, -62); g.fill();
      g.fillStyle = WHITE; g.beginPath(); g.moveTo(-9, -121); g.lineTo(9, -121); g.lineTo(4, -68); g.lineTo(-4, -68); g.fill();
      g.restore();
    }
  });

  // A postage stamp in the victim's colour with their face on it, cancelled.
  cell(STAMPED, () => {
    const w = 88, h = 106;
    const body = (grow) => { g.beginPath(); g.rect(-w - grow, -h - grow, (w + grow) * 2, (h + grow) * 2); g.fill(); };
    g.fillStyle = BLACK; body(9); g.fillStyle = WHITE; body(1);
    g.globalCompositeOperation = 'destination-out';
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++) { circle(-w + 17.6 * (i * 2 + 1) * (w / 105.6), s * (h + 9), 10); g.fill(); }
      for (let i = 0; i < 7; i++) { circle(s * (w + 9), -h + (h / 7) * (i * 2 + 1), 10); g.fill(); }
    }
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = TINT; g.fillRect(-66, -84, 132, 168);
    g.fillStyle = WHITE; g.beginPath(); g.ellipse(0, -8, 50, 46, 0, 0, TAU); g.fill();
    g.lineWidth = 9; g.strokeStyle = BLACK; g.stroke(); g.lineCap = 'round'; g.lineWidth = 11;
    for (const s of [-1, 1]) for (const k of [-1, 1]) { g.beginPath(); g.moveTo(s * 20 - 9, -12 - 9 * k); g.lineTo(s * 20 + 9, -12 + 9 * k); g.stroke(); }
    g.lineWidth = 8; g.beginPath(); g.arc(0, 32, 14, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
    g.lineWidth = 9; for (let k = 0; k < 3; k++) { g.beginPath(); for (let i = 0; i <= 24; i++) g.lineTo(-96 + i * 8, 52 + k * 19 + 7 * Math.sin(i * 0.8)); g.stroke(); }
  });

  // Hats from the side, for when they come off.
  const shape = (fill, path, edge = 10) => { g.beginPath(); path(); g.closePath(); g.lineWidth = edge; g.strokeStyle = BLACK; g.stroke(); g.fillStyle = fill; g.fill(); };
  const poly = (...p) => () => { for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); };
  const dome = (x, y, rx, ry) => () => g.ellipse(x, y, rx, ry, 0, Math.PI, TAU);
  const oval = (x, y, rx, ry) => () => g.ellipse(x, y, rx, ry, 0, 0, TAU);
  const bar = (x, y, w, h, q) => () => rounded(g, x, y, w, h, q);
  const hats = {
    cap() {
      shape(TINT, oval(32, 18, 28, 9)); shape(TINT, dome(-8, 22, 42, 46));
      shape(WHITE, () => { g.ellipse(-8, 22, 42, 46, 0, -Math.PI * 0.42, 0); g.lineTo(8, 22); }, 4);
      shape(WHITE, oval(-8, -26, 6, 5), 6);
    },
    beanie() {
      shape(WHITE, oval(0, -36, 15, 15)); shape(TINT, dome(0, 16, 43, 46));
      shape(WHITE, poly(-38, -6, 38, -6, 42, 8, -42, 8), 4); shape(TINT, bar(-49, 8, 98, 24, 11));
    },
    hardhat() { shape(TINT, dome(0, 20, 43, 46)); shape(WHITE, bar(-10, -33, 20, 52, 9), 7); shape(TINT, bar(-57, 16, 114, 14, 7)); },
    propeller() {
      shape(BLACK, bar(-3, -34, 6, 24, 2)); shape(WHITE, oval(-26, -36, 26, 8)); shape(TINT, oval(26, -36, 26, 8));
      shape(TINT, dome(0, 24, 42, 40)); shape(WHITE, dome(0, 24, 16, 40), 5);
    },
    tophat() {
      shape(TINT, poly(-32, 18, -37, -44, 37, -44, 32, 18)); shape(WHITE, poly(-33, 2, 33, 2, 32, 16, -32, 16), 5);
      shape(TINT, bar(-56, 14, 112, 14, 7));
    },
    headphones() {
      for (const [w, color] of [[26, BLACK], [14, TINT]]) { g.lineWidth = w; g.strokeStyle = color; g.beginPath(); g.arc(0, 8, 40, Math.PI, TAU); g.stroke(); }
      for (const k of [-1, 1]) { shape(TINT, bar(k * 42 - 14, 2, 28, 42, 11)); shape(WHITE, bar(k * 46 - 5, 12, 10, 22, 5), 4); }
    },
    crown() {
      shape(TINT, poly(-42, 30, -52, -24, -25, 2, 0, -36, 25, 2, 52, -24, 42, 30));
      for (const [x, y] of [[-52, -26], [0, -38], [52, -26]]) shape(WHITE, oval(x, y, 7, 7), 6);
    },
    chef() {
      for (const [color, edge] of [[BLACK, 6], [WHITE, 0]]) for (const [x, y, q] of [[-28, -14, 23], [0, -26, 27], [28, -14, 23]]) { circle(x, y, q + edge); g.fillStyle = color; g.fill(); }
      shape(WHITE, bar(-34, -2, 68, 34, 5)); g.fillStyle = WHITE; g.fillRect(-28, -14, 56, 18);
    },
    cone() { shape(TINT, poly(-11, -48, 11, -48, 34, 26, -34, 26)); shape(WHITE, poly(-19, -20, 19, -20, 25, 0, -25, 0), 4); shape(TINT, bar(-50, 22, 100, 14, 5)); },
    cowboy() {
      shape(TINT, () => { g.moveTo(-29, 18); g.lineTo(-27, -26); g.quadraticCurveTo(-14, -38, 0, -25); g.quadraticCurveTo(14, -38, 27, -26); g.lineTo(29, 18); });
      shape(WHITE, poly(-29, 2, 29, 2, 29, 16, -29, 16), 5);
      shape(TINT, () => { g.moveTo(-60, -4); g.quadraticCurveTo(-44, 14, 0, 14); g.quadraticCurveTo(44, 14, 60, -4); g.quadraticCurveTo(48, 32, 0, 32); g.quadraticCurveTo(-48, 32, -60, -4); });
    },
  };
  g.lineJoin = g.lineCap = 'round';
  C.HATS.forEach((name, i) => cell(HATS + i, hats[name]));
  return c;
}

// --- moving things -------------------------------------------------------------------------------------------------------------

/** Plain numbers in one array. When one ends the last one takes its place; when it is full, slots are taken over in turn. */
class Pool {
  constructor(max, size) { this.max = max; this.size = size; this.a = new Float32Array(max * size); this.n = 0; this.turn = 0; }
  add() {
    const i = this.n < this.max ? this.n++ : (this.turn = (this.turn + 1) % this.max), o = i * this.size;
    this.a.fill(0, o, o + this.size);
    return o;
  }
  end(i) { const last = --this.n; if (i !== last) this.a.copyWithin(i * this.size, last * this.size, (last + 1) * this.size); }
}

// Where things stand in a bit...
const X = 0, Y = 1, H = 2, VX = 3, VY = 4, VH = 5, AGE = 6, LIFE = 7, COLOR = 8, DRAG = 9, SEE = 10;
const KIND = 11, WIDE = 12, LONG = 13, YAW = 14, FLIP = 15, DYAW = 16, DFLIP = 17, FALL = 18, CURL = 19, GLOW = 20, STAYS = 21, BIT = 22;
// ... and in a puff, after the first eleven.
const SIZE = 11, HOT = 12, COOL = 13, SEED = 14, PUFF = 15;
// Who gets to see it: whoever has it in sight; anybody, but dark when out of sight; anybody.
const IN_SIGHT = 0, LIES = 1, ALWAYS = 2;

const PUFFS = 56, HOOP = 10;
const LITTER = 48; // scraps that stay on the floor
const MARKS = 32; // scorch marks and stamps that stay
const BLAZE = 0.45; // seconds the floor burns
const SUN = Math.atan2(SHADOW[1], SHADOW[0]);
// What a side of a kill zone runs along: the circle, a wall from left to right, a wall up and down, or a line of sight.
const ALONG_ARC = 0, ALONG_X = 1, ALONG_Y = 2, ALONG_RAY = 3;

export class Fx {
  constructor(gl) {
    this.gl = gl;
    const many = matchMedia('(pointer: coarse)').matches ? 160 : 320;
    this.bits = new Pool(many - PUFFS, BIT); this.puffs = new Pool(PUFFS, PUFF); this.hoops = new Pool(16, HOOP);

    this.pMark = program(gl, 'marks', MARK_VS, MARK_FS, ['aQuad', 'aAt', 'aLook', 'aUv']);
    this.pZone = program(gl, 'zones', ZONE_VS, ZONE_FS, ['aQuad', 'aSide', 'aMid', 'aLook']);
    this.pRing = program(gl, 'rings', RING_VS, RING_FS, ['aRim', 'aAt', 'aHow', 'aLook']);
    this.pGlow = program(gl, 'glows', GLOW_VS, GLOW_FS, ['aQuad', 'aAt', 'aLook']);
    this.pBit = program(gl, 'bits', BIT_VS, BIT_FS, ['aS0', 'aAt', 'aHow', 'aLook', 'aS1', 'aS2', 'aS3']);
    this.pPuff = program(gl, 'puffs', PUFF_VS, PUFF_FS, ['aPos', 'aAt', 'aLook']);

    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.tex = texture(gl, { src: paintMarks(), mips: true });
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

    const quad = fixed(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
    this.markS = new Stream(gl, 12 * 128);
    this.markV = vao(gl, [[quad, 2, 0, [[0, 2, 0]]], [this.markS.b, 12, 1, [[1, 4, 0], [2, 4, 4], [3, 4, 8]]]]);
    this.cells = Array.from({ length: HATS + C.HATS.length }, (_, i) => { const [x, y, size] = cellAt(i); return [(x + 1) / SHEET_W, (y + 1) / SHEET_H, (size - 2) / SHEET_W, (size - 2) / SHEET_H]; });
    this.zoneS = new Stream(gl, 12 * 900);
    this.zoneV = vao(gl, [[quad, 2, 0, [[0, 2, 0]]], [this.zoneS.b, 12, 1, [[1, 4, 0], [2, 4, 4], [3, 4, 8]]]]);

    this.glowS = new Stream(gl, 8 * 40);
    this.glowV = vao(gl, [[quad, 2, 0, [[0, 2, 0]]], [this.glowS.b, 8, 1, [[1, 4, 0], [2, 4, 4]]]]);

    const rim = [];
    for (let i = 0; i <= 48; i++) for (const s of [1, -1]) { const a = (i / 48) * TAU - Math.PI / 2; rim.push(Math.cos(a), Math.sin(a), s, i / 48); }
    this.rimN = rim.length / 4;
    this.ringS = new Stream(gl, 12 * 48);
    this.ringV = vao(gl, [[fixed(gl, new Float32Array(rim)), 4, 0, [[0, 4, 0]]], [this.ringS.b, 12, 1, [[1, 4, 0], [2, 4, 4], [3, 4, 8]]]]);

    const fan = [], fanI = [];
    for (let i = 0; i <= RIM; i++) for (const s of SHAPES) fan.push(...(i ? s[i - 1] : [0, 0]));
    for (let i = 1; i <= RIM; i++) fanI.push(0, i, (i % RIM) + 1);
    this.fanN = fanI.length;
    this.bitS = new Stream(gl, 12 * (LITTER + many + 160 + 40));
    this.bitV = vao(gl, [[fixed(gl, new Float32Array(fan)), 16, 0, [[0, 4, 0], [4, 4, 4], [5, 4, 8], [6, 4, 12]]],
      [this.bitS.b, 12, 1, [[1, 4, 0], [2, 4, 4], [3, 4, 8]]]], fixed(gl, new Uint16Array(fanI), gl.ELEMENT_ARRAY_BUFFER));

    this.balls = [2, 1].map((passes) => { // a fine one for fire and smoke, a plain one for dust: a quarter of the work, and too small to tell
      const [pts, tri] = ball(passes), s = new Stream(gl, 8 * PUFFS);
      return { s, n: tri.length, v: vao(gl, [[fixed(gl, pts), 3, 0, [[0, 3, 0]]], [s.b, 8, 1, [[1, 4, 0], [2, 4, 4]]]], fixed(gl, tri, gl.ELEMENT_ARRAY_BUFFER)) };
    });

    this.poly = new Float32Array(512);
    this.kept = new Float32Array(MARKS * 7); this.keptT = new Float64Array(MARKS);
    // What each courier is going through, by slot, as times on the view's clock.
    this.dashT = new Float64Array(SLOTS); this.dashX = new Float32Array(SLOTS); this.dashY = new Float32Array(SLOTS);
    this.stuckT = new Float64Array(SLOTS); this.stuckX = new Float32Array(SLOTS); this.stuckY = new Float32Array(SLOTS); this.stuckIn = new Float32Array(SLOTS);
    this.ripples = Array.from({ length: 12 }, () => ({ key: null, count: 0, t0: -9, x0: 0, y0: 0, life0: 1, t1: -9, x1: 0, y1: 0, life1: 1, used: -9 }));
    this.blasts = Array.from({ length: 4 }, () => ({ t: -9, x: 0, y: 0 }));
    this.turn = -1; this.mode = ''; this.time = 0; this.me = null; this.last = 0; this.warm = 3;
    this.sweep();
  }

  level(L) { this.dark = themeOf(L).dark; this.air = themeOf(L).air; this.sweep(); }

  /** A new match starts on a clean floor. */
  sweep() {
    this.bits.n = this.puffs.n = this.hoops.n = 0;
    this.keptN = this.keptAt = this.litterN = this.litterAt = this.blastAt = 0;
    this.dashT.fill(-9); this.stuckT.fill(-9);
    for (const r of this.ripples) { r.key = null; r.t0 = r.t1 = r.used = -9; }
    for (const b of this.blasts) b.t = -9;
    this.winner = -1; this.partyT = 0; this.stunFull = 0; this.dashWas = 1; this.readyT = -9;
  }

  // --- drawing --------------------------------------------------------------------------------------------------------------

  under(f) {
    const { gl } = this, v = f.view;
    if (v.turn !== this.turn || v.mode !== this.mode || v.time < this.time - 1) this.sweep(); // a new match
    this.turn = v.turn; this.mode = v.mode; this.time = v.time;
    // Menus draw every second frame, and a paused game stands still while the clock runs on.
    const dt = v.dt < 0.001 ? v.dt : Math.min(0.1, Math.max(0, v.now - this.last));
    this.last = v.now;
    this.me = null;
    for (const c of v.chars) if (c.mine && !c.decoy && c.here) this.me = c;
    for (const e of v.events) this.happen(e, v, f);
    this.keepUp(v, dt, f.low);
    this.fly(v, dt);
    this.markS.n = this.zoneS.n = this.ringS.n = 0;
    this.layMarks(v);
    this.layZones(v, f.calm);
    this.layRings(v, f, dt);
    if (this.warm > 0) { // everything once, too small to see: a shader first used in the middle of a match makes it stutter
      this.mark(0, 0, 0, 0, 0, 1, SOFT, 0); this.wedge(0, 0, 0, 0, ALONG_ARC, 0); this.ring(0, 0, 0.001, 0, 1, PAPER);
    }

    state(gl, { blend: true, write: false, cull: false });
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, f.fog);
    this.printMarks(f);
    if (this.zoneS.n) {
      const u = this.use(this.pZone, f);
      gl.uniform1f(u.uLine, 5.4 / Math.sqrt(37 * f.px)); // tiles; a little heavier on a big screen
      this.zoneS.send(); gl.bindVertexArray(this.zoneV);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.zoneS.n / 12);
    }
    this.layGlows(v, f);
    if (this.warm > 0) this.glow(0, 0, 0.001, 0.02, PAPER);
    if (this.glowS.n) {
      state(gl, { blend: 'add', write: false, cull: false });
      this.use(this.pGlow, f); this.glowS.send(); gl.bindVertexArray(this.glowV);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.glowS.n / 8);
      state(gl, { blend: true, write: false, cull: false });
    }
    if (this.ringS.n) {
      this.use(this.pRing, f);
      this.ringS.send(); gl.bindVertexArray(this.ringV);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, this.rimN, this.ringS.n / 12);
    }
  }

  /** One soft light on the floor. */
  glow(x, y, reach, strength, color) {
    const { a, n } = this.glowS;
    if (n + 8 > a.length || strength < 0.01) return;
    a[n] = x; a[n + 1] = y; a[n + 2] = reach; a[n + 3] = strength; a[n + 4] = color; a[n + 5] = a[n + 6] = a[n + 7] = 0;
    this.glowS.n = n + 8;
  }

  /** Blasts, bombs that beat like a heart, dashes in their courier's colour, open pads. */
  layGlows(v, f) {
    const calm = f.calm ? 0.45 : 1, { glowS } = this;
    glowS.n = 0;
    for (const b of this.blasts) { const t = (v.now - b.t) / 0.7; if (t >= 0 && t < 1) this.glow(b.x, b.y, 3 + 3.4 * Math.sqrt(t), 0.8 * calm * (1 - t) * (1 - t), 0xff8a2a); }
    for (const b of v.bombs) {
      const c = b.on ? this.courier(v, b.show) : null; if (!c || c.vis <= 0) continue;
      const beat = Math.exp(-Math.max(0, v.now - b.last) * 7) * (f.calm ? 0.4 : 1);
      this.glow(c.x, c.y, 2.1 + 0.8 * beat, (0.12 + 0.16 * b.heat + 0.24 * beat) * c.vis, b.heat > 0.55 ? 0xff4a1c : 0xff9a35);
    }
    for (const c of v.chars) if (c.twin && !c.mine) this.glow(c.x, c.y, 2.2, 0.25 * c.vis, 0xff9a35);
    for (const c of v.chars) {
      if (c.decoy || !c.here || c.vis < 0.3) continue;
      const t = (v.now - this.dashT[c.slot]) / 0.45; if (t >= 0 && t < 1) this.glow(c.x, c.y, 1.7, 0.7 * (1 - t), PAINT[c.color]);
    }
    for (const g of v.gifts) this.glow(g.x, g.y, 1.7, 0.42 + 0.12 * Math.sin(v.now * 4), COINS[g.kind]);
    if (f.low) return;
    const { pads } = v.level;
    for (const p of v.pads) if (p.cd <= 0) this.glow(pads[p.id].x, pads[p.id].y, 1.7, 0.26 + 0.08 * Math.sin(v.now * 3 + p.id), PAD_LIGHT[p.pair]);
  }

  /** What drifts through the air: snow, petals, embers. Worked out anew each frame from the clock, so it costs no memory. */
  layAir(v, f) {
    const air = AIR[this.air]; if (!air || f.calm) return;
    const n = f.low ? air.n >> 1 : air.n, t = v.now, wide = 22, x0 = v.cam.x - wide / 2, y0 = v.cam.y - wide / 2 + 2, high = 4.5;
    for (let i = 0; i < n; i++) {
      const s = i * 0.618034 % 1, q = i * 0.754877 % 1, w = i * 0.569840 % 1;
      const x = x0 + mod(q * wide + t * air.dx * (0.6 + s) + Math.sin(t * 0.9 + i) * air.sway - x0, wide), y = y0 + mod(w * wide + t * air.dy * (0.6 + q) - y0, wide);
      const h = mod(s * high + t * air.up * (0.6 + w), high), edge = Math.min(1, h * 2, (high - h) * 2), size = air.size * (0.6 + 0.8 * w) * edge;
      this.piece(x, y, h + 0.05, air.kind, t * (1 + s) + i, t * air.spin * (0.5 + q) + i, 0, 2, size, size * air.long, air.colors[i % air.colors.length], ALWAYS);
    }
  }

  draw(f) {
    const { gl } = this, v = f.view;
    this.bitS.n = this.litterN * 12; // what lies on the floor is already in the buffer
    this.markS.n = 0;
    this.layBits();
    this.layPuffs(f);
    this.layStates(v);
    this.layAir(v, f);
    if (this.warm > 0) {
      this.warm--;
      this.piece(0, 0, 0, CARD, 0, 0, 0, 0, 0, 0, PAPER, ALWAYS);
      for (const { s } of this.balls) { s.n = 8; s.a.fill(0, 0, 8); }
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, f.fog);
    if (this.bitS.n) {
      state(gl, { cull: false });
      this.use(this.pBit, f);
      this.bitS.send(); gl.bindVertexArray(this.bitV);
      gl.drawElementsInstanced(gl.TRIANGLES, this.fanN, gl.UNSIGNED_SHORT, 0, this.bitS.n / 12);
    }
    const { balls } = this;
    if (balls[0].s.n || balls[1].s.n) {
      state(gl, {});
      const u = this.use(this.pPuff, f);
      for (const { s } of balls) if (s.n) s.send();
      gl.uniform1f(u.uGrow, (f.px > 50 ? 2 : 1.5) / f.px); gl.cullFace(gl.FRONT); this.drawBalls();
      gl.uniform1f(u.uGrow, 0); gl.cullFace(gl.BACK); this.drawBalls();
    }
    if (this.markS.n) { state(gl, { blend: true, write: false, cull: false }); this.printMarks(f); }
  }

  drawBalls() {
    const { gl } = this;
    for (const { s, n, v } of this.balls) {
      if (!s.n) continue;
      gl.bindVertexArray(v);
      gl.drawElementsInstanced(gl.TRIANGLES, n, gl.UNSIGNED_SHORT, 0, s.n / 8);
    }
  }

  printMarks(f) {
    if (!this.markS.n) return;
    const { gl } = this, u = this.use(this.pMark, f);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uTex, 1);
    this.markS.send(); gl.bindVertexArray(this.markV);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.markS.n / 12);
  }

  /** Switch to a program and give it whatever it knows of the camera and the fog. Returns its uniforms. */
  use({ p, u }, f) {
    const { gl } = this;
    gl.useProgram(p);
    gl.uniformMatrix4fv(u.uVP, false, f.vp);
    if (u.uFog) gl.uniform1i(u.uFog, 0);
    if (u.uDark) gl.uniform3fv(u.uDark, this.dark);
    if (u.uSize) gl.uniform2f(u.uSize, f.view.level.w, f.view.level.h);
    if (u.uEye) gl.uniform3fv(u.uEye, f.eye);
    if (u.uRight) { gl.uniform3fv(u.uRight, f.right); gl.uniform3fv(u.uUp, f.up); }
    if (u.uInk) gl.uniform1f(u.uInk, f.scale * (f.px > 50 ? 1.4 : 1)); // width of an ink outline, in device pixels
    return u;
  }

  // --- floor: shadows, scorch marks, stamps, the target under a falling bomb -----------------------------------------------------

  /** w and h: half its size. up: 0 = lies on the floor, more = stands that high in the air, facing the camera. */
  mark(x, y, w, h, ang, alpha, cell, tint, up = 0) {
    const { a } = this.markS, n = this.markS.n, uv = this.cells[cell];
    if (n + 12 > a.length || alpha <= 0.004) return;
    a[n] = x; a[n + 1] = y; a[n + 2] = w; a[n + 3] = h; a[n + 4] = ang; a[n + 5] = alpha; a[n + 6] = tint; a[n + 7] = up;
    a[n + 8] = uv[0]; a[n + 9] = uv[1]; a[n + 10] = uv[2]; a[n + 11] = uv[3];
    this.markS.n = n + 12;
  }

  /** A mark that stays until the match ends, appearing at time `t`. */
  keep(t, x, y, size, ang, alpha, cell, tint) {
    const k = this.kept, o = this.keptAt * 7;
    k[o] = x; k[o + 1] = y; k[o + 2] = size; k[o + 3] = ang; k[o + 4] = alpha; k[o + 5] = cell; k[o + 6] = tint;
    this.keptT[this.keptAt] = t;
    this.keptAt = (this.keptAt + 1) % MARKS; this.keptN = Math.min(MARKS, this.keptN + 1);
  }

  layMarks(v) {
    for (let i = 0; i < this.keptN; i++) {
      const k = this.kept, o = i * 7, age = v.now - this.keptT[i];
      if (age < 0) continue;
      const s = k[o + 2] * (1 + 1.2 * Math.max(0, 1 - age / 0.12)); // slapped down from above
      this.mark(k[o], k[o + 1], s, s, k[o + 3], k[o + 4] * Math.min(1, age / 0.08), k[o + 5], k[o + 6]);
    }
    for (const c of v.chars) {
      if (!(c.decoy || c.here) || c.vis <= 0) continue;
      this.mark(c.x, c.y, 0.46, 0.42, 0, 0.42 * c.vis, SOFT, 0);
      this.mark(c.x + HEAD_H * SHADOW[0] * 0.55, c.y + HEAD_H * SHADOW[1] * 0.55, 0.82, 0.52, SUN, 0.42 * c.vis, SOFT, 0);
      if (c.holder) this.mark(c.x + HOLD_H * SHADOW[0], c.y + HOLD_H * SHADOW[1], 0.46, 0.46, 0, 0.36 * c.vis, SOFT, 0);
    }
    for (const b of v.bombs) {
      const c = b.on ? null : this.courier(v, b.slot);
      if (!c || c.vis <= 0) continue;
      const u = 1 - clamp01(b.drop / C.DROP_TIME), near = 1 - (1 - u) ** 2;
      this.mark(c.x, c.y, 0.2 + 0.45 * near, 0.2 + 0.45 * near, 0, (0.25 + 0.45 * near) * c.vis, SOFT, 0);
      this.mark(c.x, c.y, 2 - 1.05 * near, 2 - 1.05 * near, near * 1.57, Math.min(1, u * 7) * c.vis, TARGET, 0);
    }
  }

  // --- floor: kill zones -------------------------------------------------------------------------------------------------------

  /** Under every carrier in sight, real or cardboard: exactly the floor a blast would reach. Off it, you are safe. */
  layZones(v, calm) {
    for (const b of v.bombs) {
      const c = b.on ? this.courier(v, b.show) : null;
      if (c) this.zone(v, c.x, c.y, b.heat, c.vis, c.mine, -1);
    }
    for (const c of v.chars) if (c.twin && !c.mine) this.zone(v, c.x, c.y, c.twin.heat, c.vis, false, -1);
    for (const b of this.blasts) {
      const t = (v.now - b.t) / BLAZE;
      if (t < 1) this.zone(v, b.x, b.y, 0, 1 - t * t, false, calm ? 0.3 + 0.7 * t : t); // calm: no white-hot start
    }
  }

  /** How hot the bomb is that somebody carries, or pretends to. */
  heatOf(v, c) {
    if (c.twin) return c.twin.heat;
    for (const b of v.bombs) if (b.on && b.slot === c.slot) return b.heat;
    return 0;
  }

  zone(v, x, y, heat, vis, mine, blast) {
    if (vis <= 0.01) return;
    const p = this.poly, n = visPoly(v.level, v.dyn, x, y, BLAST_R, p), rim = BLAST_R - 0.002;
    this.zx = x; this.zy = y; this.zBlast = blast;
    this.zFill = blast >= 0 ? 0 : (mine ? 0.05 + 0.06 * heat : 0.12 + 0.18 * heat) * vis;
    this.zLine = (mine ? 0.5 : 1) * vis; this.zRed = mine || blast >= 0 ? 0 : clamp01(heat * 1.4 - 0.1) * vis;
    let ax = p[n * 2 - 2], ay = p[n * 2 - 1], ra = length(ax - x, ay - y);
    for (let i = 0; i < n; i++) {
      const bx = p[i * 2], by = p[i * 2 + 1], rb = length(bx - x, by - y);
      const turn = ((ax - x) * (by - y) - (ay - y) * (bx - x)) / (ra * rb); // sine of the angle between the two rays
      if (turn < 0.002 && Math.abs(ra - rb) > 0.04) this.wedge(ax, ay, bx, by, ALONG_RAY, ra < rb ? 1 : -1); // past a corner: the side of its shadow
      else if (ra >= rim && rb >= rim) this.wedge(ax, ay, bx, by, ALONG_ARC, 0);
      else if (ra >= rim || rb >= rim) { // the circle runs into a wall somewhere between these two rays: find where
        const wx = ra < rb ? ax : bx, wy = ra < rb ? ay : by, flat = Math.abs(wy - Math.round(wy)) < Math.abs(wx - Math.round(wx));
        const d = flat ? wy - y : wx - x, reach = Math.sqrt(Math.max(0, BLAST_R * BLAST_R - d * d));
        const mx = flat ? x + Math.sign(ax + bx - 2 * x) * reach : wx, my = flat ? wy : y + Math.sign(ay + by - 2 * y) * reach;
        const wall = flat ? ALONG_X : ALONG_Y;
        this.wedge(ax, ay, mx, my, ra >= rim ? ALONG_ARC : wall, 0);
        this.wedge(mx, my, bx, by, ra >= rim ? wall : ALONG_ARC, 0);
      } else this.wedge(ax, ay, bx, by, Math.abs(by - ay) < Math.abs(bx - ax) ? ALONG_X : ALONG_Y, 0);
      ax = bx; ay = by; ra = rb;
    }
  }

  wedge(ax, ay, bx, by, along, lit) {
    const { a } = this.zoneS, n = this.zoneS.n;
    if (n + 12 > a.length) return;
    a[n] = ax; a[n + 1] = ay; a[n + 2] = bx; a[n + 3] = by; a[n + 4] = this.zx; a[n + 5] = this.zy; a[n + 6] = along; a[n + 7] = lit;
    a[n + 8] = this.zFill; a[n + 9] = this.zLine; a[n + 10] = this.zRed; a[n + 11] = this.zBlast;
    this.zoneS.n = n + 12;
  }

  /** Would a bomb going off right now take me with it? The referee's own test. */
  inDanger(v, me) {
    for (const c of v.chars) {
      if (c === me || !c.holder || c.mine || (!c.decoy && !c.here)) continue;
      if (length(c.x - me.x, c.y - me.y) < BLAST_R && sees(v.level, v.dyn, c.x, c.y, me.x, me.y)) return true;
    }
    return false;
  }

  // --- floor: rings --------------------------------------------------------------------------------------------------------------

  /** gap: colour between the dashes, -1 = nothing. sweep: how much of the ring is filled, clockwise from the top. */
  ring(x, y, r, half, alpha, color, dashes = 0, phase = 0, gap = -1, sweep = 1) {
    const { a } = this.ringS, n = this.ringS.n;
    if (n + 12 > a.length || alpha <= 0.01 || r <= half) return;
    a[n] = x; a[n + 1] = y; a[n + 2] = r; a[n + 3] = half; a[n + 4] = alpha; a[n + 5] = dashes; a[n + 6] = phase; a[n + 7] = sweep;
    a[n + 8] = color; a[n + 9] = gap; a[n + 10] = a[n + 11] = 0;
    this.ringS.n = n + 12;
  }

  /** A ring that grows from r0 to r1 and thins out. */
  hoop(x, y, r0, r1, half, life, color, dashes = 0, gap = -1) {
    const { a } = this.hoops, o = this.hoops.add();
    a[o] = x; a[o + 1] = y; a[o + 2] = r0; a[o + 3] = r1; a[o + 4] = half; a[o + 5] = 0; a[o + 6] = life; a[o + 7] = color; a[o + 8] = dashes; a[o + 9] = gap;
  }

  layRings(v, f, dt) {
    const px = Math.sqrt(f.px / 37) / f.px; // a CSS pixel in tiles, a little thicker on a big screen
    const h = this.hoops.a;
    for (let i = this.hoops.n - 1; i >= 0; i--) {
      const o = i * HOOP, u = (h[o + 5] += dt) / h[o + 6];
      if (u >= 1) { this.hoops.end(i); continue; }
      const out = 1 - (1 - u) ** 3;
      this.ring(h[o], h[o + 1], h[o + 2] + (h[o + 3] - h[o + 2]) * out, h[o + 4] * (1 - 0.6 * u), 1 - u * u, h[o + 7], h[o + 8], 0, h[o + 9]);
    }
    for (const g of v.gifts) this.ring(g.x, g.y, 0.5 + 0.04 * Math.sin(v.now * 4), 2.4 * px, 0.9, COINS[g.kind], 10, v.now * 0.25 % 1);
    for (const b of v.bombs) if (b.on) this.ripple(v, b.id, b.x, b.y, b, px, v.holding && b.slot === v.me ? 0.45 : 0.85);
    for (const c of v.chars) if (c.twin && !c.mine) this.ripple(v, c.key, c.x, c.y, c.twin, px, 0.85);
    if (v.holding && this.me) { // the scanner sweeps out from me
      const t = v.now - v.scanAt;
      if (t < 0.6) this.ring(this.me.x, this.me.y, 0.6 + 20 * t, 2.2 * px, 0.8 * (1 - t / 0.6), PAPER, 64);
    }
    if (this.me && v.phase !== C.LOBBY) this.myRing(v, this.me, px);
  }

  /** Every tick sends one ring out from where the bomb was at that moment; the last two of each bomb are alive. */
  ripple(v, key, x, y, b, px, alpha) {
    let r = null, old = this.ripples[0];
    for (const q of this.ripples) { if (q.key === key) { r = q; break; } if (q.used < old.used) old = q; }
    if (!r) { r = old; r.key = key; r.count = b.ticks; r.t0 = r.t1 = -9; }
    r.used = v.now;
    if (r.count !== b.ticks) {
      r.count = b.ticks;
      r.t1 = r.t0; r.x1 = r.x0; r.y1 = r.y0; r.life1 = r.life0;
      r.t0 = b.last; r.x0 = x; r.y0 = y; r.life0 = Math.min(0.55, 1.9 * Math.max(0.1, b.next - b.last));
    }
    const half = (2.1 + 0.8 * b.heat) * px;
    this.wave(r.x0, r.y0, v.now - r.t0, r.life0, half, alpha);
    this.wave(r.x1, r.y1, v.now - r.t1, r.life1, half, alpha);
  }

  wave(x, y, age, life, half, alpha) { const u = age / life; if (u >= 0 && u < 1) this.ring(x, y, 0.4 + 8.4 * age, half, alpha * (1 - u * u), PAPER); }

  /** I always stand on a white ring. It is my dash gauge too, and turns to marching dashes while a blast would reach me. */
  myRing(v, c, px) {
    if (v.dash >= 1 && this.dashWas < 1) this.readyT = v.now;
    this.dashWas = v.dash;
    const pop = Math.max(0, 1 - (v.now - this.readyT) / 0.22), hot = v.phase === C.PLAY && v.winner < 0 && this.inDanger(v, c);
    if (hot) this.ring(c.x, c.y, 0.58, 3.6 * px, 1, PAPER, 9, (v.now * 1.5) % 1, RED);
    else this.ring(c.x, c.y, 0.55 + 0.1 * pop, (3 + 1.5 * pop) * px, 1, PAPER, 0, 0, -1, v.dash < 1 ? v.dash : 1);
    // Stuck, or signing for a bomb: it fills until I can move again.
    this.stunFull = v.stun <= 0 ? 0 : Math.max(this.stunFull, v.stun);
    if (this.stunFull > 0.05) this.ring(c.x, c.y, 0.82, 4.2 * px, 1, YELLOW, 0, 0, -1, 1 - v.stun / this.stunFull);
  }

  // --- bits and puffs ---------------------------------------------------------------------------------------------------------------

  /** A flat piece at (x, y), h above the floor, w by l from its middle. Returns where its numbers start. */
  bit(kind, x, y, h, w, l, color, life) {
    const { a } = this.bits, o = this.bits.add();
    a[o + X] = x; a[o + Y] = y; a[o + H] = h; a[o + WIDE] = w; a[o + LONG] = l; a[o + COLOR] = color; a[o + KIND] = kind; a[o + LIFE] = life;
    a[o + YAW] = rnd(0, TAU); a[o + FLIP] = rnd(0, TAU); a[o + DYAW] = rnd(-9, 9); a[o + DFLIP] = rnd(-16, 16);
    a[o + FALL] = 15; a[o + DRAG] = 1;
    return o;
  }

  puff(x, y, h, size, life, color) {
    const { a } = this.puffs, o = this.puffs.add();
    a[o + X] = x; a[o + Y] = y; a[o + H] = h; a[o + SIZE] = size; a[o + LIFE] = life; a[o + COLOR] = color; a[o + SEED] = rnd(0, 50); a[o + DRAG] = 5;
    return o;
  }

  /** A glowing streak: no outline, no shading. */
  spark(x, y, h, thick, life) {
    const o = this.bit(STREAK + BEAM, x, y, h, 0.055, thick, pick(SPARKS), life);
    this.bits.a[o + GLOW] = 2; this.bits.a[o + FALL] = 9;
    return o;
  }

  /** The jagged white star of a hard knock, there for a moment. */
  star(x, y, h, size, life, see = IN_SIGHT) {
    const o = this.bit(BURST + FACE, x, y, h, size, size, PAPER, life), { a } = this.bits;
    a[o + GLOW] = 1; a[o + FALL] = 0; a[o + DYAW] = 0; a[o + SEE] = see;
  }

  /** Send a bit or puff off: `out` along the floor in direction `ang`, `up` into the air. */
  shove(a, o, ang, out, up) { a[o + VX] += Math.cos(ang) * out; a[o + VY] += Math.sin(ang) * out; a[o + VH] += up; }

  /** n puffs round a point, rolling outwards along the floor. */
  dust(x, y, n, from, out, size, life, color, see = IN_SIGHT) {
    const turn = rnd(0, TAU);
    for (let i = 0; i < n; i++) {
      const ang = turn + (i / n) * TAU + rnd(-0.2, 0.2);
      const o = this.puff(x + Math.cos(ang) * from, y + Math.sin(ang) * from, size * 0.6, size * rnd(0.75, 1.15), life * rnd(0.8, 1.1), color);
      this.shove(this.puffs.a, o, ang, out * rnd(0.8, 1.2), rnd(0.2, 0.7));
      this.puffs.a[o + SEE] = see;
    }
  }

  fly(v, dt) {
    const L = v.level, D = v.dyn, a = this.bits.a, p = this.puffs.a;
    for (let i = this.bits.n - 1; i >= 0; i--) {
      const o = i * BIT;
      if ((a[o + AGE] += dt) >= a[o + LIFE]) { this.bits.end(i); continue; }
      const k = 1 / (1 + a[o + DRAG] * dt), curl = a[o + CURL] * dt;
      const vx = a[o + VX] * k - a[o + VY] * curl, vy = a[o + VY] * k + a[o + VX] * curl;
      a[o + VX] = vx; a[o + VY] = vy; a[o + VH] = a[o + VH] * k - a[o + FALL] * dt;
      // Walls and boxes are in the way unless it flies over them; on top of one it lies there until it goes.
      const nx = a[o + X] + vx * dt, ny = a[o + Y] + vy * dt, h = a[o + H], r = Math.min(0.36, a[o + WIDE]);
      if (h < WALL_H && solid(L, D, Math.floor(nx + Math.sign(vx) * r), Math.floor(a[o + Y]), false)) a[o + VX] = -vx * 0.4; else a[o + X] = nx;
      if (h < WALL_H && solid(L, D, Math.floor(a[o + X]), Math.floor(ny + Math.sign(vy) * r), false)) a[o + VY] = -vy * 0.4; else a[o + Y] = ny;
      const ground = h >= WALL_H - 0.3 && solid(L, D, Math.floor(a[o + X]), Math.floor(a[o + Y]), false) ? WALL_H + 0.02 : 0.05;
      a[o + H] += a[o + VH] * dt;
      a[o + YAW] += a[o + DYAW] * dt; a[o + FLIP] += a[o + DFLIP] * dt;
      if (a[o + H] > ground || a[o + FALL] <= 0) continue;
      a[o + H] = ground;
      if (a[o + VH] < -2.5) { a[o + VH] *= -0.35; a[o + DFLIP] *= 0.6; continue; } // one more hop
      const rub = Math.exp(-9 * dt);
      a[o + VH] = 0; a[o + VX] *= rub; a[o + VY] *= rub; a[o + DYAW] *= rub; a[o + DFLIP] = 0;
      a[o + FLIP] += (Math.round(a[o + FLIP] / Math.PI) * Math.PI - a[o + FLIP]) * (1 - Math.exp(-18 * dt)); // falls flat
      if (a[o + STAYS] && ground < 0.1 && a[o + VX] ** 2 + a[o + VY] ** 2 < 0.05) { this.settle(o); this.bits.end(i); }
    }
    for (let i = this.puffs.n - 1; i >= 0; i--) {
      const o = i * PUFF;
      if ((p[o + AGE] += dt) >= p[o + LIFE]) { this.puffs.end(i); continue; }
      const k = 1 / (1 + p[o + DRAG] * dt);
      p[o + X] += (p[o + VX] *= k) * dt; p[o + Y] += (p[o + VY] *= k) * dt; p[o + H] += (p[o + VH] *= k) * dt;
    }
  }

  /** This scrap stays where it is. The oldest one makes room when the floor is full. */
  settle(o) {
    const a = this.bits.a, n = this.bitS.n;
    if (a[o + KIND] >= HAT) { this.keep(-9, a[o + X], a[o + Y], a[o + WIDE], a[o + YAW], 1, HATS + a[o + KIND] - HAT, a[o + COLOR]); return; }
    this.bitS.n = this.litterAt * 12;
    this.piece(a[o + X], a[o + Y], 0.04 + 0.0006 * this.litterAt, a[o + KIND], a[o + YAW], Math.round(a[o + FLIP] / Math.PI) * Math.PI, 0, a[o + GLOW], a[o + WIDE], a[o + LONG], a[o + COLOR], LIES);
    this.bitS.n = n;
    this.litterAt = (this.litterAt + 1) % LITTER; this.litterN = Math.min(LITTER, this.litterN + 1);
  }

  piece(x, y, h, kind, a0, a1, a2, glow, w, l, color, see) {
    const { a } = this.bitS, n = this.bitS.n;
    if (n + 12 > a.length) return;
    a[n] = x; a[n + 1] = h; a[n + 2] = y; a[n + 3] = kind; a[n + 4] = a0; a[n + 5] = a1; a[n + 6] = a2; a[n + 7] = glow;
    a[n + 8] = w; a[n + 9] = l; a[n + 10] = color; a[n + 11] = see;
    this.bitS.n = n + 12;
  }

  /** Written straight into the buffer: passing a dozen numbers on for every piece would make garbage of them. */
  layBits() {
    const { a, n } = this.bits, { bitS } = this, b = bitS.a;
    let q = bitS.n;
    for (let i = 0; i < n; i++) {
      const o = i * BIT, age = a[o + AGE], life = a[o + LIFE], kind = a[o + KIND];
      const size = Math.min(1, (life - age) / Math.min(0.14, life * 0.4), 0.4 + age / 0.05); // pops up, shrinks away
      if (kind >= HAT) { this.layHat(o, size); continue; }
      const beam = kind >= BEAM, t = beam ? a[o + WIDE] : 0; // a streak trails WIDE seconds behind itself
      const dx = a[o + VX] * t, dh = a[o + VH] * t, dy = a[o + VY] * t;
      b[q] = a[o + X] - dx; b[q + 1] = a[o + H] - dh; b[q + 2] = a[o + Y] - dy; b[q + 3] = kind;
      b[q + 4] = beam ? dx : a[o + YAW]; b[q + 5] = beam ? dh : a[o + FLIP]; b[q + 6] = dy; b[q + 7] = a[o + GLOW];
      b[q + 8] = a[o + WIDE] * size; b[q + 9] = a[o + LONG] * size; b[q + 10] = a[o + COLOR]; b[q + 11] = a[o + SEE];
      q += 12;
    }
    bitS.n = q;
  }

  /** A hat in the air: a picture that tumbles. */
  layHat(o, size) {
    const { a } = this.bits, w = a[o + WIDE] * size;
    this.mark(a[o + X], a[o + Y], w, w * (0.45 + 0.55 * Math.abs(Math.cos(a[o + FLIP]))), a[o + YAW], 1, HATS + a[o + KIND] - HAT, a[o + COLOR], Math.max(0.05, a[o + H]));
  }

  layPuffs(f) {
    const { a, n } = this.puffs, [fine, plain] = this.balls, big = 16 / (f.px * f.scale); // 16 device pixels from the middle to the rim
    fine.s.n = plain.s.n = 0;
    for (let i = 0; i < n; i++) {
      const o = i * PUFF, { s } = a[o + SIZE] > big ? fine : plain, p = s.a, q = s.n;
      const u = a[o + AGE] / a[o + LIFE], grow = 1 - (1 - Math.min(1, u / 0.3)) ** 2, go = clamp01((u - 0.45) / 0.55);
      p[q] = a[o + X]; p[q + 1] = a[o + H]; p[q + 2] = a[o + Y]; p[q + 3] = a[o + SIZE] * (0.45 + 0.55 * grow) * (1 - go * go);
      p[q + 4] = a[o + COLOR]; p[q + 5] = Math.max(0, a[o + HOT] - a[o + COOL] * a[o + AGE]); p[q + 6] = a[o + SEED]; p[q + 7] = a[o + SEE];
      s.n = q + 8;
    }
  }

  // --- what couriers are going through ---------------------------------------------------------------------------------------------

  /** Things drawn straight from a courier's state: speed lines, and tape round their feet. */
  layStates(v) {
    for (const c of v.chars) {
      if (c.decoy || !c.here || c.vis < 0.3) continue;
      const s = c.slot, dash = v.now - this.dashT[s], stuck = v.now - this.stuckT[s];
      if (dash < 0.34) this.speedLines(c, dash, this.dashX[s], this.dashY[s]);
      if (stuck < C.TRAP_STUN && c.stun) this.strands(c, stuck, this.stuckX[s], this.stuckY[s], this.stuckIn[s]);
    }
  }

  speedLines(c, t, x0, y0) {
    let dx = c.x - x0, dy = c.y - y0;
    const d = length(dx, dy);
    if (d < 0.4 || d > 5) return; // blocked at once, or gone through a pad
    dx /= d; dy /= d;
    const tail = d * clamp01((t - 0.08) / 0.24), thin = 1 - clamp01((t - 0.18) / 0.16);
    for (let i = -1; i <= 1; i++) {
      const from = Math.min(d - 0.35, tail + Math.abs(i) * 0.35), len = d - 0.32 - from;
      if (len > 0.1 && !i) this.piece(x0 + dx * from, y0 + dy * from, 0.35, STREAK + BEAM, dx * len, 0, dy * len, 2, 0, 0.2 * thin, PAINT[c.color], IN_SIGHT);
      if (len > 0.1) this.piece(x0 + dx * from - dy * i * 0.26, y0 + dy * from + dx * i * 0.26, i ? 0.42 : 0.7, STREAK + BEAM, dx * len, 0, dy * len, 0.35, 0, 0.075 * thin, PAPER, IN_SIGHT);
    }
  }

  /** The tape has come off the floor and will not let go of their feet, however they pull. */
  strands(c, t, x0, y0, color) {
    const tug = Math.min(1, t / 0.12), sway = Math.sin(t * 19) * 0.08 * tug;
    this.piece(x0, y0, 0.05, SPLAT, 0.3, 0, 0, 0.7, 0.72 * tug, 0.66 * tug, color, IN_SIGHT);
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * TAU + 0.3, fx = x0 + Math.cos(ang) * 0.55, fy = y0 + Math.sin(ang) * 0.5;
      const bx = c.x + Math.cos(ang) * 0.14 + sway, by = c.y + Math.sin(ang) * 0.14, h = 0.42 + 0.08 * Math.sin(t * 13 + i * 2);
      this.piece(bx, by, h, STRAND + BEAM, fx - bx, 0.06 - h, fy - by, 0.7, 0, 0.1 * tug, color, IN_SIGHT);
    }
  }

  /** Steady streams: sparks from fuses, dust behind a carrier at full tilt, stamps raining on the winner. */
  keepUp(v, dt, low) {
    if (dt < 0.001) return;
    for (const c of v.chars) {
      if (!c.holder || c.vis < 0.4 || (!c.decoy && !c.here)) continue;
      const heat = this.heatOf(v, c), rate = (8 + 20 * heat + 16 * Math.min(1, c.speed)) * (low ? 0.6 : 1);
      if (Math.random() < rate * dt) {
        const o = this.spark(c.x + 0.3 * (1 - heat), c.y - 0.2, HOLD_H + 0.43, 0.045, rnd(0.25, 0.45)), { a } = this.bits;
        a[o + VX] = c.vx * 0.15; a[o + VY] = c.vy * 0.15;
        this.shove(a, o, rnd(0, TAU), rnd(0.8, 2.4), rnd(0.8, 2.6));
      }
      if (c.speed > 0.8 && Math.random() < 9 * dt && !c.turbo) {
        const o = this.puff(c.x - c.vx * 0.05, c.y - c.vy * 0.05, 0.08, rnd(0.1, 0.16), 0.32, CREAM);
        this.puffs.a[o + VH] = 0.4;
      }
    }
    for (const c of v.chars) {
      if (c.decoy || !c.here || c.vis < 0.4) continue;
      const t = v.now - this.dashT[c.slot];
      if (t < 0.32 && c.speed > 0.3) this.wake(c, c.trail, dt * (low ? 32 : 64), t);
      if (c.turbo > 0 && c.speed > 0.3 && Math.random() < 30 * dt) {
        const o = this.spark(c.x + rnd(-0.25, 0.25), c.y + rnd(-0.2, 0.2), rnd(0.15, 1), 0.05, rnd(0.2, 0.35)), { a } = this.bits;
        a[o + VX] = -c.vx * 0.6; a[o + VY] = -c.vy * 0.6; a[o + FALL] = 0; a[o + COLOR] = 0xffd23f;
      }
    }
    if (this.partyT > 0) {
      const c = this.courier(v, this.winner);
      this.partyT -= dt;
      if (c && Math.random() < 34 * dt) this.confetti(c.x + rnd(-1.5, 1.5), c.y + rnd(-1.2, 1.2), rnd(2.4, 3.2), 0, 0, 0);
    }
  }

  /** What a dash leaves behind, as picked in the menu (C.TRAILS). many: how many pieces this frame, on average. */
  wake(c, trail, many, t) {
    const { a } = this.bits, sx = c.vx || 1, sy = c.vy || 0, d = length(sx, sy) || 1, x = c.x - sx / d * 0.35, y = c.y - sy / d * 0.35;
    for (let i = Math.floor(many + Math.random()); i > 0 && trail; i--) {
      const px = x + rnd(-0.22, 0.22), py = y + rnd(-0.18, 0.18);
      if (trail === 1) {
        const o = this.bit(STAR + FACE, px, py, rnd(0.2, 1), 0.13, 0.13, Math.random() < 0.3 ? 0xffffff : YELLOW, rnd(0.35, 0.7));
        a[o + GLOW] = 1; a[o + FALL] = 1.5; a[o + DRAG] = 3; this.shove(a, o, rnd(0, TAU), 0.7, 0.8);
      } else if (trail === 2) {
        const o = this.puff(px, py, rnd(0.2, 0.7), rnd(0.07, 0.16), rnd(0.5, 0.9), pick(BUBBLES)), p = this.puffs.a;
        p[o + VH] = 1.4; p[o + DRAG] = 1.2; this.shove(p, o, rnd(0, TAU), 0.5, 0); i -= 0.5;
      } else if (trail === 3) {
        const o = this.puff(px, py, rnd(0.15, 0.5), rnd(0.14, 0.24), rnd(0.25, 0.42), SMOKE), p = this.puffs.a;
        p[o + HOT] = 0.9; p[o + COOL] = 1.6; p[o + VH] = 2; p[o + DRAG] = 2; i -= 0.5;
      } else if (trail === 4) {
        const o = this.bit(SPLAT, px, py, rnd(0.3, 1.1), 0.09, 0.14, pick(PETALS), rnd(0.7, 1.2));
        a[o + GLOW] = 0.5; a[o + FALL] = 2; a[o + DRAG] = 3; this.shove(a, o, rnd(0, TAU), 0.9, 0.8);
      } else for (let k = 0; k < 6; k += 2) {
        const n = (k + Math.floor(t * 60) % 2) % 6, off = (n - 2.5) * 0.12;
        const o = this.bit(PEANUT + FACE, x - sy / d * off, y + sx / d * off, 0.35, 0.1, 0.1, RAINBOW[n], 0.45);
        a[o + GLOW] = 0.9; a[o + FALL] = 0; i -= 0.4;
      }
    }
  }

  confetti(x, y, h, ang, out, up) {
    const o = this.bit(STAMP, x, y, h, 0.15, 0.19, pick(POST), rnd(1.8, 2.6)), { a } = this.bits;
    a[o + FALL] = 7; a[o + DRAG] = 3.2; a[o + CURL] = rnd(-5, 5); a[o + STAYS] = Math.random() < 0.3 ? 1 : 0; a[o + GLOW] = 0.15; a[o + SEE] = LIES;
    this.shove(a, o, ang, out, up); this.shove(a, o, rnd(0, TAU), 0.8, 0);
  }

  // --- things that happen ------------------------------------------------------------------------------------------------------------

  courier(v, slot) { for (const c of v.chars) if (c.slot === slot && !c.decoy) return c; return null; }
  paintOf(v, slot) { const c = this.courier(v, slot); return c ? PAINT[c.color] : TAPE; }

  /** Could I have seen something happen there? */
  seen(v, x, y) { return !v.fog || !this.me || sees(v.level, v.dyn, this.me.x, this.me.y, x, y); }
  /** The same for a doorway or a stack that is solid now: look at the floor just in front of it, on my side. */
  seenDoor(v, g) {
    const m = this.me;
    if (!m) return true;
    return g.across ? this.seen(v, g.x, g.y + (m.y < g.y ? -0.6 : 0.6)) : this.seen(v, g.x + (m.x < g.x ? -0.6 : 0.6), g.y);
  }
  seenBox(v, x, y) {
    const m = this.me;
    if (!m) return true;
    const d = length(m.x - x, m.y - y) || 1, k = Math.min(0.75, d) / d;
    return this.seen(v, x + (m.x - x) * k, y + (m.y - y) * k);
  }

  happen(e, v, f) {
    const c = e.slot >= 0 ? this.courier(v, e.slot) : null, vis = c && c.vis > 0.3, L = v.level;
    switch (e.type) {
      case EV.BOOM: this.blast(v, e.x, e.y, f); break;
      case EV.OUT: case EV.HURT: if (c) this.gone(v, c); break;
      case EV.PASS: this.handOver(v, e); break;
      case EV.LAND: if (vis) { this.hoop(c.x, c.y, 0.3, 1.1, 0.07, 0.35, PAPER); this.dust(c.x, c.y, 6, 0.3, 2.6, 0.2, 0.35, CREAM); } break;
      case EV.DUD: if (vis) this.fizzle(c); break;
      case EV.DASH: if (vis) { this.dashT[e.slot] = v.now; this.dashX[e.slot] = e.x; this.dashY[e.slot] = e.y; this.kickOff(e.x, e.y, e.ang); } break;
      case EV.SMASH: if (e.slot < 0 || this.seen(v, e.x, e.y)) this.smash(e.x, e.y, c); break;
      case EV.BASH: if (this.seen(v, L.doors[e.door].x, L.doors[e.door].y)) this.burstDoor(L.doors[e.door], c); break;
      case EV.LOCK: if (this.seenDoor(v, L.doors[e.door])) this.slam(L.doors[e.door]); break;
      case EV.TP:
        if (this.seen(v, e.x, e.y)) this.warp(e.x, e.y, true);
        if (this.seen(v, e.x2, e.y2)) this.warp(e.x2, e.y2, false);
        break;
      case EV.ARM: { const g = L.traps[e.trap]; if (this.seen(v, g.x, g.y)) this.hoop(g.x, g.y, 0.3, 1.2, 0.06, 0.3, TAPE); break; }
      case EV.SNARE:
        if (!vis) break;
        this.stuckT[e.slot] = v.now; this.stuckX[e.slot] = c.x; this.stuckY[e.slot] = c.y;
        this.stuckIn[e.slot] = this.paintOf(v, e.owner); // whose tape it was
        this.dust(c.x, c.y, 5, 0.3, 1.8, 0.15, 0.3, TAPE);
        break;
      case EV.DECOY: if (this.seen(v, e.x, e.y)) this.dust(e.x, e.y, 6, 0.25, 2.4, 0.2, 0.35, CREAM); break;
      case EV.POP: if (this.seen(v, e.x, e.y)) this.unpack(e.x, e.y, this.paintOf(v, e.slot)); this.stars(e.by >= 0 ? this.courier(v, e.by) : null); break;
      case EV.RESTOCK: { const g = L.crates[e.crate]; if (this.seenBox(v, g.x, g.y)) this.dust(g.x, g.y, 6, 0.55, 1.2, 0.16, 0.32, CREAM); break; }
      case EV.BACK: if (vis) { this.hoop(e.x, e.y, 1.3, 0.4, 0.08, 0.4, PAPER); this.dust(e.x, e.y, 7, 0.3, 2.6, 0.22, 0.4, CREAM); } break;
      case EV.POWER: {
        const color = COINS[e.kind], icy = e.kind === C.POWER.FREEZE;
        if (!this.seen(v, e.x, e.y)) break;
        this.hoop(e.x, e.y, 0.3, icy ? C.FREEZE_R : 1.5, icy ? 0.16 : 0.1, icy ? 0.55 : 0.4, color); this.hoop(e.x, e.y, 0.2, icy ? C.FREEZE_R * 0.7 : 1, 0.07, 0.5, PAPER);
        for (let i = 0; i < 12; i++) {
          const o = this.bit((icy ? CARD : STAR) + FACE, e.x, e.y, 0.7, 0.13, 0.13, i % 3 ? color : 0xffffff, rnd(0.45, 0.7)), { a } = this.bits;
          a[o + GLOW] = 0.9; a[o + DRAG] = 2.5; this.shove(a, o, (i / 12) * TAU, rnd(2, icy ? 8 : 4), rnd(1.5, 5));
        }
        for (const s of e.hit) { const q = this.courier(v, s); if (q && q.vis > 0.3) this.dust(q.x, q.y, 6, 0.3, 2, 0.16, 0.4, 0xd8f7ff); }
        break;
      }
      case EV.BLOCK: if (vis) { // the bubble bursts
        this.star(c.x, c.y, 1, 0.8, 0.14); this.hoop(c.x, c.y, 0.8, 1.7, 0.1, 0.35, COINS[1]);
        for (let i = 0; i < 12; i++) { const o = this.bit(STREAK + BEAM, c.x, c.y, 0.8, 0.05, 0.08, i % 2 ? 0xffffff : COINS[1], 0.4), { a } = this.bits; a[o + GLOW] = 0.9; a[o + FALL] = 6; this.shove(a, o, (i / 12) * TAU, 5, rnd(0, 3)); }
      } break;
      case EV.WIN:
        if (!c) break;
        this.winner = e.slot; this.partyT = 2.6;
        for (let i = 0; i < 16; i++) this.confetti(c.x, c.y, 1, (i / 16) * TAU, rnd(2, 5), rnd(5, 8));
        break;
    }
  }

  blast(v, x, y, f) {
    const b = this.blasts[this.blastAt = (this.blastAt + 1) % this.blasts.length], { a } = this.puffs, turn = rnd(0, TAU), hot = f.calm ? 0.6 : 1;
    b.t = v.now; b.x = x; b.y = y;
    this.keep(v.now, x, y, 1.35, turn, 0.85, SCORCH, 0);
    this.hoop(x, y, 0.4, BLAST_R + 0.1, 0.13, 0.42, PAPER);
    if (!f.calm) { this.star(x, y, 1, 1.5, 0.09, ALWAYS); this.hoop(x, y, 0.2, BLAST_R + 1.1, 0.07, 0.6, 0xffb347); }
    for (let i = 0; i < 9; i++) { // the fireball: one big lump and eight round it, thrown outwards
      const ang = turn + (i / 8) * TAU, big = i === 8, off = big ? 0 : 0.3;
      const o = this.puff(x + Math.cos(ang) * off, y + Math.sin(ang) * off, big ? 0.75 : 0.5, big ? 0.95 : rnd(0.52, 0.68), big ? 0.3 : rnd(0.25, 0.31), SMOKE);
      if (!big) this.shove(a, o, ang, rnd(4, 6), rnd(0.5, 3));
      a[o + HOT] = hot; a[o + COOL] = (big ? 2.4 : 2.6) * hot; a[o + SEE] = ALWAYS;
    }
    for (let i = 0; i < 6; i++) { // what is left goes up as one cloud
      const ang = turn + (i / 5) * TAU, top = i === 5, off = top ? 0 : 0.3;
      const o = this.puff(x + Math.cos(ang) * off, y + Math.sin(ang) * off, 0.7, top ? 0.5 : rnd(0.32, 0.42), rnd(0.52, 0.66), SMOKE);
      this.shove(a, o, ang, top ? 0 : 1.1, rnd(3.6, 4.6)); a[o + HOT] = 0.55; a[o + COOL] = 2.4; a[o + SEE] = ALWAYS;
    }
    this.scraps(x, y, f.low ? 8 : 14, 3, 6, 5, 9, 0.5, ALWAYS);
    for (let i = f.low ? 12 : 26; i > 0; i--) {
      const o = this.spark(x, y, 1, 0.07, rnd(0.3, 0.8));
      this.bits.a[o + SEE] = ALWAYS;
      this.shove(this.bits.a, o, rnd(0, TAU), rnd(5, 11), rnd(2, 7));
    }
  }

  /** Somebody was blown up: off goes their hat, and their stamp is cancelled and left behind. */
  gone(v, c) {
    const b = this.blasts[this.blastAt], near = v.now - b.t < 0.5 && length(c.x - b.x, c.y - b.y) > 0.3, name = C.HATS[c.hat], { a } = this.bits;
    this.keep(v.now + 0.3, c.x, c.y + 0.05, 0.62, rnd(-0.35, 0.35), 1, STAMPED, PAINT[c.color]);
    const o = this.bit(HAT + c.hat, c.x, c.y, 1.1, 0.46, 0.46, HAT_PAINT[name] ?? cloth(PAINT[c.color]), 9);
    a[o + FALL] = 13; a[o + DRAG] = 0.5; a[o + STAYS] = 1; a[o + DYAW] = pick(SPINS); a[o + DFLIP] = 9; a[o + YAW] = 0; a[o + FLIP] = 0;
    this.shove(a, o, near ? Math.atan2(c.y - b.y, c.x - b.x) : rnd(0, TAU), rnd(1.6, 2.8), rnd(7, 8.5));
  }

  handOver(v, e) {
    const p = this.courier(v, e.from), q = this.courier(v, e.to);
    if (!q || Math.max(q.vis, p ? p.vis : 0) < 0.3) return;
    const near = p && length(p.x - e.x, p.y - e.y) < 2.5; // one of the two may have left through a pad at once
    const x = near ? (p.x + e.x) / 2 : e.x, y = near ? (p.y + e.y) / 2 : e.y, { a } = this.bits;
    this.star(x, y, 1.1, 0.5, 0.16);
    this.hoop(e.x, e.y, 0.35, 0.95, 0.07, 0.3, PAPER);
    for (let i = 0; i < 5; i++) { // the paperwork
      const o = this.bit(CARD, x, y, 1.1, 0.12, 0.17, PAPER, rnd(0.6, 0.9));
      a[o + GLOW] = 0.5; a[o + FALL] = 8; a[o + DRAG] = 2.5; a[o + CURL] = rnd(-4, 4);
      this.shove(a, o, rnd(0, TAU), rnd(1.5, 3), rnd(2, 4));
    }
  }

  fizzle(c) {
    const { a } = this.puffs;
    for (let i = 0; i < 5; i++) {
      const o = this.puff(c.x + rnd(-0.14, 0.14), c.y, HOLD_H + 0.15 + i * 0.14, 0.3 - i * 0.035, 0.55 + i * 0.08, 0xb9ad98);
      a[o + VH] = 1.6 + i * 0.6; a[o + DRAG] = 1.5;
    }
  }

  kickOff(x, y, ang) {
    for (let i = 0; i < 5; i++) {
      const o = this.puff(x, y, 0.12, rnd(0.13, 0.24), rnd(0.28, 0.42), CREAM);
      this.shove(this.puffs.a, o, ang + Math.PI + rnd(-0.8, 0.8), rnd(1.5, 4.5), rnd(0.2, 1));
    }
  }

  /** Pieces of torn cardboard and a few strips of the tape that held it. `stay`: how many of them remain on the floor. */
  scraps(x, y, n, out0, out1, up0, up1, stay, see) {
    const { a } = this.bits;
    for (let i = 0; i < n; i++) {
      const tape = i % 5 === 4, w = tape ? 0.26 : rnd(0.12, 0.24), l = tape ? 0.055 : rnd(0.09, 0.17);
      const o = this.bit(CARD, x + rnd(-0.3, 0.3), y + rnd(-0.3, 0.3), rnd(0.2, 0.8), w, l, tape ? TAPE : pick(KRAFT), rnd(0.9, 1.4));
      a[o + SEE] = see; a[o + STAYS] = Math.random() < stay ? 1 : 0;
      this.shove(a, o, (i / n) * TAU + rnd(-0.3, 0.3), rnd(out0, out1), rnd(up0, up1));
    }
  }

  smash(x, y, c) {
    const from = this.bits.n;
    this.scraps(x, y, 12, 1.2, 3.4, 3, 6, 0.4, IN_SIGHT);
    if (c) for (let i = from; i < this.bits.n; i++) { this.bits.a[i * BIT + VX] += c.vx * 0.28; this.bits.a[i * BIT + VY] += c.vy * 0.28; } // it goes the way they went
    this.dust(x, y, 5, 0.25, 2.4, 0.26, 0.36, 0xe3c793);
  }

  slam(g) {
    const n = g.across ? g.x1 - g.x0 : g.y1 - g.y0;
    for (let i = 0; i < n * 2; i++) for (const s of [-1, 1]) {
      const at = (i + 0.5) / 2, x = g.across ? g.x0 + at : g.x + s * 0.4, y = g.across ? g.y + s * 0.4 : g.y0 + at;
      const o = this.puff(x, y, 0.12, rnd(0.2, 0.3), rnd(0.3, 0.42), CREAM);
      this.shove(this.puffs.a, o, g.across ? s * Math.PI / 2 : s < 0 ? Math.PI : 0, rnd(1.6, 3), rnd(0.1, 0.5));
    }
  }

  burstDoor(g, c) {
    const { a } = this.bits, ang = c ? Math.atan2(c.vy, c.vx) : 0;
    for (let i = 0; i < 12; i++) {
      const o = this.bit(CARD, rnd(g.x0, g.x1), rnd(g.y0, g.y1), rnd(0.2, 0.9), rnd(0.24, 0.4), 0.09, i % 4 ? BLUE : 0x7fa3cf, rnd(0.8, 1.2));
      a[o + STAYS] = Math.random() < 0.35 ? 1 : 0;
      this.shove(a, o, ang + rnd(-0.9, 0.9), rnd(3, 7), rnd(2.5, 6));
    }
    this.star(g.x, g.y, 0.8, 0.8, 0.12);
    this.slam(g);
  }

  /** A pad swallows somebody (strips of paper spiral up out of it) or spits them out (a ring and a pop). */
  warp(x, y, into) {
    const { a } = this.bits;
    this.hoop(x, y, into ? 1.0 : 0.2, into ? 0.15 : 1.05, 0.09, 0.34, PAPER);
    this.hoop(x, y, into ? 0.7 : 0.1, into ? 0.1 : 0.75, 0.07, 0.42, SKY);
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * TAU, r = 0.6, spin = 13;
      const o = this.bit(STREAK + BEAM, x + Math.cos(ang) * r, y + Math.sin(ang) * r, 0.1 + (i % 3) * 0.12, 0.05, 0.085, i % 2 ? PAPER : SKY, rnd(0.34, 0.5));
      a[o + FALL] = -3; a[o + CURL] = spin; a[o + DRAG] = 2.2; a[o + GLOW] = 0.6;
      this.shove(a, o, ang + Math.PI / 2, r * spin, rnd(1.2, 3));
    }
    if (!into) this.dust(x, y, 7, 0.3, 2.8, 0.2, 0.34, PAPER);
  }

  /** Whoever hit something harder than they thought. */
  stars(c) {
    if (!c || c.vis < 0.3) return;
    for (let i = 0; i < 6; i++) {
      const o = this.bit(STAR + FACE, c.x, c.y, HEAD_H, 0.17, 0.17, YELLOW, rnd(0.4, 0.6)), { a } = this.bits;
      a[o + GLOW] = 0.8; a[o + DRAG] = 2.5;
      this.shove(a, o, ((i + 0.5) / 6) * TAU, rnd(2.4, 3.4), rnd(2, 4));
    }
  }

  /** The cardboard courier was only packing peanuts. */
  unpack(x, y, color) {
    const { a } = this.bits;
    for (let i = 0; i < 18; i++) {
      const o = this.bit(PEANUT, x, y, rnd(0.2, 1), 0.17, 0.17, pick(PEANUTS), rnd(1, 1.5));
      a[o + DRAG] = 2; a[o + FALL] = 11; a[o + STAYS] = i % 3 ? 0 : 1; a[o + GLOW] = 0.35;
      this.shove(a, o, (i / 18) * TAU, rnd(1.5, 4.2), rnd(3, 6));
    }
    for (let i = 0; i < 4; i++) this.shove(a, this.bit(CARD, x, y, 0.6, 0.2, 0.26, i % 2 ? color : KRAFT[0], rnd(0.8, 1.1)), rnd(0, TAU), rnd(1, 2.4), rnd(3, 5));
    this.dust(x, y, 6, 0.2, 2.6, 0.24, 0.36, PAPER);
  }
}
