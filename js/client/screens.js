// Every menu. One screen at a time (show), sheets that open over it (open), and short messages (notice).
// Each is built once, the first time it is needed, and after that only written to when something changed:
// the arena keeps running underneath. Names come from other people, so they only ever go in as text.

import * as C from '../shared/const.js';
import { LEVELS } from '../shared/maps.js';
import { cleanName } from '../shared/party.js';
import { qrPath } from '../shared/qr.js';
import { PRINTED } from './input.js';
import { drawPower, POWER_NAMES } from './gfx/faces.js';
import { themeOf, blocksOf, PAIRS } from './gfx/themes.js';

const { COLORS, HATS, MAX_PLAYERS, MIN_PLAYERS } = C;
const HAT_NAMES = {
  cap: 'Cap', beanie: 'Beanie', hardhat: 'Hard hat', propeller: 'Propeller', tophat: 'Top hat',
  headphones: 'Headset', crown: 'Crown', chef: 'Chef', cone: 'Cone', cowboy: 'Cowboy',
};
const DEAF_MS = 600, HAMMER_MS = 350; // a thumb still hammering Dash must not press anything on the results
const SMALL_PIC = 112, BIG_PIC = 336; // portrait sizes in real pixels

// --- small helpers -------------------------------------------------------------------------------------

/** h('button.btn.main', { onclick }, 'Play', node...) makes an element. Strings go in as text, never as markup. */
function h(spec, props, ...kids) {
  const [tag, ...names] = spec.split('.');
  const el = document.createElement(tag);
  if (names.length) el.className = names.join(' ');
  for (const k in props) {
    const v = props[k];
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v !== undefined && v !== null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid || kid === 0) el.append(kid);
  return el;
}

/** A drawing from our own markup. */
function draw(box, markup, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="${box}" class="${cls}" aria-hidden="true">${markup}</svg>`;
  return t.content.firstChild;
}

const button = (cls, text, onclick, props) => h('button.btn' + cls, { type: 'button', onclick, ...props }, text);

/** Text and attributes are written only when they change, so callers may call as often as they like. */
function say(el, text) { if (el.said !== text) { el.said = text; el.textContent = text; } }
function mark(el, name, value) { if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value); }
function flag(el, name, on) { if (el[name] !== on) el[name] = on; } // hidden, disabled

const SKILLS = [[0, 'Easy'], [1, 'Normal'], [2, 'Hard']];
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th');
const secs = (tenths) => (tenths / 10).toFixed(1);

/** Copies text; has to run inside a tap. False when the browser will not have it. */
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* plain http and some frames have no clipboard */ }
  const t = h('textarea.sr', { readonly: true }, text);
  document.body.append(t);
  t.select(); t.setSelectionRange(0, text.length); // the second for iPhones
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* nothing left to try */ }
  t.remove();
  return ok;
}

/** A code for a phone's camera, or null if there is no address or it is too long for one. */
function scannable(url) {
  const p = url ? qrPath(url) : null;
  return p && draw(`0 0 ${p.size} ${p.size}`, `<path d="${p.d}"/>`, 'qr');
}

// --- drawings ------------------------------------------------------------------------------------------
// The courier, the bomb and the spark are drawn in index.html; these put them into little scenes.

const INK = '#1d1646';
const ICONS = {
  close: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/>',
  pencil: '<circle cx="12" cy="12" r="12" fill="#1d1646"/><path d="M6.5 17.5l1-4.2 6.7-6.7 3.2 3.2-6.7 6.7z" fill="#ffffff"/>',
};
const icon = (name) => draw('0 0 24 24', ICONS[name]);

const ARMS = {
  up: 'M-30 -82C-64 -104 -73 -150 -64 -226M30 -82C64 -104 73 -150 64 -226',
  wide: 'M-30 -80C-56 -84 -74 -104 -92 -138M30 -80C56 -84 74 -104 92 -138',
  run: 'M-30 -78C-52 -70 -66 -60 -80 -40M30 -78C52 -74 66 -84 82 -100',
  down: 'M-32 -76C-50 -66 -56 -52 -56 -34M32 -76C50 -66 56 -52 56 -34',
};
const HANDS = { up: [-64, -230, 64, -230], wide: [-95, -143, 95, -143], run: [-83, -36, 86, -104], down: [-56, -28, 56, -28] };
const MOUTHS = { smile: '<path d="M-8 -87Q3 -78 14 -87" fill="none" stroke-width="5"/>', oh: `<ellipse cx="3" cy="-84" rx="7" ry="8" fill="${INK}" stroke="none"/>` };

/** A courier standing at x, y. pose: a key of ARMS. */
function guy(x, y, size, color, pose = 'down', lean = 0, mouth = 'smile') {
  const [ax, ay, bx, by] = HANDS[pose];
  return `<g transform="translate(${x} ${y}) rotate(${lean}) scale(${size})" color="${color}" stroke="${INK}" stroke-width="7" stroke-linecap="round">`
    + `<path d="${ARMS[pose]}" fill="none" stroke-width="35"/><path d="${ARMS[pose]}" fill="none" stroke="currentColor" stroke-width="21"/>`
    + `<use href="#art-courier"/>${MOUTHS[mouth]}<circle cx="${ax}" cy="${ay}" r="16" fill="#fff"/><circle cx="${bx}" cy="${by}" r="16" fill="#fff"/></g>`;
}
const bomb = (x, y, size, turn = 0) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${size})"><use href="#art-bomb"/><use href="#art-spark" transform="translate(252 -90)"/></g>`;
const carton = (x, y, size, turn = 0) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${size})" stroke="${INK}" stroke-width="3" stroke-linejoin="round"><path d="M-20 -14L-14 -24H26L20 -14Z" fill="#ffd08a"/><path d="M20 -14L26 -24V8L20 18Z" fill="#d9822b"/><path d="M-20 -14H20V18H-20Z" fill="#ffb347"/><path d="M-5 -14H5V-2H-5Z" fill="#fff0d0" stroke-width="2"/></g>`;
const whoosh = (x, y, n = 3, len = 16) => `<path d="${Array.from({ length: n }, (_, i) => `M${x + (i % 2) * 5} ${y + i * 11}h${-len + (i % 2) * 4}`).join('')}" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>`;

