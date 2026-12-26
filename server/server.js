// Bomb Delivery server: serves the game and referees every room. Run `node server/server.js`, open the
// address it prints on every phone in the house. No dependencies, one process, and one setting: the port,
// as a word behind the command or in PORT.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { accept } from './ws.js';
import { qr } from '../public/js/shared/qr.js';
import { Party } from '../public/js/shared/party.js';
import { LOBBY, MAX_PLAYERS, PROTOCOL } from '../public/js/shared/const.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so no accidental words
const CODE = new RegExp(`^[${LETTERS}]{4}$`);
const CLEAR = LETTERS.replace('L', ''); // for new codes: the stencilled L reads as an I with a full stop
const STEP_MS = 1000 / 60;
const SEND_MS = 45; // with the step above: 20 snapshots a second
const KEEP = 300; // seconds an empty room waits for somebody to come back
const TWIN_MS = 12000; // a window heard from this recently is still open: even in the background it answers a ping every 10 s

export function createServer({ maxRooms = 300, log = () => {} } = {}) {
  const rooms = new Map(); // code -> room
  const socks = new Set();

  // --- files --------------------------------------------------------------------

  const cache = new Map();
  function file(rel) {
    const full = path.join(PUBLIC, rel);
    if (!full.startsWith(PUBLIC + path.sep) || /[\\:\0]|\/\./.test(rel)) return null; // no way out, nothing hidden, no Windows specialities
    let st;
    try { st = fs.statSync(full); } catch { return null; }
    if (!st.isFile()) return null;
    const hit = cache.get(full);
    if (hit && hit.at === st.mtimeMs) return hit;
    let body;
    try { body = fs.readFileSync(full); } catch { return null; }
    const type = TYPES[path.extname(full)] || 'application/octet-stream';
    const it = {
      at: st.mtimeMs, body, type,
      gz: /text|javascript|json|svg/.test(type) ? zlib.gzipSync(body) : null,
      tag: '"' + crypto.createHash('sha1').update(body).digest('base64url').slice(0, 16) + '"',
    };
    cache.set(full, it);
    return it;
  }

  const server = http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    if (p === '/healthz') {
      const it = { ok: true, rooms: rooms.size, players: socks.size };
      // Opened on this very computer? Then "localhost" is no use in an invitation: tell the page the address phones can reach.
      if (/^(localhost|127\.|\[::1)/i.test(req.headers.host || '')) it.lan = addresses(server.address()?.port)[0] || '';
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(it));
      return;
    }
    if (p === '/parties') { // the ones anybody may walk into
      const list = [...rooms.values()].filter(r => r.party.open && r.party.present().length).slice(0, 20)
        .map(r => ({ code: r.code, host: r.party.leader()?.name || '', n: r.party.present().length, max: MAX_PLAYERS, ph: r.party.phase }));
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(list));
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const f = file(p.endsWith('/') ? p + 'index.html' : p);
    if (!f) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Return to sender: nothing at this address.'); return; }
    const head = {
      'content-type': f.type, etag: f.tag, 'cache-control': 'no-cache', vary: 'accept-encoding',
      'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
    };
    if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, head).end(); return; }
    const gz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gz) head['content-encoding'] = 'gzip';
    const body = gz ? f.gz : f.body;
    head['content-length'] = body.length;
    res.writeHead(200, head);
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  // --- rooms ----------------------------------------------------------------------

  function newCode() {
    for (let i = 0; i < 50; i++) {
      let c = '';
      for (let j = 0; j < 4; j++) c += CLEAR[crypto.randomInt(CLEAR.length)];
      if (!rooms.has(c)) return c;
    }
    return null;
  }

  function openRoom(open, want) {
    if (rooms.size >= maxRooms) { // full: let go of whichever room has stood empty the longest
      let old = null;
      for (const r of rooms.values()) if (!r.socks.size && (!old || r.empty > old.empty)) old = r;
      if (!old) return null;
      rooms.delete(old.code);
    }
    const code = want || newCode();
    if (!code) return null;
    const room = { code, party: new Party({ code, open, auto: open, seed: crypto.randomInt(2 ** 31) }), socks: new Map(), keys: new Map(), sent: 0, dirty: true, empty: 0 };
    rooms.set(code, room);
    return room;
  }

  const err = (s, e, m) => s.send(JSON.stringify({ t: 'err', e, m }));

  function enter(s, room) {
    if (!room) { err(s, 'busy', 'The server is full. Try again in a minute.'); return; }
    if (s.room === room) return;
    leave(s);
    // Same phone, new connection: give them their courier back. Two windows of one browser are two people, though.
    let id = '';
    if (s.key) for (const [i, o] of room.keys) {
      if (o.key !== s.key || !room.party.member(i)) continue;
      if (o.page === s.page) { id = i; break; }
      if (!(Date.now() - room.socks.get(i)?.seen < TWIN_MS)) id = i; // that window is closed: this is the page loaded again
    }
    if (id) {
      const old = room.socks.get(id);
      if (old && old !== s) { old.room = null; old.close(4000); }
      room.party.join(id, s.who); room.party.setAway(id, false);
    } else {
      id = 'w' + crypto.randomBytes(6).toString('base64url');
      if (!room.party.join(id, s.who)) { err(s, 'full', `That party already has ${MAX_PLAYERS} couriers.`); return; }
      for (const i of room.keys.keys()) if (!room.party.member(i)) room.keys.delete(i);
    }
    room.keys.set(id, { key: s.key, page: s.page });
    s.room = room; s.id = id;
    room.socks.set(id, s); room.empty = 0; room.dirty = true;
    s.send(JSON.stringify({ t: 'in', code: room.code, id }));
  }

  function leave(s, dropped = false) {
    const room = s.room;
    if (!room) return;
    s.room = null;
    if (room.socks.get(s.id) === s) room.socks.delete(s.id);
    if (dropped) room.party.setGone(s.id, true); else { room.party.leave(s.id); if (!room.party.member(s.id)) room.keys.delete(s.id); }
    room.dirty = true;
  }

  function message(s, text) {
    const now = Date.now();
    s.budget = Math.min(150, s.budget + (now - s.budgetAt) * 0.07); s.budgetAt = now;
    if (--s.budget < 0) { s.close(1008); return; }
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'u': if (s.room) {
        const me = s.room.party.member(s.id), was = me?.last;
        s.room.party.update(s.id, m.u);
        // A door slammed, a pad was used: everyone hears at once. Not more often than people act, whatever a client claims.
        if (me && me.last !== was && now - (me.told || 0) > 150) { me.told = now; s.room.sent = 0; }
      } break;
      case 'c': if (s.room) { s.room.party.cmd(s.id, m.c); s.room.dirty = true; } break;
      case 'hello':
        if (m.v !== PROTOCOL) { err(s, 'version', 'This page is out of date. Reload it.'); break; }
        s.key = typeof m.key === 'string' && m.key.length >= 8 && m.key.length <= 64 ? m.key : '';
        s.page = typeof m.page === 'string' ? m.page.slice(0, 16) : '';
        s.who = { name: m.name, color: m.color, hat: m.hat, trail: m.trail };
        break;
      case 'create': enter(s, openRoom(false)); break;
      case 'join': {
        const code = String(m.code || '').toUpperCase();
        const room = rooms.get(code);
        if (room) enter(s, room);
        else if (m.make && CODE.test(code)) enter(s, openRoom(false, code)); // an old invite link: whoever follows it meets here again
        else err(s, 'nocode', 'That party is over. Ask your friend for a new link.');
        break;
      }
      case 'quick': {
        let best = null;
        for (const r of rooms.values()) {
          const n = r.party.present().length;
          const rank = n + (r.party.auto ? 20 : 0);
          if (r.party.open && n && n < MAX_PLAYERS && (!best || rank > best.rank)) best = { room: r, rank };
        }
        enter(s, best?.room || openRoom(true));
        break;
      }
      case 'away': if (s.room) { s.room.party.setAway(s.id, m.on); s.room.dirty = true; } break;
      case 'leave': leave(s); break;
      case 'ping': s.send(JSON.stringify({ t: 'pong', n: +m.n || 0 })); break;
      default:
    }
  }

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    let p = '';
    try { p = new URL(req.url, 'http://x').pathname; } catch { /* handled below */ }
    if (p !== '/ws' || socks.size >= maxRooms * MAX_PLAYERS) { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n', () => socket.destroy()); return; }
    const s = accept(req, socket, head);
    if (!s) return;
    s.budget = 150; s.budgetAt = Date.now(); s.room = null; s.id = ''; s.key = ''; s.page = ''; s.who = {};
    socks.add(s);
    s.onmessage = (t) => { try { message(s, t); } catch (e) { log('message failed', e); } };
    s.onclose = () => { socks.delete(s); leave(s, true); };
  });

  // --- the clock ---------------------------------------------------------------------

  let last = performance.now();
  const clock = setInterval(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const room of rooms.values()) {
      const P = room.party;
      room.empty = room.socks.size ? 0 : room.empty + dt;
      if (room.empty > KEEP) { rooms.delete(room.code); continue; }
      if (room.empty > 2) continue; // nobody there: time stands still until somebody is back
      try { P.step(dt); } catch (e) { log('room failed', e); P.toLobby(); room.dirty = true; }
      const idle = P.phase === LOBBY;
      if (now - room.sent >= (idle && !room.dirty ? 1000 : SEND_MS)) {
        room.sent = now; room.dirty = false;
        if (!room.socks.size) continue;
        let text;
        try { text = `{"t":"s","s":${JSON.stringify(P.snapshot())}}`; } catch (e) { log('snapshot failed', e); P.toLobby(); room.dirty = true; continue; }
        for (const s of [...room.socks.values()]) if (s.backlog < 48 * 1024) s.send(text); // slow reader: skip, the next one supersedes it
      }
    }
  }, STEP_MS);

  const pulse = setInterval(() => {
    const now = Date.now();
    for (const s of socks) if (now - s.seen > 30000 || s.backlog > 1024 * 1024) s.end(); else s.ping();
  }, 10000);

  server.on('close', () => { clearInterval(clock); clearInterval(pulse); });
  return { server, rooms, stop: () => new Promise(r => { for (const s of socks) s.end(); server.close(r); server.closeAllConnections?.(); }) };
}

