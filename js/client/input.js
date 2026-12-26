// Thumbs, keys and gamepads, and the buttons they press.
//
// One layer, #controls, takes every touch during a match. It listens to pointer events only: a second finger never
// fires `click` while the first is still down. What was hit is worked out by distance, so a thumb that lands beside a
// button still gets the nearest one. Once per frame main.js asks read() what the player wants.

import { PLAY, COUNT, DASH_CD, DASH_CD_HOLD, DECOY_CD } from '../shared/const.js';
import { rectDist } from '../shared/match.js';
import { drawEmote } from './gfx/faces.js';

// The stick gives a direction, never a slow walk. Distances in px.
const DEAD = 8, FULL = 14;
const LEASH = 40; // its base trails the thumb this closely, so turning round takes a flick
const EDGE = 24; // ...but stays this far from the edge of the screen, or there is no room left to push outwards
const TAP_MS = 180, TAP_PX = 10;
const SLACK = 22; // a thumb may miss a button by this much
const EARLY = 0.25; // a press this many seconds before its time still counts
const LINGER = 0.6; // knocked out while hammering a button: these taps were not meant for the arena

const QUARTER = Math.PI / 2, SNAP = 11 * Math.PI / 180, FREE = 20 * Math.PI / 180;
/** Directions close to a grid axis become that axis: corridors are two tiles wide and thumbs are not that straight. */
function snap(a) {
  const axis = Math.round(a / QUARTER) * QUARTER, off = a - axis, d = Math.abs(off);
  if (d < SNAP) return axis;
  return d < FREE ? axis + Math.sign(off) * (d - SNAP) * FREE / (FREE - SNAP) : a; // no jump on the way out of it
}

const STEER = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const DOES = { Space: 'dash', ShiftLeft: 'dash', ShiftRight: 'dash', KeyJ: 'dash', KeyQ: 'decoy', KeyK: 'decoy', KeyE: 'use', KeyL: 'use',
  Escape: 'pause', KeyP: 'pause', KeyM: 'sound', Enter: 'again', Digit1: 'm0', Digit2: 'm1', Digit3: 'm2', Digit4: 'm3' };
const NAMES = { touch: {}, keys: { dash: 'Space', decoy: 'Q', use: 'E' }, pad: { dash: 'A', decoy: 'X', use: 'Y' } };
/** The letters on our keys. Keys count by their place: where others read WASD and Q, a French keyboard says ZQSD and A. */
export const PRINTED = { KeyW: 'W', KeyA: 'A', KeyQ: 'Q' };
const FRENCH = { KeyW: 'Z', KeyA: 'Q', KeyQ: 'A' };
// Standard gamepad buttons, and the bit each group sets while one of them is down.
const PAD = [[0, 7], [1, 2], [3, 5], [9], [14], [15], [12], [13]];
const DASH = 1, DECOY = 2, USE = 4, START = 8, LEFT = 16, RIGHT = 32, UP = 64, DOWN = 128, CROSS = LEFT | RIGHT | UP | DOWN;

const typing = (el) => !!el?.closest?.('input, textarea, select, [contenteditable]');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const icon = (body) => `<svg viewBox="0 0 32 32" aria-hidden="true">${body}</svg>`;
const ICONS = {
  dash: icon('<path d="M3 8.5h9M1 16h9M3 23.5h9" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round"/><path d="M13 3.5 31 16 13 28.5 17.5 16z"/>'),
  decoy: icon('<g fill="none" stroke="currentColor" stroke-width="2.6"><circle cx="11" cy="8.5" r="5.7"/><path d="M8 27H1.5C1.5 20.5 5 17 10 17"/></g><circle cx="20.5" cy="12.5" r="6.3"/><path d="M9.8 31c0-7 4.4-10.5 10.7-10.5S31.2 24 31.2 31z"/>'),
  lock: icon('<path d="M9.5 15v-4.5a6.5 6.5 0 0 1 13 0V15" fill="none" stroke="currentColor" stroke-width="3.8"/><path fill-rule="evenodd" d="M7.5 13.5h17a2.5 2.5 0 0 1 2.5 2.5v11a2.5 2.5 0 0 1-2.5 2.5h-17A2.5 2.5 0 0 1 5 27V16a2.5 2.5 0 0 1 2.5-2.5zM16 17.6a2.6 2.6 0 0 0-1.4 4.8V26h2.8v-3.6a2.6 2.6 0 0 0-1.4-4.8z"/>'),
  arm: icon('<path fill-rule="evenodd" transform="rotate(-20 16 16)" d="M-1 9.5h34l-2.2 3.25 2.2 3.25-2.2 3.25 2.2 3.25H-1l2.2-3.25L-1 16l2.2-3.25zM9 11.5l-4.5 9h4.5l4.5-9zm9 0-4.5 9H18l4.5-9zm9 0-4.5 9H27l1.8-3.6v-5.4z"/>'),
  set: icon('<path d="M5 17.5 12.5 25l15-17" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>'),
  pause: icon('<rect x="8" y="6" width="6" height="20" rx="1.5"/><rect x="18" y="6" width="6" height="20" rx="1.5"/>'),
  leave: icon('<path d="M17 5H7v22h10" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round"/><path d="M13 13.8h8V8l10 8-10 8v-5.8h-8z"/>'),
};

