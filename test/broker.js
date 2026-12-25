// A stand-in for a public MQTT relay: enough of MQTT 3.1.1 over WebSocket for net/mesh.js. Run it by hand for browsers:
//   node test/broker.js 9001     then open the game from a plain web server at  http://localhost:.../?relay=ws://localhost:9001
import http from 'node:http';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const frame = (b) => { const n = b.length; return Buffer.concat([n < 126 ? Buffer.from([130, n]) : n < 65536 ? Buffer.from([130, 126, n >> 8, n & 255]) : Buffer.from([130, 127, 0, 0, 0, 0, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]), b]); };
const packet = (type, body) => { const head = [type]; let n = body.length; do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; head.push(b); } while (n); return Buffer.concat([Buffer.from(head), body]); };

/** deny(bytes): tests may lose a message. */
export function broker(port = 0) {
  const server = http.createServer(), all = new Set(), stats = { said: 0, bytes: 0, last: null };
  server.on('upgrade', (req, socket) => {
    const c = { topics: new Set(), raw: Buffer.alloc(0), mq: Buffer.alloc(0), send: (b) => socket.write(frame(b)), socket };
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Protocol: mqtt\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
    all.add(c); socket.setNoDelay(true); socket.on('close', () => all.delete(c)); socket.on('error', () => {});
    socket.on('data', (d) => {
      c.raw = Buffer.concat([c.raw, d]);
      for (;;) {
        const r = c.raw; if (r.length < 6) return;
        let n = r[1] & 127, i = 2; if (n === 126) { n = r.readUInt16BE(2); i = 4; } else if (n === 127) { if (r.length < 14) return; n = Number(r.readBigUInt64BE(2)); i = 10; }
        if (r.length < i + 4 + n) return;
        const mask = r.subarray(i, i + 4), body = Buffer.from(r.subarray(i + 4, i + 4 + n)); for (let k = 0; k < n; k++) body[k] ^= mask[k & 3];
        c.raw = r.subarray(i + 4 + n);
        if ((r[0] & 15) === 8) { socket.end(); return; }
        c.mq = Buffer.concat([c.mq, body]); mqtt(c);
      }
    });
  });
  function mqtt(c) {
    for (;;) {
      const d = c.mq; if (d.length < 2) return;
      let n = 0, by = 1, i = 1, b; do { if (i >= d.length) return; b = d[i++]; n += (b & 127) * by; by *= 128; } while (b & 128);
      if (d.length < i + n) return;
      const type = d[0] >> 4, body = Buffer.from(d.subarray(i, i + n)); c.mq = d.subarray(i + n);
      if (type === 1) c.send(packet(32, Buffer.from([0, 0])));
      else if (type === 8) { c.topics.add(body.subarray(4, 4 + body.readUInt16BE(2)).toString()); c.send(packet(144, Buffer.from([body[0], body[1], 0]))); }
      else if (type === 12) c.send(packet(208, Buffer.alloc(0)));
      else if (type === 14) c.socket.end();
      else if (type === 3) { const topic = body.subarray(2, 2 + body.readUInt16BE(0)).toString(); stats.said++; stats.bytes += body.length; stats.last = body; for (const o of all) if (o.topics.has(topic)) o.send(packet(48, body)); }
    }
  }
  return new Promise(ok => server.listen(port, '127.0.0.1', () => ok({ url: `ws://127.0.0.1:${server.address().port}`, stats, cut() { for (const c of all) c.socket.destroy(); }, close() { this.cut(); server.close(); } })));
}

if (process.argv[2] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log('relay at', (await broker(+process.argv[2])).url);
