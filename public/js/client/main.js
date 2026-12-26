// The page. Runs the frame loop, starts and ends sessions, and deals with the phone: sleep, sound permission,
// the back button, the full screen, incoming calls, rotation. Everything on screen is somebody else's job:
//   gfx/index.js  the arena      hud.js  what lies over it during a match      screens.js  menus      audio.js  sound
// They all read the same `view` (see world.js) and talk back through `app`.

import * as C from '../shared/const.js';
import { nextLevel } from '../shared/maps.js';
import { World } from './world.js';
import { SoloSession } from './net/solo.js';
import { Online } from './net/online.js';
import { store } from './store.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { cleanName } from '../shared/party.js';
import { Screens } from './screens.js';
import { Sound } from './audio.js';

const { LOBBY, COUNT, PLAY, RESULTS } = C;
const $ = (id) => document.getElementById(id);
const touch = matchMedia('(pointer: coarse)').matches;
const calmQuery = matchMedia('(prefers-reduced-motion: reduce)');
const seed = () => 1 + Math.floor(Math.random() * 2 ** 31);
const CODE = /^([BCDFGHJKLMNPQRSTVWXZ]{4}|OPEN|OPE[2-5])$/; // the second kind: public parties in a live room
/** The party a link leads to: '#KQNB', or '#m3xk...' from a plain web host. Who sent it may follow: '&by=Ann'. */
const codeIn = (s) => { const c = String(s || '').replace(/^#/, '').split('&')[0], C4 = c.toUpperCase(); return CODE.test(C4) ? C4 : C.SECRET.test(c.toLowerCase()) ? c.toLowerCase() : ''; };
const senderIn = (s) => { try { return cleanName(decodeURIComponent((String(s).match(/&by=([^&]+)/) || [])[1] || '')); } catch { return ''; } };

const world = new World();
let gfx = null;
let session = null; // the match or party you are in; null on the title screen
let paused = false; // solo only
let resumeAt = 0; // counting back in after a pause
let shown = ''; // what the phase last put on screen
let now = performance.now() / 1000, last = 0, frames = 0, lit = false, pace = 1 / 60; // pace: what this display does on average

/** Everything menus, HUD and input may ask for. */
export const app = {
  store, world, touch,
  get gfx() { return gfx; },
  get session() { return session; },
  get inMatch() { return !!session && (world.view.phase === COUNT || world.view.phase === PLAY); },
  get solo() { return session?.kind === 'solo'; },
  get paused() { return paused; },
  /** Seconds until play goes on after a pause, 0 when it is not counting. */
  get resuming() { return resumeAt ? Math.max(0, resumeAt - now) : 0; },
  get calm() { return store.data.calm ?? calmQuery.matches; },
  /** Take the whole screen for matches? null where that is impossible. */
  get full() { return whole.can ? whole.wanted : null; },
  sender: senderIn(location.hash), // who sent that link, if it says so
  invite: codeIn(location.hash), // the party an invite link asked for
  online: null,

  who() { const d = store.data; return { name: d.name, color: d.color, hat: d.hat, trail: d.trail }; },
  setWho(p) { store.set({ ...p, named: p.name !== undefined ? true : store.data.named }); session?.cmd({ k: 'me', ...this.who() }); },
  /** sound, buzz, swap, quality, calm, full */
  set(key, value) {
    store.set({ [key]: value });
    if (key === 'quality') gfx?.setQuality(value);
    if (key === 'calm') gfx?.setCalm(app.calm);
    if (key === 'swap') input.setSide(value);
    if (key === 'sound') sound.setOn(value);
    if (key === 'full') { whole.no = false; if (value) whole.enter(); else whole.leave(); }
  },
  buzz(pattern) { if (store.data.buzz) try { navigator.vibrate?.(pattern); } catch { /* not allowed here */ } },

  // --- starting and stopping -----------------------------------------------------

  /** One tap and you are in a match against bots. The first two matches are smaller, the very first is gentle. */
  play() {
    whole.enter();
    const n = store.data.played, s = store.data.solo;
    begin(new SoloSession({ ...app.who(), size: soloSize(), skill: n === 0 && !s.own ? 0 : s.skill, map: s.map, seed: seed(), easy: n === 0, turn: n }));
  },
  quick() { whole.enter(); return connect({ t: 'quick' }); },
  create() { whole.enter(); return connect({ t: 'create' }); },
  /** make: open the party if nobody is there yet (for links). */
  join(code, make = false) { const c = codeIn(code); if (c) whole.enter(); return c ? connect({ t: 'join', code: c, make }) : Promise.resolve(false); },
  start() { whole.enter(); session?.cmd({ k: 'start' }); },
  again() {
    whole.enter();
    if (app.solo && app.inMatch) { tally(false); app.play(); return; } // knocked out while the bots are still at it: called off, counts as lost
    if (app.solo) session.cmd({ k: 'cfg', size: soloSize(), skill: store.data.solo.skill, map: store.data.solo.map });
    if (app.solo && session.party) session.party.easy = false;
    session?.cmd({ k: 'start' });
  },
  toLobby() { session?.cmd({ k: 'lobby' }); },
  /** Leader only: { size, skill, map, open } */
  cfg(p) { session?.cmd({ k: 'cfg', ...p }); },
  leave() { const to = app.invite; quit(); app.invite = to; screens.show(to ? 'invite' : 'title'); }, // to: a link that came in the middle of a match

  pause() { if (app.solo && app.inMatch && (!paused || resumeAt)) { paused = true; resumeAt = 0; session.paused = true; input.releaseAll(); sound.hush(true); screens.show('pause'); } else if (session && !app.solo) screens.open('leave'); },
  resume() { if (!paused || resumeAt) return; whole.enter(); resumeAt = now + 2.4; screens.show(null); hud.show(true); focusGame(); },

  /** A link that brings a friend here, or '' when only the page around us knows its own address. */
  link(code, by) { return app.online.link(code, by); },
  portrait(color, hat, size) { return gfx?.portrait(color, hat, size) || ''; },
};

/** The first two matches are smaller, unless somebody has set it up by hand. */
const soloSize = () => { const { solo, played } = store.data; return solo.own || played > 1 ? solo.size : played ? 6 : 4; };

const input = new Input($('controls'), app);
const hud = new Hud($('hud'), app);
const screens = new Screens($('screens'), app);
const sound = new Sound(app);
Object.assign(app, { input, hud, screens, sound });
input.setSide(store.data.swap); sound.setOn(store.data.sound);
app.online = new Online(store, () => { if (app.online) screens.onlineChanged?.(); });

function attract() {
  const s = new SoloSession({ attract: true, size: Math.max(6, soloSize()), skill: 1, map: store.data.solo.map, seed: seed(), turn: store.data.played });
  world.attach(s, 'attract');
}

function begin(s) {
  quit(true);
  session = s; shown = ''; paused = false; resumeAt = 0;
  world.attach(s, 'play');
  awake(true); trapBack(); focusGame();
}

function quit(quiet = false) {
  if (session) { session.leave(); session = null; }
  paused = false; resumeAt = 0; shown = '';
  input.releaseAll(); hud.show(false); sound.hush(false); awake(false);
  if (location.hash) setHash('');
  app.invite = '';
  if (!quiet) attract();
}

async function connect(want) {
  if (app.online.state !== 'ready') return false;
  screens.show('joining', want);
  const s = app.online.connect(want, app.who());
  app.connecting = s;
  try { await s.ready; } catch (e) {
    if (app.connecting === s) { app.connecting = null; screens.show(app.invite ? 'invite' : 'title'); screens.notice(s.error || 'That did not work. Try again.'); }
    return false;
  }
  if (app.connecting !== s) { s.leave(); return false; } // gave up waiting
  app.connecting = null;
  begin(s);
  setHash(s.code); store.set({ last: { code: s.code, at: Date.now() } });
  return true;
}
app.cancel = () => { app.connecting?.leave(); app.connecting = null; };

/** The party code lives in the address, so whatever link gets copied leads here. */
function setHash(code) {
  try { history.replaceState(history.state, '', code ? '#' + code : location.pathname + location.search); } catch { /* sandboxed */ }
  if (code && location.hash !== '#' + code) location.hash = code;
}

// --- what is on screen -----------------------------------------------------------------

/** One more match for the record. */
function tally(won) {
  const d = store.data, streak = won ? d.streak + 1 : 0;
  store.set({ played: d.played + 1, wins: d.wins + (won ? 1 : 0), streak, best: Math.max(d.best, streak) });
}

/** Two fingers may enlarge a menu to read it, but nobody can play through a magnifying glass. Safari takes no orders here: there two fingers undo it (input.js). */
function unzoom() {
  const m = document.querySelector('meta[name=viewport]'), was = m?.content;
  if (!was || !(window.visualViewport?.scale > 1.01)) return;
  m.content = was + ', maximum-scale=1'; setTimeout(() => { m.content = was; }, 400);
}

/** Menus and HUD follow the phase the session is in. */
function follow(v) {
  if (!session) return;
  if (session.fatal) { const why = session.error; app.leave(); screens.notice(why || 'Lost the connection.'); return; }
  if (!session.latest || v.phase === undefined) return;
  const want = v.phase === LOBBY ? 'lobby' : v.phase === RESULTS ? 'results' : 'match';
  const key = want + (want === 'lobby' ? '' : v.turn);
  if (key === shown) return;
  shown = key;
  if (want === 'match') { unzoom(); screens.show(null); hud.show(true); input.releaseAll(); focusGame(); awake(true); }
  if (want === 'lobby') { hud.show(false); screens.show('lobby'); }
  if (want === 'results') {
    hud.show(false); input.releaseAll();
    const me = v.scores?.find(r => r[0] === v.me);
    if (me) tally(me[1] === 1);
    if (!app.solo) store.set({ last: { code: session.code, at: Date.now() } });
    screens.show('results');
  }
}

/** The arena of the next match, as things stand. */
function upNext() {
  const { solo, played } = store.data, s = session?.latest;
  if (!s || app.solo) return nextLevel(solo.map, soloSize(), s ? s.turn : played);
  return nextLevel(s.cfg[2], Math.max(C.MIN_PLAYERS, s.cfg[0], s.m.filter(m => !(m[6] & 1)).length), s.turn);
}
let ahead = null; // painted already
/** Paint it while people look at menus, a few milliseconds at a time, instead of during the countdown. */
function paintAhead(v) {
  if (v.phase === RESULTS && session && session.latest.pt < 15) return; // the winner's moment first
  const L = upNext();
  if (L !== ahead && gfx.prepare(L)) ahead = L;
}

const broken = {};
/** One part failing must never stop the game. */
function part(name, fn) {
  try { return fn(); } catch (e) {
    broken[name] = (broken[name] || 0) + 1;
    if (broken[name] === 1) console.error(name, e);
    if (broken[name] === 60 && name === 'picture') flat(e); // no hiccup: couriers or bombs are missing for good, and a plain drawing has them
  }
}

function frame(t) {
  requestAnimationFrame(frame);
  const gap = last ? (t - last) / 1000 : 1 / 60;
  last = t; now = t / 1000; frames++;
  let dt = Math.min(0.1, Math.max(0.001, gap));
  pace += (dt - pace) * 0.05;
  const k = Math.round(pace * 60);
  if (k > 0 && Math.abs(pace - k / 60) < 0.0005 && Math.abs(dt - k / 60) < 0.0025) dt = k / 60; // timer jitter is not motion, but 70 Hz is not 60
  if (resumeAt && now >= resumeAt) { resumeAt = 0; paused = false; if (session) session.paused = false; sound.hush(false); }
  const live = app.inMatch && !paused;
  const inp = part('input', () => input.read(live)) || { mx: 0, my: 0, dash: false, decoy: false, use: false };
  const v = part('world', () => world.frame(now, paused ? 0.0001 : dt, inp)) || world.view;
  part('phase', () => follow(v));
  part('hud', () => hud.update(v, dt));
  part('screens', () => screens.update(v, dt));
  part('sound', () => sound.update(v, dt));
  // Menus do not need every frame: half the drawing, a cooler phone. Except when something happens, which is told only once.
  if (gfx && (app.inMatch || frames % 2 === 0 || gap > 0.025 || v.events.length)) part('picture', () => gfx.draw(v));
  if (!gfx?.ready) ahead = null; else if (!app.inMatch && frames % 2) part('ahead', () => paintAhead(v));
  if (!lit && gfx && (gfx.ready || session)) { lit = true; $('stage').classList.add('lit'); } // painted, or somebody cannot wait
}

// --- the device ---------------------------------------------------------------------------

function focusGame() { try { document.activeElement?.blur?.(); window.focus(); } catch { /* fine */ } }

let lock = null, wakeful = false, asking = false;
/** Keep the screen on, or let it sleep again. The phone may answer late: by then we may not want it any more. */
async function awake(on) {
  wakeful = on;
  if (!on) { const l = lock; lock = null; try { await l?.release(); } catch { /* gone already */ } return; }
  if (lock || asking || document.visibilityState !== 'visible') return;
  const rules = document.featurePolicy || document.permissionsPolicy; // some pages around us do not allow it, and say so loudly
  if (rules?.allowsFeature && !rules.allowsFeature('screen-wake-lock')) return;
  asking = true;
  try {
    const l = await navigator.wakeLock?.request('screen');
    if (l && !wakeful) l.release().catch(() => {});
    else if (l) { lock = l; l.addEventListener('release', () => { if (lock === l) lock = null; }); }
  } catch { /* low battery, or hidden meanwhile */ }
  asking = false;
}

// The whole screen. The browser's bars take a fifth of a phone held sideways, and next to them a thumb that starts at the
// edge means "back". Not on iPhones and iPads unless asked for: there every swipe downwards ends it.
const apple = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const whole = {
  can: !!(document.fullscreenEnabled || document.webkitFullscreenEnabled),
  no: matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches, // it is an app already, or they have left it on purpose
  get on() { return !!(document.fullscreenElement || document.webkitFullscreenElement); },
  get wanted() { return store.data.full ?? (touch && !apple); },
  /** Works only inside a tap. */
  enter() {
    if (!this.can || this.no || this.on || !this.wanted) return;
    const el = document.documentElement;
    try { (el.requestFullscreen || el.webkitRequestFullscreen).call(el, { navigationUI: 'hide' })?.catch?.(() => {}); } catch { /* not here, not now */ }
  },
  leave() {
    if (!this.on) return;
    this.ours = true;
    try { (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {}); } catch { /* gone already */ }
  },
};
for (const type of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(type, () => {
  if (whole.on) return;
  if (whole.ours) { whole.ours = false; return; }
  if (app.solo && app.inMatch) app.pause(); else whole.no = true; // the back button, most likely
});
// Sharing an artifact is a dialog of the page around us: it would open behind a full screen.
addEventListener('click', (e) => { if (e.target.closest?.('claude-share')) whole.leave(); }, true);

/** Android's back button asks before it throws you out of a match. */
function trapBack() {
  const to = codeIn(location.hash);
  if (session && to && to !== session.code) { app.invite = to; app.sender = senderIn(location.hash); } // a link to another party, opened in this tab
  try { if (history.state !== 'in') history.pushState('in', '', location.href); } catch { /* sandboxed */ }
  if (session && !app.solo) setHash(session.code); // going back has undone it
}
addEventListener('popstate', () => {
  if (screens.back?.()) { if (session) trapBack(); return; }
  if (!session) return;
  trapBack();
  if (app.inMatch) app.pause(); else screens.open('leave');
});
addEventListener('hashchange', () => { const c = codeIn(location.hash); if (c && c !== session?.code) { app.invite = c; app.sender = senderIn(location.hash); if (!app.inMatch) { if (session) app.leave(); app.invite = c; screens.show('invite'); } } });

/** Alone, the match waits for you, also while it was counting back in. */
function hold() { if (app.solo && app.inMatch && (!paused || resumeAt)) { resumeAt = 0; paused = false; app.pause(); } }

/** Somebody looks at another app, or is back. */
function seen(hidden) {
  input.releaseAll();
  (session || app.connecting)?.away?.(hidden);
  if (hidden) { sound.sleep(); hold(); } else { last = 0; sound.wake(); session?.wake?.(); if (session) awake(true); }
}
document.addEventListener('visibilitychange', () => seen(document.visibilityState !== 'visible'));
addEventListener('pageshow', (e) => { if (e.persisted) seen(false); }); // brought back whole by the browser's back button
addEventListener('blur', () => {
  input.releaseAll();
  setTimeout(() => { if (!document.hasFocus()) hold(); }, 300); // another window, the notifications, a call. Going full screen may take the focus for a blink
});
addEventListener('online', () => session?.wake?.()); // the signal is back: do not wait for the next try
addEventListener('pagehide', () => { if (session && !app.solo) session.away?.(true); });
addEventListener('resize', () => { input.releaseAll(); gfx?.resize(); });
for (const type of ['click', 'touchend', 'keydown']) addEventListener(type, () => sound.unlock(), { passive: true, capture: true });
calmQuery.addEventListener?.('change', () => gfx?.setCalm(app.calm));

const look = () => ({ quality: store.data.quality, calm: app.calm, touch, onready: () => screens.pictureReady?.(), onfail: flat });
async function picture() {
  try { const { Gfx } = await import('./gfx/index.js'); gfx = new Gfx($('stage'), look()); } catch (e) { flat(e); }
}
/** No WebGL2, or it does not work: a plain drawing from straight above. */
async function flat(why) {
  console.warn('Drawing flat instead.', why);
  // A canvas that has been asked for WebGL cannot draw 2D any more: use a fresh one.
  const old = $('stage'), c = old.cloneNode(false); old.replaceWith(c);
  const { Flat } = await import('./gfx/flat.js'); gfx = new Flat(c, look());
  screens.pictureReady?.();
}

attract();
screens.show(app.invite ? 'invite' : 'title');
requestAnimationFrame(frame);
picture();
// Tapped PLAY before this script had arrived? It counts.
if (window.early === 'play') app.play();

// The page around us may swap in a newer version of the game while it is open: carry on in the same party.
try {
  const hot = window.claude?.hot, goOn = (d) => { const c = codeIn(d?.code); if (c && !app.invite && !session) { app.invite = c; screens.show('invite'); } };
  hot?.snapshot?.(() => ({ code: session && !app.solo ? session.code : '' }));
  if (hot?.ready) hot.ready(goOn); else goOn(hot?.data);
} catch { /* not in an artifact */ }

window.game = app; // for tests and the curious