const face = (kind, label) => `<span class="face ${kind}">${ICONS[kind]}${label ? `<b>${label}</b>` : ''}</span>`;
const key = (name, inside) => `<div class="key ${name}"><i class="foot"></i><div class="cap">${inside}<kbd></kbd></div></div>`;
const MARKUP = `<i class="roof"></i>
  <div class="stick"><i class="ring"></i><i class="knob"></i></div>
  ${key('dash', `<i class="fill"><i></i></i>${face('dash', 'Dash')}`)}
  ${key('decoy', `<i class="fill"><i></i></i>${face('decoy', 'Decoy')}`)}
  ${key('use', face('lock', 'Lock') + face('arm', 'Arm') + face('set', 'Set'))}
  ${key('pause', face('pause') + face('leave'))}
  ${key('emote', '<canvas></canvas>')}
  ${[0, 1, 2, 3].map(n => key('mood m' + n, '<canvas></canvas>')).join('')}
  <i class="mark"><i></i></i>`;

/** An animation made ahead of time and played as often as needed, so nothing is created while a match runs. */
export function ready(el, frames, options) { const a = el.animate(frames, options); a.cancel(); return a; }

/** Something that fills up as a value goes from 0 to 1. It moves a pixel at a time: in between there is nothing to see and nothing to pay for. */
export class Sweep {
  /** at: value -> the transform that shows it; px: how far it travels */
  constructor(el, px, at) {
    this.el = el; this.steps = Array.from({ length: px + 1 }, (_, i) => at(i / px)); this.step = -1;
  }

  update(value) {
    const i = Math.round(clamp(value, 0, 1) * (this.steps.length - 1));
    if (i !== this.step) { this.step = i; this.el.style.transform = this.steps[i]; }
  }
}

/** One round button. It knows how to look; what it does is decided in Input. */
class Key {
  constructor(name, el) {
    this.name = name; this.el = el; this.tag = el.querySelector('kbd');
    this.x = 0; this.y = 0; this.r = 0; // where it is on screen, from Input.measure()
    this.held = 0; this.state = '';
    const fill = el.querySelector('.fill i');
    this.sweep = fill ? new Sweep(fill, 90, k => `translateY(${(100 - 100 * k).toFixed(1)}%)`) : null;
    this.pop = ready(el, [{ transform: 'scale(.9)' }, { transform: 'scale(1.1)', offset: 0.45 }, { transform: 'none' }], { duration: 240, easing: 'ease-out' });
    this.no = ready(el, [0, -5, 5, -3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 180 });
  }

  hold(on) {
    this.held = Math.max(0, this.held + (on ? 1 : -1));
    this.el.classList.toggle('down', this.held > 0);
  }

  letGo() { this.held = 0; this.el.classList.remove('down'); }

  /** state: ready, wait (recharging) or off (not now). True when it has just become ready. */
  show(state) {
    if (state === this.state) return false;
    this.state = state; this.el.dataset.state = state;
    return state === 'ready';
  }
}

