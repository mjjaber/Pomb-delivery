import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
const all = fs.readdirSync(PUBLIC, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.relative(PUBLIC, path.join(e.parentPath || e.path, e.name)).split(path.sep).join('/'));
const html = read('index.html'), js = all.filter(f => f.endsWith('.js')), css = all.filter(f => f.endsWith('.css'));

/** What a module loads: right away, and only when it asks for it. */
function imports(f) {
  const src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''), at = (p) => path.posix.join(path.posix.dirname(f), p);
  return { now: [...src.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm)].map(m => at(m[1] || m[2])), later: [...src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]/g)].map(m => at(m[1])) };
}

test('every file the page and its modules name is there', () => {
  for (const [, u] of html.matchAll(/(?:href|src)="([^"#:]+)"/g)) assert.ok(all.includes(u), 'index.html: ' + u);
  for (const f of js) { const { now, later } = imports(f); for (const i of [...now, ...later]) assert.ok(all.includes(i), `${f}: ${i}`); }
  for (const f of css) for (const [, u] of read(f).matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) if (!/^(data:|#)/.test(u)) assert.ok(all.includes(path.posix.join(path.posix.dirname(f), u)), `${f}: ${u}`);
  for (const i of JSON.parse(read('manifest.json')).icons) assert.ok(all.includes(i.src), i.src);
});

test('all the first match needs is asked for at once, and nothing else', () => {
  const need = new Set(), walk = (f) => { if (need.has(f)) return; need.add(f); imports(f).now.forEach(walk); };
  walk('js/client/main.js'); imports('js/client/main.js').later.filter(f => !f.endsWith('flat.js')).forEach(walk); // flat.js: only where WebGL fails
  const ahead = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual([...need].filter(f => !ahead.includes(f)), [], 'these would only be found after another module has loaded');
  assert.deepEqual(ahead.filter(f => !need.has(f)), [], 'these are fetched for nothing');
  assert.equal(new Set(ahead).size, ahead.length, 'named once');
});

test('the page is light', () => {
  const zipped = (list) => list.reduce((n, f) => n + (/\.(woff2|png)$/.test(f) ? fs.statSync(path.join(PUBLIC, f)).size : zlib.gzipSync(read(f)).length), 0);
  const first = zipped(all.filter(f => !/LICENSE|icons\/|flat\.js|room\.js|mesh\.js/.test(f)));
  assert.ok(first < 360 * 1024, `${(first / 1024).toFixed(0)} KB before the first match`);
});

test('nothing in it that the claude.ai frame or an old phone would refuse', () => {
  assert.match(html, /<title>[^<]+<\/title>\s*<meta name="claude:search" content="[^"]{80,599}">/); assert.match(html, /<meta name="viewport" content="width=device-width[^"]*viewport-fit=cover/);
  assert.doesNotMatch(html + css.map(read).join(''), /https?:\/\/(?!www\.w3\.org)/, 'no other host');
  for (const f of js) {
    const src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    assert.doesNotMatch(src, /(?<![.\w])(alert|confirm|prompt)\((?!\) \{)|document\.write|insertAdjacentHTML|\beval\(|new Function\(|serviceWorker|window\.open/, f);
    assert.doesNotMatch(src, /\.innerHTML\s*=(?!=)(?!\s*(?:[A-Z]+;|`<svg ))/, f + ': only our own fixed drawings are markup, everything else is text');
    assert.doesNotMatch(src, /\.(findLast|findLastIndex|toSorted|toReversed|toSpliced|replaceAll|structuredClone|groupBy)\(|\(\?<[!=]/, f + ': newer than the phones it should run on');
  }
  for (const f of css) assert.doesNotMatch(read(f), /\b100vh\b/, f + ': jumps when the address bar folds away');
});