const [BLUE, , PINK, YELLOW, PURPLE, , , , LIME, ORANGE] = COLORS.map(c => c.hex);
const SCENES = {
  give: whoosh(26, 42) + guy(58, 94, 0.34, BLUE, 'up', 9) + bomb(72, 11, 0.17, 6) + guy(122, 94, 0.34, YELLOW, 'wide', 7, 'oh'),
  tick: `<g fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"><path d="M34 34Q24 56 34 78M20 28Q6 56 20 84M116 40Q124 58 116 78M130 34Q142 58 130 84"/></g>` + bomb(74, 60, 0.3),
  dash: carton(28, 78, 0.92, -28) + carton(112, 28, 0.8, 24) + carton(136, 80, 0.9, 12) + whoosh(38, 34) + guy(84, 92, 0.36, ORANGE, 'run', 16),
  lock: `<path d="M12 8H92V94H12Z" fill="#d9822b" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/><path d="M22 18H82V94H22Z" fill="#2f7bff" stroke="${INK}" stroke-width="3"/><path d="M22 33H82M22 48H82M22 63H82M22 78H82" stroke="#1b3fa8" stroke-width="3"/><g stroke="${INK}" stroke-width="3.5"><path d="M42 54V45a10 10 0 0 1 20 0v9" fill="none" stroke-width="9"/><path d="M42 54V45a10 10 0 0 1 20 0v9" fill="none" stroke="#e9e5fb"/><rect x="35" y="52" width="34" height="27" rx="5" fill="#ffc62b"/></g><circle cx="52" cy="64" r="4" fill="${INK}"/><path d="M52 64v8" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>` + guy(126, 94, 0.34, LIME, 'run', 8),
  hide: `<g fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="1 8"><path d="M43 32Q58 58 43 88M57 20Q79 58 57 98"/></g>` + bomb(22, 62, 0.18) + guy(121, 94, 0.36, PINK, 'down') + `<path d="M78 12L86 4H112L104 12Z" fill="#ffd08a" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/><path d="M104 12L112 4V86L104 95Z" fill="#d9822b" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/><path d="M78 12H104V95H78Z" fill="#ffb347" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>`,
  pads: [36, 122].map(x => `<g stroke="${INK}"><ellipse cx="${x}" cy="80" rx="34" ry="15" fill="#fff" stroke-width="3.5"/><ellipse cx="${x}" cy="80" rx="23" ry="9.5" fill="#fff" stroke="#0f7fb5" stroke-width="7"/></g><ellipse cx="${x}" cy="80" rx="8" ry="3.4" fill="#0f7fb5"/>`).join('') + guy(122, 82, 0.34, BLUE, 'wide') + `<path d="M36 60C38 6 72 2 86 24" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-dasharray="7 8"/><path d="M76 20L89 29L91 13Z" fill="${INK}" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`,
  tape: `<path d="M8 73H152V95H8Z" fill="${PURPLE}" stroke="${INK}" stroke-width="3.5"/><path d="${Array.from({ length: 6 }, (_, i) => `M${14 + i * 24} 74h9l9 10l-9 10h-9l9 -10z`).join('')}" fill="${INK}"/>` + guy(80, 90, 0.36, YELLOW, 'wide', -9, 'oh') + `<path d="M64 86Q60 92 56 95M98 85Q102 91 108 94" stroke="#ffffff" stroke-width="4" stroke-linecap="round" fill="none"/>`,
  decoy: `<path d="M44 58L22 95H50Z" fill="#d9822b" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>` + guy(54, 94, 0.36, '#ffb347', 'up', -3) + `<path d="M40 60l28 -4M46 74l20 2" stroke="#d9822b" stroke-width="3"/>` + whoosh(104, 52, 3, 12) + guy(132, 94, 0.3, BLUE, 'run', 14),
};

/** An arena as a floor plan, straight from the map. */
function plan(L) {
  const cells = (test) => { // one rectangle per run of cells, so the drawing stays small
    let d = '';
    for (let y = 0; y < L.h; y++) for (let x = 0, w; x < L.w; x += w + 1) { w = 0; while (x + w < L.w && test(y * L.w + x + w)) w++; if (w) d += `M${x} ${y}h${w}v1h${-w}z`; }
    return d;
  };
  const rects = (list) => list.map(g => `M${g.x0} ${g.y0}H${g.x1}V${g.y1}H${g.x0}z`).join('');
  const t = themeOf(L), blocks = blocksOf(L), walls = [t.wall].flat(), side = [t.side].flat(), wall = (i, k) => L.cell[i] === C.WALL && blocks[i] % walls.length === k;
  return draw(`-.6 -.6 ${L.w + 1.2} ${L.h + 1.8}`, `<path d="${cells(i => L.cell[i] === C.FLOOR)}" fill="${t.floor}"/><path d="${cells(i => L.belt[i] > 0)}" fill="#5b5550"/><path d="${cells(i => L.trap[i] >= 0)}" fill="#fff" opacity=".7"/>`
    + `<path d="${cells(i => L.crate[i] >= 0)}" fill="#c98f4e"/><path d="${rects(L.doors)}" fill="#3f86dd"/>${L.pads.map(p => `<circle cx="${p.x}" cy="${p.y}" r="1" fill="#fff"/><circle cx="${p.x}" cy="${p.y}" r=".72" fill="${PAIRS[p.pair]}"/>`).join('')}`
    + walls.map((_, k) => `<path d="${cells(i => wall(i, k))}" transform="translate(0 .7)" fill="${side[k % side.length]}"/>`).join('') + walls.map((color, k) => `<path d="${cells(i => wall(i, k))}" fill="${color}"/>`).join(''), 'plan');
}

// --- controls --------------------------------------------------------------------------------------------
// Each returns an element with set(value); pick(value) is called when somebody changes it.

function segments(label, options, pick) {
  const el = h('div.seg', { role: 'group', 'aria-label': label });
  const all = options.map(([value, text]) => { const b = h('button', { type: 'button', onclick: () => { el.set(value); pick(value); } }, text); b.value = value; el.append(b); return b; });
  el.set = (value) => { for (const b of all) mark(b, 'aria-pressed', b.value === String(value)); };
  return el;
}

function stepper(label, pick) {
  const out = h('output'), less = h('button', { type: 'button', 'aria-label': 'Fewer ' + label, onclick: () => go(-1) }, '\u2212'), more = h('button', { type: 'button', 'aria-label': 'More ' + label, onclick: () => go(1) }, '+');
  const el = h('div.step', { role: 'group', 'aria-label': label }, less, out, more);
  let v = 0, lo = 0, hi = 0;
  const go = (by) => { const n = Math.max(lo, Math.min(hi, v + by)); if (n !== v) { el.set(n, lo, hi); pick(n); } };
  el.set = (value, min, max) => { v = value; lo = min; hi = max; say(out, String(v)); flag(less, 'disabled', v <= lo); flag(more, 'disabled', v >= hi); };
  return el;
}

function toggle(text, hint, pick) {
  const b = h('button.switch', { type: 'button', role: 'switch', 'aria-label': text, onclick: () => { const on = b.getAttribute('aria-checked') !== 'true'; el.set(on); pick(on); } });
  const el = h('div.row', null, h('span', { onclick: () => b.click() }, h('b', null, text), hint && h('small', null, hint)), b);
  el.set = (on) => mark(b, 'aria-checked', !!on);
  return el;
}

function arenas(pick) {
  const el = h('div.arenas', { role: 'group', 'aria-label': 'Arena' });
  const all = [['auto', 'Auto', () => h('span.plan.any', null, '?')], ...LEVELS.map(L => [L.id, L.name, () => plan(L), themeOf(L).sky])].map(([id, name, picture, sky]) => {
    const b = h('button', { type: 'button', style: `--sky:${sky || '#2f7bff'}`, onclick: () => { el.set(id); pick(id); } }, picture(), h('span', null, name));
    b.value = id; el.append(b);
    return b;
  });
  el.set = (id) => { for (const b of all) mark(b, 'aria-pressed', b.value === id); };
  return el;
}

const setting = (text, control) => h('div.row', null, h('b', null, text), control);

