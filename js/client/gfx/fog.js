// What your courier cannot see. Walls throw shadows away from you into a small top-down picture of the whole
// arena, which the arena and the effects then read by floor position: 1 = in sight, 0 = out of sight.
// It is blended with the previous frame, so a door that opens lets the light in over a few frames.

import { program, fixed, vao, state, Stream } from './gl.js';
import { solid } from '../../shared/level.js';

const TEXELS = 16; // per tile
const EDGES = 900;

export class Fog {
  constructor(gl) {
    this.gl = gl;
    this.cast = program(gl, 'fog cast', `
      in vec2 aQuad; in vec4 aEdge; in vec2 aNor;
      uniform vec2 uEye, uSize;
      void main() {
        vec2 p = mix(aEdge.xy, aEdge.zw, aQuad.x);
        // Only faces that look away from the viewer throw a shadow, so the wall you look at stays lit.
        bool away = dot(aNor, (aEdge.xy + aEdge.zw) * 0.5 - uEye) > 0.0;
        if (aQuad.y > 0.5) p = uEye + (p - uEye) * 128.0;
        gl_Position = away ? vec4(p / uSize * 2.0 - 1.0, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`, 'out vec4 o; void main() { o = vec4(0.0, 0.0, 0.0, 1.0); }', ['aQuad', 'aEdge', 'aNor']);
    // Four soft reads together average 4 x 4 texels, which turns the stairs along a slanted edge into a smooth penumbra.
    this.mix = program(gl, 'fog mix', `
      in vec2 aQuad; uniform vec2 uTexel; out vec4 vA, vB;
      void main() {
        vA = aQuad.xyxy + vec4(0.5, 1.5, 1.5, -0.5) * uTexel.xyxy; vB = aQuad.xyxy - vec4(0.5, 1.5, 1.5, -0.5) * uTexel.xyxy;
        gl_Position = vec4(aQuad * 2.0 - 1.0, 0.0, 1.0);
      }`, `in vec4 vA, vB; uniform sampler2D uTex; uniform float uK; out vec4 o;
      void main() { o = vec4((texture(uTex, vA.xy).r + texture(uTex, vA.zw).r + texture(uTex, vB.xy).r + texture(uTex, vB.zw).r) * 0.25 * uK, 0.0, 0.0, uK); }`, ['aQuad']);
    this.quad = fixed(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
    this.edges = new Stream(gl, EDGES * 6);
    this.va = vao(gl, [[this.quad, 2, 0, [[0, 2, 0]]], [this.edges.b, 6, 1, [[1, 4, 0], [2, 2, 4]]]]);
    this.vq = vao(gl, [[this.quad, 2, 0, [[0, 2, 0]]]]);
    this.L = null; this.ver = -1; this.count = 0; this.fresh = true;
  }

  level(L) {
    const { gl } = this;
    if (this.L === L) return;
    this.L = L; this.ver = -1; this.fresh = true;
    for (const t of [this.now, this.tex]) if (t) gl.deleteTexture(t);
    for (const f of [this.fNow, this.fTex]) if (f) gl.deleteFramebuffer(f);
    this.w = L.w * TEXELS; this.h = L.h * TEXELS;
    const make = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.w, this.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return [t, f];
    };
    [this.now, this.fNow] = make();
    [this.tex, this.fTex] = make();
  }

  /** Every border between something solid and open floor, joined into long runs, with the normal pointing at the floor. */
  collect(dyn) {
    const { L } = this, a = this.edges.a;
    let n = 0;
    const add = (x0, y0, x1, y1, nx, ny) => { if (n + 6 > a.length) return; a[n++] = x0; a[n++] = y0; a[n++] = x1; a[n++] = y1; a[n++] = nx; a[n++] = ny; };
    const S = (x, y) => solid(L, dyn, x, y, false);
    for (let y = 0; y <= L.h; y++) for (const up of [true, false]) { // horizontal borders between row y-1 and row y
      let from = -1;
      for (let x = 0; x <= L.w; x++) {
        const on = x < L.w && (up ? S(x, y) && !S(x, y - 1) : !S(x, y) && S(x, y - 1));
        if (on && from < 0) from = x;
        if (!on && from >= 0) { add(from, y, x, y, 0, up ? -1 : 1); from = -1; }
      }
    }
    for (let x = 0; x <= L.w; x++) for (const left of [true, false]) {
      let from = -1;
      for (let y = 0; y <= L.h; y++) {
        const on = y < L.h && (left ? S(x, y) && !S(x - 1, y) : !S(x, y) && S(x - 1, y));
        if (on && from < 0) from = y;
        if (!on && from >= 0) { add(x, from, x, y, left ? -1 : 1, 0); from = -1; }
      }
    }
    this.edges.n = n; this.count = n / 6;
    this.edges.send();
  }

  /** Redraw the picture. Leaves the default framebuffer bound. */
  draw(view, eyeX, eyeY) {
    const { gl } = this;
    if (this.ver !== view.dyn.ver) { this.ver = view.dyn.ver; this.collect(view.dyn); }
    state(gl, { depth: false, write: false, cull: false });
    gl.viewport(0, 0, this.w, this.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fNow);
    gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    if (view.fog && this.count) {
      gl.useProgram(this.cast.p);
      gl.uniform2f(this.cast.u.uEye, eyeX, eyeY);
      gl.uniform2f(this.cast.u.uSize, this.L.w, this.L.h);
      gl.bindVertexArray(this.va);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fTex);
    state(gl, { blend: true, depth: false, write: false, cull: false });
    gl.useProgram(this.mix.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.now);
    gl.uniform1i(this.mix.u.uTex, 0); gl.uniform2f(this.mix.u.uTexel, 1 / this.w, 1 / this.h);
    gl.uniform1f(this.mix.u.uK, this.fresh ? 1 : 1 - Math.exp(-view.dt * 22));
    gl.bindVertexArray(this.vq);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fresh = false;
  }
}
