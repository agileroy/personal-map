// Parcours complets sur un serveur en mémoire soumis aux règles (copie de database.rules.json du dépôt roti).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMemoryServer } from '../site/js/memory-db.js';
import { createMapStore, ROOT } from '../site/js/map-store.js';
import { TTL_MS, normalizeMap } from '../site/js/map-core.js';
import { deriveInvite, encryptJson, decryptJson, importKey, randomKey, randomSecret } from '../site/js/crypto.js';
import { createRulesChecker } from './rules-sim.mjs';

const rulesText = await readFile(new URL('./database.rules.json', import.meta.url), 'utf8');
const checker = createRulesChecker(JSON.parse(rulesText));
const rejects = (promise, message) => assert.rejects(promise, /PERMISSION_DENIED/, message);
const once = (watch) => new Promise((resolve) => { let stop; stop = watch((v) => { resolve(v); queueMicrotask(() => stop?.()); }); });
const PHOTO = Uint8Array.from({ length: 3000 }, (_, i) => i % 251);

const camille = normalizeMap({
  name: 'Camille', photo: true,
  branches: [
    { id: 'a', title: 'Loisirs', icon: '🎸', items: ['Contrebasse'], slot: 1 },
    { id: 'b', title: 'Famille', icon: '👪', items: ['Trois soeurs'], slot: 2 },
  ],
});

function setup() {
  let clock = 1_800_000_000_000;
  const server = createMemoryServer({ now: () => clock, rules: checker });
  const make = (uid) => { const db = server.client(uid); return { db, store: createMapStore(db) }; };
  return { server, make, tick: (ms) => { clock += ms; } };
}

/** Équipe animée par Alice ; Camille membre, sa map partagée sans la famille. */
async function session({ approval = false } = {}) {
  const ctx = setup();
  const [alice, cam, eve] = ['alice', 'camille', 'eve'].map(ctx.make);
  const team = await alice.store.createTeam('Équipe Paiement', 'Alice', { approval });
  const { code } = await alice.store.getCode(team);
  const invite = await cam.store.readInvite(code.toLowerCase());
  const status = await cam.store.joinTeam(invite, 'Camille');
  await cam.store.saveMap(camille);
  for (const slot of [0, 1, 2]) await cam.store.savePhoto(slot, PHOTO);
  return { ...ctx, alice, cam, eve, team, code, status, path: `${ROOT}/teams/${team.id}` };
}
const share = (s, selection = { photo: true, branches: ['a'], photos: ['a'] }) => s.cam.store.publish(s.team, camille, selection);

test('règles : fichier partagé complet, avec la branche personalmap', () => {
  const { rules } = JSON.parse(rulesText);
  assert.equal(rulesText, `${JSON.stringify(JSON.parse(rulesText), null, 2)}\n`);
  assert.ok(rules.personalmap && rules.delegation && rules.confiance && rules.roti && rules.meteo && rules.quizz);
});

test('la base ne contient rien de lisible : ni nom, ni map, ni photo, ni code, ni clé', async () => {
  const s = await session();
  await share(s);
  const dump = JSON.stringify(s.server.data);
  for (const word of ['Camille', 'Alice', 'Paiement', 'Contrebasse', 'soeurs', 'Loisirs', s.code, s.team.key, s.cam.store.person.secret]) {
    assert.ok(!dump.includes(word), word);
  }
  assert.ok(!dump.includes(Buffer.from(PHOTO).toString('base64').slice(0, 60)));
});

test('partage : l\'équipe voit les branches cochées et leurs photos, rien de plus', async () => {
  const s = await session();
  await share(s);
  const id = s.cam.store.person.id;
  const maps = await once((cb) => s.alice.store.watchMaps(s.team, cb));
  assert.deepEqual(maps[id].branches.map((b) => b.title), ['Loisirs']);
  assert.deepEqual(Object.keys(s.server.read(`${s.path}/photos/${id}`)), ['0', '1']);
  assert.deepEqual((await s.alice.store.getTeamPhotos(s.team, id, [0, 1]))[1], PHOTO);
  await share(s, { photo: false, branches: ['a'], photos: [] });
  assert.equal(s.server.read(`${s.path}/photos/${id}`), null, 'photos décochées effacées');
});

