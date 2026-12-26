// Couriers, decoys and bombs: the shapes come from models.js, the life comes from here.
//
// Every courier is one row of numbers (where its body, head, hands and feet are, how it feels), worked out here once
// per frame from the view; the graphics chip bends one shared toy into all of them. All couriers with their hats are
// one draw call, all bombs a second, and fuse sparks, dizzy stars and drops of sweat a third.
//
// Nothing here may leave garbage behind while a match runs. Javascript wraps a fraction in a new object whenever it goes
// into a variable of the module, or in or out of a function too big to be inlined (Math.hypot too), so the busy parts
// keep their numbers in fields and in the rows.

import { program, fixed, vao, state, texture, Stream, COMMON, hex, GROW, HELD as HOLD_H, BOMB_R } from './gl.js';
import { courier, hatTable, bomb, gloss, PART, RIM, HULL, FIXED, TONES, HEAD_R, BODY_R, AXLE, BIT_CORNERS } from './models.js';
import { COLORS, HATS, EV, COUNT, RESULTS, HEAT_TOP, PASS_STUN } from '../../shared/const.js';

const { sin, cos, exp, abs, min, max, atan2, sqrt, floor, PI } = Math;
const TAU = PI * 2;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const wrap = (a) => a - Math.round(a / TAU) * TAU;
const mix = (a, b, k) => a + (b - a) * k;
const ease = (dt, rate) => 1 - exp(-rate * dt);
const len = (x, y) => sqrt(x * x + y * y);

const MOST = 24; // couriers and decoys at once
const BOMBS = 14, BITS = 80;
const ROW = 44, SMALL_ROW = 16; // numbers per courier, and per bomb or bit
const HOP = 0.3, TOSS = 0.2; // seconds a hop takes, and a bomb from one carrier to the next
const SOLID = {}; // drawn the plain way: no blending, with depth

/** The curl of the fuse, from the cap to the tip: four points of a Bezier curve in the bomb's own space. */
const ROPE = [[0, BOMB_R + 0.04, 0], [0, 0.60, 0.05], [0, 0.70, -0.20], [0.03, 0.47, -0.30]];
const SPARK = 0, STAR = 1, DROP = 2;

// --- shaders -----------------------------------------------------------------------------------------------------

const num = (v) => (Array.isArray(v) ? `vec3(${v.map(x => x.toFixed(4)).join(', ')})` : v.toFixed(4));
const TURNS = `
vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 turnBack(vec4 q, vec3 v) { return turn(vec4(-q.xyz, q.w), v); }
/** The outline of an ellipsoid with radii r, seen along eye: its edge at the angle with this cosine and sine. */
vec3 edge(vec2 cs, vec3 r, vec3 eye) {
  vec3 w = normalize(eye * r), a = normalize(cross(w, abs(w.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  return a * cs.x + cross(w, a) * cs.y;
}
`;

const TOY_VS = TURNS + `
in vec4 aPos, aNor;
in vec4 iBody, iBodyQ, iHead, iHeadQ, iHandL, iHandR, iFootL, iFootR, iLook, iMood, iMore;
uniform mat4 uVP; uniform vec3 uEye; uniform float uInk; uniform vec3 uTones[${COLORS.length * 3}], uPaint[${FIXED.length}];
uniform highp sampler2D uHats; uniform ivec2 uTable; // places per hat, width of the table
out vec3 vNor, vAt, vWorld; out vec4 vCol, vFace, vKind;
void main() {
  vec3 p = aPos.xyz, n = aNor.xyz; int code = int(aPos.w); float mark = aNor.w;
  if (code == ${PART.HAT}) { // look this corner up in the hat this courier wears
    int at = (int(iLook.y) * uTable.x + int(p.x)) * 2; ivec2 t = ivec2(at % uTable.y, at / uTable.y);
    vec4 a = texelFetch(uHats, t, 0), b = texelFetch(uHats, t + ivec2(1, 0), 0);
    p = a.xyz; n = b.xyz; mark = a.w;
    if (mark >= ${HULL}.0) { code += ${HULL}; mark -= ${HULL}.0; }
    if (b.w > 0.5) { vec4 q = vec4(${num(AXLE)} * sin(iMore.x), cos(iMore.x)); p = turn(q, p); n = turn(q, n); }
  }
  int part = code & 15, paint = int(mark);
  bool rim = (code & ${RIM}) != 0, hull = (code & ${HULL}) != 0;
  vec3 k = vec3(iMood.xy, 1.0 / (iMood.x * iMood.y)); // squash and stretch keep the volume
  vec3 c = iBody.xyz; vec4 q = iBodyQ;
  vAt = p;
  if (part == ${PART.HEAD} || part == ${PART.HAT}) { c = iHead.xyz; q = iHeadQ; vAt /= ${num(HEAD_R)}; }
  else if (part == ${PART.BODY}) vAt /= ${num(BODY_R)};
  else if (part == ${PART.HAND_L}) { c = iHandL.xyz; k = vec3(1.0); }
  else if (part == ${PART.HAND_R}) { c = iHandR.xyz; k = vec3(1.0); }
  else if (part >= ${PART.FOOT_L}) {
    vec4 foot = part == ${PART.FOOT_L} ? iFootL : iFootR; vec2 y = iMore.yz, t = vec2(cos(foot.w), sin(foot.w));
    c = foot.xyz; q = vec4(y.y * t.y, y.y * t.x, y.x * t.y, y.x * t.x); k = vec3(1.0);
  }
  if (rim) { vec3 r = n * k, u = edge(p.xy, r, turnBack(q, uEye - c)); p = u * r; n = u / r; } else { p *= k; n /= k; }
  n = turn(q, normalize(n));
  p = c + turn(q, p) * iBody.w;
  float card = iLook.w;
  if (rim || hull) p += n * uInk * (1.0 + card) * min(iBody.w, 1.0);
  if (card > 0.5) { vec3 to = normalize(uEye - iBody.xyz); p -= to * dot(p - iBody.xyz, to) * 0.9; } // pressed flat
  vNor = n; vWorld = p;
  vCol = vec4(paint < 3 ? uTones[int(iLook.x) * 3 + paint] : uPaint[paint - 3], rim || hull ? 0.0 : fract(mark) / 0.9);
  vFace = vec4(iHandL.w, iHandR.w, iHead.w, iMood.w);
  vKind = vec4(float(part), iMood.z, iLook.z, card);
  gl_Position = uVP * vec4(p, 1.0);
}`;

