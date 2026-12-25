// Solo play, and the bots that play behind the title screen: the whole party runs inside this page.

import { Party } from '../../shared/party.js';
import { RESULTS, TICK } from '../../shared/const.js';

export class SoloSession {
  /** o: { name, color, hat, size, skill, map, seed, attract, easy, turn }   easy: somebody's very first match */
  constructor(o = {}) {
    this.kind = 'solo';
    this.id = o.attract ? '-' : 'me';
    this.status = 'ok';
    this.attract = !!o.attract;
    this.paused = false;
    this.party = new Party({ seed: o.seed || 1, size: o.size, skill: o.skill, map: o.map, easy: !!o.easy, turn: o.turn || 0 });
    this.party.attract = this.attract;
    if (!this.attract) { this.party.join('me', o); this.party.self = 'me'; }
    this.party.start();
    this.latest = this.party.snapshot();
    this.latestAt = 0;
  }

  tick(dt, now) {
    if (this.paused) return;
    // Step in slices no longer than two ticks, so a slow frame never lets anyone skip through a wall.
    const slices = Math.max(1, Math.ceil(dt / (TICK * 2)));
    for (let i = 0; i < slices; i++) this.party.step(dt / slices);
    if (this.attract && this.party.phase === RESULTS && this.party.pt > 3) this.party.start();
    this.latest = this.party.snapshot();
    this.latestAt = now;
  }

  report(u) { this.party.update('me', u); }
  cmd(c) { this.party.cmd('me', c); }
  leave() { this.party = null; this.latest = null; this.tick = () => {}; this.report = () => {}; this.cmd = () => {}; }
}
