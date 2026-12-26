// What lies over the arena during a match: the clock and who is left, the countdown, the hazard tape while you carry
// a bomb, one line of news, first-match coaching, and the card you get once you are out.
//
// Plain DOM. update() compares numbers and writes only what changed; whatever moves, moves by transform and opacity.
// What runs every frame loops by index: for-of leaves a trail of small objects behind.
// Names come from other people, so they only ever go in through textContent.

import * as C from '../shared/const.js';
import { ready, Sweep, PRINTED } from './input.js';

const { EV, COUNT, PLAY } = C;

const BOMB = '<svg class="bomb" viewBox="0 0 24 24" aria-hidden="true"><path class="halo" d="M10 5.5a8.5 8.5 0 1 0 5.2 1.7l1.6-2"/><circle cx="10" cy="14" r="8.5"/><path class="fuse" d="M14.5 7.5 17 4.5"/><circle class="spark" cx="18.5" cy="3.8" r="3.2"/></svg>';
const CROSS = '<svg class="cross" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4.5 20 20M20 4 4.5 19.5"/><path d="M4 4.5 20 20M20 4 4.5 19.5"/></svg>';
const STAMP = '<svg viewBox="0 0 34 40" aria-hidden="true"><path class="edge" d="M2 2h30v36H2z"/><path class="holes" d="M2 2h30v36H2z"/><path class="pic" d="M8 8h18v24H8z"/></svg>';
const HEAD = `<i class="disc"><img alt="" hidden></i>${CROSS}${BOMB}<i class="lives">${STAMP}${STAMP}</i>`;
const DIGIT = `<b><span></span></b>`;
const turnTo = (way, label, d) => `<button type="button" tabindex="-1" data-do="${way}" aria-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;

const MARKUP = `
  <div class="frame"><i></i><i></i><i></i><i></i></div>
  <div class="bar"><div class="side"></div><div class="clock">${DIGIT}${DIGIT}<i class="run"><i></i></i></div><div class="side"></div></div>
  <p class="news"></p>
  <div class="say"><b></b><span></span></div>
  <div class="count"><p></p><b></b></div>
  <div class="card">
    <div class="why"><p class="place"><b></b><small></small></p><strong></strong></div>
    <div class="cam"><span>${turnTo('prev', 'Previous courier', 'M15 4 7 12l8 8')}${turnTo('next', 'Next courier', 'm9 4 8 8-8 8')}</span><p>Watching<strong><i class="who"></i><span></span></strong></p></div>
    <div class="more"><button type="button" tabindex="-1" class="btn main" data-do="again">Play again<kbd></kbd></button><p></p><i class="gauge"><i></i></i></div>
  </div>
  <p class="hint"></p>
  <p class="veil">Click to keep playing</p>`;

// Dry, short, and never the same twice in a row: the slot picks the line.
const HELD = ['held it too long', 'kept the parcel', 'did not pass it on', 'opened it'];
const NEAR = ['stood too close', 'was next to it', 'opened it too'];
const TIPS = {
  run: { touch: 'Drag to run', get keys() { return PRINTED.KeyQ === 'A' ? 'Run: ZQSD or arrows' : 'Run: WASD or arrows'; }, pad: 'Left stick to run', at: 'stick' },
  pass: { touch: 'Run into someone', keys: 'Run into someone', pad: 'Run into someone', at: '' },
  away: { touch: 'Get away from it', keys: 'Get away from it', pad: 'Get away from it', at: '' },
  dash: { touch: 'Dash through boxes', keys: 'Space dashes through boxes', pad: 'A dashes through boxes', at: 'dash' },
  lock: { touch: 'Lock the door', keys: 'E locks the door', pad: 'Y locks the door', at: 'use' },
};
const nth = (n) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');

const TAPE = 18; // px of hazard tape when the bomb ticks its fastest, 10 when it is cool
const ARMED = 0.6; // the card's buttons are deaf this long, so a thumb hammering DASH does not press them
const WHY = 7; // the card says for this long what happened, then makes room for the arena

/** One courier in the top bar. */
class Head {
  constructor() {
    this.el = document.createElement('div'); this.el.className = 'head'; this.el.innerHTML = HEAD;
    this.disc = this.el.querySelector('.disc'); this.img = this.el.querySelector('img');
    this.slot = -1; this.name = ''; this.color = -1; this.hat = -1; this.face = false; this.left = -1; this.bomb = '';
    this.hit = ready(this.el.querySelector('.cross'), [{ transform: 'rotate(-30deg) scale(2.6)', opacity: 0 }, { transform: 'rotate(4deg) scale(.9)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }], { duration: 190, easing: 'ease-in' });
  }

  /** The colour at once, the portrait when there is one. */
  dress(color, hat, url) {
    this.color = color; this.hat = hat;
    this.disc.style.setProperty('--c', C.COLORS[color].hex);
    this.img.hidden = !url; this.face = !!url;
    if (url) this.img.src = url;
  }
}

export class Hud {
  constructor(root, app) {
    this.root = root; this.app = app;
    root.innerHTML = MARKUP;
    const $ = (s) => root.querySelector(s);
    this.frame = $('.frame'); this.clock = $('.clock'); this.digits = this.clock.querySelectorAll('b');
    this.newsEl = $('.news'); this.sayEl = $('.say'); this.countEl = $('.count'); this.hintEl = $('.hint'); this.card = $('.card'); this.veil = $('.veil');
    this.sides = root.querySelectorAll('.side');
    this.place = $('.place'); this.why = $('.why strong'); this.dot = $('.who'); this.watching = $('.cam strong span'); this.more = $('.more p'); this.enter = $('.card kbd');
    this.minute = new Sweep($('.run i'), C.MATCH_TIME, k => `scaleX(${k.toFixed(3)})`);
    this.gauge = new Sweep($('.gauge i'), 300, k => `scaleX(${k.toFixed(3)})`);
    this.shake = ready(this.clock, [0, -2.5, 2, -1, 0].map(a => ({ transform: `scale(1.18) rotate(${a}deg)` })), { duration: 320, easing: 'ease-out' });
    this.stamp = ready(this.sayEl, [{ transform: 'rotate(-13deg) scale(1.9)', opacity: 0 }, { transform: 'rotate(-2deg) scale(.95)', opacity: 1, offset: 0.65 }, { transform: 'rotate(-4deg)', opacity: 1 }], { duration: 170, easing: 'ease-in' });
    this.beat = ready($('.count b'), [{ transform: 'scale(1.7)', opacity: 0 }, { transform: 'scale(.94)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 190, easing: 'ease-in' });

    this.heads = Array.from({ length: C.MAX_PLAYERS }, () => new Head());
    this.headOf = []; // by slot
    this.names = []; // by slot
    this.faces = new Map(); // portraits already made, by colour and hat
    this.told = new Map(); // bomb id -> who I last knew to have it
    this.got = { id: -1, passT: 0, had: 0, by: -1 }; // the bomb I carry or carried last: how long I had had one before, and from whom
    this.outs = { n: 0, holder: -1, other: -1, by: -1 };
    this.done = { run: false, pass: false, away: false, dash: false, lock: false };
    this.turn = -1; this.swap = false; this.nagged = 0; // seconds of tips about doors and boxes so far
    this.pressed = null; this.finger = -1; // the button of the card a finger is on
    root.hidden = true;

    this.away = false;
    addEventListener('blur', () => { this.away = true; });
    addEventListener('focus', () => { this.away = false; });
    this.card.addEventListener('pointerdown', (e) => this.pressCard(e));
    this.card.addEventListener('pointerup', (e) => this.liftCard(e));
    this.card.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  show(on) {
    if (on === !this.root.hidden) return;
    this.root.hidden = !on;
    this.turn = -1; // whatever comes next starts fresh
    this.app.input.teach('');
  }

  update(v, dt) {
    if (this.root.hidden || v.turn < 0) return;
    if (v.turn !== this.turn) this.begin(v);
    if (this.swap !== this.app.input.swap) { this.swap = this.app.input.swap; this.root.classList.toggle('swap', this.swap); }
    this.carry(v);
    for (let i = 0; i < v.events.length; i++) this.event(v.events[i], v);
    if (this.outs.n) this.reportOuts(v);
    this.people(v);
    this.time(v);
    this.counting(v);
    this.knockedOut(v);
    this.speak(v, dt);
    this.expire(v.now);
  }

  /** A new match, or back on screen: forget everything, seat everybody. Me first, so I am always in the same place. */
  begin(v) {
    const { app, root } = this;
    this.turn = v.turn;
    const cast = v.chars.filter(c => !c.decoy).sort((a, b) => (b.slot === v.me) - (a.slot === v.me) || a.slot - b.slot), half = Math.ceil(cast.length / 2);
    this.headOf.length = this.names.length = 0;
    for (const s of this.sides) s.textContent = '';
    cast.forEach((c, i) => {
      const h = this.heads[i];
      h.slot = c.slot; h.left = -1; h.bomb = ''; h.color = -1; h.bot = c.bot;
      h.el.className = 'head' + (c.slot === v.me ? ' me' : ''); h.hit.cancel();
      this.headOf[c.slot] = h; this.call(h, c.name);
      this.sides[i < half ? 0 : 1].append(h.el);
    });
    root.style.setProperty('--n', half);
    root.dataset.stamps = v.stamps;
    this.size = cast.length;
    this.told.clear(); this.got.id = -1; this.outs.n = 0;
    this.secs = -1; this.shown = -1; this.on = null; this.step = -1; this.ticks = -1; this.nextFace = 0;
    this.newsEnd = this.sayEnd = this.goEnd = 0; this.rank = 0; this.queued = '';
    this.newsEl.classList.remove('on'); this.sayEl.classList.remove('on'); this.countEl.classList.remove('on'); this.clock.classList.remove('late');
    this.outAt = 0; this.cardOn = false; this.focus = -1; this.card.classList.remove('on');
    this.resuming = false;
    this.hint = null; this.setHint('', '');
    this.first = app.store.data.played < 3; this.ran = 0; this.tip = ''; this.tipAt = 0; // the very first can be over in ten seconds. What has been done stays done
    this.away = !document.hasFocus();
    this.setVeil(false);
    if (v.phase === PLAY && v.me >= 0 && !app.solo) this.news(v, 'You are in. A bot kept the seat warm', 2);
  }

  /** Names never break across two lines. */
  call(h, name) { h.name = name; this.names[h.slot] = name.replace(/ /g, '\u00a0'); }

  name(slot) { return slot === this.app.world.view.me ? 'you' : this.names[slot] || 'somebody'; }

  /** Whoever sits in that seat; decoys share it, but are not it. */
  charOf(v, slot) { for (let i = 0; i < v.chars.length; i++) { const c = v.chars[i]; if (c.slot === slot && !c.decoy) return c; } return null; }

  /** The bomb somebody is carrying, if they are. */
  bombOn(v, slot) { for (let i = 0; i < v.bombs.length; i++) { const b = v.bombs[i]; if (b.on && b.show === slot) return b; } return null; }

  // --- the bomb in my hands -----------------------------------------------------------------

  carry(v) {
    const mine = this.bombOn(v, v.me);
    const on = !!mine && v.here;
    if (on !== this.on) {
      this.on = on; this.step = -1;
      this.frame.classList.toggle('on', on);
      if (on) { this.tape(TAPE + 6); this.slapAt = v.now + 0.1; this.ticks = mine.ticks; } else this.tape(-8); // slapped on, then it settles
    }
    if (!on) return;
    if (mine.id !== this.got.id || mine.passT !== this.got.passT) { const g = this.got; g.id = mine.id; g.passT = mine.passT; g.had = v.held > 0.1 ? v.held : 0; g.by = mine.giver; }
    const { w, h } = this.app.input;
    if ((mine.step !== this.step || w !== this.w || h !== this.h) && v.now > this.slapAt) { this.step = mine.step; this.tape(10 + (TAPE - 10) * mine.step / C.HEAT_TOP); }
    if (mine.ticks !== this.ticks) { this.ticks = mine.ticks; this.app.buzz(15); }
  }

  /** The strips lie just outside the screen; the whole frame is scaled until `px` of them show. One transform for all four. */
  tape(px) {
    const { w, h } = this.app.input, out = 2 * (TAPE - px);
    this.w = w; this.h = h;
    this.frame.style.transform = `scale(${(1 + out / (w + 16)).toFixed(4)},${(1 + out / (h + 16)).toFixed(4)})`;
  }

  // --- what happened --------------------------------------------------------------------------

  event(e, v) {
    const me = v.me;
    switch (e.type) {
      case EV.GO: this.go(v.now); break;
      case EV.PASS:
        if (e.to === me) this.mail(v, `From ${this.name(e.from)}`);
        else if (e.from === me) { this.done.pass = true; this.app.buzz([20, 50, 20]); this.say(v, 'done', e.to === this.got.by ? 'Returned to sender' : 'Delivered', `Signed for by ${this.name(e.to)}`, 0.9); }
        break;
      case EV.DROP:
        if (e.slot === me) this.say(v, 'due', 'Bomb for you', 'Landing any moment', C.DROP_TIME - 0.1);
        else this.news(v, `Another bomb, for ${this.name(e.slot)}`, 1);
        break;
      case EV.LAND: if (e.slot === me) this.mail(v, 'No sender'); break;
      case EV.OUT: {
        const o = this.outs;
        if (!o.n) o.holder = o.other = o.by = -1;
        o.n++;
        if (e.slot === me) { this.outAt = v.now; this.explain(e, v); this.app.buzz([90, 50, 180]); }
        if (e.blast) { o.other = e.slot; o.holder = e.by; } else { o.holder = e.slot; o.by = e.by; }
        break;
      }
      case EV.HURT:
        if (e.slot === me) { this.say(v, 'info', 'One stamp left', this.cause(e, v), 1.9); this.app.buzz([90, 50, 90]); } else this.news(v, `${this.name(e.slot)} is down to one stamp`, 2);
        break;
      case EV.POP:
        if (e.slot === me && e.by >= 0) this.news(v, `${this.name(e.by)} fell for your decoy`, 2);
        else if (me >= 0 && e.by === me) { this.news(v, `Fell for ${this.name(e.slot)}'s decoy`, 2); this.app.buzz(60); } // I ran into somebody and still have it: say why
        break;
      case EV.SNARE:
        if (me >= 0 && e.slot === me) { this.news(v, `Stuck on ${this.name(e.owner)}'s tape`, 2); this.app.buzz(60); } // the thumb pushes and nothing happens
        else if (e.owner === me && e.slot >= 0) this.news(v, `${this.name(e.slot)} is stuck on your tape`, 2);
        break;
      case EV.POWER:
        if (e.slot === me) { this.news(v, ['Speed boost! Run!', 'Shield up! It stops one bomb', e.hit.length ? `Froze ${e.hit.length === 1 ? this.name(e.hit[0]) : e.hit.length}` : 'Nobody close enough to freeze'][e.kind], 2); this.app.buzz([15, 30, 15]); this.done.power = true; }
        else if (me >= 0 && e.hit.indexOf(me) >= 0) { this.news(v, `${this.name(e.slot)} froze you`, 2); this.app.buzz(80); }
        break;
      case EV.BLOCK:
        if (e.slot === me) { this.say(v, 'done', 'Blocked!', `${this.name(e.by)} keeps the bomb`, 0.9); this.app.buzz([20, 40, 20]); }
        else if (e.by === me) { this.news(v, `${this.name(e.slot)} had a shield`, 3); this.app.buzz(60); }
        break;
      case EV.DUD: this.news(v, 'That one was a dud', 1); break;
      case EV.SMASH: if (e.slot === me) this.done.dash = true; break;
      case EV.LOCK: if (e.slot === me) this.done.lock = true; break;
      case EV.WIN: if (e.slot >= 0) { this.say(v, 'win', 'Last one standing', e.slot === me ? 'Employee of the minute' : this.name(e.slot), 9); if (e.slot === me) this.app.buzz([40, 60, 40, 60, 120]); } break;
      default:
    }
  }

  mail(v, from) { this.say(v, 'mail', 'You\'ve got mail', from, 0.7 + 0.17); this.app.buzz(60); }

  /** Everyone a blast put out, in one line. */
  reportOuts(v) {
    const o = this.outs, me = v.me, n = o.n, alone = n === 1;
    o.n = 0;
    if (alone && (o.holder === me || o.other === me)) return; // my card says it better
    const who = this.name(o.holder);
    const line = o.by === me ? `Your parcel got ${who}${alone ? '' : n === 2 ? ` and ${this.name(o.other)}` : ` and ${n - 1} more`}`
      : o.other < 0 ? `${who} ${HELD[(o.holder + v.turn) % HELD.length]}`
        : alone ? `${this.name(o.other)} ${NEAR[(o.other + v.turn) % NEAR.length]}`
          : `${o.holder === me ? 'You' : who} took ${n === 2 ? this.name(o.other) : n - 1} with ${o.holder === me ? 'you' : 'them'}`;
    this.news(v, line, 3);
    if (v.aliveCount === 2 && this.size > 2) this.queued = 'Two left';
  }

  /** Why I am out, or one stamp down. */
  cause(e, v) {
    if (e.blast) return `Caught in ${this.name(e.by)}'s blast`;
    if (this.got.id < 0) return 'Time ran out';
    const held = Math.max(0, v.held - this.got.had).toFixed(1); // the referee's count, so it is the number on the receipt
    return e.by >= 0 ? `Held it ${held} s, from ${this.name(e.by)}` : `Held it ${held} s, start to finish`;
  }

  explain(e, v) {
    this.place.firstChild.textContent = nth(e.place); this.place.lastChild.textContent = `of ${this.size}`;
    this.why.textContent = this.cause(e, v);
  }

  // --- lines that come and go -------------------------------------------------------------------

  /** One line under the bar. A more important one replaces it, a lesser one is dropped while that is still fresh. */
  news(v, text, rank) {
    if (this.newsEnd > v.now + 1 && rank < this.rank) return;
    this.newsEl.textContent = text; this.newsEl.classList.add('on');
    this.rank = rank; this.newsEnd = v.now + 2.2;
  }

  /** For the controls: "Sound off". */
  tell(text) { this.news(this.app.world.view, text, 1); }

  /** How far down the arena the courier in the picture stands. The camera stops short of the rims, so this tells where on screen that is. */
  row(v) { const c = this.charOf(v, v.focus); return c ? c.y : v.level.h; }

  /** Big, short and only for me. */
  say(v, tone, big, small, secs) {
    const el = this.sayEl;
    el.classList.toggle('low', this.row(v) < 4.5); // up there it would cover me
    el.dataset.tone = tone; el.firstChild.textContent = big; el.lastChild.textContent = small;
    el.classList.add('on'); this.sayEnd = v.now + secs;
    if (this.goEnd) { this.goEnd = 0; this.countEl.classList.remove('on'); } // one big thing at a time
    if (!this.app.calm) this.stamp.play();
  }

  expire(now) {
    if (this.newsEnd && now > this.newsEnd) {
      if (this.queued) { this.newsEl.textContent = this.queued; this.queued = ''; this.newsEnd = now + 2; } else { this.newsEnd = 0; this.newsEl.classList.remove('on'); }
    }
    if (this.sayEnd && now > this.sayEnd) { this.sayEnd = 0; this.sayEl.classList.remove('on'); }
    if (this.goEnd && now > this.goEnd) { this.goEnd = 0; this.countEl.classList.remove('on'); }
  }

  // --- the bar ------------------------------------------------------------------------------------

  people(v) {
    let known = 0, due = 0, bare = null;
    for (let i = 0; i < v.bombs.length; i++) {
      const b = v.bombs[i], c = this.charOf(v, b.show);
      if (!c) continue;
      if (!b.on) { this.told.set(b.id, b.show); due |= 1 << b.show; continue; } // announced to everyone before it lands
      if (!v.fog || c.mine || c.vis > 0.5) this.told.set(b.id, b.show);
      else if (this.told.get(b.id) !== b.show) this.told.set(b.id, -1); // changed hands out of sight
      if (this.told.get(b.id) === b.show) known |= 1 << b.show;
    }
    for (let i = 0; i < v.chars.length; i++) {
      const c = v.chars[i], h = c.decoy ? null : this.headOf[c.slot];
      if (!h) continue;
      const left = c.alive ? c.lives : 0;
      if (left !== h.left) {
        if (h.left > 0 && !left && !this.app.calm) h.hit.play();
        h.left = left; h.el.dataset.left = left;
      }
      const bomb = known >> c.slot & 1 ? 'on' : due >> c.slot & 1 ? 'due' : '';
      if (bomb !== h.bomb) { h.bomb = bomb; h.el.dataset.bomb = bomb; }
      if (c.color !== h.color || c.hat !== h.hat) h.dress(c.color, c.hat, this.faces.get(c.color * 100 + c.hat));
      if (c.name !== h.name) this.call(h, c.name);
      if (c.bot !== h.bot) { // a late arrival took over a bot, or somebody went home and left theirs to one
        h.bot = c.bot;
        if (c.alive && !c.mine && v.phase === PLAY && v.winner < 0) this.news(v, c.bot ? `${this.names[c.slot]} left. A bot carries on` : `${this.names[c.slot]} clocked in`, 1);
      }
      if (!h.face) bare = h;
    }
    // A portrait takes the graphics card a moment, so they are made one by one, and only while there is nothing to dodge.
    if (bare && v.now > this.nextFace && (v.phase === COUNT || !v.alive)) this.portrait(bare, v.now);
  }

  portrait(h, now) {
    const url = this.app.portrait(h.color, h.hat, 96);
    if (url) { this.faces.set(h.color * 100 + h.hat, url); h.dress(h.color, h.hat, url); }
    this.nextFace = now + (url ? 0.08 : 0.4);
  }

  time(v) {
    this.minute.update(v.left / C.MATCH_TIME);
    const s = Math.ceil(v.left);
    if (s === this.secs || v.winner >= 0) return;
    this.secs = s;
    this.digit(this.digits[0], Math.floor(s / 10), s < 10); this.digit(this.digits[1], s % 10, false);
    if (s > 10 || v.phase !== PLAY) return;
    this.clock.classList.add('late');
    if (!this.app.calm) this.shake.play();
    if (s === 10) this.news(v, 'Last ten seconds', 2);
  }

  digit(el, n, none) { el.firstChild.textContent = n; el.classList.toggle('none', none); }

  /** 3, 2, 1 before a match and after a pause. */
  counting(v) {
    const { app } = this, back = app.resuming;
    if (this.resuming && !back && !app.paused && v.phase === PLAY) this.go(v.now);
    this.resuming = back > 0;
    const n = back > 0 ? Math.ceil(back / 0.8) : v.phase === COUNT && !app.paused ? Math.ceil(v.count) : 0;
    if (n === this.shown) return;
    this.shown = n;
    if (!n) { if (!this.goEnd) this.countEl.classList.remove('on'); return; }
    const b = v.bombs[0], mine = !back && !!b && b.slot === v.me, { w, h } = app.input;
    // This is when I look for myself, so it keeps out of the way: above me along the lower rim of the arena, below me anywhere else.
    this.countEl.classList.toggle('low', this.row(v) < v.level.h - (h > w ? 7 : 3));
    this.countEl.firstChild.textContent = back || !b ? 'Back to work' : mine ? 'You have the bomb' : `${this.name(b.slot)} has the bomb`; // the first line a newcomer reads: no jokes about parcels yet
    this.countEl.dataset.mine = mine;
    this.number(n);
  }

  go(now) { this.number('Go'); this.goEnd = now + 0.55; }

  number(text) {
    const b = this.countEl.lastChild;
    b.textContent = b.dataset.text = text; this.countEl.classList.add('on');
    if (!this.app.calm) this.beat.play();
  }

  // --- out of the match -----------------------------------------------------------------------------

  knockedOut(v) {
    const { app, card } = this, watch = v.me < 0;
    const on = v.phase === PLAY && v.winner < 0 && (watch || (!v.alive && this.outAt > 0 && v.now > this.outAt + 0.9));
    if (on !== this.cardOn) {
      this.cardOn = on; this.cardAt = v.now; card.classList.toggle('on', on);
      card.dataset.solo = app.solo; this.extra = this.able = null;
      this.enter.textContent = { keys: 'Enter', pad: 'A' }[app.input.device] || '';
      this.place.classList.toggle('none', watch); card.classList.remove('brief'); this.whyEnd = v.now + WHY;
      if (watch) this.why.textContent = 'You are in from the next match';
    }
    if (!on) return;
    if (v.now > this.whyEnd) { this.whyEnd = Infinity; card.classList.add('brief'); }
    if (v.focus !== this.focus) {
      const c = this.charOf(v, v.focus);
      this.focus = v.focus; this.watching.textContent = v.focus === v.me ? 'the damage' : this.name(v.focus);
      if (c) this.dot.style.background = C.COLORS[c.color].hex;
    }
    // Meddling is for matches where somebody human is still running.
    let mates = false;
    for (let i = 0; i < v.chars.length; i++) { const c = v.chars[i]; if (c.alive && !c.decoy && !c.bot && !c.mine) mates = true; }
    const extra = mates && !watch ? 'meddle' : v.fast ? 'fast' : '';
    if (extra !== this.extra) {
      this.extra = extra; card.dataset.more = extra;
      this.more.textContent = extra === 'meddle' ? `${app.input.device === 'keys' ? 'Click' : 'Tap'} a door, tape or boxes to meddle` : extra ? 'Five times speed' : '';
    }
    const able = v.ghost >= 1;
    if (able !== this.able) { this.able = able; card.dataset.able = able; }
    this.gauge.update(v.ghost);
  }

  /** Pointer events here too: there is no `click` while another thumb still rests on the glass. */
  pressCard(e) {
    this.pressed = this.app.world.view.now - this.cardAt < ARMED ? null : e.target.closest('[data-do]');
    this.finger = e.pointerId;
  }

  liftCard(e) {
    const { app, pressed: b } = this;
    if (!b || e.pointerId !== this.finger) return;
    this.pressed = null;
    const r = b.getBoundingClientRect();
    if (Math.max(r.left - e.clientX, e.clientX - r.right, r.top - e.clientY, e.clientY - r.bottom) > 20) return; // slid off: changed their mind
    app.buzz(10); app.sound.click();
    if (b.dataset.do === 'again') app.again(); else app.world.cycleFocus(b.dataset.do === 'prev' ? -1 : 1);
  }

  /** Enter, or A on a gamepad. */
  confirm() { if (this.cardOn && this.app.solo && this.app.world.view.now - this.cardAt >= ARMED) this.app.again(); }

  // --- above the thumbs --------------------------------------------------------------------------------

  /** One thing at a time: what is wrong, else who is steering, else what a newcomer should try next. */
  speak(v, dt) {
    const { app } = this, s = app.session;
    const status = s?.status ?? 'ok';
    let note = '';
    if (status !== 'ok') note = 'Connection lost. Finding it again';
    else if (v.lost > 1.2) note = s?.kind === 'room' ? 'Waiting for the host' : 'Waiting for the server';
    else if (v.auto && v.winner < 0) note = 'Dispatch is driving. Move to take over';
    const tip = note || !this.first ? '' : this.coach(v, dt), t = TIPS[tip];
    if ((tip === 'lock' || tip === 'dash') && (this.nagged += dt) > 15) this.done.lock = this.done.dash = true; // read often enough
    if (tip !== this.tip) { this.tip = tip; this.tipAt = v.now; app.input.teach(t ? t.at : ''); }
    this.setHint(note || (t ? t[app.input.device] : ''), note ? 'note' : t && (t.at !== 'stick' || app.input.device === 'touch') ? t.at : '');
    this.setVeil(this.away && app.input.device === 'keys' && app.inMatch && !app.paused && v.alive);
  }

  setHint(text, at) {
    if (text === this.hint) return;
    this.hint = text;
    if (text) { this.hintEl.textContent = text; this.hintEl.dataset.at = at; }
    this.hintEl.classList.toggle('on', !!text);
  }

  setVeil(on) { if (on !== this.veiled) { this.veiled = on; this.veil.classList.toggle('on', on); } }

  /** The first matches explain themselves, each thing when it matters and until it has been done once. */
  coach(v, dt) {
    const d = this.done, o = this.app.input.out;
    if (!v.alive || v.winner >= 0) return '';
    if (!d.run) { if (o.mx || o.my) this.ran += dt; if (this.ran > 0.5) d.run = true; return 'run'; }
    if (v.phase !== PLAY || !v.here) return '';
    if (this.on) return d.pass ? '' : 'pass';
    const me = this.charOf(v, v.me);
    if (!d.away) {
      let near = 99;
      for (let i = 0; i < v.chars.length; i++) { const c = v.chars[i]; if (!c.decoy && c.vis > 0.5 && this.bombOn(v, c.slot)) near = Math.min(near, Math.hypot(c.x - me.x, c.y - me.y)); }
      if (this.tip === 'away' && v.now - this.tipAt > 1.2 && near > 6.5) d.away = true; else if (near < (this.tip === 'away' ? 8 : 5.5)) return 'away';
    }
    if (!d.lock && v.action?.type === 'lock' && !v.action.latched) return 'lock'; // latched: pressed already
    if (!d.dash && v.dash >= 1) for (let i = 0; i < v.crates.length; i++) { const b = v.crates[i]; if (b.up && Math.abs(b.x - me.x) < 2.2 && Math.abs(b.y - me.y) < 2.2) return 'dash'; }
    return '';
  }
}
