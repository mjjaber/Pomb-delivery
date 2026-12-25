import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/server.js';
import { WsSession } from '../public/js/client/net/ws.js';
import { World } from '../public/js/client/world.js';
import { COUNT, LOBBY, PLAY, PROTOCOL } from '../public/js/shared/const.js';

let S, base, port;
const quiet = globalThis.WebSocket ? {} : { skip: 'needs Node 22 for a built-in WebSocket client' };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 4000, what = 'condition') => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out waiting for ' + what); await wait(15); } };
const client = (want, name, key = crypto.randomUUID()) => new WsSession({ url: base.replace('http', 'ws') + '/ws', who: { name, color: 1, hat: 1 }, want, key });

before(async () => { S = createServer(); await new Promise(r => S.server.listen(0, '127.0.0.1', r)); port = S.server.address().port; base = `http://127.0.0.1:${port}`; });
after(() => S.stop());

test('serves the game, compresses, refuses to leave its folder', async () => {
  const r = await fetch(base + '/js/shared/const.js');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /javascript/); assert.equal(r.headers.get('content-encoding'), 'gzip');
  const again = await fetch(base + '/js/shared/const.js', { headers: { 'if-none-match': r.headers.get('etag') } });
  assert.equal(again.status, 304);
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2f..%2fetc/passwd', '/js/../../server/server.js', '/.git/config', '/js/.%2findex.html', '/..%5cpackage.json', '/index.html::$DATA', '/index.html%00.png', '/nope']) assert.notEqual((await fetch(base + p)).status, 200, p);
  assert.equal((await (await fetch(base + '/healthz')).json()).ok, true);
});

test('create, join by code, start, move, see each other', quiet, async () => {
  const a = await client({ t: 'create' }, 'Ana').ready;
  assert.match(a.code, /^[A-Z]{4}$/);
  const b = await client({ t: 'join', code: a.code.toLowerCase() }, 'Bo').ready;
  await until(() => a.latest && b.latest?.m.length === 2, 2000, 'both in the lobby');
  assert.notEqual(b.latest.m[0][2], b.latest.m[1][2], 'colours differ');
  assert.equal(a.latest.ph, LOBBY);
  b.cmd({ k: 'start' }); await wait(120); assert.equal(a.latest.ph, LOBBY, 'only the leader starts');
  a.cmd({ k: 'cfg', size: 4 }); a.cmd({ k: 'start' });
  await until(() => b.latest?.ph === COUNT, 2000, 'countdown');
  assert.equal(b.latest.p.length, 4);
  const A = new World(), B = new World(); A.attach(a); B.attach(b);
  const still = { mx: 0, my: 0 }; let last = performance.now(), go = false;
  const loop = setInterval(() => { const t = performance.now(), dt = (t - last) / 1000; last = t; A.frame(t / 1000, dt, go ? { mx: Math.cos(t / 700), my: Math.sin(t / 700) } : still); B.frame(t / 1000, dt, still); }, 16);
  try {
    await until(() => B.view.phase === PLAY, 5000, 'play');
    go = true;
    const c = B.view.chars.find(q => q.slot === A.view.me);
    const x0 = c.x, y0 = c.y, gaps = []; let far = 0;
    for (let i = 0; i < 60 || (far <= 0.8 && i < 240); i++) { await wait(16); far = Math.max(far, Math.hypot(c.x - x0, c.y - y0)); if (i > 20 && A.me) gaps.push(Math.hypot(c.x - A.me.x, c.y - A.me.y)); }
    const gap = gaps.sort((p, q) => p - q)[Math.floor(gaps.length * 0.8)]; // not the largest: A may have run onto a teleporter
    assert.ok(far > 0.8, `B saw A move (${far.toFixed(2)} tiles)`);
    assert.ok(gap < 1.2, `B sees A close to where A is (${gap.toFixed(2)} tiles off)`);
    // A's phone loses signal for a moment: a bot covers, then A gets the same courier back.
    const id = a.id, slot = A.view.me;
    a.ws.close();
    await until(() => (b.latest.p.find(p => p[0] === slot)[6] & 8) !== 0, 2000, 'a bot covering');
    await until(() => a.status === 'ok' && !A.covered && A.me, 4000, 'A back in control');
    assert.equal(a.id, id);
  } finally { clearInterval(loop); a.leave(); b.leave(); }
});