export class Input {
  constructor(root, app) {
    this.root = root; this.app = app;
    this.out = { mx: 0, my: 0, dash: false, decoy: false, use: false };
    this.device = ''; this.swap = false;
    this.live = false; // a match is on and not paused
    this.stage = null; this.since = 0; // what touches do now: '' nothing, 'play' steer, 'watch' look around and meddle
    this.asked = { dash: 0, decoy: 0, use: 0 }; // when each was pressed, 0 once dealt with

    root.innerHTML = MARKUP;
    const $ = (s) => root.querySelector(s);
    this.keys = ['dash', 'decoy', 'use', 'pause'].map(n => new Key(n, $('.key.' + n)));
    [this.dash, this.decoy, this.use, this.stop] = this.keys;
    this.faces = new Key('emote', $('.key.emote')); this.moods = [0, 1, 2, 3].map(n => new Key('mood', $('.key.m' + n)));
    this.keys.push(this.faces, ...this.moods); this.out_ = 0; // until when the four faces are out
    [this.faces, ...this.moods].forEach((k, i) => { const c = k.el.querySelector('canvas'), g = c.getContext('2d'); c.width = c.height = 88; g.translate(44, 44); drawEmote(g, Math.max(0, i - 1), 43); });
    this.stick = $('.stick'); this.ring = $('.ring'); this.knob = $('.knob'); this.roof = $('.roof'); this.mark = $('.mark');
    this.ripple = ready($('.mark i'), [{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], { duration: 420, easing: 'ease-out' });
    this.kind = null; this.taught = null;

    this.fingers = new Map(); // pointer id -> where it is and what it is holding
    this.thumb = null; // the finger on the stick
    this.bx = 0; this.by = 0; // the stick's base
    this.held = []; this.kx = 0; this.ky = 0; // steering keys, latest last
    this.down = new Set();
    this.padOn = false; this.padBits = 0; this.px = 0; this.py = 0;

    this.w = innerWidth; this.h = innerHeight; this.left = this.top = this.bar = this.hx = this.hy = 0;
    this.dirty = true; // measure() before the next use
    this.setDevice(app.touch ? 'touch' : 'keys');
    this.setStage('', 0);
    this.listen();
  }

  listen() {
    const { root } = this;
    root.addEventListener('pointerdown', (e) => this.touch(e));
    root.addEventListener('pointermove', (e) => this.drag(e));
    root.addEventListener('pointerup', (e) => this.lift(e, true));
    root.addEventListener('pointercancel', (e) => this.lift(e, false));
    // The browser has gestures of its own: scrolling, zooming, the text loupe, the long-press menu. Not here.
    // (Except for zooming out again, when a match had to begin enlarged.)
    const no = (e) => { if (this.app.inMatch && e.cancelable && !(window.visualViewport?.scale > 1.01)) e.preventDefault(); };
    for (const el of [root, document.getElementById('stage')]) {
      for (const t of ['touchstart', 'touchmove']) el?.addEventListener(t, no, { passive: false });
      for (const t of ['contextmenu', 'selectstart', 'dblclick', 'gesturestart']) el?.addEventListener(t, no);
    }
    addEventListener('keydown', (e) => this.keyDown(e));
    addEventListener('keyup', (e) => this.keyUp(e));
    addEventListener('gamepadconnected', () => { this.padOn = true; });
    navigator.keyboard?.getLayoutMap?.().then((m) => this.french('KeyQ', m.get('KeyQ'))).catch(() => {}); // Chrome knows it, elsewhere the first of these keys tells
    // Turning a phone from one side to the other moves the notch but not the size, so no resize comes.
    addEventListener('orientationchange', () => { this.dirty = true; this.releaseAll(); });
    new ResizeObserver(() => { this.dirty = true; }).observe(root);
  }

  // --- what main.js uses --------------------------------------------------------------

  /** What the player wants right now. The same object every time. */
  read(live) {
    const { app, out } = this, v = app.world.view;
    this.live = live;
    const shown = app.inMatch && v.winner < 0 && (!app.paused || app.resuming > 0);
    this.setStage(!shown ? '' : v.me >= 0 && v.alive ? 'play' : 'watch', v.now);
    if (this.padOn) this.readPad();
    if (this.stage === 'play') this.steer(); else out.mx = out.my = 0;
    out.dash = this.due('dash', v); out.decoy = this.due('decoy', v); out.use = this.due('use', v);
    if (!live) out.mx = out.my = 0; // counting back in: the stick already shows, but nobody runs yet
    if (this.out_ && v.now > this.out_) this.spread(false);
    if (this.stage) this.paint(v);
    return out;
  }

  /** dash, decoy or use. Pressed a moment too early, it waits for its time. */
  press(name) {
    const v = this.app.world.view;
    if (this.wait(name, v) > EARLY) { this.play(this[name].no); return; }
    this.asked[name] = v.now || 1e-6;
    this.app.buzz(12);
  }

  /** The four faces come out, or go back in. */
  spread(on) { this.out_ = on ? this.app.world.view.now + 4 : 0; this.root.classList.toggle('moody', !!on); this.dirty = true; }
  feel(n) { this.spread(false); this.app.world.emote(n); this.app.buzz(10); }

  setSide(swapped) { this.swap = !!swapped; this.root.classList.toggle('swap', this.swap); this.dirty = true; this.releaseAll(); }

  /** Let go of everything: the page lost touch with the fingers and will never hear them lift. */
  releaseAll() {
    this.fingers.clear(); this.thumb = null;
    this.held.length = 0; this.kx = this.ky = 0; this.down.clear();
    for (const k of this.keys) k.letGo();
    this.asked.dash = this.asked.decoy = this.asked.use = 0;
    this.rest();
  }

  // --- what is possible ---------------------------------------------------------------------

  /** Seconds until this could happen. */
  wait(name, v) {
    if (!this.live) return this.app.resuming || 9;
    if (v.phase === COUNT) return v.count;
    if (v.phase !== PLAY || !v.here) return 9;
    if (v.auto) return 0; // any button takes the wheel back
    if (name === 'dash') return Math.max(v.stun, (1 - v.dash) * (v.holding ? DASH_CD_HOLD : DASH_CD));
    if (name === 'decoy') return (1 - v.decoy) * DECOY_CD;
    return !v.action ? EARLY / 2 : v.action.latched ? 9 : 0; // no door yet, but there may be one in a moment
  }

  /** Has the moment come for something that was pressed? */
  due(name, v) {
    const at = this.asked[name];
    if (!at) return false;
    if (this.wait(name, v) <= 0) { this.asked[name] = 0; return true; }
    if (v.now - at > EARLY + 0.05) { this.asked[name] = 0; this.play(this[name].no); }
    return false;
  }

  setStage(stage, now) {
    if (stage === this.stage) return;
    if (this.out_) this.spread(false);
    this.stage = stage; this.since = now; this.root.dataset.stage = stage; this.dirty = true;
    this.stop.el.dataset.kind = this.app.solo ? 'pause' : 'leave';
    if (stage !== 'play') this.releaseAll();
    if (!stage) this.padBits |= CROSS; // a stick still pushed from the match does not move on in the menu
  }

  setDevice(d) {
    if (d === this.device) return;
    this.device = d; this.root.dataset.device = d; this.dirty = true;
    for (const k of this.keys) k.tag.textContent = NAMES[d][k.name] || '';
  }

  play(anim) { if (!this.app.calm) anim.play(); }

  // --- touch ---------------------------------------------------------------------------------

  /** Where everything is. The places themselves are in hud.css; this only looks them up, once after each change. */
  measure() {
    if (!this.dirty) return;
    this.dirty = false;
    const box = this.root.getBoundingClientRect();
    this.w = box.width; this.h = box.height; this.left = box.left; this.top = box.top;
    document.documentElement.style.setProperty('--k', clamp(Math.min(this.w, this.h) / 390, 0.85, 1.15).toFixed(3));
    for (const k of this.keys) {
      const r = k.el.getBoundingClientRect();
      k.x = r.left + r.width / 2 - box.left; k.y = r.top + r.height / 2 - box.top; k.r = r.width / 2;
    }
    const home = this.stick.getBoundingClientRect();
    this.hx = home.left - box.left; this.hy = home.top - box.top; this.drawnX = NaN;
    this.bar = this.roof.getBoundingClientRect().height;
  }

  /** The button under this point: the nearest one, if any is near. */
  under(x, y) {
    let best = null, gap = SLACK;
    for (const k of this.keys) {
      if (!k.r) continue; // not on screen now
      const d = Math.hypot(x - k.x, y - k.y) - k.r;
      if (d < (k === this.stop || k === this.faces || k.name === 'mood' ? SLACK / 2 : gap)) { gap = Math.min(d, gap); best = k; }
    }
    return best;
  }

  stickSide(x, y) { return y > this.bar && (this.swap ? x > this.w / 2 : x < this.w / 2); }

  touch(e) {
    if (!this.stage || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.pointerType !== 'mouse') this.setDevice('touch');
    this.measure();
    const x = e.clientX - this.left, y = e.clientY - this.top;
    const f = { x, y, x0: x, y0: y, far: 0, at: e.timeStamp, key: this.under(x, y), aim: null };
    if (this.stage === 'play' && !f.key) {
      if (this.stickSide(x, y)) { if (!this.thumb) this.grab(f); } else if (y > this.h * 0.45) f.key = this.dash; // anywhere down here is a dash
    }
    if (this.stage === 'watch' && !f.key) f.aim = this.aim(x, y);
    this.fingers.set(e.pointerId, f);
    try { this.root.setPointerCapture(e.pointerId); } catch { /* already gone */ }
    if (!f.key) return;
    f.key.hold(true);
    if (f.key === this.faces) this.spread(!this.out_); else if (this.moods.includes(f.key)) this.feel(this.moods.indexOf(f.key));
    else if (f.key !== this.stop) this.press(f.key.name);
  }

  drag(e) {
    const f = this.fingers.get(e.pointerId), x = e.clientX - this.left, y = e.clientY - this.top;
    if (f) { f.x = x; f.y = y; f.far = Math.max(f.far, Math.hypot(x - f.x0, y - f.y0)); return; }
    // A thumb we let go of (new match, window resized) but which never left the glass takes the stick again.
    if (this.stage !== 'play' || this.thumb || !(e.buttons & 1) || !this.stickSide(x, y) || this.under(x, y)) return;
    const again = { x, y, x0: x, y0: y, far: TAP_PX, at: e.timeStamp, key: null, aim: null };
    this.fingers.set(e.pointerId, again); this.grab(again);
  }

  /** done: lifted on purpose, not taken away by a call or a system gesture. */
  lift(e, done) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    this.fingers.delete(e.pointerId);
    f.key?.hold(false);
    const steering = this.thumb === f, tap = done && f.far < TAP_PX, quick = tap && e.timeStamp - f.at < TAP_MS;
    if (steering) { this.thumb = null; this.rest(); }
    if (f.key === this.stop) { if (done && this.under(f.x, f.y) === this.stop) this.app.pause(); } // slide off to change your mind
    else if (steering) { if (quick) this.press('dash'); }
    else if (tap && this.stage === 'watch') this.poke(f);
  }

