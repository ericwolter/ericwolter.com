import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import { apps, sha256 } from './check.mjs';

export function versionAssets(dist) {
  const urls = new Map();
  mkdirSync(join(dist, 'assets'), { recursive: true });

  function publish(path, bytes = readFileSync(join(dist, path))) {
    const { name, ext } = parse(path);
    const url = `/assets/${name}.${sha256(bytes).slice(0, 20)}${ext}`;
    writeFileSync(join(dist, url), bytes);
    urls.set(path, url);
    return url;
  }

  publish('/css/style.css');
  publish('/js/theme.js');
  publish('/js/projects/health-export/redirect.js');
  publish('/img/rigid-fibers.svg');

  // Hash the module after resolving its data dependency. Keep legacy copies intact.
  const data = '/img/rigid-fibers.bin';
  const module = '/js/fibers.js';
  const source = readFileSync(join(dist, module), 'utf8');
  if (!source.includes(data)) throw new Error('Missing fiber data reference');
  publish(module, source.replaceAll(data, publish(data)));

  const revalidate = new Set(urls.keys());
  const appPaths = Object.values(apps).map(app => app.path);
  for (const file of globSync('**/*.html', { cwd: dist }).sort()) {
    if (appPaths.some(path => ('/' + file).startsWith(path))) continue;
    const path = join(dist, file);
    const html = readFileSync(path, 'utf8');
    writeFileSync(path, html.replace(/(src|href)="([^"]+)"/g, (match, attr, url) =>
      urls.has(url) ? `${attr}="${urls.get(url)}"` : match));

    revalidate.add('/' + file);
    revalidate.add('/' + file.replace(/index\.html$/, '').replace(/\.html$/, ''));
  }
  const headers = [...revalidate].map(path => `${path}\n  Cache-Control: no-cache`);
  headers.push('/assets/*\n  Cache-Control: public, max-age=31536000, immutable');
  writeFileSync(join(dist, '_headers'), headers.join('\n') + '\n');

  return urls;
}
