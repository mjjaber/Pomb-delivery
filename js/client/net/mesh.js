// Parties by link, on any plain web host: no server of our own, no accounts. Whoever has the link is in.
//
// Pages find each other through public MQTT relays: the topic and the key both come from the secret in the link, so a
// relay sees neither the names nor the game. Then they connect to each other directly (WebRTC) and play over that. Where two
// networks will not let that happen, those two go on through the relay, with fewer updates a second.
//
// To the rest of the game a Mesh looks like the live channel of a claude.ai artifact: every page says "this is my state
// right now" (presence) and sees the latest state of the others (peers). So who referees, who takes over from whom and what
// is believed is decided in room.js for both, and tested there. This file only carries states.

const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://test.mosquitto.org:8081/mqtt']; // both at once: one may be down
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const SIGNS = 'abcdefghjkmnpqrstuvwxyz23456789';
const MAX_PEERS = 14, MAX_STATE = 16e3, MAX_FRAME = 2e5;
const SMALL = 1100; // bytes: fits one packet, so it may as well go whole
const RELAY_GAP = 120; // ms between states over a relay
const HEAR_ME = 2000; // so often a page says where it is while it has nobody, for whoever comes next
const DEAF = 1500; // nothing over a direct line for this long: use the relay as well
const LOST = 12e3, ASLEEP = 130e3; // a silent page is gone after this; one that said it would be away has longer
/** What moves in a snapshot. The rest of it (names, settings, arena) is sent once and then referred to. */
const MOVING = new Set(['q', 't', 'p', 'b', 'd', 'a', 'k', 'o', 'c', 'y', 'ev', 'n', 'aw', 'pt', 'w']);

const utf = new TextEncoder(), text = new TextDecoder();
const now = () => performance.now();
const same = (a, b) => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
const random = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), v => SIGNS[v % SIGNS.length]).join('');

/** The secret in a link: 31^10 of them, nobody guesses one. */
export const secret = () => random(10);
/** Needs https (for the encryption) or localhost. */
export const possible = () => !!(globalThis.WebSocket && globalThis.crypto?.subtle);

// --- a relay: as much of MQTT 3.1.1 as it takes to say and hear things on one topic ------------------------------------

const word = (s) => { const b = utf.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
function packet(type, ...parts) {
  let size = 0; for (const p of parts) size += p.length;
  const head = [type]; let n = size;
  do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; head.push(b); } while (n);
  const out = new Uint8Array(head.length + size); out.set(head);
  let i = head.length; for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
}

class Relay {
  constructor(url, topic, ondata, onstate) { Object.assign(this, { url, topic, ondata, onstate, up: false, tries: 0, dead: false, ws: null }); this.open(); }

  open() {
    if (this.dead) return;
    clearTimeout(this.timer); clearInterval(this.beat);
    this.rest = new Uint8Array(0); this.heard = now();
    let ws;
    try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch { this.again(); return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(packet(16, word('MQTT'), [4, 2, 0, 40], word('bomb' + random(14)))); // a clean session, 40 s of patience
    ws.onmessage = (e) => { if (ws === this.ws) this.read(new Uint8Array(e.data)); };
    ws.onclose = ws.onerror = () => { if (ws === this.ws) this.again(); };
    this.beat = setInterval(() => { if (now() - this.heard > 34e3) this.fresh(); else if (ws.readyState === 1) ws.send(new Uint8Array([192, 0])); }, 12e3);
  }

  drop() { const ws = this.ws; this.ws = null; clearInterval(this.beat); try { ws?.close(); } catch { /* it was closed */ } if (this.up) { this.up = false; this.onstate(); } }
  again() { this.drop(); if (this.dead) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.open(), Math.min(12e3, 600 * 2 ** this.tries++)); }
  /** Do not wait for the next try. */
  fresh() { this.drop(); this.tries = 0; this.open(); }

  read(d) {
    this.heard = now();
    if (this.rest.length) { const a = new Uint8Array(this.rest.length + d.length); a.set(this.rest); a.set(d, this.rest.length); d = a; }
    let at = 0;
    while (d.length - at >= 2) {
      let size = 0, by = 1, i = 1, b;
      do { if (at + i >= d.length) { this.rest = d.slice(at); return; } b = d[at + i++]; size += (b & 127) * by; by *= 128; } while (b & 128 && i < 5);
      if (size > MAX_FRAME) { this.again(); return; }
      if (d.length - at - i < size) break;
      const type = d[at] >> 4, body = d.subarray(at + i, at + i + size);
      at += i + size;
      if (type === 2) { if (body[1]) { this.again(); return; } this.ws.send(packet(130, [0, 1], word(this.topic), [0])); } // let in: subscribe
      else if (type === 9) { if (body[2] & 128) { this.again(); return; } this.up = true; this.tries = 0; this.onstate(); }
      else if (type === 3 && size > 2) this.ondata(body.slice(2 + (body[0] << 8 | body[1])));
    }
    this.rest = d.slice(at);
  }