  grab(f) {
    this.thumb = f; this.bx = clamp(f.x, EDGE, this.w - EDGE); this.by = clamp(f.y, EDGE, this.h - EDGE);
    this.stick.classList.add('on');
  }

  rest() { this.stick.classList.remove('on'); this.ring.style.transform = this.knob.style.transform = ''; this.drawnX = NaN; }

  /** Thumb, else keys, else gamepad: a direction with a length of 0 to 1. A thumb (or a mouse button) that only rests there stops nobody. */
  steer() {
    const f = this.thumb, o = this.out;
    let x = 0, y = 0, k = 0;
    if (f) {
      x = f.x - this.bx; y = f.y - this.by;
      let d = Math.hypot(x, y);
      if (d > LEASH) { this.bx = f.x - x / d * LEASH; this.by = f.y - y / d * LEASH; }
      this.bx = clamp(this.bx, EDGE, this.w - EDGE); this.by = clamp(this.by, EDGE, this.h - EDGE);
      x = f.x - this.bx; y = f.y - this.by; d = Math.hypot(x, y);
      k = f.far < 3 ? 0 : clamp((d - DEAD) / (FULL - DEAD), 0, 1); // landing near the edge is not an order to run there
      if (k > 0) this.setDevice('touch'); // steering with the mouse shows the stick too
      this.drawStick(f);
    }
    if (!k && (this.kx || this.ky)) { x = this.kx; y = this.ky; k = 1; }
    if (!k && (this.px || this.py)) { x = this.px; y = this.py; k = Math.min(1, Math.hypot(x, y)); }
    if (k > 0) { const a = snap(Math.atan2(y, x)); o.mx = Math.cos(a) * k; o.my = Math.sin(a) * k; } else o.mx = o.my = 0;
  }

