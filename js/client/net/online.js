// Finds out how this copy of the game can go online, and opens sessions that way:
//   room  the page is a claude.ai artifact: everyone who has it open shares one live channel   net/room.js
//   ws    the page comes from our own server: node server/server.js                            net/ws.js
//   mesh  a plain web host (GitHub Pages and the like): page to page, whoever has the link is in   net/mesh.js
//   ''    none of these (a file on disk, plain http): solo only
// The search never holds up solo play. `state` goes 'checking' -> 'ready' | 'off'.

import { WsSession } from './ws.js';

export class Online {
  constructor(store, changed = () => {}) {
    this.store = store; this.changed = changed;
    this.state = 'checking'; this.kind = ''; this.why = '';
    this.hub = null; this.list = []; this.polled = -9e3; // the first look is due at once
    this.home = location.origin + location.pathname; // where friends find the game; the server knows better when this page is on "localhost"
    this.find().catch(() => this.off('Online play is not available right now.'));
  }

  async find() {
    if (window.claude?.use) {
      const { RoomHub } = await import('./room.js');
      const hub = await RoomHub.open();
      if (!hub) { this.off('Live play needs you signed in to Claude, with more than view-only access to this page.'); return; }
      this.home = document.querySelector('meta[name="game:home"]')?.content || ''; // a page in a frame cannot see its own address
      this.hub = hub; this.on('room');
      return;
    }
    let at = /^https?:$/.test(location.protocol) ? null : {}; // null: no answer yet. One lost request must not decide the evening
    for (let i = 0; i < 5 && !at; i++) {
      if (i) await new Promise(r => setTimeout(r, 500 * i));
      at = await fetch('healthz', { cache: 'no-store' }).then(r => (r.ok ? r.json().catch(() => ({})) : {}), () => null);
    }
    if (at?.ok) { if (at.lan) this.home = at.lan + '/'; this.on('ws'); return; }
    if (at && /^https?:$/.test(location.protocol)) {
      const [mesh, room] = await Promise.all([import('./mesh.js'), import('./room.js')]);
      if (mesh.possible()) { this.mesh = { ...mesh, ...room }; this.on('mesh'); return; }
    }
    this.off(at ? 'Playing with friends needs a secure address (https). Solo works fine here.' : 'No answer from the server. Reload the page to try again.');
  }

  on(kind) { this.kind = kind; this.state = 'ready'; this.changed(); }
  off(why) { this.state = 'off'; this.why = why; this.changed(); }

  /** Parties you could walk into: [{ code, host, n, max, ph }]. Cheap: call it as often as you like. */
  parties() {
    if (this.kind === 'room') return this.hub.parties();
    if (this.kind === 'ws' && performance.now() - this.polled > 3000) {
      this.polled = performance.now();
      fetch('parties', { cache: 'no-store' }).then(r => r.json()).then(l => { if (Array.isArray(l)) this.list = l; }).catch(() => {});
    }
    return this.list;
  }

  /**
   * want: { t: 'quick' } | { t: 'create' } | { t: 'join', code, make }   make: open it if nobody is there (invite links)
   * who:  { name, color, hat }
   * Returns a session at once; await session.ready to know whether it worked.
   */
  connect(want, who) {
    if (this.kind === 'room') return this.hub.connect(want, who);
    if (this.kind === 'mesh') return this.meet(want, who);
    const u = new URL('ws', location.href);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'; u.hash = ''; u.search = '';
    return new WsSession({ url: u.href, who, want, key: this.store.data.key });
  }

  /** A channel for this one party, made from the secret in its link. */
  meet(want, who) {
    const { Mesh, RoomHub, secret } = this.mesh, code = want.code || secret();
    const q = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? new URLSearchParams(location.search) : new Map(); // for tests
    const room = new Mesh(code, { by: this.store.data.device, direct: !q.has('nodirect'), ...(q.get('relay') ? { relays: q.get('relay').split(',') } : {}) });
    return new RoomHub(room).connect({ ...want, code }, who);
  }

  /**
   * The address that brings a friend straight into this party, or '' if nobody has told us (see game:home in index.html).
   * by: who sends it, for the label they will see. An address on claude.ai has no room for that.
   */
  link(code, by = '') { return this.state === 'ready' && this.home ? this.home + '#' + code + (by && this.kind !== 'room' ? '&by=' + encodeURIComponent(by) : '') : ''; }
}