/** What still has to happen before a trail is yours. */
const price = (i) => { const t = C.TRAILS[i]; return t.wins ? `Win ${plural(t.wins, 'match', 'matches')}` : `Play ${plural(t.played, 'match', 'matches')}`; };
const coin = (kind) => { const c = document.createElement('canvas'); c.width = c.height = 112; const g = c.getContext('2d'); g.translate(56, 56); drawPower(g, kind, 54); return c; };

/** A dash from left to right, on a canvas of 176 by 88. */
function drawTrail(g, i) {
  const dot = (x, y, r, color) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = color; g.fill(); }, wave = (n) => Math.sin(n * 2.4);
  if (i === 5) ['#ff4d5e', '#ff9a2e', '#ffe03a', '#3ddc72', '#35a8ff', '#b060ff'].forEach((c, k) => { g.fillStyle = c; g.beginPath(); g.roundRect ? g.roundRect(14, 17 + k * 9, 118, 9.5, 4) : g.rect(14, 17 + k * 9, 118, 9.5); g.fill(); });
  else for (let n = 0; n < 11; n++) {
    const x = 18 + n * 11, y = 44 + wave(n) * 20, s = 0.45 + n / 18;
    if (i === 0) dot(x, y * 0.5 + 32, 15 * s, '#c9c3e8');
    if (i === 1) { g.beginPath(); for (let k = 0; k < 10; k++) { const r = (k % 2 ? 6 : 14) * s, a = k * Math.PI / 5 + n; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.closePath(); g.fillStyle = '#ffc21c'; g.strokeStyle = INK; g.lineWidth = 2; g.fill(); g.stroke(); }
    if (i === 2) { dot(x, y, 12 * s, '#9fdcff'); dot(x - 3 * s, y - 4 * s, 3.5 * s, '#fff'); }
    if (i === 3) { dot(x, y * 0.6 + 18, 21 * s, '#ff5a1c'); dot(x + 3, y * 0.6 + 18, 13 * s, '#ffc21c'); }
    if (i === 4) { g.save(); g.translate(x, y); g.rotate(n); g.beginPath(); g.ellipse(0, 0, 13 * s, 7 * s, 0, 0, 7); g.fillStyle = n % 3 ? '#ff8fbe' : '#ffc9df'; g.fill(); g.restore(); }
  }
  dot(150, 44, 20, INK); dot(150, 44, 16, '#2f7bff');
}

// --- the screens ----------------------------------------------------------------------------------------
// make(ui) returns { el, main, show(data), update(view, dt), online(), fresh(), back() }, all but el optional.
//   main: what Enter presses     fresh: a sheet over it was closed     back: the phone's back button, or Escape