test('copie dans une seconde équipe, avec une autre sélection, indépendante', async () => {
  const s = await session();
  await share(s);
  const other = await s.cam.store.createTeam('Amis', 'Camille');
  await s.cam.store.publish(other, camille, { photo: true, branches: ['a', 'b'], photos: ['b'] });
  const id = s.cam.store.person.id;
  await s.cam.store.saveMap({ ...camille, name: 'Cam' });
  assert.equal((await once((cb) => s.cam.store.watchMaps(s.team, cb)))[id].branches.length, 1);
  assert.equal((await once((cb) => s.cam.store.watchMaps(other, cb)))[id].name, 'Camille', 'inchangée sans nouveau partage');
  assert.deepEqual((await once((cb) => s.cam.store.watchTeams(cb))).map((t) => t.name), ['Amis', 'Équipe Paiement']);
  await rejects(s.alice.db.get(`${ROOT}/teams/${other.id}/maps`), 'Alice n\'est pas dans cette équipe');
});

test('hors de l\'équipe : aucune lecture, même en connaissant l\'identifiant de l\'équipe', async () => {
  const s = await session();
  await share(s);
  await s.eve.store.createPerson();
  for (const node of ['', '/meta', '/members', '/maps', '/photos', '/stage', '/code']) await rejects(s.eve.db.get(s.path + node), node);
  for (const node of ['', '/teams', '/invites', '/persons', '/devices']) await rejects(s.eve.db.get(ROOT + node), node);
  const id = s.eve.store.person.id;
  await rejects(s.eve.db.set(`${s.path}/members/${id}`, { status: 'active', name: 'x' }), 'sans invitation');
  await rejects(s.eve.db.set(`${s.path}/members/${id}`, { status: 'pending', name: 'x', invite: 'a'.repeat(32) }), 'invitation inventée');
  await rejects(s.eve.db.set(`${s.path}/meta/host`, id));
  await rejects(s.eve.db.remove(s.path));
  await rejects(s.eve.db.get(`${ROOT}/persons/${s.cam.store.person.id}/map`), 'espace personnel');
  assert.equal(await s.eve.store.readInvite(randomSecret(10)), null);
  assert.equal(await s.eve.store.readInvite('abc'), null);
});

test('usurpation : prendre l\'identité d\'un membre exige son secret', async () => {
  const s = await session();
  const id = s.cam.store.person.id;
  await rejects(s.alice.db.set(`${ROOT}/devices/alice`, { person: id, secret: 'a'.repeat(32) }));
  await rejects(s.alice.db.get(`${ROOT}/persons/${id}/secret`));
  await rejects(s.alice.db.set(`${ROOT}/persons/${id}/secret`, 'a'.repeat(32)), 'secret définitif');
  await rejects(s.alice.db.set(`${s.path}/maps/${id}`, 'faux'), 'l\'animateur n\'écrit pas la map d\'un autre');
  await rejects(s.cam.db.set(`${s.path}/meta/host`, id));
  await rejects(s.cam.db.get(`${s.path}/code`), 'code réservé à l\'animateur');
});

test('membre retiré : accès coupé, map effacée, ancien code inutilisable, les autres restent', async () => {
  const s = await session();
  await share(s);
  const id = s.cam.store.person.id;
  await s.alice.store.removeMember(s.team, id);
  await rejects(s.cam.db.get(`${s.path}/maps`));
  assert.equal(s.server.read(`${s.path}/maps`), null);
  assert.equal(s.server.read(`${s.path}/photos`), null);
  assert.equal(await s.cam.store.readInvite(s.code), null);
  const { code } = await s.alice.store.getCode(s.team);
  assert.notEqual(code, s.code);
  assert.equal(await s.eve.store.joinTeam(await s.eve.store.readInvite(code), 'Ève'), 'active');
});

test('validation activée : en attente, sans rien voir, jusqu\'à l\'accord de l\'animateur', async () => {
  const s = await session({ approval: true });
  const id = s.cam.store.person.id;
  assert.equal(s.status, 'pending');
  await rejects(s.cam.db.get(`${s.path}/maps`));
  await rejects(s.cam.db.set(`${s.path}/members/${id}/status`, 'active'), 'ne se valide pas seul');
  await s.alice.store.acceptMember(s.team.id, id);
  await share(s);
  assert.ok((await once((cb) => s.cam.store.watchMembers(s.team, cb))).some((m) => m.name === 'Alice'));
});