  send(data) { if (this.up && this.ws?.readyState === 1 && this.ws.bufferedAmount < 6e4) this.ws.send(packet(48, word(this.topic), data)); }
  close() { this.dead = true; clearTimeout(this.timer); try { this.ws?.send(new Uint8Array([224, 0])); } catch { /* not open */ } this.up = false; this.drop(); }
}

// --- the channel ------------------------------------------------------------------------------------------------------------

export class Mesh {
  /** by: who this device is, the same after a reload. relays, direct: for tests. */
  constructor(code, { by = '', relays = RELAYS, direct = true } = {}) {
    this.code = code; this.id = random(8); this.by = by || this.id;
    this.direct = direct && 'RTCPeerConnection' in globalThis;
    this.others = new Map(); // id -> the page behind it
    this.mine = {}; this.list = null;
    this.n = 0; this.base = null; // the last whole state the direct lines were given
    this.seen = new Set(); this.sentAt = -1e9; this.relayAt = -1e9; this.due = 0; this.chain = Promise.resolve();
    this.relays = []; this.dead = false; this.was = false; this.tell = () => {};
    this.start(relays).catch(() => {});
  }

  async start(urls) {
    const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', utf.encode(s + this.code)));
    const topic = 'bombdelivery/' + Array.from((await hash('bomb delivery party ')).slice(0, 14), b => b.toString(16).padStart(2, '0')).join('');
    this.key = await crypto.subtle.importKey('raw', await hash('bomb delivery key '), 'AES-GCM', false, ['encrypt', 'decrypt']);
    if (this.dead) return;
    this.relays = urls.map(u => new Relay(u, topic, (d) => this.fromRelay(d), () => this.state()));
    this.timer = setInterval(() => this.care(), 1000);
    this.wake = () => {
      if (globalThis.document?.hidden) { this.hid = Date.now(); return; }
      const long = this.hid && Date.now() - this.hid > 8e3; this.hid = 0; // a phone cuts the lines of a page nobody looks at, often without telling it
      for (const r of this.relays) if (long || !r.ws || r.ws.readyState > 1) r.fresh();
    };
    globalThis.document?.addEventListener('visibilitychange', this.wake); globalThis.addEventListener?.('online', this.wake);
    this.bye = (e) => { if (!e.persisted) this.close(); };
    globalThis.addEventListener?.('pagehide', this.bye);
  }

  // --- what RoomHub asks of a channel ---

  /** Everything this page wants known; null takes a field back. Sent as often as the lines allow, always the latest. */
  presence(patch) {
    const m = { ...this.mine };
    for (const k in patch) if (patch[k] === null) delete m[k]; else m[k] = patch[k];
    this.mine = m; this.list = null;
    if (patch.h || patch.p === null) { this.flush(true); return Promise.resolve(); } // about to be frozen, or leaving: now or never
    if (!this.due) { const wait = this.sentAt + (this.others.size > 5 ? 48 : 30) - now(); if (wait <= 1) this.flush(); else this.due = setTimeout(() => this.flush(), wait); }
    return Promise.resolve();
  }

  peers() {
    if (!this.list) {
      this.list = [{ peer: this.id, by: this.by, sameTab: true, kind: 'viewer', presence: this.mine, updatedAt: Date.now() }];
      for (const p of this.others.values()) if (p.entry) this.list.push(p.entry);
    }
    return this.list;
  }

  connected() { if (this.relays.some(r => r.up)) return true; for (const p of this.others.values()) if (this.near(p)) return true; return false; }
  onPeers() { return () => {}; }
  onConnection(fn) { this.tell = fn; return () => {}; }
  state() { const up = this.connected(); if (up && !this.was) this.shout(); if (up !== this.was) { this.was = up; this.tell(up); } }

  close() {
    if (this.dead) return;
    this.relay('by', 0);
    for (const p of this.others.values()) if (p.c?.readyState === 'open') try { p.c.send('["by",0]'); } catch { /* closing already */ }
    this.dead = true;
    clearInterval(this.timer); clearTimeout(this.due);
    globalThis.document?.removeEventListener('visibilitychange', this.wake); globalThis.removeEventListener?.('online', this.wake); globalThis.removeEventListener?.('pagehide', this.bye);
    setTimeout(() => { for (const p of this.others.values()) this.hang(p); for (const r of this.relays) r.close(); }, 250); // the goodbye has to get out first
  }

