import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { versionAssets } from './assets.mjs';
import { check, sha256 } from './check.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'website-check-'));
  for (const name of ['public', 'dist', 'app-releases.json']) cpSync(name, join(root, name), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
test('complete published site passes', t => check(fixture(t)));
test('missing converter prevents publication', t => {
  const root = fixture(t);
  rmSync(join(root, 'dist/projects/apple-health-export'), { recursive: true });
  assert.throws(() => check(root));
});
test('missing converter release prevents a build', t => {
  const root = fixture(t);
  rmSync(join(root, 'public/projects/apple-health-export'), { recursive: true });
  assert.throws(() => check(root, false));
});
test('edited release fails checksum check', t => {
  const root = fixture(t);
  writeFileSync(join(root, 'public/project/minute-path/index.html'), 'changed');
  assert.throws(() => check(root, false), /checksum mismatch/);
});
test('broken local asset prevents publication', t => {
  const root = fixture(t);
  const page = join(root, 'dist/index.html');
  writeFileSync(page, readFileSync(page, 'utf8') + '<img src="/missing.png">');
  assert.throws(() => check(root), /Missing local resource/);
});
test('missing support page prevents publication', t => {
  const root = fixture(t);
  rmSync(join(root, 'dist/support/rowsync/index.html'));
  assert.throws(() => check(root));
});

test('published pages and fiber data use the hashes of the delivered bytes', () => {
  const read = path => readFileSync(join('dist', path), 'utf8');
  function asset(text, pattern) {
    const [url, hash] = text.match(pattern) ?? [];
    assert.ok(url, `Missing ${pattern}`);
    assert.equal(hash, sha256(readFileSync(join('dist', url))).slice(0, 20));
    return url;
  }
  const home = read('index.html');
  const css = asset(home, /\/assets\/style\.([a-f0-9]+)\.css/);
  assert.equal(read(css), read('css/style.css'));
  assert.ok(read('privacy/rowsync/index.html').includes(css));
  asset(home, /\/assets\/rigid-fibers\.([a-f0-9]+)\.svg/);
  const fibers = asset(home, /\/assets\/fibers\.([a-f0-9]+)\.js/);
  asset(read(fibers), /\/assets\/rigid-fibers\.([a-f0-9]+)\.bin/);
  asset(read('support/rowsync/index.html'), /\/assets\/theme\.([a-f0-9]+)\.js/);
  asset(read('projects/health-export.html'), /\/assets\/redirect\.([a-f0-9]+)\.js/);
  const headers = read('_headers');
  assert.match(headers, /^\/\n  Cache-Control: no-cache$/m);
  assert.match(headers, /^\/assets\/\*\n  Cache-Control: public, max-age=31536000, immutable$/m);
});

test('changing styles or fiber data invalidates only dependent URLs', t => {
  const dist = join(fixture(t), 'dist');
  const css = '/css/style.css';
  const data = '/img/rigid-fibers.bin';
  const module = '/js/fibers.js';
  function render() {
    const page = join(dist, 'index.html');
    writeFileSync(page, `<link href="${css}"><script src="${module}"></script>`);
    const urls = versionAssets(dist);
    assert.equal(readFileSync(page, 'utf8'),
      `<link href="${urls.get(css)}"><script src="${urls.get(module)}"></script>`);
    return urls;
  }
  const before = render();
  writeFileSync(join(dist, css), 'body { color: red }');
  const styled = render();
  assert.notEqual(styled.get(css), before.get(css));
  assert.equal(styled.get(module), before.get(module));
  writeFileSync(join(dist, data), Buffer.from([1, 2, 3]));
  const updated = render();
  assert.notEqual(updated.get(data), styled.get(data));
  assert.notEqual(updated.get(module), styled.get(module));
  assert.equal(updated.get(css), styled.get(css));
  assert.ok(readFileSync(join(dist, updated.get(module)), 'utf8').includes(updated.get(data)));
});
