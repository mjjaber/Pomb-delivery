import test from 'node:test';
import assert from 'node:assert/strict';
import { WsSession } from '../public/js/client/net/ws.js';

/** A pretend network with a pretend clock: a minute of waiting takes no time, and a line can die without a word. */
async function pretend(play) {
  const real = { WebSocket: globalThis.WebSocket, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }, clock = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  let t = 1000, ids = 0; const timers = new Map(), lines = [];
  class Line {
    constructor() { this.readyState = 0; this.out = []; lines.push(this); }
    send(text) { this.out.push(JSON.parse(text)); }
    close() { this.readyState = 2; } // a dead line says nothing about it for a long time
    pick() { this.readyState = 1; this.onopen(); }
    say(o) { this.onmessage({ data: JSON.stringify(o) }); }
    drop(code = 1006) { this.readyState = 3; this.onclose({ code }); }
    said(kind) { return this.out.filter(o => o.t === kind); }
  }
  globalThis.WebSocket = Line;
  globalThis.setTimeout = (fn, ms = 0) => { timers.set(++ids, { at: t + ms, fn }); return ids; };
  globalThis.clearTimeout = (id) => { timers.delete(id); };
  Object.defineProperty(globalThis, 'performance', { configurable: true, writable: true, value: { now: () => t } }); // Node 18 does not let anybody touch performance.now
  try {
    const S = new WsSession({ url: 'ws://x', who: { name: 'Ann', color: 1, hat: 0 }, want: { t: 'create' }, key: 'k' });
    /** Let time pass. look: the page is in front, so its frames run. speak: the server talks. */
    const go = (secs, { look = true, speak = false } = {}) => {
      for (const end = t + secs * 1000; t < end;) {
        t += 50;
        for (const [id, q] of [...timers]) if (q.at <= t) { timers.delete(id); q.fn(); }
        if (speak) lines[lines.length - 1].say({ t: 's', s: { t } });
        if (look) S.tick(0.05, t / 1000);
      }
    };
    const enter = () => { const l = lines[lines.length - 1]; l.pick(); l.say({ t: 'in', id: 'a', code: 'ABCD' }); return l; };
    await play({ S, lines, go, enter });
    S.leave();
  } finally { Object.assign(globalThis, real); Object.defineProperty(globalThis, 'performance', clock); }
}

test('a line that dies without a word is replaced after a few seconds of looking at it', () => pretend(({ S, lines, go, enter }) => {
  enter(); go(20, { speak: true }); assert.equal(lines.length, 1); assert.equal(S.status, 'ok');
  go(60, { look: false }); assert.equal(lines.length, 1, 'a phone in a pocket is not a dead line');
  go(4); assert.equal(lines.length, 1); go(2); assert.equal(lines.length, 2, 'a new line'); assert.equal(S.status, 'lost');
  const l = enter(); assert.equal(S.status, 'ok'); assert.deepEqual(l.said('join'), [{ t: 'join', code: 'ABCD' }]);
  lines[0].drop(); assert.equal(S.status, 'ok', 'the old line closing at last changes nothing');
}));

test('a server that picks up but never answers is not waited for', () => pretend(({ S, lines, go, enter }) => {
  lines[0].pick(); go(5.5); assert.equal(lines.length, 1); go(1.5); assert.equal(lines.length, 2);
  enter(); assert.equal(S.status, 'ok');
}));

test('a reconnect introduces me the way I look now, not the way I came', () => pretend(({ S, lines, go, enter }) => {
  enter(); S.cmd({ k: 'me', name: 'Zoe', color: 5, hat: 7 }); lines[0].drop(); go(0.5);
  const [h] = enter().said('hello'); assert.deepEqual([h.name, h.color, h.hat, h.k], ['Zoe', 5, 7, undefined]);
}));

test('the same party opened in a second tab: this one says so and stops, instead of throwing the other one out', () => pretend(async ({ S, lines, go, enter }) => {
  enter(); lines[0].drop(4000); go(30); assert.equal(lines.length, 1); assert.ok(S.fatal && /another tab/.test(S.error));
}));

test('cancel while waiting for the second try is final', () => pretend(({ S, lines, go }) => {
  lines[0].drop(); go(0.1); S.leave(); go(5); assert.equal(lines.length, 1);
}));

test('coming back in while nobody is looking says so, or this page would lead the party from a pocket', () => pretend(({ S, lines, go, enter }) => {
  enter(); S.away(true); lines[0].drop(); go(0.5, { look: false }); assert.deepEqual(enter().said('away'), [{ t: 'away', on: true }]);
  S.away(false); assert.deepEqual(lines[1].said('away').pop(), { t: 'away', on: false });
}));

test('an earlier hello of mine that arrives late does not lock me out', () => pretend(({ S, lines, go, enter }) => {
  enter(); lines[0].drop(); go(0.5); lines[1].pick(); go(8); assert.equal(lines.length, 3); enter(); assert.equal(S.status, 'ok'); // the second line opened, but its hello was held up
  lines[2].drop(4000); assert.ok(!S.fatal, 'that was me'); go(0.5); assert.equal(lines.length, 4); enter(); assert.equal(S.status, 'ok');
  lines[3].drop(4000); assert.ok(S.fatal, 'and that is another tab');
}));
