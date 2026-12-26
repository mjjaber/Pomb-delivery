// Small WebGL2 helpers shared by every layer of the renderer, and the light everything is lit by.
//
// Space: X = tile x, Y = height above the floor, Z = tile y (towards the viewer). One unit = one tile.

/** The sun over the packing table: from the upper left, a little towards the viewer. Shadows fall down-right. */
export const LIGHT = [-0.42, 0.82, -0.39];
/** Where a point h above the floor drops its shadow, in tiles: x + h * SHADOW[0], y + h * SHADOW[1]. */
export const SHADOW = [0.34, 0.3];

/** Heights every layer agrees on, in tiles. */
export const WALL_H = 1.1, BOX_H = 0.8, DOOR_H = 1.0;
export const GROW = 1.3; // couriers are drawn this much bigger than models.js makes them
export const HEAD_H = 1.12 * GROW; // top of a courier's hat
export const HELD = 1.5, HOLD_H = HELD * GROW; // centre of a bomb held overhead: in the courier's own measure, and in tiles
export const BOMB_R = 0.34;

/** GLSL every fragment shader may start with: the light, and the fog of what you cannot see. */
export const COMMON = `
const vec3 LIGHT = vec3(${LIGHT.map(v => v.toFixed(3)).join(', ')});
// Warm key light, cool bounce from the blue table. n must be unit length.
vec3 shade(vec3 base, vec3 n) {
  float key = max(dot(n, LIGHT), 0.0);
  return base * (vec3(0.50, 0.52, 0.58) + vec3(0.62, 0.57, 0.48) * key + vec3(0.06, 0.05, 0.03) * max(n.y, 0.0));
}
`;

/** Path of a rectangle with round corners: iPhones only learned roundRect with iOS 16. */
export function rounded(c, x, y, w, h, r) {
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

export function hex(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }

/**
 * Compile and link. `attribs` fixes attribute locations by order: ['aPos', 'aNor', ...] -> 0, 1, ...
 * Returns { p, u } where u.uName is each uniform's location. Compile errors surface with the source line.
 */
export function program(gl, name, vs, fs, attribs) {
  const p = gl.createProgram();
  const parts = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, '#version 300 es\nprecision highp float;\nprecision highp int;\n' + src);
    gl.compileShader(s); gl.attachShader(p, s);
    return s;
  });
  attribs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = parts.map(s => gl.getShaderInfoLog(s)).join('\n') + '\n' + gl.getProgramInfoLog(p);
    throw new Error(`shader ${name}: ${log}`);
  }
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); if (info) { const k = info.name.replace(/\[0\]$/, ''); u[k] = gl.getUniformLocation(p, info.name); } }
  return { p, u };
}

/** A vertex buffer that never changes. */
export function fixed(gl, data, target = gl.ARRAY_BUFFER) {
  const b = gl.createBuffer();
  gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW);
  return b;
}

/** Numbers rebuilt every frame: fill `a`, set `n` (floats used), call send(). Never reallocates while playing. */
export class Stream {
  constructor(gl, floats) { this.gl = gl; this.a = new Float32Array(floats); this.n = 0; this.b = gl.createBuffer(); }
  send() { const { gl } = this; gl.bindBuffer(gl.ARRAY_BUFFER, this.b); gl.bufferData(gl.ARRAY_BUFFER, this.a, gl.DYNAMIC_DRAW, 0, this.n); }
}

/**
 * Describe vertex inputs once. list: [buffer, stride in floats, divisor, [[location, size, offset in floats], ...]]
 * Location 0 must be a per-vertex attribute (some phones are slow otherwise).
 */
export function vao(gl, list, index) {
  const v = gl.createVertexArray();
  gl.bindVertexArray(v);
  for (const [buf, stride, div, attrs] of list) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (const [loc, size, off] of attrs) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4);
      if (div) gl.vertexAttribDivisor(loc, div);
    }
  }
  if (index) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  gl.bindVertexArray(null);
  return v;
}

/** Every layer says how it draws before it draws. blend: false | true (premultiplied alpha) | 'add' */
export function state(gl, { blend = false, depth = true, write = true, cull = true }) {
  if (blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, blend === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
  if (depth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
  gl.depthMask(write);
  if (cull) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
}

export function texture(gl, { w, h, data = null, src = null, mips = false, wrap = gl.CLAMP_TO_EDGE, one = false }) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
  else gl.texImage2D(gl.TEXTURE_2D, 0, one ? gl.R8 : gl.RGBA8, w, h, 0, one ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, data);
  if (mips) gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return t;
}