  // --- saying it ---

  /** A direct line that works, as far as we can hear. */
  near(p) { return p.u?.readyState === 'open' && now() - p.heard < DEAF; }

  flush(urgent = false) {
    clearTimeout(this.due); this.due = 0;
    if (this.dead) return;
    const t = now(), m = this.mine, s = m.s; this.sentAt = t; this.n++;
    let far = false, line = '';
    for (const p of this.others.values()) {
      if (!this.near(p) && t - p.seen < LOST) far = true;
      if (p.u?.readyState !== 'open') continue;
      if (!line) line = this.compose(m, s, urgent);
      try { if (urgent) p.c.send(line); else if (p.u.bufferedAmount < 9e3) { if (p.base !== this.base) { p.base = this.base; if (this.base) p.c.send(this.base.line); } p.u.send(line); } } catch { /* the line just broke: care() sees to it */ }
    }
    if (urgent || (far && t - this.relayAt >= RELAY_GAP)) this.shout();
  }

  /** Small states go whole. A referee's goes as what has moved since the last whole one, which every line gets once, for certain. */
  compose(m, s, whole) {
    const all = JSON.stringify(['st', [this.n, this.by, m]]);
    if (whole || !s || all.length < SMALL) return all;
    const b = this.base, moved = {}, top = {};
    let fits = !!b && Object.keys(b.s).length === Object.keys(s).length && Object.keys(b.m).length === Object.keys(m).length;
    if (fits) for (const k in s) { if (!(k in b.s)) { fits = false; break; } if (MOVING.has(k)) moved[k] = s[k]; else if (!same(s[k], b.s[k])) { fits = false; break; } }
    if (fits) for (const k in m) if (k !== 's') { if (!(k in b.m)) { fits = false; break; } if (!same(m[k], b.m[k])) top[k] = m[k]; }
    if (!fits) { this.base = { n: this.n, m: JSON.parse(JSON.stringify(m)), s: JSON.parse(JSON.stringify(s)), line: JSON.stringify(['ba', [this.n, this.by, m]]) }; for (const k in s) if (MOVING.has(k)) moved[k] = s[k]; }
    return JSON.stringify(['mo', [this.n, this.base.n, top, moved]]);
  }

  /** My whole state to everybody, through the relays. */
  shout(to = 0) { this.relayAt = now(); this.relay('st', [++this.n, this.by, this.mine], to); }