/** Where phones on the same network find this computer, the likeliest first. */
export function addresses(port, cards = os.networkInterfaces(), boxed = fs.existsSync('/.dockerenv')) {
  if (boxed) return []; // a container only knows its own inside
  const out = [];
  for (const [name, list] of Object.entries(cards)) {
    const virtual = /^(docker|br-|bridge|veth|virbr|vmnet|vbox|utun|tun|tap|wg|zt|lxc|podman)|vmware|virtualbox|hyper-v|wsl|vpn|tailscale|zerotier|hamachi|radmin|nordlynx|bluetooth/i.test(name);
    for (const a of list || []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal || /^169\.254\./.test(a.address)) continue;
      const home = /^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 2 : 3;
      const own = /\.1$/.test(a.address); // this computer is the router there: a network of its own, for virtual machines or a hotspot
      out.push({ at: `http://${a.address}:${port}`, rank: home + (own ? 5 : 0) + (virtual ? 10 : 0) });
    }
  }
  return out.sort((a, b) => a.rank - b.rank).map(o => o.at);
}

/** A code to scan off the terminal, two squares per character. */
function print(text) {
  const q = qr(text), lines = [];
  if (!q) return '';
  for (let y = -2; y < q.n + 2; y += 2) {
    let s = '';
    for (let x = -2; x < q.n + 2; x++) s += q.dark(x, y) ? (q.dark(x, y + 1) ? '\u2588' : '\u2580') : q.dark(x, y + 1) ? '\u2584' : ' ';
    lines.push('  \x1b[30;107m' + s + '\x1b[0m');
  }
  return lines.join('\n');
}

/** Started as a program, not imported by a test? Links and the case of a drive letter do not count. */
function program() {
  try { return fs.realpathSync(process.argv[1]).toLowerCase() === fs.realpathSync(fileURLToPath(import.meta.url)).toLowerCase(); } catch { return false; }
}

if (program()) {
  const asked = +(process.argv[2] || process.env.PORT) || 0;
  let port = asked || 8080;
  const { server, stop } = createServer({ log: console.error });
  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') { console.error(e); process.exit(1); }
    if (!asked && port < 8090) { server.listen(++port); return; } // nobody insisted on that one
    console.error(`Port ${port} is taken. Try another one: npm start ${port + 1}`); process.exit(1);
  });
  server.on('listening', () => {
    console.log(`\n  Bomb Delivery is open for business.\n\n  On this computer   http://localhost:${port}`);
    const near = addresses(port);
    for (const a of near) console.log(`  On your phones     ${a}   (same Wi-Fi)`);
    if (near.length && process.stdout.isTTY) console.log('\n' + print(near[0]) + '\n\n  Or scan this. Stop with Ctrl+C.');
    console.log('');
  });
  server.listen(port);
  // As the first process in a container Node ignores these two unless told otherwise.
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stop().then(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); });
}