const MAKE = {
  title(ui) {
    const el = ui.root.querySelector('.title'), face = ui.face(el.querySelector('.portrait')), name = el.querySelector('.name');
    const { app } = ui, fresh = () => { const w = app.who(); face.set(w.color, w.hat); say(name, w.name); };
    // Next to the invite: the way back into the party I just left, or into one that is open to all.
    let go = () => {}, looked = -9;
    const near = button('.wide', '', () => go()), blue = el.querySelector('.blue');
    near.hidden = true; const pair = h('div.pair'); blue.replaceWith(pair); pair.append(blue, near);
    const look = () => {
      if (near.matches(':active') || blue.matches(':active')) return; // nothing moves under a finger
      const back = app.online?.state === 'ready' ? app.store.recent() : '', all = app.online?.state === 'ready' && !back ? app.online.parties().filter(p => p.n < p.max) : [];
      if (back) { say(near, 'Back to party'); go = () => app.join(back, true); }
      else if (all.length === 1) { say(near, all[0].host ? `Join ${all[0].host}'s party` : 'Join the open party'); go = () => app.join(all[0].code); }
      else if (all.length) { say(near, `${all.length} open parties`); go = () => ui.show('friends'); }
      flag(near, 'hidden', !back && !all.length);
    };
    return { el, main: el.querySelector('.main'), show() { fresh(); look(); }, fresh, online: look, update(view) { if (view.now - looked > 0.5 || view.now < looked) { looked = view.now; look(); } } };
  },

  who(ui) {
    const { app } = ui, big = ui.face(h('span.portrait.big'), BIG_PIC);
    const input = h('input', {
      type: 'text', id: 'my-name', maxlength: C.NAME_MAX, autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done',
      oninput: () => { const name = cleanName(input.value); if (name) app.setWho({ name }); },
      onblur: () => { input.value = app.who().name; },
    });
    const look = () => { const m = !app.solo && app.world.view.member; return m && app.session ? { color: m[2], hat: m[3] } : app.who(); };
    const colors = COLORS.map((c, i) => h('button.swatch', { type: 'button', 'aria-label': c.name, style: `background-color:${c.hex}`, onclick: () => { app.setWho({ color: i }); shown = ''; set({ ...look(), color: i }); } }));
    const hats = HATS.map((id, i) => {
      const face = ui.face(h('span.portrait'));
      const b = h('button.hat', { type: 'button', 'aria-label': HAT_NAMES[id], onclick: () => { app.setWho({ hat: i }); set({ ...look(), hat: i }); } }, face.el, h('small', null, HAT_NAMES[id]));
      b.face = face;
      return b;
    });
    const trails = C.TRAILS.map((t, i) => {
      const pic = document.createElement('canvas'), text = h('small'), b = h('button.trail', { type: 'button', onclick: () => { app.setWho({ trail: i }); wear(); } }, pic, text);
      pic.width = 176; pic.height = 88; drawTrail(pic.getContext('2d'), i); b.text = text;
      return b;
    });
    const wear = () => trails.forEach((b, i) => { const got = C.earned(i, app.store.data); flag(b, 'disabled', !got); mark(b, 'aria-pressed', app.who().trail === i); say(b.text, got ? C.TRAILS[i].name : price(i)); });
    let shown = '', seen = null;
    const set = ({ color, hat }) => {
      big.set(color, hat);
      colors.forEach((b, i) => mark(b, 'aria-pressed', i === color));
      hats.forEach((b, i) => { mark(b, 'aria-pressed', i === hat); b.face.set(color, i); });
    };
    return {
      ...ui.sheet('who', 'Your courier', [
        h('div.pass', null, big.el, h('div', null, h('label', { for: 'my-name' }, 'Name'), input)),
        h('div.picks', null, h('div.swatches', { role: 'group', 'aria-label': 'Colour' }, colors), h('div.hats', { role: 'group', 'aria-label': 'Hat' }, hats), h('p.sub', null, 'Dash trail'), h('div.trails', { role: 'group', 'aria-label': 'Dash trail' }, trails)),
      ], [button('.blue.wide', 'Done', () => ui.back())]),
      show() { input.value = app.who().name; seen = null; shown = ''; for (const b of colors) flag(b, 'disabled', false); set(look()); wear(); },
      update(view) { // in a party every colour is worn once: whatever friends wear is taken
        if (!app.session || app.solo || view.members === seen) return;
        seen = view.members;
        const me = view.member?.[0], used = view.members.filter(m => m[0] !== me && !(m[6] & 1)).map(m => m[2]);
        colors.forEach((b, i) => flag(b, 'disabled', used.includes(i)));
        const l = look(), key = l.color + '.' + l.hat;
        if (key !== shown) { shown = key; set(l); }
      },
    };
  },

  help(ui) {
    const card = (scene, text, box = '0 0 160 100') => h('figure', null, draw(box, SCENES[scene]), h('figcaption', null, text));
    const key = (...names) => names.map(n => h('kbd', null, n));
    const row = (name, ...keys) => h('div', null, h('dd', null, keys), h('dt', null, name));
    const thumb = (picture, name, what) => h('p', null, draw('0 0 60 60', picture), h('span', null, name, ' ', what)), one = h('b'), other = h('b');
    const thumbs = h('div.thumbs', null,
      thumb(`<circle cx="30" cy="30" r="25" fill="none" stroke="${INK}" stroke-width="3" stroke-dasharray="6 6"/><circle cx="38" cy="24" r="13" fill="${INK}"/>`, one, 'Drag to run'),
      thumb(`<circle cx="37" cy="36" r="20" fill="${INK}"/><circle cx="12" cy="46" r="9" fill="none" stroke="${INK}" stroke-width="3"/><circle cx="34" cy="9" r="7" fill="none" stroke="${INK}" stroke-width="3"/>`, other, 'Dash, decoy, lock'));
    const keys = h('dl.keys', null, row('Run', key(PRINTED.KeyW, PRINTED.KeyA, 'S', 'D')), row('Dash', key('Space')), row('Lock or arm', key('E')), row('Decoy', key(PRINTED.KeyQ)), row('Pause', key('Esc')));
    return {
      ...ui.sheet('help', 'How to play', [
        h('div.rules', null, card('give', 'Got the bomb? Run into somebody. It is theirs now.', '0 -22 160 120'), card('tick', 'Nobody knows when it goes off. Last one standing wins.', '0 -8 160 120')),
        h('div.powers', null, POWER_NAMES.map((name, i) => h('figure', null, coin(i), h('figcaption', null, h('b', null, name), ['Run faster', 'Stops one bomb', 'Stuns who is near'][i])))),
        h('div.tricks', null, card('dash', 'Dash through boxes'), card('lock', 'Lock doors behind you'), card('hide', 'Stand still behind walls'), card('pads', 'Teleport'), card('tape', 'Arm sticky tape'), card('decoy', 'Send a decoy')),
        ui.app.touch ? [thumbs, matchMedia('(any-pointer: fine)').matches && keys] : keys, // a tablet may have a keyboard and a mouse, a phone has not
      ]),
      show() { const swap = ui.app.store.data.swap; say(one, swap ? 'Right thumb' : 'Left thumb'); say(other, swap ? 'Left thumb' : 'Right thumb'); },
    };
  },

  settings(ui) {
    const { app } = ui, { store } = app, solo = (p) => { store.set({ solo: { ...store.data.solo, own: true, ...p } }); hint(); };
    const size = stepper('couriers', (n) => solo({ size: n })), bots = h('small');
    const skill = segments('Bots', SKILLS, (v) => solo({ skill: v })), arena = arenas((map) => solo({ map, own: store.data.solo.own }));
    const hint = () => say(bots, store.data.solo.own || store.data.played > 1 ? `You and ${plural(store.data.solo.size - 1, 'bot')}` : 'Fewer in your first two'); // see soloSize in main.js
    const switches = [['sound', 'Sound'], navigator.vibrate && app.touch && ['buzz', 'Vibration'], app.full !== null && ['full', 'Full screen'], app.touch && ['swap', 'Left-handed controls', 'Stick on the right, buttons on the left'], ['calm', 'Calm effects', 'No shaking, no flashes']]
      .filter(Boolean).map(([key, text, note]) => { const t = toggle(text, note, (on) => { app.set(key, on); ui.settle(); }); t.key = key; return t; });
    const picture = segments('Picture', [['auto', 'Auto'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']], (v) => app.set('quality', v));
    const sheet = ui.sheet('settings', 'Settings', [
      h('section.solo', null, h('h3', null, 'Solo matches'), h('div.row', null, h('span', null, h('b', null, 'Couriers'), bots), size), setting('Bots', skill), h('b', null, 'Arena'), arena),
      h('section', null, h('h3', null, 'This device'), switches, setting('Picture', picture)),
    ]);
    return {
      ...sheet,
      show() {
        const d = { ...store.data, calm: app.calm, full: app.full }; // these two may follow the device
        size.set(d.solo.size, MIN_PLAYERS, MAX_PLAYERS); skill.set(d.solo.skill); arena.set(LEVELS.some(l => l.id === d.solo.map) ? d.solo.map : 'auto'); hint();
        for (const t of switches) t.set(d[t.key]);
        picture.set(d.quality);
        sheet.el.classList.toggle('mid', !!app.session); // in the middle of a match the sound switch comes first
      },
    };
  },

  leave(ui) {
    const { app } = ui, title = h('h2'), text = h('p');
    const el = h('section.screen.ask', { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Leave' }, h('div.box', null, title, text, h('div.two', null, button('.wide', 'Leave', () => app.leave()), button('.blue.wide', 'Stay', () => ui.back()))));
    return {
      el, main: el.querySelector('.blue'),
      show() {
        const code = app.session?.code;
        say(title, app.inMatch ? 'Leave the match?' : app.solo ? 'Back to the menu?' : 'Leave the party?');
        say(text, app.inMatch ? 'A bot takes over.' : code ? 'You can come back from the first page.' : 'The bots will manage.');
      },
    };
  },

  pause(ui) {
    const { app } = ui, go = button('.main.big.wide', 'Resume', () => app.resume());
    const el = h('section.screen.ask', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Paused' }, h('div.box', null, h('h2', null, 'Paused'), h('p', null, 'The bomb is too.'), go,
      h('div.two', null, button('.wide', 'Settings', () => ui.open('settings')), button('.wide', 'How to play', () => ui.open('help'))), h('button.link', { type: 'button', onclick: () => app.leave() }, 'Leave the match')));
    return { el, main: go, back: () => app.resume() };
  },

  /** Open parties; and where an invitation waits until we know how to go online. */
  friends(ui) {
    const { app } = ui, list = h('ul.parties'), none = h('p.empty', null, 'None right now.');
    const why = h('p');
    const solo = () => button('.main.wide', 'Play solo', () => app.play());
    const states = {
      checking: [h('div.waiting', null, belt(), h('p', { role: 'status' }, h('b', null, 'Looking for the depot...')), h('p.small', null, 'This can take a moment. You can play solo meanwhile.')), solo()],
      off: [h('div.waiting', null, h('span.stamp', null, 'Closed'), why), solo()],
      ready: [list, none],
    };
    const body = h('div'), foot = h('div.two', null, button('.blue.wide', 'Invite a friend', () => app.create()), button('.wide', 'Quick match', () => app.quick()));
    let state = '', polled = 0, seen = '', eager = false; // eager: opens my party as soon as that is possible
    const online = () => {
      const now = app.online?.state || 'checking';
      say(why, app.online?.why || '');
      if (now === 'ready' && eager) { eager = false; app.create(); return; }
      if (now === state) return;
      state = now;
      body.replaceChildren(...states[state]);
      foot.parentNode.hidden = state !== 'ready';
    };
    const poll = () => {
      const all = app.online.parties().slice(0, 20), key = all.map(p => [p.code, p.host, p.n, p.ph].join()).join(';');
      if (key === seen || list.matches(':active')) return; // never swap a button under a finger
      seen = key;
      none.hidden = all.length > 0;
      list.replaceChildren(...all.map(p => h('li', null, h('button', { type: 'button', disabled: p.n >= p.max, onclick: () => app.join(p.code) },
        h('span', null, h('b', null, p.host ? `${p.host}'s party` : 'Open party'), h('small', null, `${p.n} of ${p.max}${p.ph === C.COUNT || p.ph === C.PLAY ? ', playing now' : ''}`)), h('span.go', null, p.n >= p.max ? 'Full' : 'Join')))));
    };
    return {
      ...ui.sheet('friends', 'Parties', [body], [foot], () => ui.show('title')),
      online, back: () => ui.show('title'),
      show(data) { eager = !!data?.eager; polled = 0; online(); },
      update(view) { if (state === 'ready' && view.now - polled > 0.2) { polled = view.now; poll(); } },
    };
  },

  invite(ui) {
    const { app } = ui, face = ui.face(h('span.portrait')), from = h('span'), status = h('p.status', { role: 'status' });
    const name = h('input', {
      type: 'text', maxlength: C.NAME_MAX, 'aria-label': 'Your name', placeholder: 'Your name', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done',
      oninput: () => { const n = cleanName(name.value); if (n) app.setWho({ name: n }); }, onblur: fresh,
    });
    const logo = ui.root.querySelector('.logo').cloneNode(true);
    const go = button('.main.big.wide', 'Join', () => { if (app.online.state === 'ready') app.join(code, true); else { eager = true; online(); } });
    const solo = button('.wide', 'Play solo instead', () => { app.invite = ''; app.play(); });
    const el = h('section.screen.title.invite', { 'aria-label': 'You are invited' },
      h('div.parcel', null, logo),
      h('nav.menu', { 'aria-label': 'Menu' }, h('div.box.card-in', null, h('p', null, h('b', null, from), ' invites you to play'), name), status, go, h('div.two', null, h('button.btn.me', { type: 'button', onclick: () => ui.open('who') }, face.el, 'Change look'), solo)));
    let code = '', eager = false;
    function fresh() { const w = app.who(); face.set(w.color, w.hat); name.value = app.store.data.named ? w.name : ''; } // a name nobody chose looks like a part of the label
    const online = () => {
      const s = app.online?.state || 'checking';
      if (s === 'ready' && eager) { eager = false; app.join(code, true); return; }
      flag(go, 'disabled', s === 'off' || eager);
      say(go, s === 'off' ? 'Closed' : eager ? 'Connecting...' : 'Join');
      say(status, s === 'off' ? app.online.why : eager ? 'Looking for the depot...' : '');
      status.hidden = !status.textContent;
    };
    return {
      el, main: go, online, fresh, back: () => { app.invite = ''; ui.show('title'); },
      show() { code = app.invite; eager = false; say(from, app.sender || 'A friend'); fresh(); online(); },
      update() { // an open party tells us who it is from
        if (app.online?.state !== 'ready' || from.said !== 'A friend') return;
        const host = app.online.parties().find(p => p.code === code)?.host;
        if (host) say(from, host);
      },
    };
  },

  joining(ui) {
    const { app } = ui, title = h('h2'), note = h('p', { hidden: true }), stop = () => { app.cancel(); ui.show(app.invite ? 'invite' : 'title'); };
    const el = h('section.screen.ask', { 'aria-label': 'Joining' }, h('div.box', { role: 'status' }, title, belt(), note, button('.wide', 'Cancel', stop)));
    return {
      el, back: stop,
      show(want) { note.hidden = true; say(title, want?.t === 'create' ? 'Opening your party' : want?.t === 'join' ? 'Joining the party' : 'Finding a party'); },
      update() { // whoever sent the code is still in the chat app, as a rule: their page answers once they look at it again
        const wait = !!app.connecting?.waiting;
        if (wait === note.hidden) { note.hidden = !wait; if (wait) say(note, 'Nobody answers yet. Waiting for whoever sent the link.'); }
      },
    };
  },

  lobby(ui) {
    const { app } = ui, people = h('ul.people'), space = h('li.space'), wait = h('p.wait', { role: 'status' }), note = h('p.small');
    const link = h('input.url', { type: 'text', readonly: true, hidden: true, 'aria-label': 'Invite link' });
    const phone = app.touch && !!navigator.share, SEND = phone ? 'Invite a friend' : 'Copy invite link'; // a phone's own share sheet knows every chat
    const address = () => app.link(app.session?.code, app.who().name);
    const send = button('.blue', SEND, async () => {
      const url = address();
      if (phone) try { await navigator.share({ title: 'Bomb Delivery', text: `${app.who().name} has a bomb for you.`, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
      hand(url, send, SEND);
    });
    const also = h('button.link', { type: 'button', onclick: () => hand(address(), also, 'Copy the link') }, 'Copy the link');
    const hand = async (url, b, text) => {
      if (await copy(url)) { say(b, 'Copied. Now send it'); setTimeout(() => say(b, text), 2200); return; }
      link.value = url; link.hidden = false; link.focus(); link.select(); // the last resort: hold and copy
    };
    const share = ui.root.querySelector('claude-share'); // from the page itself. claude.ai shows it when it can be used
    const scan = button('.scan', '', () => ui.open('scan'), { 'aria-label': 'Show a picture to scan' }), poster = h('div.label.poster');
    const name = h('input', {
      type: 'text', maxlength: C.NAME_MAX, placeholder: 'Your name', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done',
      oninput: () => { const n = cleanName(name.value); if (n) app.setWho({ name: n }); }, onkeydown: (e) => { if (e.key === 'Enter') name.blur(); },
    });
    const called = h('label.called', null, h('span', null, 'Friends see an invitation from'), name); // until they have a name of their own
    const start = button('.main.big.wide', 'Start', () => app.start());
    const size = stepper('couriers', (n) => app.cfg({ size: n })), skill = segments('Bots', SKILLS, (v) => app.cfg({ skill: v }));
    const arena = arenas((map) => app.cfg({ map })), open = toggle('Anyone can join', 'Shows up in the list of open parties', (on) => app.cfg({ open: on }));
    const mix = h('small'), terms = h('section.terms', null, h('div.row', null, h('span', null, h('b', null, 'Couriers'), mix), size), setting('Bots', skill), open, h('b', null, 'Arena'), arena);
    const el = h('section.screen.lobby', { 'aria-label': 'Party' },
      h('div.label.ticket', null, h('div.share', null, called, send, share, scan, also, link, note)),
      poster,
      h('div.box.crew', null, h('div.scroll', null, people, terms)),
      h('div.actions', null, wait, start, h('div.two', null, button('.wide', 'Leave', () => ui.open('leave')), button('.wide', 'Settings', () => ui.open('settings')))));

    const change = h('button.change', { type: 'button', 'aria-label': 'Change your courier', onclick: () => ui.open('who') }, icon('pencil')); // lies over my own tile
    const live = () => app.online?.kind === 'room'; // in an artifact friends need access as well as the address
    const tiles = new Map(); // member id -> tile
    let seen = null, inside = false, news = 0; // news: until when the last arrival counts as new
    const tile = () => {
      const face = ui.face(h('span.portrait')), name = h('b'), role = h('small');
      return { face, name, role, li: h('li', null, face.el, h('span', null, name, role)), until: 0 };
    };
    /** Keeps the tiles in step with the members: [id, name, colour, hat, slot, wins, flags, last]. Runs with every snapshot. */
    const muster = (v) => {
      const mine = v.member?.[0];
      for (const [id, t] of tiles) if (!v.members.some(m => m[0] === id)) { t.li.remove(); tiles.delete(id); }
      v.members.forEach((m, i) => {
        const [id, name, color, hat, , , flags] = m;
        let t = tiles.get(id);
        if (!t) {
          tiles.set(id, t = tile());
          if (inside) { t.li.classList.add('new'); t.until = news = v.now + 4; ui.arrived(name); }
        }
        if (people.children[i] !== t.li) people.insertBefore(t.li, people.children[i] || null);
        t.face.set(color, hat); say(t.name, name);
        t.li.classList.toggle('mine', id === mine); t.li.classList.toggle('off', !!(flags & 3));
        if (id === mine && change.parentNode !== t.li) t.li.append(change);
        say(t.role, flags & 1 ? 'No signal' : flags & 2 ? 'Away' : id === v.leader ? (id === mine ? 'You lead' : 'Leader') : id === mine ? 'You' : t.until > v.now ? 'Just clocked in' : '');
      });
      inside = true;
    };
    return {
      el, main: start, back: () => ui.open('leave'),
      show() {
        const c = app.session?.code || '', url = app.link(c);
        tiles.clear(); people.replaceChildren(space); seen = null; inside = false; news = 0;
        link.hidden = true; send.hidden = !url; also.hidden = !url || !phone; say(send, SEND); say(also, 'Copy the link');
        called.hidden = app.store.data.named; name.value = ''; name.placeholder = app.who().name;
        open.hidden = app.online?.kind === 'mesh'; // there only the link leads here
        const pic = scannable(url);
        scan.hidden = poster.hidden = !pic;
        if (pic) { scan.replaceChildren(pic); poster.replaceChildren(pic.cloneNode(true), h('p', null, h('b', null, 'Scan to join'), 'with the camera of a phone')); }
        const host = url && new URL(url).host;
        if (url && !live()) say(note, /^(localhost|127\.|\[::1)/.test(host) ? 'This link only works on this computer. The server window shows the address for phones.' : 'Whoever opens the link is in.');
      },
      update(v) {
        if (!v.cfg || v.phase !== C.LOBBY) return;
        const boss = v.member?.[0] === v.leader, late = news && v.now > news;
        if (v.members !== seen || late) {
          if (late) news = 0;
          seen = v.members;
          muster(v);
          const n = v.members.filter(m => !(m[6] & 1)).length, total = Math.max(MIN_PLAYERS, n, v.cfg[0]), spare = total - n;
          size.set(total, Math.max(MIN_PLAYERS, n), MAX_PLAYERS); skill.set(v.cfg[1]); arena.set(v.cfg[2]); open.set(v.open);
          flag(terms, 'hidden', !boss); flag(start, 'hidden', !boss);
          say(mix, spare ? `${plural(n, 'person', 'people')}, ${plural(spare, 'bot')}` : 'No bots');
          say(space, n < 2 ? 'Room for friends' : spare && !boss ? `and ${plural(spare, 'bot')}` : '');
          flag(space, 'hidden', !space.said);
          if (live()) say(note, `Whoever opens the link is in, once this page is shared with them.${scan.hidden && v.open ? ' They pick your party there.' : ''}`);
        }
        const ours = !!share && !share.hidden; flag(send, 'hidden', !app.link('x') || ours); if (ours) flag(also, 'hidden', true); // one way to invite is enough
        const host = boss ? '' : v.members.find(m => m[0] === v.leader)?.[1];
        say(wait, app.session?.status === 'lost' ? 'Lost the line. Trying again...' : v.selfStart && v.wait > 0 ? `Starts by itself in ${v.wait}` : host ? `Waiting for ${host} to start` : v.members.length < 2 && app.session?.want?.make ? 'Waiting for your friend' : '');
        flag(wait, 'hidden', !wait.said); mark(wait, 'aria-live', v.selfStart ? 'off' : 'polite'); // nobody wants every second read out
      },
    };
  },

  scan(ui) {
    const { app } = ui, pic = h('div.big-code');
    return {
      ...ui.sheet('scan', 'Scan to join', [pic, h('p', null, 'Your friend points a phone at this and is in.')]),
      show() { pic.replaceChildren(scannable(app.link(app.session?.code || '')) || ''); },
    };
  },

  results(ui) {
    const { app } = ui;
    const face = ui.face(h('span.portrait.big'), BIG_PIC), who = h('b'), place = h('h2'), how = h('p'), rows = h('tbody'), tally = h('ul.tally'), clutch = h('p.clutch'), wins = h('p.small'), prize = h('p.prize');
    const sub = h('small'), label = h('span', null, 'Play again'), again = button('.main.big', '', () => app.again()), out = button('.big.out', '', () => (app.solo ? app.leave() : lead() ? app.toLobby() : ui.open('leave')));
    again.append(label, sub);
    const confetti = h('div.confetti', { 'aria-hidden': 'true' }, Array.from({ length: 16 }, (_, i) => h('i', { style: `--i:${i};left:${(i * 61) % 97}%` })));
    const el = h('section.screen.results', { 'aria-label': 'Delivery receipt' },
      h('div.receipt', null,
        h('header', null, confetti, face.el, h('div', null, who, h('span.stamp', null, 'Employee of', h('br'), 'the minute'))),
        h('div.scroll', null,
          h('div.verdict', null, place, how, clutch, wins),
          h('div.board', null, h('table', null, h('thead', null, h('tr', null, h('th'), h('th', null, 'Courier'), h('th', null, 'Passed on'), h('th', null, 'Held'))), rows)), prize, tally)),
      h('div.actions', null, out, again));
    const lead = () => { const v = app.world.view; return v.member?.[0] === v.leader; };
    return {
      el, main: again, back: () => ui.open('leave'),
      show() {
        el.classList.toggle('swap', app.store.data.swap); // the way out never lies where Dash was
        const v = app.world.view, names = new Map(v.chars.filter(c => !c.decoy).map(c => [c.slot, c])), scores = v.scores || [];
        const best = names.get(v.winner), mine = scores.find(s => s[0] === v.me);
        if (best) { face.set(best.color, best.hat); say(who, best.name); }
        rows.replaceChildren(...scores.map(([slot, pos, passes, held]) => {
          const c = names.get(slot), f = ui.face(h('span.portrait')), won = !app.solo && v.members.find(m => m[4] === slot)?.[5]; // how the party stands
          f.set(c?.color || 0, c?.hat || 0);
          return h('tr' + (slot === v.me ? '.me' : ''), null, h('td', null, pos), h('td', null, h('span', null, f.el, h('span', null, c?.name || '', won ? [' ', h('small', null, plural(won, 'win'))] : null))), h('td', null, passes), h('td', null, secs(held) + '\u00a0s'));
        }));
        const { played, wins: won0 } = app.store.data, mineToo = v.me >= 0 && scores.some(s => s[0] === v.me && s[1] === 1), before = { played: played - 1, wins: won0 - (mineToo ? 1 : 0) };
        const fresh = C.TRAILS.findIndex((t, i) => C.earned(i, app.store.data) && !C.earned(i, before)), next = C.TRAILS.findIndex((t, i) => !C.earned(i, app.store.data));
        prize.hidden = !mine || (fresh < 0 && next < 0); prize.classList.toggle('won', fresh >= 0);
        say(prize, fresh >= 0 ? `New dash trail: ${C.TRAILS[fresh].name}! Pick it under your name.` : next >= 0 ? `Next dash trail: ${C.TRAILS[next].name}. ${price(next)}.` : '');
        place.hidden = tally.hidden = wins.hidden = !mine;
        clutch.hidden = !mine?.[4];
        if (!mine) { say(how, 'You watched this one. You are in the next.'); return; }
        const [, pos, passes, held, near, locks, snares, fooled, outAt, smashed, tps, , , hid] = mine;
        say(place, pos === 1 ? 'You won' : `You came ${ordinal(pos)} of ${scores.length}`);
        say(how, ui.ending(pos, passes, held, outAt, (slot) => names.get(slot)?.name));
        if (near) say(clutch, `Closest call: handed over ${secs(near)}\u00a0s before it went off.`);
        tally.replaceChildren(...[[smashed, 'box dashed', 'boxes dashed'], [Math.round(hid / 10), 'second hidden', 'seconds hidden'], [tps, 'teleport'], [snares, 'taped down'], [fooled, 'fooled'], [locks, 'door locked', 'doors locked']]
          .map(([n, one, many]) => h('li' + (n ? '' : '.none'), null, h('b', null, n), h('small', null, n === 1 ? one : many || (/(down|fooled)$/.test(one) ? one : one + 's')))));
        const d = app.store.data, won = v.member?.[5] || 0;
        say(wins, app.solo ? (d.streak > 1 ? `${d.streak} wins in a row. Best: ${d.best}.` : d.wins ? `${plural(d.wins, 'win')} in ${plural(d.played, 'match', 'matches')}.` : `No wins yet, after ${plural(d.played, 'match', 'matches')}.`) : won ? `${plural(won, 'win')} in this party.` : 'No wins in this party yet.');
      },
      update(v) {
        const boss = app.solo || lead(), left = Math.max(0, Math.ceil(C.RESULTS_TIME - v.resultsT)), alone = v.members.filter(m => !(m[6] & 1)).length < 2 && !v.selfStart;
        const early = boss || v.resultsT > 6; // after a while anybody may start the next one
        say(label, early ? 'Play again' : 'Next match'); say(sub, app.solo || alone ? '' : `${early ? 'or wait' : 'in'} ${left} s`);
        flag(again, 'disabled', !early);
        say(out, app.solo ? 'Menu' : boss ? 'Lobby' : 'Leave');
      },
    };
  },
};

/** A parcel riding a conveyor belt, for when we have to wait. */
const belt = () => h('div.belt', { 'aria-hidden': 'true' }, draw('-26 -30 60 54', carton(0, 0, 1)));

// --- the class ----------------------------------------------------------------------------------------------

export class Screens {
  constructor(root, app) {
    this.root = root; this.app = app;
    this.made = {}; // screens built so far, by name
    this.base = null; // the one on show
    this.sheets = []; // sheets over it, topmost last
    this.pictures = new Map(); // portraits, by 'colour.hat.size'
    this.waiting = new Set(); // faces that still need theirs
    this.retry = 0;
    this.deaf = 0; // clicks before this moment are leftovers from the match
    this.keys = false; // a keyboard was used last, so the focus is worth moving
    this.end = { by: -1, blast: false }; // how my last match ended
    this.turn = -1;
    this.toast = h('p.toast', { role: 'status', hidden: true });
    this.toastTimer = 0;
    root.append(this.toast);

    root.addEventListener('click', (e) => {
      if (this.leftover(e)) return;
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      app.sound?.click?.();
      const what = b.dataset.do;
      if (what === 'play') app.play(); else if (what === 'friends') this.host(); else if (what) this.open(what);
    }, true);
    addEventListener('pointerdown', () => { this.keys = false; root.classList.remove('picking'); }, true);
    addEventListener('keydown', (e) => this.key(e), true);
    // The on-screen keyboard covers the page instead of shrinking it: keep the field and its sheet above it.
    const vv = window.visualViewport;
    vv?.addEventListener('resize', () => {
      const up = vv.scale > 1.05 ? 0 : Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)); // zoomed in is not a keyboard
      document.documentElement.classList.toggle('zoomed', vv.scale > 1.01);
      root.style.setProperty('--keyboard', up + 'px');
      root.classList.toggle('typing', up > 80);
      if (up > 80 && root.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
    });
    root.addEventListener('focusout', (e) => { if (e.target.matches('input')) window.scrollTo(0, 0); }); // iOS may leave the page shifted
    if (window.early && window.early !== 'play') this.after = window.early; // tapped before we were here
    root.querySelector('.title').hidden = true; // up to show() from now on
    root.querySelector('.down')?.classList.remove('down');
    document.documentElement.classList.remove('invited'); // both set in index.html, for the time before us
  }

  // --- what main.js calls ---------------------------------------------------------------------------------

  /** Change the screen underneath: title friends invite joining lobby results pause, or null for none. Closes every sheet. */
  show(name, data) {
    while (this.sheets.length) this.sheets.pop().el.hidden = true;
    this.toast.hidden = true; // it was about what is gone now
    const was = this.base, s = this.base = name ? this.get(name) : null;
    if (was && was !== s) was.el.hidden = true;
    if (name === 'results') this.deaf = performance.now() + DEAF_MS;
    if (name === 'friends') this.trap();
    this.settle();
    if (s) {
      s.show?.(data);
      s.update?.(this.app.world.view, 0);
      s.el.classList.remove('under'); s.el.hidden = false;
      this.focus(s);
    }
    const next = this.after;
    if (next) { this.after = ''; if (next === 'friends') this.host(); else this.open(next); }
  }

  /** Invite a friend: straight into a party of my own, or as soon as we know how to open one. */
  host() { if (this.app.online?.state === 'ready') this.app.create(); else this.show('friends', { eager: true }); }

  /** Put a sheet on top: settings help who leave. */
  open(name) {
    const s = this.get(name), under = this.top;
    if (s === under) return;
    this.trap();
    this.sheets = this.sheets.filter(o => o !== s);
    s.from = document.activeElement;
    s.show?.();
    under?.el.classList.add('under');
    s.el.classList.remove('under'); s.el.hidden = false;
    this.root.insertBefore(s.el, this.toast);
    this.sheets.push(s);
    this.focus(s);
  }

  /** Close the top sheet, or step back from a screen that has something behind it. True if there was anything to close. */
  back() {
    const s = this.sheets.pop();
    if (!s) { if (!this.base?.back) return false; this.base.back(); return true; }
    s.el.hidden = true;
    this.top?.el.classList.remove('under');
    this.top?.fresh?.();
    if (this.keys && s.from?.isConnected) s.from.focus(); else document.activeElement?.blur?.();
    return true;
  }

  notice(text) {
    clearTimeout(this.toastTimer);
    this.toast.hidden = true;
    say(this.toast, text);
    void this.toast.offsetWidth; // start its little entrance again
    this.toast.hidden = false;
    this.toastTimer = setTimeout(() => { this.toast.hidden = true; }, 4000);
  }

  update(view, dt) {
    if (view.turn !== this.turn) { this.turn = view.turn; this.end.by = -1; this.end.blast = false; }
    for (let i = 0; i < view.events.length; i++) {
      const e = view.events[i];
      if (e.type === C.EV.OUT && e.slot === view.me) { this.end.by = e.by; this.end.blast = e.blast; }
    }
    const s = this.base;
    if (s) s.update?.(view, dt);
    if (this.sheets.length) this.top.update?.(view, dt);
    if (this.waiting.size && (s || this.sheets.length)) this.picture(view.now);
  }

  onlineChanged() { this.base?.online?.(); }
  pictureReady() { this.retry = 0; }

  // --- behind the scenes --------------------------------------------------------------------------------------

  /** Swallows what still belongs to the match that just ended, for as long as it keeps coming. */
  leftover(e) {
    const at = e.timeStamp; // when the finger did it, however late a busy phone gets round to it
    if (at >= this.deaf) return false;
    this.deaf = Math.max(this.deaf, at + HAMMER_MS);
    e.stopPropagation(); e.preventDefault();
    return true;
  }

  /** The phone's back button should close a menu, not leave the page: that takes an entry in the history, marked as in main.js. */
  trap() { try { if (history.state !== 'in') history.pushState('in', '', location.href); } catch { /* sandboxed */ } }

  /** Calm effects keep the menus still as well. */
  settle() { this.root.classList.toggle('calm', this.app.calm); }

  get top() { return this.sheets[this.sheets.length - 1] || this.base; }

  get(name) {
    let s = this.made[name];
    if (!s) {
      s = this.made[name] = MAKE[name](this);
      if (!s.el.isConnected) { s.el.hidden = true; this.root.insertBefore(s.el, this.toast); }
    }
    return s;
  }

  /** The cardboard sheet most menus are: a title, something that scrolls, and buttons that never do. */
  sheet(name, title, body, foot = null, close = () => this.back()) {
    const h2 = h('h2', { id: 'sheet-' + name }, title);
    const el = h('section.screen.sheet.s-' + name, { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': h2.id },
      h('div.box', null, h('header', null, h2, h('button.close', { type: 'button', 'aria-label': 'Close', onclick: close }, icon('close'))), h('div.scroll', null, body), foot && h('footer', null, foot)));
    return { el };
  }

  /** A round portrait. set() may be called often; the picture is drawn when there is time for it. */
  face(el, size = SMALL_PIC) {
    const f = { el, key: '', color: 0, hat: 0, size, img: null };
    f.set = (color, hat) => {
      const key = `${color}.${hat}.${size}`;
      if (key === f.key) return;
      f.key = key; f.color = color; f.hat = hat;
      el.style.setProperty('--c', COLORS[color]?.hex || COLORS[0].hex);
      const url = this.pictures.get(key);
      if (url) this.hang(f, url); else this.waiting.add(f);
    };
    return f;
  }

  hang(f, url) {
    if (!f.img) { f.img = h('img', { alt: '', draggable: 'false' }); f.el.append(f.img); f.el.classList.add('drawn'); }
    f.img.src = url;
  }

  /** Portraits take a few milliseconds each: one per frame, and each only once. */
  picture(now) {
    if (now < this.retry) return;
    for (const f of this.waiting) {
      this.waiting.delete(f);
      if (!f.el.isConnected) continue; // a row of an older receipt
      const url = this.pictures.get(f.key) || this.app.portrait(f.color, f.hat, f.size);
      if (url) { this.pictures.set(f.key, url); this.hang(f, url); } else { this.waiting.add(f); this.retry = now + 0.5; }
      return;
    }
  }

  /** A friend has joined the lobby: their tile shows it, unless a sheet lies over it. */
  arrived(name) {
    if (this.sheets.length) this.notice(`${name} clocked in`);
    this.app.sound?.click?.();
    this.app.buzz(30);
  }

  /** One dry line about how the match ended for me. */
  ending(place, passes, held, outAt, nameOf) {
    const { by, blast } = this.end, who = nameOf(by), at = Math.round(outAt / 10);
    if (place === 1) return passes ? 'Everything handed over, nothing returned.' : held ? 'Held on and got away with it.' : 'Never signed for a thing.';
    if (blast) return who ? `Stood too close to ${who}.` : 'Stood too close.';
    if (at >= C.MATCH_TIME) return 'Out of time, with the parcel still in hand.';
    return who ? `${who} had a parcel for you. It went off ${at}\u00a0s into the match.` : `Kept the parcel a moment too long. Out after ${at}\u00a0s.`;
  }

  /** With a keyboard the focus goes to the main button; otherwise it is only taken off whatever was pressed. */
  focus(s) {
    if (this.keys) (s.main && !s.main.hidden ? s.main : s.el.querySelector('button:not([hidden]):not([disabled]), input'))?.focus();
    else if (document.activeElement !== document.body) document.activeElement?.blur?.();
  }

  key(e) {
    if (!this.top || e.keyCode === 229) return; // 229: Enter and Escape are for the Chinese or Japanese word being picked
    if ((e.key === ' ' || e.key === 'Enter') && this.leftover(e)) return;
    const typing = e.target.matches?.('input[type="text"]');
    if (e.key === 'Escape') { if (this.back()) { this.keys = true; e.stopImmediatePropagation(); e.preventDefault(); } return; }
    if (typing) { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); return; } // the game's own keys are letters too
    if (e.key === 'Tab') this.keys = true;
    if (e.code === 'KeyP' && this.app.paused) { this.app.resume(); e.stopImmediatePropagation(); return; } // P paused it, P goes on
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (step) { e.preventDefault(); this.walk(step); } else if (e.key === 'Enter' && document.activeElement === document.body) this.press();
  }

  /** Arrow keys, or the cross and stick of a gamepad: on to the next button, or back to the one before. */
  walk(step) {
    const all = [...this.top.el.querySelectorAll('button, input')].filter(b => !b.disabled && b.offsetParent), i = all.indexOf(document.activeElement);
    this.pick();
    all[i < 0 ? 0 : (i + step + all.length) % all.length]?.focus();
  }

  /** Enter with nothing chosen, or A on a gamepad: the chosen button, else the main one. */
  press() {
    const { el, main } = this.top, a = document.activeElement, b = a !== el && el.contains(a) ? a : main;
    if (b && !b.disabled && !b.hidden) { this.pick(); b.click(); } // hidden: in a lobby only one person has the Start button
  }

  /** The chosen button shows from now on. After a mouse the browser would not do that by itself: to it a gamepad is no keyboard. */
  pick() { this.keys = true; this.root.classList.add('picking'); }
}