/** What both fragment shaders do: fade by leaving out pixels, paint with soft edges, shine like vinyl. */
const PAINTING = COMMON + `
uniform sampler2D uGloss; uniform vec3 uRight, uUp; uniform float uFlash;
const vec3 INK = vec3(0.106, 0.102, 0.09), PAPER = vec3(1.0, 0.985, 0.95);
/** Comes last in a shader: some phones get soft edges wrong next to pixels that were thrown away before. */
void fade(float vis) {
  if (vis > 0.99) return;
  ivec2 c = ivec2(gl_FragCoord.xy) & 3; int a = c.x ^ c.y; // the usual 4x4 pattern
  if (vis * 16.0 < float((a & 1) << 3 | (c.y & 1) << 2 | (a & 2) | (c.y & 2) >> 1) + 0.5) discard;
}
float within(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-5), 0.0, 1.0); } // how much of this pixel has d < 0
float oval(vec2 p, vec2 r) { float a = length(p / r), b = length(p / (r * r)); return b > 0.0 ? a * (a - 1.0) / b : -min(r.x, r.y); }
float box(vec2 p, vec2 r, float c) { vec2 q = abs(p) - r + c; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - c; }
/** Painted vinyl under one lamp: never murky in the shade, a crisp reflection, cool light round the edge. */
vec3 vinyl(vec3 col, vec3 n, float shine) {
  float key = smoothstep(-0.45, 0.8, dot(n, LIGHT));
  vec3 g = texture(uGloss, vec2(dot(n, uRight), -dot(n, uUp)) * 0.49 + 0.5).rgb;
  col *= mix(vec3(0.60, 0.61, 0.74), vec3(1.08, 1.05, 1.0), key) * (1.0 - 0.34 * g.b * (1.0 - key));
  col += (vec3(0.42, 0.52, 0.72) * 0.42 + col * 0.35) * g.g * shine;
  return mix(col, vec3(1.0, 0.99, 0.96), g.r * 0.92 * shine);
}
vec4 lit(vec3 col) { return vec4(col * (1.0 + uFlash) + uFlash * 0.25, 1.0); }
/** Printed on cardboard, and the pale edge it was cut out with. */
vec3 printed(vec3 col, float ink) { return mix(vec3(0.90, 0.73, 0.49), col, ink); }
const vec3 CUT = vec3(1.0, 0.95, 0.84);
`;

const EYE = (() => { // where the right eye sits on the head, and which way is outwards and upwards from there
  const az = 0.40, el = 0.05, e = [cos(el) * cos(az), sin(el), cos(el) * sin(az)], r = [-sin(az), 0, cos(az)];
  return { r, u: [r[1] * e[2] - r[2] * e[1], r[2] * e[0] - r[0] * e[2], r[0] * e[1] - r[1] * e[0]] };
})();

const TOY_FS = PAINTING + `
in vec3 vNor, vAt, vWorld; in vec4 vCol, vFace, vKind; // vFace: look x, look y, eyes open, mouth. vKind: part, mood (below 0: scared), fade, cardboard
out vec4 o;
/** Two big eyes, a mouth and pink cheeks, painted on. u: which way from the middle of the head, length 1. */
vec3 face(vec3 u, vec3 skin, inout float shine, inout float bright) {
  float front = step(0.1, u.x), side = u.z < 0.0 ? -1.0 : 1.0; // the left half mirrors the right
  vec3 m = vec3(u.xy, abs(u.z)), col = skin, pen = dot(skin, vec3(0.3, 0.6, 0.1)) < 0.2 ? PAPER : INK;
  vec2 q = vec2(dot(m, ${num(EYE.r)}), dot(m, ${num(EYE.u)}));
  float cheek = smoothstep(1.0, 0.3, length((q - vec2(0.20, -0.38)) / vec2(0.18, 0.12)));
  col = mix(col, vec3(1.0, 0.36, 0.45), 0.44 * cheek);
  if (vKind.y > 1.5) { // seeing stars: crosses for eyes
    vec2 a = abs(q);
    col = mix(col, pen, within(max(abs(a.x - a.y) * 0.7071 - 0.05, max(a.x, a.y) - 0.19)));
  } else if (vKind.y > 0.5) { // delighted: two arches
    vec2 a = q + vec2(0.0, 0.12);
    col = mix(col, pen, within(max(abs(oval(a, vec2(0.19, 0.27))) - 0.045, -a.y - 0.02)));
  } else {
    float wide = 1.0 - 0.45 * max(-vKind.y, 0.0); // pupils shrink with fear
    vec2 r = vec2(0.235, 0.30 * vFace.z), b = (q - vFace.xy * vec2(side, 1.0) * vec2(0.075, 0.09) + vec2(0.025, 0.0)) / wide;
    float white = within(oval(q, r)), glint = max(within(length(b - vec2(0.06 * side, 0.08)) - 0.062), within(length(b + vec2(0.055 * side, 0.10)) - 0.03));
    vec3 eye = mix(mix(PAPER, INK, within(oval(b, vec2(0.165, 0.215)))), PAPER, glint);
    col = mix(mix(col, INK, within(oval(q, r + 0.05))), eye, white);
    shine *= 1.0 - 0.7 * white * front; bright = 0.7 * white * front; // eyes catch the light even in the shade of the bomb
  }
  vec2 s = vec2(u.z, u.y * 0.94 + 0.335); // the mouth: a smile, an open grin (below 0) or a cry of fear (above 0)
  float open = abs(vFace.w);
  if (open < 0.05) col = mix(col, pen, within(max(abs(oval(s - vec2(0.0, 0.10), vec2(0.13))) - 0.022, s.y - 0.055)));
  else {
    bool grin = vFace.w < 0.0;
    vec2 r = grin ? vec2(0.13, 0.04 + 0.16 * open) : vec2(0.10 + 0.03 * open, 0.03 + 0.12 * open);
    vec2 w = s + vec2(0.0, grin ? -0.035 : 0.06 * open);
    float lip = oval(w, r);
    if (grin) lip = max(lip, w.y - 0.012) - 0.012;
    vec3 inside = mix(vec3(0.42, 0.10, 0.14), vec3(1.0, 0.52, 0.55), within(oval(w + vec2(0.0, r.y * 0.75), r * vec2(0.85, 0.7))));
    col = mix(mix(col, pen, within(lip - 0.036)), inside, within(lip));
  }
  return mix(skin, col, front);
}
void main() {
  vec3 col = vCol.rgb; float part = vKind.x, shine = vCol.a, bright = 0.0;
  if (shine > 0.0) {
    if (part < ${PART.HEAD}.5) col = face(normalize(vAt), col, shine, bright);
    else if (part < ${PART.BODY}.5) { // the strap of the bag, from the right shoulder to the left hip
      float d = abs(dot(vAt.yz, vec2(0.78, -0.62)) - 0.03);
      col = mix(mix(col, INK, within(d - 0.19)), vec3(0.435, 0.247, 0.11), within(d - 0.125));
      col *= 0.72 + 0.28 * smoothstep(0.85, 0.1, vAt.y); // the shade under the chin
    } else if (part < ${PART.BAG}.5) { // a letter pokes out of the bag
      vec3 b = vec3(vAt.x + 0.2, vAt.y + 0.05, vAt.z + 0.1); vec2 l = vec2(b.z * 0.913 - b.x * 0.408, b.y);
      float d = box(l - vec2(0.0, 0.012), vec2(0.075, 0.048), 0.012);
      col = mix(mix(col, INK, within(d - 0.012)), PAPER, within(d));
      col = mix(col, INK, within(max(d, abs(l.y - 0.014 - 0.6 * abs(l.x)) - 0.006))); // its flap
    }
  }
  if (vKind.w > 0.5) col = shine > 0.0 ? printed(col, 0.45) * (0.95 + 0.07 * step(0.5, fract(vWorld.x * 8.0))) : CUT; // my own decoy, on my screen
  else if (shine > 0.0) col = mix(vinyl(col, normalize(vNor), shine), col, bright);
  o = lit(col);
  fade(vKind.z);
}`;

