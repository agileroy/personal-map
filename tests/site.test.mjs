// Page publiée : aucune ressource externe (ni police, ni CDN, ni traceur), seul Firebase est chargé par firebase-db.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const site = new URL('../site/', import.meta.url);
const read = (path) => readFileSync(new URL(path, site), 'utf8');

test('aucune ressource externe dans le HTML et le CSS', () => {
  const loaded = [...read('index.html').matchAll(/<(?:script|link|img|source|iframe)\b[^>]*(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(loaded, []);
  assert.ok(!/url\(\s*['"]?https?:|@import/.test(read('app.css')));
});

test('seul firebase-db.js parle à un service tiers (Firebase)', () => {
  for (const file of readdirSync(new URL('js/', site))) {
    const hosts = [...read(`js/${file}`).matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((m) => m[1]);
    const allowed = file === 'firebase-db.js' ? ['www.gstatic.com']
      : file === 'firebase-config.js' ? ['roti-vleroy-default-rtdb.europe-west1.firebasedatabase.app'] : [];
    for (const host of hosts) assert.ok(allowed.includes(host), `${file} : ${host}`);
  }
});

test('chaque élément demandé par ui.js existe dans la page', () => {
  const html = read('index.html');
  for (const [, id] of read('js/ui.js').matchAll(/\$\('([a-z-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});

test('contenu des utilisateurs : jamais inséré comme du HTML (innerHTML réservé aux QR codes)', () => {
  for (const file of readdirSync(new URL('js/', site))) {
    for (const [line] of read(`js/${file}`).matchAll(/.*(?:innerHTML|insertAdjacentHTML|outerHTML).*/g)) assert.match(line, /qrSvg\(/, `${file} : ${line}`);
  }
});
