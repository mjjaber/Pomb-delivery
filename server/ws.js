// A small WebSocket server side (RFC 6455): text frames, fragmentation, ping/pong, close. No dependencies.

import crypto from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 8 * 1024;
const FRAMES = 200, REFILL = 0.1; // frames a client may send at once, and more of them per millisecond

export class Sock {
  constructor(socket, head) {
    this.socket = socket;
    this.open = true;
    this.buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    this.parts = null; // fragments of a message in progress
    this.partSize = 0;
    this.seen = Date.now(); this.credit = FRAMES;
    this.onmessage = () => {};
    this.onclose = () => {};
    socket.setNoDelay(true);
    socket.setTimeout(0);
    socket.on('data', (d) => this.data(d));
    socket.on('end', () => this.end()); // hung up without a goodbye: Node keeps our half open until we say otherwise
    socket.on('close', () => this.end());
    socket.on('error', () => this.end());
    if (this.buf.length) queueMicrotask(() => this.data(Buffer.alloc(0)));
  }

  /** It is over, whatever the reason. */
  end() { this.socket.destroy(); this.over(); }

  over() {
    if (!this.open) return;
    this.open = false; this.buf = null; this.parts = null;
    this.onclose();
  }

  data(d) {
    if (!this.open) return;
    const now = Date.now(); this.credit = Math.min(FRAMES, this.credit + (now - this.seen) * REFILL); this.seen = now;
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.open) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = b[0] & 0x80, op = b[0] & 0x0f;
      if (b[0] & 0x70 || !(b[1] & 0x80)) return this.fail(1002); // no extensions; clients must mask
      let len = b[1] & 0x7f, at = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); at = 4; } else if (len === 127) return this.fail(1009);
      if (len > MAX_MESSAGE) return this.fail(1009);
      if (b.length < at + 4 + len) return;
      const mask = b.subarray(at, at + 4);
      const body = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) body[i] = b[at + 4 + i] ^ mask[i & 3];
      this.buf = b.subarray(at + 4 + len);
      if (--this.credit < 0) return this.fail(1008); // nobody who plays sends this much
      if (op >= 8) {
        if (!fin || len > 125) return this.fail(1002);
        if (op === 8) return this.close(1000);
        if (op === 9 && this.backlog < 65536) this.frame(10, body);
        continue;
      }
      if (op === 2) return this.fail(1003);
      if (op === 1) { if (this.parts) return this.fail(1002); this.parts = []; this.partSize = 0; } else if (op !== 0 || !this.parts) return this.fail(1002);
      this.parts.push(body); this.partSize += len;
      if (this.partSize > MAX_MESSAGE || this.parts.length > 64) return this.fail(1009);
      if (!fin) continue;
      const text = this.parts.length === 1 ? body.toString('utf8') : Buffer.concat(this.parts).toString('utf8');
      this.parts = null;
      this.onmessage(text);
    }
  }

  frame(op, body) {
    if (!this.open) return;
    const n = body.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : null;
    if (!head) return;
    this.socket.write(Buffer.concat([head, body]));
  }

  send(text) { this.frame(1, Buffer.from(text, 'utf8')); }
  ping() { this.frame(9, Buffer.alloc(0)); }
  /** Bytes waiting because this client reads too slowly. */
  get backlog() { return this.socket.writableLength; }

  fail(code) { this.close(code); }
  close(code = 1000) {
    if (!this.open) return;
    const b = Buffer.alloc(2); b.writeUInt16BE(code);
    this.frame(8, b);
    this.socket.end();
    setTimeout(() => this.socket.destroy(), 500).unref(); // does the other side not hang up? Then we do
    this.over();
  }
}

/** Answer an HTTP upgrade request. Returns a Sock, or null if it was not a valid WebSocket request. */
export function accept(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  if (String(req.headers.upgrade).toLowerCase() !== 'websocket' || !key || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n', () => socket.destroy());
    return null;
  }
  const sum = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${sum}\r\n\r\n`);
  return new Sock(socket, head);
}
