// Online play against the self-hosted server. One WebSocket; if it drops, we come back to the same
// room and the same courier (a bot drives it in the meantime).

import { PROTOCOL } from '../../shared/const.js';

const SEND_EVERY = 0.047;
const DEAF = 5; // seconds of being looked at without a word: that line is dead. The server speaks at least once a second
const PAGE = Math.random().toString(36).slice(2, 12); // tells two windows of one browser apart
const secs = () => performance.now() / 1000;

export class WsSession {
  /** want: { t: 'quick' } | { t: 'create' } | { t: 'join', code }   who: { name, color, hat } */
  constructor({ url, who, want, key }) {
    this.kind = 'ws';
    this.id = ''; this.code = '';
    this.status = 'connecting'; this.error = null; this.fatal = false;
    this.latest = null; this.latestAt = 0;
    this.rtt = 0;
    this.url = url; this.who = who; this.want = want; this.key = key;
    this.left = false; this.tries = 0; this.sent = 0; this.lastAct = 0; this.lostAt = 0; this.again = 0; this.mute = 0; this.heardAt = 0; this.hellos = 0; this.alone = true;
    this.ready = new Promise((ok, no) => { this.ok = ok; this.no = no; });
    this.ready.catch(() => {});
    this.connect();
  }

  connect() {
    let ws;
    try { ws = new WebSocket(this.url); } catch (e) { this.fail('Could not reach the server.'); return; }
    this.ws = ws;
    clearTimeout(this.limit); this.limit = setTimeout(() => this.giveUp(ws), 6000); // until the server has answered, not only picked up
    ws.onopen = () => {
      this.hellos++;
      this.send({ t: 'hello', v: PROTOCOL, key: this.key, page: PAGE, ...this.who });
      this.send(this.code ? { t: 'join', code: this.code } : this.want);
    };
    ws.onmessage = (e) => { if (this.ws === ws) this.message(e.data); };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      clearTimeout(this.limit);
      // 4000: my courier went to another line. To another tab, or to an earlier line of mine whose hello was late: then come in again.
      if (e?.code === 4000 && this.alone) this.fail('This party is open in another tab.'); else this.dropped();
    };
  }

  /** This line is dead, whether or not the browser has noticed. */
  giveUp(ws) { if (!ws || this.ws !== ws) return; this.ws = null; ws.close(); this.dropped(); }

  message(text) {
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (m.t === 's') { this.latest = m.s; this.latestAt = secs(); } else if (m.t === 'in') {
      clearTimeout(this.limit);
      this.id = m.id; this.code = m.code; this.status = 'ok'; this.tries = 0; this.lostAt = 0; this.mute = 0;
      this.alone = this.hellos === 1; this.hellos = 0;
      if (this.hidden) this.send({ t: 'away', on: true }); // came in while nobody was looking
      this.ok(this);
    } else if (m.t === 'err') this.fail(m.m || 'The server refused.'); else if (m.t === 'pong') this.rtt = Math.round(performance.now() - m.n);
  }

  dropped() {
    if (this.left || this.fatal) return;
    if (!this.code) { if (++this.tries > 2) this.fail('Could not reach the server.'); else setTimeout(() => { if (!this.left) this.connect(); }, 400); return; }
    this.status = 'lost';
    if (!this.lostAt) this.lostAt = secs();
    // A phone in a pocket stops our clock, so only time spent looking counts towards giving up.
    if (secs() - this.lostAt > 90 && this.tries > 12) { this.fail('Lost the connection to the party.'); return; }
    clearTimeout(this.again);
    this.again = setTimeout(() => { if (!this.left) this.connect(); }, Math.min(3000, 250 * 2 ** this.tries++));
  }

  /** Back in front: do not sit out the wait, try right now. */
  wake() {
    if (this.left || this.fatal || !this.code) return;
    if (this.status === 'lost') { clearTimeout(this.again); this.tries = 0; this.lostAt = secs(); if (!(this.ws?.readyState === 0)) this.connect(); }
  }

  fail(text) {
    this.error = text; this.fatal = true; this.status = 'lost';
    this.no(new Error(text));
    this.ws?.close();
  }

  send(o) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(o)); }

  tick(dt, now) {
    if (this.status !== 'ok') return;
    if (now > (this.pingAt || 0)) { this.pingAt = now + 2.5; this.send({ t: 'ping', n: Math.round(performance.now()) }); }
    // A phone that changes networks may never be told that its old line is dead: after a silence come in on a new one.
    if (this.latestAt !== this.heardAt) { this.heardAt = this.latestAt; this.mute = 0; } else if ((this.mute += dt) > DEAF) this.giveUp(this.ws);
  }

  report(u) {
    const now = secs();
    const act = u[7].length ? u[7][u[7].length - 1][0] : 0;
    // Something new was done: say so at once. Otherwise about 20 times a second.
    if (act === this.lastAct && now - this.sent < SEND_EVERY) return;
    if (now - this.sent < 0.015) return;
    this.lastAct = act; this.sent = now;
    this.send({ t: 'u', u });
  }

  cmd(c) {
    if (c.k === 'me') { this.who = { ...this.who, ...c }; delete this.who.k; } // a reconnect introduces me again
    this.send({ t: 'c', c });
  }
  away(on) { this.hidden = on; this.send({ t: 'away', on }); }
  leave() { this.left = true; this.send({ t: 'leave' }); this.ws?.close(); }
}