test('lien personnel : la map et les équipes reviennent sur un autre appareil', async () => {
  const s = await session();
  const phone = s.make('telephone');
  assert.equal(await phone.store.attach(randomSecret(26)), false, 'lien inconnu');
  assert.ok(await phone.store.attach(s.cam.store.person.secret));
  assert.equal((await phone.store.getMap()).name, 'Camille');
  assert.deepEqual((await phone.store.getPhotos([1]))[1], PHOTO);
  assert.equal((await phone.store.getTeam(s.team.id)).name, 'Équipe Paiement');
  await phone.store.publish(s.team, camille, { photo: false, branches: ['b'], photos: [] });
});

test('quitter une équipe efface la copie ; l\'animateur doit d\'abord passer la main', async () => {
  const s = await session();
  await share(s);
  await assert.rejects(s.alice.store.leaveTeam(s.team.id), /autre animateur/);
  await rejects(s.alice.db.remove(`${s.path}/members/${s.alice.store.person.id}`));
  await s.alice.store.handOver(s.team.id, s.cam.store.person.id);
  await s.alice.store.leaveTeam(s.team.id);
  await rejects(s.alice.db.get(`${s.path}/maps`));
  assert.ok((await s.cam.store.getCode(s.team)).code, 'le nouvel animateur a le code');
  await s.cam.store.leaveTeam(s.team.id).then(() => assert.fail(), () => {});
});

test('tout effacer : map, photos, copies et équipes', async () => {
  const s = await session();
  await share(s);
  await assert.rejects(s.alice.store.deleteEverything(), /Vous animez/);
  const id = s.cam.store.person.id;
  await s.cam.store.deleteEverything();
  assert.equal(s.server.read(`${s.path}/maps`), null);
  assert.equal(s.server.read(`${s.path}/photos`), null);
  assert.deepEqual(Object.keys(s.server.read(`${ROOT}/persons/${id}`)), ['secret'], 'reste un identifiant sans contenu');
  await s.alice.store.deleteEverything();
  assert.equal(s.server.read(`${ROOT}/teams`), null);
  assert.equal(s.server.read(`${ROOT}/invites`), null);
});

test('12 mois sans visite : n\'importe quelle visite efface l\'équipe et les espaces, pas avant', async () => {
  const s = await session();
  await share(s);
  s.tick(TTL_MS - 1000);
  await s.eve.store.purge();
  assert.ok(s.server.read(s.path));
  await rejects(s.eve.db.remove(s.path));
  s.tick(2000);
  await s.eve.store.purge();
  assert.equal(s.server.read(s.path), null);
  assert.equal(s.server.read(`${ROOT}/persons/${s.cam.store.person.id}/map`), null);
  assert.equal(s.server.read(`${ROOT}/expiry`), null);
});

test('mode atelier : piloté par l\'animateur, vu par les membres', async () => {
  const s = await session();
  const order = [s.cam.store.person.id, s.alice.store.person.id];
  await s.alice.store.startStage(s.team.id, order, 5);
  await rejects(s.cam.store.moveStage(s.team.id, 1, 5));
  await s.alice.store.moveStage(s.team.id, 1, 5);
  assert.equal((await once((cb) => s.cam.store.watchStage(s.team.id, cb))).index, 1);
  await s.alice.store.stopStage(s.team.id);
});

test('chiffrement : un contenu déplacé ou ouvert avec une autre clé est refusé ; la dérivation est stable', async () => {
  const [a, b] = await Promise.all([importKey(randomKey()), importKey(randomKey())]);
  const text = await encryptJson(a, { x: 1 }, 'ici');
  assert.deepEqual(await decryptJson(a, text, 'ici'), { x: 1 });
  assert.equal(await decryptJson(a, text, 'ailleurs'), null);
  assert.equal(await decryptJson(b, text, 'ici'), null);
  assert.equal((await deriveInvite('ABCDEFGHJK')).id, (await deriveInvite('ABCDEFGHJK')).id);
});