  relay(kind, data, to = 0) {
    if (!this.key || !this.relays.some(r => r.up)) return;
    const plain = utf.encode(JSON.stringify([this.id, random(6), to, kind, data]));
    this.chain = this.chain.then(async () => {
      const iv = crypto.getRandomValues(new Uint8Array(12)), body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, plain));
      const out = new Uint8Array(12 + body.length); out.set(iv); out.set(body, 12);
      for (const r of this.relays) r.send(out);
    }).catch(() => {});
  }

  // --- hearing it ---

  async fromRelay(d) {
    if (d.length < 30 || this.dead) return;
    let m;
    try { m = JSON.parse(text.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(0, 12) }, this.key, d.slice(12)))); } catch { return; } // not from anybody with the link
    if (this.dead || !Array.isArray(m)) return;
    const [id, tag, to, kind, data] = m;
    if (typeof id !== 'string' || !/^[a-z2-9]{8}$/.test(id) || id === this.id || (to && to !== this.id)) return;
    const once = id + tag; // both relays bring it
    if (this.seen.has(once)) return;
    this.seen.add(once); if (this.seen.size > 900) this.seen = new Set([...this.seen].slice(300));
    let p = this.others.get(id);
    if (!p) {
      if (kind === 'by' || this.others.size >= MAX_PEERS) return;
      this.others.set(id, p = { id, n: 0, seen: now(), heard: -1e9, entry: null, base: null, given: null, pc: null, c: null, u: null, ice: [], fails: 0, next: 0 });
      this.shout(id); // somebody new: let them know at once who is here
    }
    this.take(p, kind, data);
  }

  take(p, kind, d) {
    p.seen = now();
    if (kind === 'by') { this.drop(p); return; }
    if (kind === 'sd' || kind === 'ic') { this.signal(p, kind, d); return; }
    if (!Array.isArray(d) || !Number.isInteger(d[0])) return;
    if (kind === 'mo') {
      const g = p.given;
      if (!g || g.n !== d[1] || d[0] <= p.n || !d[2] || !d[3]) return; // the state it refers to is still on its way, or it is old news
      p.n = d[0]; this.put(p, { ...g.m, ...d[2], s: { ...g.m.s, ...d[3] } });
      return;
    }
    const m = d[2];
    if (!m || typeof m !== 'object' || Array.isArray(m)) return;
    if (typeof d[1] === 'string' && d[1].length <= 40) p.by = d[1];
    if (kind === 'ba') { if (m.s && typeof m.s === 'object') p.given = { n: d[0], m }; if (d[0] < p.n) return; } else if (kind !== 'st' || d[0] <= p.n) return;
    p.n = d[0]; this.put(p, m);
  }

  /** Fields that did not change stay the same objects: that is how room.js knows there is no news in them. */
  put(p, m) {
    const old = p.entry?.presence;
    if (old) for (const k in m) if (k in old && same(old[k], m[k])) m[k] = old[k];
    p.entry = { peer: p.id, by: p.by || p.id, sameTab: false, kind: 'viewer', presence: m, updatedAt: Date.now() };
    this.list = null;
  }

  drop(p) { this.hang(p); this.others.delete(p.id); this.list = null; this.state(); }

  care() {
    const t = now(), slept = t - (this.cared || t) > 5e3; this.cared = t;
    let alone = true;
    for (const p of [...this.others.values()]) {
      if (slept) p.seen = Math.max(p.seen, t - LOST / 2); // it was me who was away
      if (t - p.seen > (p.entry?.presence.h ? ASLEEP : LOST)) { this.drop(p); continue; }
      if (!this.near(p)) alone = false;
      if (this.direct && p.c?.readyState !== 'open' && this.id < p.id && t > p.next && p.fails < 4 && t - p.seen < 6e3) this.call(p);
    }
    if (t - this.relayAt > (alone && this.others.size ? 3 * HEAR_ME : HEAR_ME)) this.shout();
    this.state();
  }

  // --- the direct line: the smaller id calls ---

  line(p) {
    this.hang(p);
    const pc = p.pc = new RTCPeerConnection({ iceServers: ICE }), mine = () => p.pc === pc;
    p.ice = [];
    const c = p.c = pc.createDataChannel('c', { negotiated: true, id: 1 }), u = p.u = pc.createDataChannel('u', { negotiated: true, id: 2, ordered: false, maxRetransmits: 0 });
    pc.onicecandidate = (e) => { if (e.candidate && mine()) this.relay('ic', e.candidate.toJSON(), p.id); };
    const lost = () => { if (mine()) { this.hang(p); p.next = now() + 1500; this.state(); } };
    c.onopen = () => { if (mine()) { p.fails = 0; p.base = null; } };
    c.onclose = lost;
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') lost(); };
    c.onmessage = u.onmessage = (e) => {
      if (!mine() || typeof e.data !== 'string' || e.data.length > MAX_STATE) return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (Array.isArray(m) && m[0] !== 'sd' && m[0] !== 'ic') { p.heard = now(); this.take(p, m[0], m[1]); }
    };
    return pc;
  }

  hang(p) {
    const pc = p.pc; p.pc = p.c = p.u = null; p.heard = -1e9;
    if (pc) { pc.onicecandidate = pc.onconnectionstatechange = null; try { pc.close(); } catch { /* gone already */ } }
  }

  async call(p) {
    p.fails++; p.next = now() + 13e3;
    try { const pc = this.line(p); await pc.setLocalDescription(await pc.createOffer()); if (p.pc === pc) this.relay('sd', { type: 'offer', sdp: pc.localDescription.sdp }, p.id); } catch { this.hang(p); }
  }

  async signal(p, kind, d) {
    if (!this.direct || !d) return;
    try {
      if (kind === 'ic') { if (p.pc?.remoteDescription) await p.pc.addIceCandidate(d); else if (p.ice.length < 40) p.ice.push(d); return; }
      if (d.type === 'offer') {
        const early = p.pc ? [] : p.ice, pc = this.line(p); p.ice = early;
        await pc.setRemoteDescription({ type: 'offer', sdp: String(d.sdp) }); await pc.setLocalDescription(await pc.createAnswer());
        if (p.pc !== pc) return;
        this.relay('sd', { type: 'answer', sdp: pc.localDescription.sdp }, p.id);
      } else if (d.type === 'answer' && p.pc?.signalingState === 'have-local-offer') await p.pc.setRemoteDescription({ type: 'answer', sdp: String(d.sdp) });
      else return;
      for (const c of p.ice.splice(0)) await p.pc?.addIceCandidate(c).catch(() => {});
    } catch { /* then through the relay */ }
  }
}
