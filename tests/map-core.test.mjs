import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ITEMS_MAX, defaultSelection, formatRemaining, freeSlot, initials, keepSelection, newBranch, normalizeMap, parseItems, photoSlots,
  readStage, selectMap, shuffle,
} from '../site/js/map-core.js';

const map = normalizeMap({
  name: ' Camille ', photo: true,
  branches: [
    { id: 'a', title: 'Loisirs', icon: '🎸', items: ['Basse', ' '], slot: 1 },
    { id: 'b', title: 'Famille', icon: '👪', items: ['Deux enfants'], slot: 2 },
    { id: 'c', title: 'Vide', icon: '✨', items: [] },
  ],
});

test('éléments : un par ligne, lignes vides ignorées, limités', () => {
  assert.deepEqual(parseItems(' Vélo \n\nCuisine   thaï'), ['Vélo', 'Cuisine thaï']);
  assert.equal(parseItems(Array(20).fill('x').join('\n')).length, ITEMS_MAX);
  assert.equal(parseItems('x'.repeat(200))[0].length, 60);
});

test('map assainie : contenu inattendu, doublons et photos en double écartés', () => {
  assert.deepEqual(normalizeMap(null), { name: '', photo: false, branches: [] });
  const odd = normalizeMap({ name: 5, photo: 'oui', branches: [{ id: '<img>', icon: '<b>', slot: 9, items: 'x' }, { id: 'a', slot: 1 }, { id: 'a', slot: 1 }] });
  assert.equal(odd.photo, false);
  assert.deepEqual(odd.branches.map((b) => b.slot), [null, 1, null]);
  assert.equal(new Set(odd.branches.map((b) => b.id)).size, 3);
  assert.equal(odd.branches[0].icon, '✨');
});

test('photos : cinq emplacements pour les branches, un pour le centre', () => {
  assert.deepEqual(photoSlots(map), [0, 1, 2]);
  assert.equal(freeSlot(map), 3);
  assert.equal(freeSlot({ branches: [1, 2, 3, 4, 5].map((slot) => ({ slot })) }), null);
});

test('partage : seules les branches et photos cochées partent', () => {
  assert.deepEqual(defaultSelection(map), { photo: true, branches: ['a', 'b'], photos: ['a', 'b'] });
  const copy = selectMap(map, { photo: false, branches: ['a'], photos: [] });
  assert.equal(copy.photo, false);
  assert.deepEqual(copy.branches.map((b) => [b.title, b.slot]), [['Loisirs', null]]);
  assert.ok(!JSON.stringify(copy).includes('enfants'));
});

test('nouveau partage : une branche ajoutée depuis n\'est jamais cochée d\'office', () => {
  const more = { ...map, branches: [...map.branches, { ...newBranch({ title: 'Santé' }), items: ['Privé'] }] };
  assert.deepEqual(keepSelection(more, { photo: true, branches: ['a'], photos: [] }), { photo: true, branches: ['a'], photos: [] });
});

test('mode atelier : ordre, orateur, suivant, minuteur', () => {
  assert.deepEqual(shuffle(['a', 'b', 'c']).sort(), ['a', 'b', 'c']);
  assert.equal(readStage(null), null);
  assert.equal(readStage({ order: 'a,b', index: 2 }), null);
  const stage = readStage({ order: 'a,b', index: 0, until: 5 });
  assert.deepEqual([stage.speaker, stage.next], ['a', 'b']);
  assert.equal(formatRemaining(61_000), '1:01');
  assert.equal(formatRemaining(-5), '0:00');
  assert.equal(initials('Jean-Luc Martin'), 'JL');
});
