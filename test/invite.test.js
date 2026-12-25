import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { qr, qrPath } from '../public/js/shared/qr.js';
import { addresses } from '../server/server.js';

test('the codes to scan are what a reference encoder makes of the same text, square by square', () => {
  // Fingerprints of the squares from the npm package `qrcode` 1.5.4: bytes, error correction M.
  for (const [n, print, text] of [
    [21, '65aac9525fc0f0d4', 'Bomb'],
    [25, 'fa2b831c01e394c7', 'http://10.0.0.5:8080/#BCDF'],
    [29, '375ac281a2b10724', 'http://192.168.178.123:8080/#BCDF'],
    [37, '85b5f5a6421b974b', 'https://claude.ai/artifact/01234567-89ab-cdef-0123-456789abcdef#WXYZ'],
    [37, '3445524436f5d8d6', 'https://bomb-delivery.example.org/games/for-the-whole-office/party/#QRST'],
    [41, '799e670fc573e597', 'x'.repeat(106)],
  ]) {
    const q = qr(text), rows = Array.from({ length: q.n }, (_, y) => Array.from({ length: q.n }, (_, x) => (q.dark(x, y) ? 1 : 0)).join(''));
    assert.equal(q.n, n, text); assert.equal(crypto.createHash('sha1').update(rows.join('\n')).digest('hex').slice(0, 16), print, text);
  }
  assert.equal(qr('x'.repeat(107)), null, 'too long: no code rather than a wrong one'); assert.equal(qrPath('x'.repeat(107)), null);
});

test('the picture shows exactly those squares, with a quiet border', () => {
  const text = 'http://192.168.1.23:8080/#BCDF', q = qr(text), p = qrPath(text), seen = new Set();
  assert.equal(p.size, q.n + 8);
  for (const [, x, y, w] of p.d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) for (let i = 0; i < +w; i++) seen.add(`${+x + i - 4},${y - 4}`);
  let dark = 0; for (let y = 0; y < q.n; y++) for (let x = 0; x < q.n; x++) if (q.dark(x, y)) { dark++; assert.ok(seen.has(`${x},${y}`)); }
  assert.equal(seen.size, dark);
});

test('phones get the address on the home network, not one of a virtual card', () => {
  const v4 = (address, internal = false) => ({ family: 'IPv4', address, internal });
  const cards = { lo: [v4('127.0.0.1', true)], docker0: [v4('172.17.0.1')], tun0: [v4('10.8.0.2')], eth1: [v4('169.254.3.4')], wlan0: [{ family: 'IPv6', address: 'fe80::1', internal: false }, v4('192.168.1.23')] };
  assert.deepEqual(addresses(8080, cards, false), ['http://192.168.1.23:8080', 'http://10.8.0.2:8080', 'http://172.17.0.1:8080']);
  assert.deepEqual(addresses(8080, { 'vEthernet (WSL)': [v4('192.168.96.1')], 'Wi-Fi': [v4('10.0.0.7')] }, false)[0], 'http://10.0.0.7:8080');
  // the cards of a well-used Windows PC
  const pc = { 'VMware Network Adapter VMnet8': [v4('192.168.80.1')], 'Ethernet 3': [v4('192.168.56.1')], 'Local Area Connection* 10': [v4('192.168.137.1')], NordLynx: [v4('10.5.0.2')], 'WLAN 2': [v4('10.20.30.40')] };
  assert.equal(addresses(8080, pc, false)[0], 'http://10.20.30.40:8080'); assert.equal(addresses(8080, pc, false).length, 5);
  assert.deepEqual(addresses(8080, { eth0: [v4('172.17.0.2')] }, true), [], 'inside a container there is no telling');
});
