import test from 'node:test';
import assert from 'node:assert/strict';
import { PROTOCOL } from '../public/js/shared/const.js';
import { LEVELS } from '../public/js/shared/maps.js';

test('pages of two versions must not meet: an arena that changes needs a new PROTOCOL', () => {
  let h = 0;
  for (const l of LEVELS) for (const c of l.id + [...l.cell].join() + JSON.stringify([l.doors.length, l.traps.length, l.pads, l.crates.length])) h = (h * 31 + c.charCodeAt(0)) | 0;
  assert.equal(PROTOCOL + ':' + h, '4:-650942950', 'raise PROTOCOL in const.js, then write the new pair here');
});