const BOMB_VS = TURNS + `
in vec4 aPos, aNor;
in vec4 iAt, iTurn, iLook, iMore; // place and size | rotation | which bomb, heat, fuse left, fade | cardboard, kick
uniform mat4 uVP; uniform vec3 uEye, uRight, uUp; uniform float uInk; uniform vec3 uPaint[${FIXED.length}];
out vec3 vNor, vAt; out vec4 vCol, vKind; out vec2 vMore;
const vec3 BITS[9] = vec3[9]( // spark, star, drop: three layers each, the first one underneath
  vec3(1.0, 0.42, 0.08), vec3(1.0, 0.84, 0.22), vec3(1.0, 1.0, 0.92),
  vec3(0.106, 0.102, 0.09), vec3(1.0, 0.83, 0.15), vec3(1.0, 0.95, 0.65),
  vec3(0.106, 0.102, 0.09), vec3(0.50, 0.84, 1.0), vec3(1.0));
const vec3 CAPS[3] = vec3[3](vec3(1.0, 0.745, 0.15), vec3(1.0, 0.985, 0.95), vec3(0.27, 0.77, 0.94));
vec3 rope(float t) {
  float s = 1.0 - t;
  return s * s * s * ${num(ROPE[0])} + 3.0 * s * s * t * ${num(ROPE[1])} + 3.0 * s * t * t * ${num(ROPE[2])} + t * t * t * ${num(ROPE[3])};
}
/** Small print, a flat shape that faces the eye: iTurn is its angle, iLook.x what it is. */
vec3 bit(int i, float r, float layer) {
  float a = float(i) * ${num(TAU / BIT_CORNERS)}, kind = iLook.x; int j = i & 3;
  if (kind < 0.5) r *= j == 0 ? 1.0 : j == 2 ? 0.7 : 0.4; // spark
  else if (kind < 1.5) r *= j == 0 ? 1.0 : j == 2 ? 0.45 : 0.59; // star
  else r *= 0.55 + 0.6 * pow(max(cos(a), 0.0), 14.0); // drop
  vec2 e = vec2(cos(a), sin(a)), at = e * r * iAt.w * (layer < 0.5 ? 1.0 : layer < 1.5 ? 0.72 : 0.36);
  if (layer < 0.5 && kind > 0.5) at += e * step(0.01, r) * min(uInk, iAt.w * 0.35) * 0.8;
  return iAt.xyz + uRight * (at.x * iTurn.x - at.y * iTurn.y) + uUp * (at.x * iTurn.y + at.y * iTurn.x) + normalize(uEye - iAt.xyz) * (0.06 + 0.01 * layer);
}
void main() {
  int code = int(aPos.w), part = code & 15; vec3 p = aPos.xyz, n = aNor.xyz;
  vKind = vec4(float(part), iLook.x, iLook.y, iLook.w); vMore = iMore.xy;
  vAt = p / ${num(BOMB_R)}; vNor = uUp;
  if (part == ${PART.BIT}) {
    vCol = vec4(BITS[int(iLook.x) * 3 + int(p.z)], 0.0);
    gl_Position = uVP * vec4(bit(int(p.x), p.y, p.z), 1.0);
    return;
  }
  bool rim = (code & ${RIM}) != 0, hull = (code & ${HULL}) != 0;
  if (part == ${PART.FUSE}) {
    float t = min(p.x, iLook.z); vec3 along = normalize(rope(t + 0.02) - rope(t - 0.02)), b = normalize(cross(along, vec3(1.0, 0.0, 0.0)));
    n = b * p.y + cross(along, b) * p.z; p = rope(t) + n * 0.024;
  } else if (rim) { vec3 r = n; n = edge(p.xy, r, turnBack(iTurn, uEye - iAt.xyz)); p = n * r; }
  int paint = int(aNor.w) - 3;
  float grow = rim ? paint > 0 ? 0.75 : 1.9 : hull ? 1.0 : 0.0;
  n = turn(iTurn, normalize(n));
  p = iAt.xyz + turn(iTurn, p) * iAt.w + n * uInk * grow;
  if (rim) p -= normalize(uEye - iAt.xyz) * grow * 0.03;
  vNor = n;
  vCol = vec4(part == ${PART.CAP} && !hull ? CAPS[int(iLook.x)] : uPaint[paint], rim || hull ? 0.0 : 1.0);
  gl_Position = uVP * vec4(p, 1.0);
}`;

const BOMB_FS = PAINTING + `
in vec3 vNor, vAt; in vec4 vCol, vKind; in vec2 vMore; // vKind: part, which bomb, heat, fade. vMore: cardboard, kick
out vec4 o;
void main() {
  vec3 col = vCol.rgb;
  if (vCol.a > 0.0) {
    vec3 n = normalize(vNor); float shine = 1.0, seams = 0.0, paper = 0.0;
    if (vKind.x < ${PART.BALL}.5) {
      vec3 u = normalize(vAt); float hot = vKind.z;
      col = mix(vec3(0.13, 0.13, 0.155), vec3(0.58, 0.05, 0.03), smoothstep(0.55, 1.0, hot));
      vec2 q = vec2(-u.z, dot(u, vec3(-0.26, 0.966, 0.0)));
      float label = vKind.y < 0.5 ? box(q, vec2(0.46, 0.34), 0.08) : vKind.y < 1.5 ? length(q) - 0.42 : box(vec2(q.x + q.y, q.x - q.y) * 0.7071, vec2(0.36), 0.06);
      float mark = min(box(q - vec2(0.0, 0.07), vec2(0.055, 0.14), 0.04), length(q + vec2(0.0, 0.17)) - 0.062); // "!"
      paper = within(label) * step(0.0, u.x);
      col = mix(col, mix(PAPER, vec3(0.90, 0.14, 0.10), within(mark)), paper);
      shine = 1.0 - 0.6 * paper;
      // jagged cracks with fire inside
      float zig = 0.35 * (abs(fract(u.y * 1.7 + 0.3) - 0.5) - 0.25), crack = min(abs(u.z + zig), abs(dot(u, vec3(0.866, 0.0, 0.5)) - zig));
      seams = (1.0 - paper) * smoothstep(0.3, 0.75, hot) * within(crack - 0.03 - 0.02 * hot);
    }
    col = mix(mix(vinyl(col, n, shine), col, 0.5 * paper), mix(vec3(1.0, 0.30, 0.05), vec3(1.0, 0.88, 0.35), vMore.y), seams);
  }
  if (vMore.x > 0.5) col = vCol.a > 0.0 ? printed(col, 0.25) : CUT;
  o = lit(col);
  fade(vKind.w);
}`;

// --- small maths -------------------------------------------------------------------------------------------------

