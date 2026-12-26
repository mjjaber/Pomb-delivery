// The last touch on phones and computers that can afford it (tier "high"): the scene is drawn off screen, whatever really
// burns or shines spills soft light over what is next to it, colours get a little richer and the corners a little darker.
// Everything here is made when the size changes, never during a match.

import { program, fixed, vao, state } from './gl.js';

const QUAD = 'in vec2 aQuad; out vec2 vUv; void main() { vUv = aQuad; gl_Position = vec4(aQuad * 2.0 - 1.0, 0.0, 1.0); }';
const SMALL = 4; // the glow is worked out at a quarter of the size

export class Post {
  constructor(gl) {
    this.gl = gl; this.w = this.h = 0; this.ok = true;
    // Bright and colourful is a light. Bright and white is snow or paper, and glows far less.
    this.pick = program(gl, 'post pick', QUAD, `in vec2 vUv; uniform sampler2D uTex; uniform vec2 uStep; out vec4 o;
      vec3 at(vec2 d) { vec3 c = texture(uTex, vUv + d * uStep).rgb; float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)); return c * smoothstep(0.80, 1.0, hi) * mix(0.10, 1.0, smoothstep(0.25, 0.75, hi - lo)); }
      void main() { o = vec4((at(vec2(-1.0)) + at(vec2(1.0, -1.0)) + at(vec2(-1.0, 1.0)) + at(vec2(1.0))) * 0.25, 1.0); }`, ['aQuad']);
    this.blur = program(gl, 'post blur', QUAD, `in vec2 vUv; uniform sampler2D uTex; uniform vec2 uStep; out vec4 o;
      void main() {
        vec3 c = texture(uTex, vUv).rgb * 0.227;
        c += (texture(uTex, vUv + uStep * 1.385).rgb + texture(uTex, vUv - uStep * 1.385).rgb) * 0.316;
        c += (texture(uTex, vUv + uStep * 3.231).rgb + texture(uTex, vUv - uStep * 3.231).rgb) * 0.0703;
        o = vec4(c, 1.0);
      }`, ['aQuad']);
    this.last = program(gl, 'post last', QUAD, `in vec2 vUv; uniform sampler2D uTex, uGlow; uniform float uK; out vec4 o;
      void main() {
        vec3 c = texture(uTex, vUv).rgb, g = texture(uGlow, vUv).rgb * uK;
        c = c + g * (1.0 - c * 0.6);
        c = mix(vec3(dot(c, vec3(0.30, 0.59, 0.11))), c, 1.12); // richer
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.22); // and a little more contrast
        vec2 q = vUv - 0.5; c *= 1.0 - 0.42 * smoothstep(0.18, 0.62, dot(q, q));
        o = vec4(c, 1.0);
      }`, ['aQuad']);
    this.quad = vao(gl, [[fixed(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1])), 2, 0, [[0, 2, 0]]]]);
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
  }

  free() {
    const { gl } = this;
    for (const t of this.texs || []) gl.deleteTexture(t);
    for (const f of this.fbos || []) gl.deleteFramebuffer(f);
    for (const r of this.bufs || []) gl.deleteRenderbuffer(r);
    this.texs = []; this.fbos = []; this.bufs = [];
  }

  size(w, h) {
    if (w === this.w && h === this.h) return;
    const { gl } = this;
    this.free(); this.w = w; this.h = h;
    this.sw = Math.max(1, Math.round(w / SMALL)); this.sh = Math.max(1, Math.round(h / SMALL));
    const picture = (pw, ph) => {
      const t = gl.createTexture(), f = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, pw, ph);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      this.texs.push(t); this.fbos.push(f);
      return { t, f };
    };
    this.flat = picture(w, h); this.a = picture(this.sw, this.sh); this.b = picture(this.sw, this.sh);
    this.scene = gl.createFramebuffer(); this.fbos.push(this.scene); gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene);
    for (const [format, spot] of [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
      const r = gl.createRenderbuffer(); this.bufs.push(r);
      gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, spot, gl.RENDERBUFFER, r);
    }
    this.ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** From here on everything is drawn off screen. False when this device cannot. */
  begin(w, h) {
    this.size(w, h);
    if (this.ok) this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.scene);
    return this.ok;
  }

  pass({ p, u }, from, to, w, h, dx, dy) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to); gl.viewport(0, 0, w, h);
    gl.useProgram(p); gl.bindTexture(gl.TEXTURE_2D, from); gl.uniform1i(u.uTex, 0);
    if (u.uStep) gl.uniform2f(u.uStep, dx, dy);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  end(strength) {
    const { gl, w, h, sw, sh, a, b, flat, last } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.scene); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, flat.f);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    state(gl, { depth: false, write: false, cull: false });
    gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(this.quad);
    this.pass(this.pick, flat.t, a.f, sw, sh, 1 / w, 1 / h);
    for (const k of [1, 2.2]) { this.pass(this.blur, a.t, b.f, sw, sh, k / sw, 0); this.pass(this.blur, b.t, a.f, sw, sh, 0, k / sh); }
    gl.useProgram(last.p); gl.uniform1i(last.u.uGlow, 1); gl.uniform1f(last.u.uK, strength);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, a.t); gl.activeTexture(gl.TEXTURE0);
    this.pass(last, flat.t, null, w, h, 0, 0);
    gl.bindVertexArray(null);
  }
}
