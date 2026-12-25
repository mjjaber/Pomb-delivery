import test from 'node:test';
import assert from 'node:assert/strict';
import { broker } from './broker.js';
import { Mesh, secret, possible } from '../public/js/client/net/mesh.js';
import { RoomHub, isCode, cleanSnap } from '../public/js/client/net/room.js';
import { Party } from '../public/js/shared/party.js';

const skip = !possible() && 'this Node has no WebSocket client';
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error('waited in vain: ' + fn); await new Promise(r => setTimeout(r, 20)); } };
const who = (name) => ({ name, color: 0, hat: 0 });
const names = (s) => (s.latest?.m || []).filter(m => !(m[6] & 1)).map(m => m[1]).sort().join();

/** Mesh as a page has it, with one party on top. */
function page(b, code, name, want, by) { const room = new Mesh(code, { relays: [b.url, 'ws://127.0.0.1:1'], by }); const s = new RoomHub(room).connect({ ...want, code }, who(name)); s.ready.catch(() => {});
  let last = performance.now(); setInterval(() => { const t = performance.now(); s.tick((t - last) / 1000, t / 1000); last = t; }, 16).unref(); return { room, s }; } // the game calls tick() every frame

test('whoever has the link is in, and when the one who sent it leaves, the party goes on', { skip }, async () => {
  const b = await broker(), code = secret(); assert.ok(isCode(code));
  const a = page(b, code, 'Ann', { t: 'create' }), t0 = Date.now(); await a.s.ready;
  assert.ok(Date.now() - t0 < 1200, 'my own lobby is there at once'); assert.equal(a.s.code, code);
  const c = page(b, code, 'Bo', { t: 'join', make: true }), d = page(b, code, 'Cy', { t: 'join', make: true }); await Promise.all([c.s.ready, d.s.ready]);
  await until(() => [a, c, d].every(p => names(p.s) === 'Ann,Bo,Cy')); assert.ok(a.s.party && !c.s.party && !d.s.party, 'one referee');
  a.s.cmd({ k: 'start' }); await until(() => d.s.latest.ph === 1);
  a.s.leave(); await until(() => !!c.s.party !== !!d.s.party && names(c.s) === 'Bo,Cy' && names(d.s) === 'Bo,Cy');
  assert.equal(c.s.latest.turn, d.s.latest.turn); c.s.leave(); d.s.leave(); await new Promise(r => setTimeout(r, 300)); b.close();
});

test('the link may be opened first; the two then find each other', { skip }, async () => {
  const b = await broker(), code = secret(), guest = page(b, code, 'Bo', { t: 'join', make: true }); await guest.s.ready;
  const host = page(b, code, 'Ann', { t: 'join', make: true }); await host.s.ready; await until(() => names(guest.s) === 'Ann,Bo' && names(host.s) === 'Ann,Bo'); // back from the chat app, on a page that was thrown away
  b.cut(); await until(() => !guest.room.connected()); await until(() => guest.room.connected() && host.room.connected() && names(guest.s) === 'Ann,Bo' && names(host.s) === 'Ann,Bo' && !!guest.s.party !== !!host.s.party, 15000); // the relay hung up on everybody
  guest.s.leave(); host.s.leave(); await new Promise(r => setTimeout(r, 300)); b.close();
});

test('a relay learns nothing, and another link leads elsewhere', { skip }, async () => {
  const b = await broker(), code = secret(), a = page(b, code, 'Annabel', { t: 'create' }), x = page(b, secret(), 'Mallory', { t: 'create' });
  await Promise.all([a.s.ready, x.s.ready]); await new Promise(r => setTimeout(r, 2500)); assert.ok(b.stats.said > 1);
  assert.ok(!b.stats.last.includes('Annabel') && !b.stats.last.includes(code)); assert.equal(names(a.s), 'Annabel'); assert.equal(names(x.s), 'Mallory');
  a.s.leave(); x.s.leave(); await new Promise(r => setTimeout(r, 300)); b.close();
});

test('a referee over a direct line: once in full, then what moves, and it comes out the same', { skip }, () => {
  const from = new Mesh(secret(), { relays: [], direct: false }), to = new Mesh(from.code, { relays: [], direct: false }), sent = [];
  const p = { id: 'abcdefgh', n: 0, seen: 0, heard: performance.now(), entry: null, given: null, base: null, u: { readyState: 'open', bufferedAmount: 0, send: (l) => sent.push(l) }, c: { readyState: 'open', send: (l) => sent.push(l) } };
  const q = { id: 'hgfedcba', n: 0, given: null, entry: null }; from.others.set(p.id, p);
  const P = new Party({ code: from.code, seed: 5, open: true }); for (let i = 0; i < 10; i++) P.join('page' + i, who('Courier ' + i)); P.cmd('page0', { k: 'start' });
  let whole = 0, moved = 0, bytes = 0, ticks = 0;
  for (let i = 0; i < 1500; i++) {
    P.step(1 / 30); const s = P.snapshot(); from.mine = { bd: 2, i, p: from.code, s }; from.flush(); if (P.phase === 2) ticks++;
    for (const l of sent.splice(0)) { const [kind, d] = JSON.parse(l); if (kind === 'ba') whole++; else { moved++; bytes += l.length; } if (kind === 'mo' && i % 7 === 3) continue; to.take(q, kind, d); } // every seventh is lost
    if (i % 7 !== 3) { assert.deepEqual(q.entry.presence, JSON.parse(JSON.stringify(from.mine)), 'at ' + i); assert.ok(cleanSnap(JSON.parse(JSON.stringify(q.entry.presence.s)))); }
  }
  assert.ok(ticks > 500 && whole < 40, `${whole} whole ones`); assert.ok(bytes / moved < 1300, `${(bytes / moved).toFixed(0)} bytes each with ten couriers`);
  // late, twice or to a state never seen: nothing happens
  const n = q.n, e = q.entry; to.take(q, 'mo', [n, q.given.n, {}, {}]); to.take(q, 'mo', [n + 1, 999999, {}, {}]); to.take(q, 'st', 'x'); to.take(q, 'st', [n + 1, 'x', null]); assert.equal(q.entry, e);
  from.others.clear(); from.close(); to.close();
});