  drawStick(f) {
    this.measure();
    const x = Math.round(f.x), y = Math.round(f.y);
    if (x === this.drawnX && y === this.drawnY) return;
    this.drawnX = x; this.drawnY = y;
    this.ring.style.transform = `translate(${Math.round(this.bx - this.hx)}px,${Math.round(this.by - this.hy)}px)`;
    this.knob.style.transform = `translate(${Math.round(x - this.hx)}px,${Math.round(y - this.hy)}px)`;
  }

  /** Knocked out, a finger comes down in the arena. The picture runs along with whoever I watch, so what counts is what is under the finger right now. */
  aim(px, py) {
    const { world, gfx } = this.app, v = world.view;
    if (!gfx) return null;
    const at = gfx.unproject(px, py, { x: 0, y: 0, thing: 0, slot: -1, near: 0.9 });
    at.thing = toThing(v.level, at.x, at.y);
    for (const c of v.chars) {
      const d = Math.hypot(c.x - at.x, c.y - 0.35 - at.y); // people tap the body, and that stands above the floor
      if (c.alive && !c.decoy && d < at.near) { at.near = d; at.slot = c.slot; }
    }
    return at;
  }

  /** ...and up again: meddle with the door, tape or boxes there, or watch that courier, or move on to the next one. */
  poke(f) {
    const { world } = this.app, v = world.view, at = f.aim;
    if (v.now - this.since < LINGER) return;
    const person = !!at && at.slot >= 0;
    if (at && !(person && at.near < at.thing) && world.meddle(at.x, at.y)) {
      this.mark.style.transform = `translate(${f.x0}px,${f.y0}px)`; this.ripple.play(); this.app.buzz(25);
    } else if (person) {
      const live = v.chars.filter(c => c.alive && !c.decoy), i = live.findIndex(c => c.slot === at.slot);
      if (i >= 0) { world.cycleFocus(i - live.findIndex(c => c.slot === v.focus)); this.app.buzz(8); }
    } else if (!at || at.thing > 0.8) world.cycleFocus(1); // a door that is not ready yet is no reason to look elsewhere
  }