test('quick match puts strangers together; private rooms stay private; bad codes explain themselves', quiet, async () => {
  const p = await client({ t: 'create' }, 'Private').ready;
  const a = await client({ t: 'quick' }, 'One').ready, b = await client({ t: 'quick' }, 'Two').ready;
  assert.equal(a.code, b.code); assert.notEqual(a.code, p.code);
  await assert.rejects(client({ t: 'join', code: 'ZZZZ' }, 'Lost').ready, /party is over/);
  a.leave(); b.leave(); p.leave();
});

test('two windows of one browser are two couriers, and a page loaded again gets its own back', quiet, async () => {
  const key = crypto.randomUUID();
  const enter = (page, want) => new Promise((ok) => {
    const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name: 'A', key, page })); ws.send(JSON.stringify(want)); };
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'in') ok({ ws, id: m.id, code: m.code }); };
  });
  const a = await enter('one', { t: 'create' }), again = { t: 'join', code: a.code }, b = await enter('two', again); await wait(60);
  assert.notEqual(b.id, a.id); assert.equal(a.ws.readyState, 1, 'nobody has been thrown out');
  a.ws.close(); await wait(60);
  const c = await enter('three', again); assert.equal(c.id, a.id);
  b.ws.close(); c.ws.close();
});

test('the eleventh courier is told the room is full', quiet, async () => {
  const first = await client({ t: 'create' }, 'P0').ready; const all = [first];
  for (let i = 1; i < 10; i++) all.push(await client({ t: 'join', code: first.code }, 'P' + i).ready);
  await assert.rejects(client({ t: 'join', code: first.code }, 'P10').ready, /already has 10/);
  all.forEach(s => s.leave());
});

test('garbage on the socket never takes the server down', async () => {
  const raw = (bytes) => new Promise((ok) => {
    const c = net.connect(port, '127.0.0.1', () => {
      c.write(`GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\n\r\n`);
      setTimeout(() => { c.write(bytes); setTimeout(() => { c.destroy(); ok(); }, 40); }, 30);
    });
    c.on('error', () => ok()); c.on('data', () => {});
  });
  const text = (s) => { const b = Buffer.from(s), h = Buffer.from([0x81, 0x80 | (b.length < 126 ? b.length : 126), ...(b.length < 126 ? [] : [b.length >> 8, b.length & 255]), 0, 0, 0, 0]); return Buffer.concat([h, b]); };
  await Promise.all([
    raw(crypto.randomBytes(400)), raw(Buffer.from([0x81, 0xff, 0xff, 0xff])), raw(Buffer.from([0x81, 5, 1, 2])), raw(Buffer.from([0x82, 0x80, 0, 0, 0, 0])),
    raw(text('{"t":"join","code":{"a":1}}')), raw(text(`{"t":"hello","v":${PROTOCOL},"name":{"x":1},"key":5}`)), raw(text('null')), raw(text('[1,2')), raw(text('{"t":"u","u":"x"}')),
    raw(Buffer.concat([text(`{"t":"hello","v":${PROTOCOL}}`), text('{"t":"quick"}'), text('{"t":"u","u":[1,2,3]}'), text('{"t":"c","c":{"k":"start"}}'), text('{"t":"c","c":null}'), text('{"t":"u","u":[1,"a",null,{},[],0,0,[[{}]]]}')])),
    raw(Buffer.concat(Array.from({ length: 400 }, () => text('{"t":"ping"}')))),
  ]);
  assert.equal((await (await fetch(base + '/healthz')).json()).ok, true);
});

test('nobody can leave the server holding dead connections, or drown it in pings', async () => {
  const shake = `GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\n\r\n`;
  const count = () => new Promise((ok, no) => S.server.getConnections((e, n) => (e ? no(e) : ok(n))));
  const before = await count(), all = [];
  const open = (first, then) => { const c = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true }, () => c.write(first)); c.on('error', () => {}); c.once('data', () => then?.(c)); c.resume(); all.push(c); return c; };
  for (let i = 0; i < 5; i++) {
    open(shake, (c) => c.end()); // hangs up without a goodbye
    open(shake, (c) => c.write(Buffer.from([0x88, 0x80, 0, 0, 0, 0]))); // says goodbye but never hangs up
    open(shake, (c) => c.write(Buffer.from([0x81, 0x05]))); // breaks the rules (not masked) and stays
    open(shake.replace('/ws', '/other')); // the wrong door
    open(shake.replace('Version: 13', 'Version: 8')); // speaks an old dialect
  }
  let closed = false; const f = open(shake, (c) => { for (let i = 0; i < 40; i++) c.write(Buffer.concat(Array.from({ length: 50 }, () => Buffer.from([0x89, 0x80, 0, 0, 0, 0])))); }); f.on('end', () => { closed = true; });
  await new Promise(r => setTimeout(r, 900));
  assert.ok(closed, 'two thousand pings in one go: shown the door');
  assert.equal(await count(), before, 'every connection has been let go, though no client has hung up');
  for (const c of all) c.destroy();
});