/** o[i..i+3] = a * b, for rotations of four numbers each: first b, then a. */
function mul(o, i, ax, ay, az, aw, bx, by, bz, bw) {
  o[i] = aw * bx + ax * bw + ay * bz - az * by;
  o[i + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[i + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[i + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** 0 -> 1 with a little too much enthusiasm. */
const pop = (t) => { const u = t - 1; return 1 + 2.7 * u * u * u + 1.7 * u * u; };
/** A hop, up and down again within t = 0..1. */
const arc = (t) => 4 * t * (1 - t);

/** The courier being posed: where it stands, which way it faces (cosine and sine), how it tilts, its size. */
const stance = { x: 0, z: 0, ca: 1, sa: 0, tx: 0, tz: 0, size: 1 };
/** At i, row o says how far forward, up and to the right of the feet a joint is. Turn that into its place in the arena. */
function stand(o, i) {
  const { ca, sa, size } = stance, fwd = o[i], up = o[i + 1], side = o[i + 2];
  o[i] = stance.x + (ca * fwd - sa * side + stance.tx * up) * size;
  o[i + 1] = up * size;
  o[i + 2] = stance.z + (sa * fwd + ca * side + stance.tz * up) * size;
}

// --- what is remembered from frame to frame ----------------------------------------------------------------------

// Springs in Pose.s, two numbers each (where it is, how fast it moves): tilt of the body (x and z), of the head, how tall it
// stands, how far its arms are up. Pose.to says where each wants to be; here is how stiff and how damped they are.
const TX = 0, TZ = 2, HX = 4, HZ = 6, TALL = 8, ARMS = 10;
const STIFF = [17, 17, 15, 15, 24, 20], DAMP = [0.5, 0.5, 0.3, 0.3, 0.32, 0.62];
const LONG_AGO = 9;

/** A place in the air: how much of a bomb there can be seen, and how far it has tumbled. */
class Spot {
  constructor() { this.x = this.h = this.z = this.vis = this.tumble = 0; }
  copy(o) { this.x = o.x; this.h = o.h; this.z = o.z; this.vis = o.vis; this.tumble = o.tumble; }
}

/** How one courier holds itself. */
class Pose {
  constructor() { this.key = ''; this.seen = 0; this.s = new Float64Array(12); this.to = new Float64Array(6); this.hands = new Spot(); this.reset(null, 0); }

  reset(c, now) {
    const s = this.s; s.fill(0); s[TALL] = 1; s[ARMS] = c && c.holder ? 1 : 0;
    this.key = c ? c.key : ''; this.made = c ? c.born : 0;
    this.x = c ? c.x : 0; this.y = c ? c.y : 0; this.walked = c ? c.walk : 0; this.ang = c ? c.ang : 0; this.vis = 0;
    this.vx = this.vy = this.gait = this.turn = this.spin = 0; this.stuck = this.won = false;
    this.run = this.dash = this.dizzy = this.fear = this.panic = this.bow = 0; // how much it does of each, 0 to 1
    // Seconds since it popped in, hopped, moved its arms, delivered a bomb.
    this.born = c && !c.decoy && now - c.born < 0.5 ? -0.1 - 0.05 * c.slot : LONG_AGO; this.hop = this.flick = this.glad = LONG_AGO;
    // Seconds left: of signing for a bomb, until the next blink, until the next look about, until a bomb lands on it.
    this.sign = 0; this.blink = 1 + Math.random() * 3; this.glance = Math.random(); this.due = LONG_AGO;
    this.wantX = this.wantY = this.lookX = this.lookY = this.head = 0;
    // The bomb it carries, or for a decoy the one it copies, and where that sits: out of sight until the first time it is posed.
    this.look = -1; this.step = this.heat = 0; this.last = -LONG_AGO; this.fizz = false;
    this.hands.x = this.x; this.hands.h = HOLD_H; this.hands.z = this.y; this.hands.vis = 0;
  }
}

/** Where a bomb is, and where it was when it last changed hands. */
class Fuse {
  constructor() { this.id = -1; this.seen = 0; this.look = 0; this.show = -1; this.fly = LONG_AGO; this.at = new Spot(); this.from = new Spot(); }
}

export class Movers {
  constructor(gl) {
    this.gl = gl;
    const hats = hatTable(HATS.map((_, i) => i)), ball = bomb();
    this.toy = program(gl, 'couriers', TOY_VS, TOY_FS, ['aPos', 'aNor', 'iBody', 'iBodyQ', 'iHead', 'iHeadQ', 'iHandL', 'iHandR', 'iFootL', 'iFootR', 'iLook', 'iMood', 'iMore']);
    this.boom = program(gl, 'bombs', BOMB_VS, BOMB_FS, ['aPos', 'aNor', 'iAt', 'iTurn', 'iLook', 'iMore']);
    this.rows = new Stream(gl, ROW * MOST); this.bombs = new Stream(gl, SMALL_ROW * BOMBS); this.bits = new Stream(gl, SMALL_ROW * BITS);
    this.toys = this.mesh(courier()); this.hats = this.table(hats);
    const data = fixed(gl, ball.data), index = fixed(gl, ball.index, gl.ELEMENT_ARRAY_BUFFER);
    const small = (s) => vao(gl, [[data, 8, 0, [[0, 4, 0], [1, 4, 4]]], [s.b, SMALL_ROW, 1, [[2, 4, 0], [3, 4, 4], [4, 4, 8], [5, 4, 12]]]], index);
    this.ball = { solid: ball.solid, bits: ball.bits, vBombs: small(this.bombs), vBits: small(this.bits) };
    this.gloss = texture(gl, { src: gloss(), mips: true });
    const paint = FIXED.flatMap(hex);
    gl.useProgram(this.toy.p); gl.uniform1i(this.toy.u.uGloss, 0); gl.uniform1i(this.toy.u.uHats, 1); gl.uniform3fv(this.toy.u.uPaint, paint);
    gl.uniform3fv(this.toy.u.uTones, COLORS.flatMap((c, i) => [c.hex, ...TONES[i]]).flatMap(hex));
    gl.useProgram(this.boom.p); gl.uniform1i(this.boom.u.uGloss, 0); gl.uniform3fv(this.boom.u.uPaint, paint);

    this.poses = Array.from({ length: MOST }, () => new Pose());
    this.cast = []; // the pose of each of view.chars, same order
    this.bySlot = new Array(10).fill(null);
    this.fuses = Array.from({ length: 6 }, () => new Fuse());
    this.frame = 0; this.now = 0; this.dt = 0; this.turn = null; this.calm = false;
    this.swing = new Float64Array(STIFF.length * 4); // what the springs do in the time since the last frame
    this.pictures = new Map(); this.fine = null; this.fineHats = new Map(); // for the menus, made when first asked for
  }

  /** A courier's corners, joined to the stream of rows. */
  mesh(m) {
    const { gl } = this, row = []; for (let i = 0; i < ROW / 4; i++) row.push([2 + i, 4, i * 4]);
    return { count: m.index.length, va: vao(gl, [[fixed(gl, m.data), 8, 0, [[0, 4, 0], [1, 4, 4]]], [this.rows.b, ROW, 1, row]], fixed(gl, m.index, gl.ELEMENT_ARRAY_BUFFER)) };
  }

  /** Hats as a texture of plain numbers. */
  table({ data, w, h, room }) {
    const { gl } = this, tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return { tex, w, room };
  }

  /** A new arena or a new match: nobody from before is still around. */
  level() { for (const p of this.poses) p.reset(null, 0); for (const b of this.fuses) b.id = -1; }

  draw(f) {
    const v = f.view, chars = v.chars;
    if (v.turn !== this.turn) { this.turn = v.turn; this.level(); }
    this.frame++; this.now = v.now; this.dt = f.dt; this.calm = f.calm;
    this.rows.n = this.bombs.n = this.bits.n = 0;
    this.meet(v);
    this.listen(v);
    this.fuse(v);
    this.wind();
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i], p = this.cast[i];
      if (!p || !(c.decoy || c.here)) continue;
      this.feel(c, p, v);
      this.see(c, p, v);
      this.pose(c, p);
    }
    this.fly(v);
    this.render(f);
  }

  // --- who is who ------------------------------------------------------------------------------------------------

  /** Every courier and decoy in the view gets a pose. Newcomers take the one that has been idle longest. */
  meet(v) {
    const { chars } = v, { cast, poses, bySlot } = this;
    bySlot.fill(null); cast.length = chars.length;
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i]; let p = null, old = poses[0];
      for (let j = 0; j < MOST; j++) { const q = poses[j]; if (q.key === c.key && q.made === c.born) { p = q; break; } if (q.seen < old.seen) old = q; }
      if (!p && old.seen < this.frame) { p = old; p.reset(c, v.now); }
      cast[i] = p;
      if (!p) continue;
      p.seen = this.frame; p.vis = c.vis; p.due = LONG_AGO;
      if (!c.decoy) bySlot[c.slot] = p;
    }
  }

  /** Things that happened make a courier jump. */
  listen(v) {
    for (let i = 0; i < v.events.length; i++) {
      const e = v.events[i], p = this.bySlot[e.type === EV.PASS ? e.to : e.slot];
      switch (e.type) {
        case EV.PASS: {
          const q = this.bySlot[e.from];
          if (p) { p.hop = 0; p.sign = PASS_STUN + 0.05; }
          if (q) { q.flick = q.glad = 0; q.sign = 0; }
          break;
        }
        case EV.LAND: if (p) { p.hop = 0; p.s[TALL + 1] -= 7; } break;
        case EV.BACK: if (p) p.born = 0; break;
        case EV.TP: if (p) p.born = 0.1; break;
        case EV.DECOY: case EV.LOCK: case EV.ARM: if (p) p.flick = 0; break;
        case EV.GO: for (const q of this.poses) q.s[TALL + 1] += 4; break;
        case EV.BOOM: this.startle(e.x, e.y); break;
      }
    }
  }

  /** A blast rocks everybody near it. */
  startle(x, y) {
    for (const p of this.poses) {
      const dx = p.x - x, dy = p.y - y, d = len(dx, dy) + 0.01, k = 1 - d / 8;
      if (k <= 0) continue;
      p.s[TX + 1] += dx / d * 9 * k; p.s[TZ + 1] += dy / d * 9 * k; p.s[HX + 1] += dx / d * 14 * k; p.s[HZ + 1] += dy / d * 14 * k; p.s[TALL + 1] -= 6 * k;
    }
  }

  /** What each carrier's bomb is up to, or the one a decoy copies. */
  fuse(v) {
    const { bombs, chars } = v;
    for (let i = 0; i < bombs.length; i++) { const b = bombs[i], p = this.bySlot[b.show]; if (p && !b.on) p.due = b.drop; }
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i], p = this.cast[i];
      if (!p || !c.holder) continue;
      let b = c.twin;
      for (let j = 0; j < bombs.length && !c.decoy; j++) { const q = bombs[j]; if (q.on && q.show === c.slot) b = q; }
      if (b) { p.step = b.step; p.heat = b.heat; p.last = b.last; p.fizz = b.fizz; if (p.look < 0) p.look = this.lookOf(b.id); }
      else if (v.now - p.last > 1) { p.step = p.heat = 0; p.last = v.now; p.fizz = false; }
    }
  }

  // --- acting ----------------------------------------------------------------------------------------------------

  /**
   * Springs are solved exactly, so they behave the same at any frame rate. Four numbers for each kind of spring lead from
   * where it is and how fast it moves to the same after this frame; they are equal for everybody, so once is enough.
   */
  wind() {
    const { swing, dt } = this;
    for (let i = 0; i < STIFF.length; i++) {
      const r = STIFF[i], d = DAMP[i] * r, w = sqrt(r * r - d * d), e = exp(-d * dt), c = e * cos(w * dt), q = e * sin(w * dt) / w;
      swing[i * 4] = c + d * q; swing[i * 4 + 1] = q; swing[i * 4 + 2] = -r * r * q; swing[i * 4 + 3] = c - d * q;
    }
  }

  /** Let this frame's time pass for the springs of one courier. */
  settle({ s, to }) {
    const { swing } = this;
    for (let i = 0; i < to.length; i++) {
      const x = s[i * 2] - to[i], v = s[i * 2 + 1];
      s[i * 2] = to[i] + x * swing[i * 4] + v * swing[i * 4 + 1]; s[i * 2 + 1] = x * swing[i * 4 + 2] + v * swing[i * 4 + 3];
    }
  }

  /** Moods and springs: everything that carries over from one frame to the next. */
  feel(c, p, v) {
    const { dt } = this, { s, to } = p, jump = len(c.x - p.x, c.y - p.y) > 1.2; // onto a pad and out of the other one: no stride, no lean
    p.x = c.x; p.y = c.y;
    if (jump) { p.vx = c.vx; p.vy = c.vy; s.fill(0, 0, 8); }
    const hopping = p.hop < HOP; p.born += dt; p.hop += dt; p.flick += dt; p.glad += dt; p.sign = max(0, p.sign - dt);
    if (hopping && p.hop >= HOP) s[TALL + 1] -= 5;
    p.won = v.phase === RESULTS && v.winner === c.slot && !c.decoy;
    p.bow += ((p.won ? 1 : 0) - p.bow) * ease(dt, 7);

    const stun = c.stun && v.phase !== COUNT, stuck = stun && p.sign <= 0; // nobody can have tripped before the start
    if (stuck && !p.stuck) { s[TX + 1] += c.vx * 0.9; s[TZ + 1] += c.vy * 0.9; s[TALL + 1] -= 5; } // tripped
    p.stuck = stuck;
    p.dizzy += ((stuck ? 1 : 0) - p.dizzy) * ease(dt, stuck ? 14 : 7);
    p.dash += ((c.dash ? 1 : 0) - p.dash) * ease(dt, c.dash ? 45 : 9);
    p.run += (clamp(c.speed * 1.4 - 0.1) - p.run) * ease(dt, 16);
    p.fear += ((c.holder ? 0.25 + 0.75 * p.heat : p.due < 1 ? 0.4 : 0) - p.fear) * ease(dt, 6);
    p.panic = clamp(p.fear * 1.35 - 0.35);
    p.turn += (wrap(c.ang - p.ang) / max(dt, 0.004) - p.turn) * ease(dt, 10); p.ang = c.ang;
    p.spin = (p.spin + dt * (2.5 + 11 * min(1.6, c.speed))) % TAU;

    // longer strides when faster
    const walked = jump ? 0 : min(1, c.walk - p.walked); p.walked = c.walk;
    p.gait = (p.gait + walked * TAU / (1.05 + 0.35 * min(c.speed, 1.5))) % TAU;

    // lean into the motion, and against a sudden stop
    const lag = ease(dt, 9), brake = stun ? 0 : 0.05;
    p.vx += (c.vx - p.vx) * lag; p.vy += (c.vy - p.vy) * lag;
    let lx = c.vx * 0.042 + (c.vx - p.vx) * brake, lz = c.vy * 0.042 + (c.vy - p.vy) * brake;
    const l = len(lx, lz); if (l > 0.6) { lx *= 0.6 / l; lz *= 0.6 / l; }
    if (p.dizzy > 0.01) { const a = v.now * 7.5 + c.slot; lx += cos(a) * 0.2 * p.dizzy; lz += sin(a) * 0.2 * p.dizzy; }
    to[0] = lx; to[1] = lz; to[2] = lx * 0.35; to[3] = lz * 0.35;
    to[4] = stun && c.holder ? 0.92 : 1; to[5] = p.won || c.holder || p.due < 0.5 ? 1 : 0;
    this.settle(p);
  }

  /** Blinks, glances, and heads that turn to a bomb nearby. */
  see(c, p, v) {
    const { dt } = this;
    p.blink -= dt; if (p.blink < -0.15) p.blink = 1.2 + Math.random() * 3.6;
    p.glance -= dt;
    if (p.glance < 0) {
      const still = 1 - p.run; p.glance = 0.5 + Math.random() * 1.9;
      p.wantX = (Math.random() * 2 - 1) * (0.35 + 0.65 * still); p.wantY = (Math.random() - 0.4) * 0.8 * still;
    }
    let lx = p.wantX, ly = p.wantY, head = p.wantX * 0.45 * (1 - p.run);
    if (c.holder || p.due < 0.9) { ly = 0.8; lx *= 0.8; } else {
      let near = 5.5;
      for (let i = 0; i < v.bombs.length; i++) { // only at bombs the player can see too: a glance must not give one away
        const q = this.bySlot[v.bombs[i].show];
        if (!q || q === p || q.vis < 0.5) continue;
        const d = len(q.x - c.x, q.y - c.y);
        if (d > near) continue;
        const off = wrap(atan2(q.y - c.y, q.x - c.x) - c.ang), most = mix(0.75, 0.3, p.run);
        near = d; head = clamp(off * 0.6, -most, most); lx = clamp(off * 1.2, -1, 1); ly = 0.25;
      }
    }
    p.lookX += (lx - p.lookX) * ease(dt, 22); p.lookY += (ly - p.lookY) * ease(dt, 22);
    p.head += (head - p.head) * ease(dt, 9);
  }

  /** Turn mood and motion into joints: one row for the graphics chip. */
  pose(c, p) {
    const { now } = this, { s, won, panic, hands } = p, mine = c.decoy && c.mine, ang = c.ang + wrap(PI / 2 - c.ang) * p.bow; // winners turn to the camera
    const size = GROW * (p.born < 0 ? 0 : p.born < 0.36 ? pop(p.born / 0.36) : 1);
    hands.vis = c.vis;
    if (c.vis <= 0 || size < 0.02 || this.rows.n + ROW > this.rows.a.length) { hands.x = c.x; hands.h = HOLD_H * GROW; hands.z = c.y; return; }
    const o = this.rows.a, n = this.rows.n; this.rows.n += ROW;

    const run = mine ? 0 : p.run * (1 - p.dash), arms = s[ARMS], low = 1 - arms, tx = s[TX], tz = s[TZ];
    const gs = sin(p.gait), gc = cos(p.gait), shake = this.calm ? 0 : panic * 0.022, beat = (now * 2.1) % 1;
    const hop = won ? 0.34 * arc(beat) : p.hop < HOP ? 0.2 * arc(p.hop / HOP) : 0;
    const tall = clamp(s[TALL] + hop * 0.4 + (won ? 0.12 * (min(1, beat * 5) - 1) : 0) + sin(now * 2.6 + c.slot * 1.7) * 0.018 * (1 - run), 0.6, 1.4);
    const bob = hop + (mine ? 0.09 * p.run : 0.05 * run) * abs(gs), stretch = 1 + 0.34 * p.dash;
    const x = c.x + sin(now * 71 + c.slot) * shake, z = c.y + cos(now * 83 + c.slot * 2) * shake, ca = cos(ang), sa = sin(ang);
    stance.x = x; stance.z = z; stance.ca = ca; stance.sa = sa; stance.tx = tx; stance.tz = tz; stance.size = size;

    // body: tilted by motion, rolling with every step and into turns
    const roll = mine ? gs * 0.2 * p.run : gs * 0.07 * run - clamp(p.turn * 0.02, -0.22, 0.22) * run;
    let wx = tx - sa * roll, wz = tz + ca * roll, w = len(wx, wz) + 1e-6, k = sin(w / 2) / w;
    let yaw = -(ang + gc * 0.1 * run) / 2;
    o[n] = 0; o[n + 1] = 0.31 * tall + bob; o[n + 2] = 0; o[n + 3] = size; stand(o, n);
    mul(o, n + 4, wz * k, 0, -wx * k, cos(w / 2), 0, sin(yaw), 0, cos(yaw));

    // head: rides on the body with a wobble of its own. It cheats towards the camera, tipping back to show its face.
    const back = 0.15 + 0.17 * sa - 0.12 * run * (sa < 0 ? 1 : 0.4) + 0.1 * arms;
    wx = tx * 0.55 + s[HX] - sa * roll * 0.4; wz = tz * 0.55 + s[HZ] + ca * roll * 0.4; w = len(wx, wz) + 1e-6; k = sin(w / 2) / w;
    yaw = -(ang + p.head - gc * 0.05 * run + (sa < -0.6 ? 0 : wrap(PI / 2 - ang) * 0.12)) / 2;
    o[n + 8] = 0.02; o[n + 9] = 0.7 * tall + bob * 1.12 - 0.03 * arms; o[n + 10] = 0; stand(o, n + 8);
    mul(o, n + 12, wz * k, 0, -wx * k, cos(w / 2), sin(yaw) * sin(back / 2), sin(yaw) * cos(back / 2), cos(yaw) * sin(back / 2), cos(yaw) * cos(back / 2));

    // hands: swinging, trailing in a dash, or up. Overhead they slide round to where the bomb does not hide them.
    const grip = ang + PI / 2 + 0.4 * sin(2 * ang), flick = p.flick < 0.32 ? sin(p.flick / 0.32 * PI) : 0, wave = won ? sin(now * 13) * 0.12 : 0;
    const reach = (won ? 0.36 : 0.31) * arms + 0.1 * sin(clamp(arms) * PI), gx = cos(grip) * reach, gz = sin(grip) * reach;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, sw = side * gc, q = n + 16 + i * 4;
      const fwd = 0.03 + (sw * 0.2 * run - 0.3 * p.dash + flick * 0.26) * low, down = (0.31 + 0.05 * run * abs(gc) + 0.05 * p.dash + flick * 0.12) * tall;
      o[q] = fwd; o[q + 1] = mix(down, won ? 1.16 + wave * side : HOLD_H - 0.12, arms) + bob; o[q + 2] = side * (0.29 + 0.02 * run + 0.03 * p.dash) * low;
      stand(o, q);
      o[q] += gx * side * size; o[q + 2] += gz * side * size; o[q + 3] = i ? p.lookY : p.lookX;
    }

    // feet
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, sw = -side * gc, lift = max(0, side * gs), q = n + 24 + i * 4;
      o[q] = sw * 0.21 * run + 0.025 - 0.3 * p.dash * (i ? 1 : 0.72); o[q + 1] = 0.066 + lift * 0.13 * run + 0.1 * p.dash + max(0, bob - 0.05);
      o[q + 2] = side * (0.1 + 0.035 * p.dizzy);
      stand(o, q);
      o[q + 3] = (-0.45 * run * sw * (lift > 0 ? 1 : 0.35) - 0.5 * p.dash - hop * 1.2) / 2;
    }

    // face and the rest
    let mood = -panic, mouth = panic > 0.25 ? 0.35 + 0.65 * panic : p.hop < HOP ? 0.5 : 0;
    if (won || p.glad < 0.7) { mood = 1; mouth = won ? -0.9 : -0.5; }
    if (p.dizzy > 0.45) { mood = 2; mouth = 0.4; }
    const lid = p.blink < 0 ? abs(p.blink / 0.075 + 1) : 1;
    o[n + 11] = (1 + 0.16 * panic + 0.12 * p.dash) * clamp(lid, 0.12, 1);
    o[n + 32] = c.color; o[n + 33] = c.hat; o[n + 34] = c.vis; o[n + 35] = mine ? 1 : 0;
    o[n + 36] = stretch / sqrt(tall); o[n + 37] = tall * (1 - 0.1 * p.dash); o[n + 38] = mood; o[n + 39] = mouth;
    o[n + 40] = p.spin / 2; o[n + 41] = cos(-ang / 2); o[n + 42] = sin(-ang / 2); o[n + 43] = 0;

    this.weather(c, p, n);
    // where a bomb sits in these hands
    hands.x = x + tx * HOLD_H * 0.5; hands.h = GROW * (HOLD_H * mix(0.75, 1, min(size / GROW, 1)) + bob * 0.9 + (tall - 1) * 0.4); hands.z = z + tz * HOLD_H * 0.5;
    if (c.decoy && c.holder) this.put(hands, p, p.look, mine);
  }

  /** Dizzy stars circle the head of the courier in row n; drops of sweat fly off it. */
  weather(c, p, n) {
    const { now } = this, { panic } = p, o = this.rows.a, a = this.bits.a, x = o[n + 8], h = o[n + 9], z = o[n + 10];
    if (p.dizzy > 0.05) for (let j = 0; j < 3; j++) {
      const i = this.bit(STAR), t = now * 5 + j * TAU / 3, r = now * 3 + j;
      a[i] = x + cos(t) * 0.38; a[i + 1] = h + 0.34 + sin(t * 2) * 0.02; a[i + 2] = z + sin(t) * 0.38;
      a[i + 3] = 0.115 * p.dizzy; a[i + 4] = cos(r); a[i + 5] = sin(r); a[i + 11] = c.vis;
    }
    const drops = panic > 0.1 ? 1 + floor(panic * 2.9) : 0;
    for (let j = 0; j < drops; j++) {
      const i = this.bit(DROP), u = now * 1.5 + j / drops + c.slot * 0.13, t = u % 1;
      const side = (j + floor(u)) * PI + sin(j * 5 + floor(u) * 3) * 0.5, d = 0.36 + 0.22 * t, r = PI / 2 + cos(side) * (0.4 + t); // left and right in turn, never over the face
      a[i] = x + cos(side) * d; a[i + 1] = h + 0.2 + 0.5 * t - 0.8 * t * t; a[i + 2] = z + 0.1 + sin(side) * d * 0.6;
      a[i + 3] = (0.08 + 0.06 * panic) * min(1, t * 6, (1 - t) * 4); a[i + 4] = cos(r); a[i + 5] = sin(r); a[i + 11] = c.vis;
    }
  }

  /**
   * One more spark, star or drop. Returns where its row starts in bits.a, for the caller to fill in: 0 to 2 its place,
   * 3 its size, 4 and 5 the cosine and sine of its angle, 11 how much of it shows. If there are too many, the last makes room.
   */
  bit(kind) {
    const { bits } = this, i = min(bits.n, bits.a.length - SMALL_ROW);
    bits.a.fill(0, i, i + SMALL_ROW); bits.a[i + 8] = kind; bits.n = i + SMALL_ROW;
    return i;
  }

  // --- bombs -----------------------------------------------------------------------------------------------------

  /** Bombs ride in hands, fly from one carrier to the next, or fall from the sky. */
  fly(v) {
    for (let i = 0; i < v.bombs.length; i++) {
      const b = v.bombs[i], k = this.fuseOf(b, v), p = this.bySlot[b.show];
      if (!p) continue;
      const { at, from } = k;
      if (k.show !== b.show) { // handed over: a toss, unless one of them has jumped through a pad meanwhile
        k.show = b.show; from.copy(at); k.fly = abs(p.hands.x - at.x) + abs(p.hands.z - at.z) < 3.5 ? 0 : TOSS;
      }
      k.fly += this.dt;
      at.copy(p.hands); at.tumble = 0;
      if (k.fly < TOSS) {
        const u = k.fly / TOSS, e = u * u * (3 - 2 * u);
        at.x = mix(from.x, at.x, e); at.h = mix(from.h, at.h, e) + 0.75 * arc(u); at.z = mix(from.z, at.z, e); at.vis = mix(from.vis, at.vis, e); at.tumble = u * TAU;
      }
      if (!b.on) { const t = min(b.drop, 1.5); at.h += 16 * t - 5 * t * t; at.tumble = t * 7; }
      if (at.vis > 0) this.put(at, b, k.look, false);
    }
  }

  fuseOf(b, v) {
    const { fuses } = this; let old = fuses[0];
    for (let i = 0; i < fuses.length; i++) { const k = fuses[i]; if (k.id === b.id) { k.seen = this.frame; return k; } if (k.seen < old.seen) old = k; }
    old.look = this.freeLook(v); old.id = b.id; old.seen = this.frame; old.show = b.show; old.fly = LONG_AGO;
    return old;
  }

  lookOf(id) { for (const k of this.fuses) if (k.id === id) return k.look; return 0; }

  /** A bomb on its own always looks the same; others on the floor with it wear another label. */
  freeLook(v) {
    for (let look = 0; look < 3; look++) {
      let used = false;
      for (const k of this.fuses) if (k.look === look) for (const b of v.bombs) if (b.id === k.id) used = true;
      if (!used) return look;
    }
    return 0;
  }

  /** One bomb at a spot. t: its ticking (step, heat, last, fizz), from the view or from the memory of a decoy. */
  put(at, t, look, mine) {
    const { bombs, now } = this, a = bombs.a, n = bombs.n;
    if (n + SMALL_ROW > a.length) return;
    bombs.n += SMALL_ROW;
    const k = t.step / HEAT_TOP, since = max(0, now - t.last), kick = t.fizz ? 0 : exp(-since * (9 + 5 * k)), left = t.fizz ? 0.06 : 1 - 0.115 * t.step;
    const size = GROW * (t.fizz ? 0.92 : 1 + (0.09 + 0.15 * k) * kick), rock = (0.05 + 0.16 * k) * kick * sin(since * 38);
    a[n] = at.x; a[n + 1] = at.h + 0.05 * kick; a[n + 2] = at.z; a[n + 3] = size;
    // Label (+x) towards the camera, cap leaning away from it so that the fuse shows; then the rocking of a tick.
    const lean = (at.tumble - 0.5) / 2, yaw = -PI / 4 + rock / 2, sl = sin(lean), cl = cos(lean), sr = sin(rock / 2), cr = cos(rock / 2);
    mul(a, n + 4, sl * cr, sl * sr, cl * sr, cl * cr, 0, sin(yaw), 0, cos(yaw));
    a[n + 8] = look; a[n + 9] = clamp((t.step - 3) / 4); a[n + 10] = left; a[n + 11] = at.vis;
    a[n + 12] = mine ? 1 : 0; a[n + 13] = kick; a[n + 14] = a[n + 15] = 0;
    if (t.fizz) return;
    // the spark, at the end of what is left of the fuse
    const s = 1 - left, w0 = s * s * s, w1 = 3 * s * s * left, w2 = 3 * s * left * left, w3 = left * left * left;
    const px = w3 * ROPE[3][0], py = w0 * ROPE[0][1] + w1 * ROPE[1][1] + w2 * ROPE[2][1] + w3 * ROPE[3][1], pz = w1 * ROPE[1][2] + w2 * ROPE[2][2] + w3 * ROPE[3][2];
    const qx = a[n + 4], qy = a[n + 5], qz = a[n + 6], qw = a[n + 7];
    const ux = qy * pz - qz * py + qw * px, uy = qz * px - qx * pz + qw * py, uz = qx * py - qy * px + qw * pz;
    const o = this.bits.a, i = this.bit(SPARK), r = floor(now * 24) * 2.4;
    o[i] = at.x + (px + 2 * (qy * uz - qz * uy)) * size; o[i + 1] = a[n + 1] + (py + 2 * (qz * ux - qx * uz)) * size; o[i + 2] = at.z + (pz + 2 * (qx * uy - qy * ux)) * size;
    o[i + 3] = 0.12 + 0.05 * k + 0.05 * kick + 0.025 * sin(now * 47) + 0.02 * sin(now * 31); o[i + 4] = cos(r); o[i + 5] = sin(r); o[i + 11] = at.vis;
  }

  // --- drawing ---------------------------------------------------------------------------------------------------

  render(f) {
    const { gl, rows, bombs, bits, ball } = this;
    if (!rows.n && !bombs.n) return;
    const ink = 1.25 / f.px + 0.004;
    state(gl, SOLID);
    if (rows.n) { rows.send(); this.couriers(f, this.toys, this.hats, ink); }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.gloss);
    if (bombs.n || bits.n) { gl.useProgram(this.boom.p); this.camera(this.boom.u, f, ink); }
    if (bombs.n) { bombs.send(); gl.bindVertexArray(ball.vBombs); gl.drawElementsInstanced(gl.TRIANGLES, ball.solid, gl.UNSIGNED_SHORT, 0, bombs.n / SMALL_ROW); }
    if (bits.n) { bits.send(); gl.bindVertexArray(ball.vBits); gl.drawElementsInstanced(gl.TRIANGLES, ball.bits, gl.UNSIGNED_SHORT, ball.solid * 2, bits.n / SMALL_ROW); }
    gl.bindVertexArray(null);
  }

  couriers(f, mesh, hats, ink) {
    const { gl, toy } = this;
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, hats.tex);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.gloss);
    gl.useProgram(toy.p); this.camera(toy.u, f, ink);
    gl.uniform2i(toy.u.uTable, hats.room, hats.w);
    gl.bindVertexArray(mesh.va); gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0, this.rows.n / ROW);
  }

  camera(u, f, ink) {
    const { gl } = this;
    gl.uniformMatrix4fv(u.uVP, false, f.vp); gl.uniform3fv(u.uEye, f.eye); gl.uniform3fv(u.uRight, f.right); gl.uniform3fv(u.uUp, f.up);
    gl.uniform1f(u.uInk, ink); gl.uniform1f(u.uFlash, f.flash);
  }

  // --- pictures for the menus ------------------------------------------------------------------------------------

  /** Head and shoulders of a courier, `size` pixels square, as a data URL. Drawn once and remembered. */
  portrait(color, hat, size) {
    const key = `${color}.${hat}.${size}`;
    if (!this.pictures.has(key)) this.pictures.set(key, this.photograph(color, hat, size));
    return this.pictures.get(key);
  }

  photograph(color, hat, size) {
    const { gl, rows } = this;
    this.fine ??= this.mesh(courier(true));
    if (!this.fineHats.has(hat)) this.fineHats.set(hat, this.table(hatTable([hat], true)));

    // Drawn with soft edges into one buffer, flattened into another, read from there.
    const buffers = [], frames = [4, 0].map((samples) => {
      const frame = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      for (const [use, format] of [[gl.COLOR_ATTACHMENT0, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT16]]) {
        const b = gl.createRenderbuffer(); buffers.push(b); gl.bindRenderbuffer(gl.RENDERBUFFER, b);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, size, size);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, use, gl.RENDERBUFFER, b);
      }
      return frame;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, frames[0]); gl.viewport(0, 0, size, size); state(gl, SOLID);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    sit(rows.a, color); rows.n = ROW; rows.send();
    this.couriers(STUDIO, this.fine, this.fineHats.get(hat), 0.02);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, frames[0]); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, frames[1]);
    gl.blitFramebuffer(0, 0, size, size, 0, 0, size, size, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frames[1]);
    const px = new Uint8Array(size * size * 4); gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.canvas.width, gl.canvas.height); gl.bindVertexArray(null);
    for (const x of frames) gl.deleteFramebuffer(x);
    for (const x of buffers) gl.deleteRenderbuffer(x);

    const canvas = document.createElement('canvas'), g = canvas.getContext('2d'); canvas.width = canvas.height = size;
    const image = g.createImageData(size, size), out = image.data;
    for (let i = 0; i < px.length; i += 4) { // upside down, and its edges were mixed with nothing at all
      const to = (size - 1 - floor(i / 4 / size)) * size * 4 + (i % (size * 4)), a = px[i + 3];
      for (let c = 0; c < 3; c++) out[to + c] = a ? min(255, px[i + c] * 255 / a) : 0;
      out[to + 3] = a;
    }
    g.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }
}