  // --- keys ----------------------------------------------------------------------------------

  keyDown(e) {
    const run = STEER[e.code], does = DOES[e.code], menu = !!this.app.screens.top;
    if (e.code === 'Tab' && this.live && !menu) e.preventDefault(); // it lies next to Q, and would take the keys away to the browser's own buttons
    if ((!run && !does) || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    this.french(e.code, e.key);
    if (menu && !run) return; // "Leave the match?" lies over a match that goes on: Space and Enter belong to its buttons
    if (this.live) e.preventDefault(); // Space must not press the last button again, nor the arrows scroll
    if (!this.stage || this.down.has(e.code) || (e.repeat && !(run && this.stage === 'play'))) return; // a direction still held when a match begins counts
    this.down.add(e.code);
    this.setDevice('keys');
    if (!run) this.command(does, true);
    else if (this.stage === 'play') { this.held.push(e.code); this.sumKeys(); } else if (run[0]) this.app.world.cycleFocus(run[0]);
  }

  keyUp(e) {
    if (e.key === 'Meta') this.releaseAll(); // while Command is down a Mac does not say which keys come up
    const i = this.held.indexOf(e.code);
    if (i >= 0) { this.held.splice(i, 1); this.sumKeys(); }
    if (this.down.delete(e.code)) this.command(DOES[e.code], false);
  }

  /** One letter in another place gives a French keyboard away: from now on show what its keys say. */
  french(code, letter) {
    if (!FRENCH[code] || letter?.toUpperCase() !== FRENCH[code]) return;
    Object.assign(PRINTED, FRENCH); NAMES.keys.decoy = PRINTED.KeyQ;
    for (const k of this.keys) k.tag.textContent = NAMES[this.device][k.name] || '';
  }

  /** Of two opposite keys the later one wins, so reversing never passes through standing still. */
  sumKeys() {
    this.kx = this.ky = 0;
    for (const c of this.held) { const [x, y] = STEER[c]; if (x) this.kx = x; if (y) this.ky = y; }
  }

  /** A named key or gamepad button went down or came up. */
  command(name, on) {
    const { app } = this;
    if (name === 'dash' || name === 'decoy' || name === 'use') { this[name].hold(on); if (on && this.stage === 'play') this.press(name); return; }
    if (!on) return;
    if (name === 'pause' && this.live) app.pause();
    if (name === 'sound') { app.set('sound', !app.store.data.sound); app.hud.tell(app.store.data.sound ? 'Sound on' : 'Sound off'); }
    if (name === 'again') app.hud.confirm();
    if (/^m\d$/.test(name) && this.stage === 'play') this.feel(+name[1]);
  }

  // --- gamepad ---------------------------------------------------------------------------------

  readPad() {
    let pad = null, bits = 0, k = 0;
    try { for (const g of navigator.getGamepads()) if (g?.connected) { pad = g; break; } } catch { /* not allowed in this frame */ }
    this.px = this.py = 0;
    if (pad) {
      const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0, tilt = Math.hypot(ax, ay);
      k = clamp((tilt - 0.25) / 0.35, 0, 1); // worn sticks never quite rest in the middle
      if (k > 0) { this.px = ax / tilt * k; this.py = ay / tilt * k; }
      for (let i = 0; i < PAD.length; i++) for (const n of PAD[i]) { const b = pad.buttons[n]; if (b && (b.pressed || b.value > 0.5)) bits |= 1 << i; }
      if (bits & CROSS) { this.px = (bits & RIGHT ? 1 : 0) - (bits & LEFT ? 1 : 0); this.py = (bits & DOWN ? 1 : 0) - (bits & UP ? 1 : 0); }
    }
    if (!this.stage && k === 1 && !(bits & CROSS)) bits |= Math.abs(this.px) > Math.abs(this.py) ? (this.px < 0 ? LEFT : RIGHT) : this.py < 0 ? UP : DOWN; // in the menus the stick is a cross
    if ((bits || k > 0) && this.stage) this.setDevice('pad');
    const changed = bits ^ this.padBits, fresh = changed & bits;
    this.padBits = bits;
    if (!changed) return;
    if (changed & DASH) this.command('dash', !!(bits & DASH));
    if (changed & DECOY) this.command('decoy', !!(bits & DECOY));
    if (changed & USE) this.command('use', !!(bits & USE));
    if (fresh & START) { if (this.live) this.app.pause(); else if (this.app.paused) this.app.resume(); }
    const { screens } = this.app;
    if (screens.top) { // a menu, or a sheet over a party's match, which goes on underneath
      if (fresh & CROSS) screens.walk(fresh & (LEFT | UP) ? -1 : 1); else if (fresh & DASH) screens.press(); else if (fresh & DECOY) screens.back();
      return;
    }
    if (this.stage !== 'watch') return;
    if (fresh & DASH) this.command('again', true);
    if (fresh & (LEFT | RIGHT)) this.app.world.cycleFocus(fresh & LEFT ? -1 : 1);
  }

  // --- how the buttons look -----------------------------------------------------------------------

  paint(v) {
    this.measure();
    if (this.stage !== 'play') return;
    const { dash, decoy } = this, able = v.phase === PLAY && v.here;
    if (dash.show(!able || v.stun > 0 ? 'off' : v.dash >= 1 ? 'ready' : 'wait')) this.play(dash.pop);
    dash.sweep.update(v.dash);
    if (decoy.show(!able ? 'off' : v.decoy >= 1 ? 'ready' : 'wait')) this.play(decoy.pop);
    decoy.sweep.update(v.decoy);
    const a = v.action, kind = !a ? '' : a.latched ? 'set' : a.type;
    if (kind === this.kind) return;
    this.kind = kind; this.use.el.dataset.kind = kind;
    if (kind && kind !== 'set') this.play(this.use.pop);
  }

  /** First match: draw the eye to 'stick', 'dash', 'use' or nothing. */
  teach(name) {
    const el = name === 'stick' ? this.stick : name ? this[name].el : null;
    if (el === this.taught) return;
    this.taught?.classList.remove('teach'); el?.classList.add('teach');
    this.root.classList.toggle('calm', this.app.calm);
    this.taught = el;
  }
}

/** How far is it from here to the nearest door, strip of tape or spot for boxes? */
function toThing(L, x, y) {
  let d = 99;
  for (const g of L.doors) d = Math.min(d, rectDist(g, x, y));
  for (const g of L.traps) d = Math.min(d, rectDist(g, x, y));
  for (const c of L.crates) d = Math.min(d, Math.hypot(c.x - x, c.y - y) - 0.5);
  return d;
}