test('one busy phone cannot speed up a whole room, and a file it cannot read does not stop the server', quiet, async () => {
  const talk = async (nag) => {
    const ws = new WebSocket(base.replace('http', 'ws') + '/ws'); let snaps = 0, last = null, act = 0;
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 's') { snaps++; last = m.s; } };
    await new Promise(r => { ws.onopen = r; });
    const say = (o) => ws.send(JSON.stringify(o));
    say({ t: 'hello', v: PROTOCOL, name: 'A', key: crypto.randomUUID() }); say({ t: 'create' }); say({ t: 'c', c: { k: 'cfg', size: 2 } }); say({ t: 'c', c: { k: 'start' } });
    await until(() => last?.ph >= PLAY || (last?.ph === COUNT), 4000, 'a match'); await wait(200);
    const from = snaps, t0 = performance.now(), me = last.p[0]; let n = 0;
    while (performance.now() - t0 < 1500) { say({ t: 'u', u: [++n, me[1], me[2], 0, 0, 0, 0, nag ? [[++act, 1, 0, 0]] : [], last.turn % 1000, 0] }); await wait(20); }
    ws.close(); return (snaps - from) / 1.5;
  };
  const [calm, busy] = await Promise.all([talk(false), talk(true)]);
  assert.ok(busy < calm * 1.6, `${calm.toFixed(0)} snapshots a second with an honest phone, ${busy.toFixed(0)} with one that claims to act all the time`);

  const real = fs.readFileSync; fs.readFileSync = () => { throw Object.assign(new Error('too many open files'), { code: 'EMFILE' }); };
  try { assert.equal((await fetch(base + '/js/shared/move.js')).status, 404); } finally { fs.readFileSync = real; }
  assert.equal((await fetch(base + '/js/shared/move.js')).status, 200, 'and it is there again as soon as it can be read');
});

test('started as a program: finds a free port or takes the one it is told, also through a link, and stops when asked', async () => {
  const file = fileURLToPath(new URL('../server/server.js', import.meta.url)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bomb-')), link = path.join(dir, 'game');
  const run = (at, args = [], env = {}) => new Promise((done) => {
    const p = spawn(process.execPath, [at, ...args], { env: { ...process.env, PORT: '', ...env } }); let out = '';
    const r = { p, over: new Promise(end => p.on('exit', (code) => { done({ ...r, out, code }); end(code); })) };
    p.stderr.on('data', d => { out += d; }); p.stdout.on('data', d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) done({ ...r, port: +m[1] }); });
  });
  const blocker = net.createServer(); await new Promise(r => { blocker.on('error', r); blocker.listen(8080, r); }); // taken now, by us or by somebody else
  const free = await new Promise(r => { const s = net.createServer().listen(0, () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
  fs.symlinkSync(path.resolve(path.dirname(file), '..'), link, 'junction');
  const [any, told, env, twice] = [await run(file), await run(path.join(link, 'server', 'server.js'), [String(free)]), await run(file, [], { PORT: String(free + 1) }), await run(file, [String(free)])];
  try {
    assert.ok(any.port > 8080 && any.port <= 8090, 'the next free one: ' + any.port); assert.equal(told.port, free); assert.equal(env.port, free + 1);
    assert.equal(twice.code, 1); assert.match(twice.out, new RegExp(`Port ${free} is taken.*npm start ${free + 1}`));
    for (const r of [any, told, env]) assert.equal((await fetch(`http://127.0.0.1:${r.port}/healthz`)).status, 200);
  } finally { for (const r of [any, told, env, twice]) r.p.kill(); blocker.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  for (const r of [any, told, env]) { const code = await r.over; assert.ok(code === 0 || process.platform === 'win32', 'stopped with ' + code); }
});
