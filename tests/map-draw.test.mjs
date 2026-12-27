import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutMap, wrapText } from '../site/js/map-draw.js';
import { normalizeMap } from '../site/js/map-core.js';

const full = (n, slots = false) => normalizeMap({
  name: 'Camille',
  branches: Array.from({ length: n }, (_, i) => ({ id: `b${i}`, title: 'Titre assez long ici', items: Array(8).fill('Un élément plutôt long qui passe forcément à la ligne'), slot: slots && i < 5 ? i + 1 : null })),
});

test('retour à la ligne : mots entiers, mots trop longs coupés, rien de perdu', () => {
  assert.deepEqual(wrapText('un deux trois', 7), ['un deux', 'trois']);
  assert.deepEqual(wrapText('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(wrapText('', 5), []);
});

for (const compact of [false, true]) {
  test(`placement ${compact ? 'étroit' : 'large'} : tout tient dans le cadre, sans chevauchement`, () => {
    for (const map of [full(0), full(1), full(3, true), full(10, true)]) {
      const plan = layoutMap(map, { compact });
      assert.equal(plan.nodes.length, map.branches.length);
      const boxes = plan.nodes.map((n) => {
        const ys = [n.pill.y, n.pill.y + n.pill.h, ...n.items.flatMap((i) => [i.y - 15, i.y + (i.lines.length - 1) * 21]), ...(n.photo ? [n.photo.y, n.photo.y + n.photo.size] : [])];
        const xs = [n.pill.x, n.pill.x + n.pill.w, ...(n.photo ? [n.photo.x, n.photo.x + n.photo.size] : []),
          ...n.items.flatMap((i) => { const w = Math.max(...i.lines.map((l) => l.length)) * 8; return i.anchor === 'end' ? [i.x - w] : [i.x + w]; })];
        return { top: Math.min(...ys), bottom: Math.max(...ys), left: Math.min(...xs), right: Math.max(...xs), side: compact ? 0 : Math.sign(n.pill.x - plan.center.x) };
      });
      for (const b of boxes) assert.ok(b.top >= 0 && b.bottom <= plan.height && b.left >= 0 && b.right <= plan.width, JSON.stringify([b, plan.width, plan.height]));
      for (const side of [-1, 0, 1]) {
        const column = boxes.filter((b) => b.side === side).sort((a, b) => a.top - b.top);
        for (let i = 1; i < column.length; i += 1) assert.ok(column[i].top > column[i - 1].bottom);
      }
    }
  });
}
