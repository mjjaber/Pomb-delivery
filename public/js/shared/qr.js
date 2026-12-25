// A small QR encoder (ISO/IEC 18004): any text up to 106 bytes, error correction M, versions 1 to 6. Enough for an
// invite link. `qr(text)` returns { n, dark(x, y) } without the quiet border, or null if the text is too long.

// Per version: data bytes per block, check bytes per block, blocks.
const SIZES = [null, [16, 10, 1], [28, 16, 1], [44, 26, 1], [32, 18, 2], [43, 24, 2], [27, 16, 4]];

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = x << 1 ^ (x > 127 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** Reed-Solomon check bytes. */
function check(data, count) {
  let gen = [1];
  for (let i = 0; i < count; i++) { const g = new Array(gen.length + 1).fill(0); gen.forEach((v, j) => { g[j] ^= v; g[j + 1] ^= times(v, EXP[i]); }); gen = g; }
  const rest = [...data, ...new Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) for (let j = 0; j < gen.length; j++) rest[i + j] ^= times(gen[j], f); }
  return rest.slice(data.length);
}

const MASKS = [
  (x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => ((y >> 1) + (x / 3 | 0)) % 2,
  (x, y) => (x * y) % 2 + (x * y) % 3, (x, y) => ((x * y) % 2 + (x * y) % 3) % 2, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2,
];

export function qr(text) {
  const bytes = new TextEncoder().encode(text);
  const v = SIZES.findIndex((s) => s && s[0] * s[2] - 2 >= bytes.length);
  if (v < 0) return null;
  const [size, extra, blocks] = SIZES[v], n = 17 + v * 4;

  // The message: "bytes" (0100), how many, the bytes, a full stop, padding.
  const room = size * blocks, data = new Array(room).fill(0);
  data[0] = 0x40 | bytes.length >> 4; data[1] = bytes.length << 4 & 255;
  bytes.forEach((b, i) => { data[i + 1] |= b >> 4; data[i + 2] = b << 4 & 255; });
  for (let i = bytes.length + 2, k = 0; i < room; i++, k++) data[i] = k % 2 ? 0x11 : 0xec;
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size)), checks = parts.map(p => check(p, extra));
  const stream = [];
  for (let i = 0; i < size; i++) for (const p of parts) stream.push(p[i]);
  for (let i = 0; i < extra; i++) for (const c of checks) stream.push(c[i]);

  // The parts that are the same in every code of this size. 0 light, 1 dark, -1 still free, 2 kept for the format.
  const base = new Int8Array(n * n).fill(-1);
  const set = (g, x, y, d) => { if (x >= 0 && y >= 0 && x < n && y < n) g[y * n + x] = d; };
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) { const r = Math.max(Math.abs(x), Math.abs(y)); set(base, cx + x, cy + y, r < 2 || r === 3 ? 1 : 0); }
  }
  for (let i = 8; i < n - 8; i++) { set(base, i, 6, (i + 1) % 2); set(base, 6, i, (i + 1) % 2); }
  if (v > 1) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(base, n - 7 + x, n - 7 + y, Math.max(Math.abs(x), Math.abs(y)) === 1 ? 0 : 1);
  const format = []; // the fifteen format bits, twice
  for (let i = 0; i < 15; i++) {
    const a = i < 6 ? [8, i] : i < 8 ? [8, i + 1] : i === 8 ? [7, 8] : [14 - i, 8], b = i < 8 ? [n - 1 - i, 8] : [8, n - 15 + i];
    format.push([a, b]); set(base, ...a, 2); set(base, ...b, 2);
  }
  set(base, 8, n - 8, 1);

  let best = null, least = Infinity;
  for (let m = 0; m < 8; m++) {
    const g = Int8Array.from(base);
    let rest = m << 10; for (let i = 14; i >= 10; i--) if (rest >> i & 1) rest ^= 0x537 << (i - 10); // level M is 00
    const word = (m << 10 | rest) ^ 0x5412;
    format.forEach(([a, b], i) => { set(g, ...a, word >> i & 1); set(g, ...b, word >> i & 1); });
    let bit = 0; // up and down in pairs of columns, from the right
    for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right = 5;
      for (let k = 0; k < n; k++) for (const x of [right, right - 1]) {
        const y = up ? n - 1 - k : k;
        if (g[y * n + x] >= 0) continue;
        const d = bit < stream.length * 8 ? stream[bit >> 3] >> (7 - bit % 8) & 1 : 0; bit++;
        g[y * n + x] = d ^ (MASKS[m](x, y) ? 0 : 1);
      }
    }
    const cost = penalty(g, n);
    if (cost < least) { least = cost; best = g; }
  }
  return { n, dark: (x, y) => x >= 0 && y >= 0 && x < n && y < n && best[y * n + x] === 1 };
}

/** How hard a pattern is to read: long runs, blocks, look-alikes of the corner squares, too much of one shade. */
function penalty(g, n) {
  let cost = 0, dark = 0;
  for (const at of [(i, j) => g[i * n + j], (i, j) => g[j * n + i]]) {
    for (let i = 0; i < n; i++) {
      let run = 0, bits = 0;
      for (let j = 0; j < n; j++) {
        const d = at(i, j);
        run = j && d === at(i, j - 1) ? run + 1 : 1;
        if (run === 5) cost += 3; else if (run > 5) cost++;
        bits = (bits << 1 | d) & 0x7ff;
        if (j >= 10 && (bits === 0x5d0 || bits === 0x05d)) cost += 40;
      }
    }
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = g[y * n + x]; dark += d;
    if (x && y && d === g[y * n + x - 1] && d === g[(y - 1) * n + x] && d === g[(y - 1) * n + x - 1]) cost += 3;
  }
  return cost + Math.floor(Math.abs(dark / (n * n) - 0.5) * 20) * 10;
}

/** The same as an SVG path, one unit per square, with the quiet border of four squares: { size, d }. */
export function qrPath(text) {
  const q = qr(text);
  if (!q) return null;
  let d = '';
  for (let y = 0; y < q.n; y++) for (let x = 0; x < q.n; x++) {
    if (!q.dark(x, y)) continue;
    const from = x; while (q.dark(x + 1, y)) x++;
    d += `M${from + 4} ${y + 4}h${x - from + 1}v1h-${x - from + 1}z`;
  }
  return { size: q.n + 8, d };
}