// The photo studio keeps the game's camera and lamp, and tips the toy back instead: almost at eye level, light from the front.
const TILT = 58 * PI / 180, SEAT = -43 * PI / 180, HALF = 0.46, FAR = 5;
const STUDIO = (() => {
  const c = cos(TILT), s = sin(TILT), k = FAR / HALF, near = FAR - 2, far = FAR + 2, zz = (far + near) / (near - far), zw = 2 * far * near / (near - far);
  const eye = [0, 0.80 * cos(SEAT) + s * FAR, 0.80 * sin(SEAT) + c * FAR], up = c * eye[1] - s * eye[2], back = s * eye[1] + c * eye[2];
  const vp = new Float32Array([k, 0, 0, 0, 0, k * c, zz * s, -s, 0, -k * s, zz * c, -c, 0, -k * up, -zz * back + zw, back]);
  return { eye, right: [1, 0, 0], up: [0, c, -s], flash: 0, vp };
})();

/** The row of a courier having its picture taken: turned a little to one side, head on one side, smiling at you. */
function sit(o, color) {
  const ang = 1.07, ca = cos(ang), sa = sin(ang), ct = cos(SEAT), st = sin(SEAT);
  const at = (i, fwd, up, w) => { const z = sa * fwd; o[i] = ca * fwd; o[i + 1] = up * ct - z * st; o[i + 2] = up * st + z * ct; o[i + 3] = w; };
  const turn = (i, yaw, back, roll) => { // the seat, then the way it faces, then the head tipped back and sideways
    mul(o, i, sin(SEAT / 2), 0, 0, cos(SEAT / 2), 0, sin(-yaw / 2), 0, cos(yaw / 2));
    mul(o, i, o[i], o[i + 1], o[i + 2], o[i + 3], 0, 0, sin(back / 2), cos(back / 2));
    mul(o, i, o[i], o[i + 1], o[i + 2], o[i + 3], sin(roll / 2), 0, 0, cos(roll / 2));
  };
  o.fill(0, 0, ROW);
  at(0, 0, 0.31, 1); turn(4, ang, 0, 0);
  at(8, 0.03, 0.70, 1.08); turn(12, ang + 0.06, 0.05, 0.1);
  o[19] = -0.5; o[23] = 0.1; // where it looks
  o[32] = color; o[34] = o[36] = o[37] = 1; o[39] = -0.5; o[40] = -0.45;
}
