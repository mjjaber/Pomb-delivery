// What the game remembers on this device: who you are, how you like it, how you have done.
// Storage can be missing or refuse (private windows do), so nothing here ever throws.

import { COLORS, HATS, NAME_MAX, TRAILS } from '../shared/const.js';
import { cleanName } from '../shared/party.js';

const KEY = 'bomb-delivery';
const NICKS = ['Lost Parcel', 'Late Letter', 'Loud Stamp', 'Odd Sock', 'Tiny Crate', 'Soggy Box', 'Fast Tape', 'Wrong Door',
  'Second Class', 'Loose Change', 'Return Slip', 'Heavy Lifter', 'Quick Drop', 'Wide Load', 'Air Mail', 'This Way Up'];
const any = (n) => Math.floor(Math.random() * n);
const pick = (v, list, d) => (list.includes(v) ? v : d);
const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
const flag = (v, d) => (typeof v === 'boolean' ? v : d);

function read() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }

const raw = read();
const solo = raw.solo || {};

export const store = {
  data: {
    name: cleanName(raw.name) || NICKS[any(NICKS.length)].slice(0, NAME_MAX),
    named: flag(raw.named, false), // they chose it themselves
    color: int(raw.color, 0, COLORS.length - 1, any(COLORS.length)),
    hat: int(raw.hat, 0, HATS.length - 1, any(HATS.length)),
    trail: int(raw.trail, 0, TRAILS.length - 1, 0),
    sound: flag(raw.sound, true), buzz: flag(raw.buzz, true), swap: flag(raw.swap, false),
    quality: pick(raw.quality, ['auto', 'high', 'medium', 'low'], 'auto'),
    calm: typeof raw.calm === 'boolean' ? raw.calm : null, // null: follow the device's "reduce motion"
    full: typeof raw.full === 'boolean' ? raw.full : null, // null: the whole screen where it helps, see main.js
    solo: { size: int(solo.size, 2, 10, 8), skill: int(solo.skill, 0, 2, 1), map: typeof solo.map === 'string' ? solo.map : 'auto', own: flag(solo.own, false) }, // own: set up by hand
    played: int(raw.played, 0, 1e9, 0), wins: int(raw.wins, 0, 1e9, 0), streak: int(raw.streak, 0, 1e9, 0), best: int(raw.best, 0, 1e9, 0),
    key: typeof raw.key === 'string' && raw.key.length >= 16 ? raw.key : Array.from({ length: 24 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[any(32)]).join(''),
    device: typeof raw.device === 'string' && /^[a-z0-9]{12}$/.test(raw.device) ? raw.device : Array.from({ length: 12 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[any(32)]).join(''), // friends' pages see this one; `key` stays between us and our server
    last: raw.last && typeof raw.last.code === 'string' ? { code: raw.last.code, at: +raw.last.at || 0 } : null,
  },
  set(patch) {
    Object.assign(this.data, patch);
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* private window: it lasts until the page closes */ }
  },
  /** The party you were in a moment ago, in case the page was closed by accident. */
  recent() { const l = this.data.last; return l && Date.now() - l.at < 10 * 60e3 ? l.code : ''; },
};
store.set({});
