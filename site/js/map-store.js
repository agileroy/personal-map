// Actions sur la base partagée (Firebase en production, mémoire pour les tests et la démo). Tout contenu personnel est
// chiffré ici avant l'envoi. database.rules.json (branche personalmap, publiée depuis le dépôt roti) contrôle les accès.
//
// Identité : un secret personnel (dans le navigateur et dans le « lien personnel ») donne l'identifiant de la personne.
// Équipe : une clé aléatoire chiffre ses maps ; le code d'invitation ne sert qu'à remettre cette clé aux nouveaux.

import {
  CODE_LENGTH, PERSON_LENGTH, decryptBytes, decryptJson, deriveInvite, derivePerson, encryptBytes, encryptJson, importKey,
  isSecret, normalizeSecret, randomId, randomKey, randomSecret,
} from './crypto.js?v=__VERSION__';
import { NAME_MAX, PHOTO_BYTES_MAX, PHOTO_SLOTS, TEAM_MAX, TTL_MS, clean, normalizeMap, photoSlots, selectMap } from './map-core.js?v=__VERSION__';

export const ROOT = 'personalmap';
const at = (...parts) => [ROOT, ...parts].join('/');
const userError = (message) => Object.assign(new Error(message), { user: true });
const SLOTS = Array.from({ length: PHOTO_SLOTS }, (_, i) => i);

export function createMapStore(db) {
  let me = null; // { secret, id, key }
  const keys = new Map(); // clé (base64) → CryptoKey
  const keyOf = (raw) => { if (!keys.has(raw)) keys.set(raw, importKey(raw)); return keys.get(raw); };
  const needMe = () => { if (!me) throw new Error('Identité absente'); return me; };

  /** Écoute un nœud chiffré : `read` déchiffre ; seule la dernière valeur reçue est transmise. */
  function watch(path, read, callback) {
    let turn = 0;
    let live = true;
    const stop = db.onValue(path, async (value) => {
      turn += 1;
      const mine = turn;
      const out = value === null ? null : await read(value);
      if (live && mine === turn) callback(out);
    });
    return () => { live = false; stop?.(); };
  }

  const store = {
    start: () => db.start(),
    onConnection: (callback) => db.onConnection(callback),
    serverNow: () => db.serverNow(),
    get person() { return me && { id: me.id, secret: me.secret }; },

    /** Efface ce qui n'a pas servi depuis 12 mois : fait par chaque visite, sans rien pouvoir lire. */
    async purge() {
      const limit = db.serverNow() - TTL_MS;
      for (const id of await db.listBefore(at('expiry/teams'), 'seen', limit).catch(() => [])) {
        await db.update(ROOT, { [`teams/${id}`]: null, [`expiry/teams/${id}`]: null }).catch(() => {});
      }
      for (const id of await db.listBefore(at('expiry/persons'), 'seen', limit).catch(() => [])) {
        await db.update(ROOT, {
          [`persons/${id}/map`]: null, [`persons/${id}/photos`]: null, [`persons/${id}/teams`]: null, [`expiry/persons/${id}`]: null,
        }).catch(() => {});
      }
    },

    // ------------------------------------------------------------ Identité

    /** Crée l'espace personnel de cet appareil. */
    async createPerson() {
      const secret = randomSecret(PERSON_LENGTH);
      const person = await derivePerson(secret);
      await db.set(at('persons', person.id, 'secret'), person.proof);
      return store.attach(secret);
    },

    /** Relie cet appareil à un espace existant ; renvoie false si le lien personnel n'est pas reconnu. */
    async attach(rawSecret) {
      const secret = normalizeSecret(rawSecret);
      if (!isSecret(secret, PERSON_LENGTH)) return false;
      const person = await derivePerson(secret);
      try {
        await db.set(at('devices', db.uid), { person: person.id, secret: person.proof });
      } catch { return false; }
      me = { secret, id: person.id, key: person.key };
      await db.set(at('expiry/persons', person.id), { seen: db.TIMESTAMP });
      return true;
    },

    async ensurePerson() { if (!me) await store.createPerson(); return me; },

    // ------------------------------------------------------------ Ma map (visible de moi seul)

    async getMap() {
      if (!me) return null;
      const value = await decryptJson(me.key, await db.get(at('persons', me.id, 'map')), `personne/${me.id}/map`);
      return value && normalizeMap(value);
    },
    async saveMap(map) {
      const { id, key } = await store.ensurePerson();
      await db.set(at('persons', id, 'map'), await encryptJson(key, normalizeMap(map), `personne/${id}/map`));
    },
    /** Enregistre (octets JPEG) ou retire (null) une photo. */
    async savePhoto(slot, bytes) {
      if (bytes && bytes.length > PHOTO_BYTES_MAX) throw userError('Cette photo reste trop lourde.');
      const { id, key } = await store.ensurePerson();
      await db.set(at('persons', id, 'photos', slot), bytes ? await encryptBytes(key, bytes, `personne/${id}/photo/${slot}`) : null);
    },
    async getPhotos(slots = SLOTS) {
      const { id, key } = needMe();
      return readPhotos(slots, (slot) => at('persons', id, 'photos', slot), key, (slot) => `personne/${id}/photo/${slot}`);
    },

    // ------------------------------------------------------------ Mes équipes

    /** Callback : [{ id, key, name, selection }], par ordre alphabétique. */
    watchTeams(callback) {
      const { id, key } = needMe();
      return watch(at('persons', id, 'teams'), async (value) => {
        const list = await Promise.all(Object.entries(value).map(async ([tid, text]) => {
          const team = await decryptJson(key, text, `personne/${id}/equipe/${tid}`);
          return team && { ...team, id: tid };
        }));
        return list.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      }, (list) => callback(list ?? []));
    },
    async getTeam(tid) {
      const { id, key } = needMe();
      const team = await decryptJson(key, await db.get(at('persons', id, 'teams', tid)), `personne/${id}/equipe/${tid}`);
      return team && { ...team, id: tid };
    },
    async keepTeam({ id: tid, key: raw, name, selection = null }) {
      const { id, key } = needMe();
      await db.set(at('persons', id, 'teams', tid), await encryptJson(key, { key: raw, name, selection }, `personne/${id}/equipe/${tid}`));
    },
    forgetTeam(tid) { return db.remove(at('persons', needMe().id, 'teams', tid)); },

    async createTeam(rawName, myName, { approval = false } = {}) {
      const name = clean(rawName, TEAM_MAX);
      if (!name) throw userError('Donnez un nom à l\'équipe.');
      if (!clean(myName, NAME_MAX)) throw userError('Indiquez votre prénom.');
      const { id } = await store.ensurePerson();
      const team = { id: randomId(), key: randomKey(), name };
      const key = await keyOf(team.key);
      await db.set(at('teams', team.id, 'meta'), {
        host: id, createdAt: db.TIMESTAMP, approval: Boolean(approval), name: await encryptJson(key, name, `equipe/${team.id}/nom`),
      });
      await db.set(at('teams', team.id, 'members', id), { status: 'active', name: await memberName(team, id, myName) });
      await store.touchTeam(team.id);
      await store.renewCode(team);
      await store.keepTeam(team);
      return team;
    },

    /** Nouveau code d'invitation : l'ancien cesse aussitôt de fonctionner, les membres actuels restent. */
    async renewCode(team) {
      const code = randomSecret(CODE_LENGTH);
      const invite = await deriveInvite(code);
      const old = await store.getCode(team);
      const payload = { id: team.id, key: team.key, name: team.name };
      await db.update(ROOT, {
        [`invites/${invite.id}`]: { team: team.id, wrap: await encryptJson(invite.key, payload, `invitation/${invite.id}`) },
        ...(old ? { [`invites/${old.invite}`]: null } : {}),
        [`teams/${team.id}/code`]: await encryptJson(await keyOf(team.key), { code, invite: invite.id }, `equipe/${team.id}/code`),
      });
      return code;
    },
    /** { code, invite }, lisible par l'animateur seul ; null sinon. */
    async getCode(team) {
      try { return await decryptJson(await keyOf(team.key), await db.get(at('teams', team.id, 'code')), `equipe/${team.id}/code`); } catch { return null; }
    },

    /** Équipe désignée par un code : { id, key, name, invite }, ou null. */
    async readInvite(rawCode) {
      const code = normalizeSecret(rawCode);
      if (!isSecret(code, CODE_LENGTH)) return null;
      const invite = await deriveInvite(code);
      const value = await db.get(at('invites', invite.id));
      const team = value && await decryptJson(invite.key, value.wrap, `invitation/${invite.id}`);
      return team && team.id === value.team ? { ...team, invite: invite.id } : null;
    },

    /** Entre dans l'équipe ; renvoie 'active' ou 'pending' (l'animateur doit valider). */
    async joinTeam(team, myName) {
      if (!clean(myName, NAME_MAX)) throw userError('Indiquez votre prénom.');
      const { id } = await store.ensurePerson();
      const path = at('teams', team.id, 'members', id);
      const existing = await db.get(path);
      const name = await memberName(team, id, myName);
      // Les règles refusent « active » si la validation est exigée. La démo n'a pas de règles : le réglage y est lisible.
      const approval = !existing && (await db.get(at('teams', team.id, 'meta/approval')).catch(() => false)) === true;
      let status = existing?.status ?? (approval ? 'pending' : 'active');
      const entry = (value) => ({ status: value, name, ...(existing?.invite || team.invite ? { invite: existing?.invite ?? team.invite } : {}) });
      try {
        await db.set(path, entry(status));
      } catch (error) {
        if (existing) throw error;
        status = 'pending';
        await db.set(path, entry(status));
      }
      const kept = await store.getTeam(team.id);
      await store.keepTeam({ ...team, selection: kept?.selection ?? null });
      return status;
    },

    /** Mon statut dans l'équipe : 'active', 'pending' ou null (retiré, ou équipe supprimée). */
    watchMyStatus: (tid, callback) => db.onValue(at('teams', tid, 'members', needMe().id), (v) => callback(v?.status ?? null)),
    touchTeam: (tid) => db.set(at('expiry/teams', tid), { seen: db.TIMESTAMP }).catch(() => {}),

    watchMeta: (team, callback) => db.onValue(at('teams', team.id, 'meta'), callback),
    /** Callback : [{ id, status, name }]. */
    watchMembers(team, callback) {
      return watch(at('teams', team.id, 'members'), async (value) => {
        const key = await keyOf(team.key);
        const list = await Promise.all(Object.entries(value).map(async ([id, m]) => ({
          id, status: m.status, name: clean(await decryptJson(key, m.name, `equipe/${team.id}/membre/${id}`), NAME_MAX) || 'Sans nom',
        })));
        return list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      }, (list) => callback(list ?? []));
    },
    /** Callback : { [personne]: map }. Les photos se chargent à part, à l'ouverture d'une map. */
    watchMaps(team, callback) {
      return watch(at('teams', team.id, 'maps'), async (value) => {
        const key = await keyOf(team.key);
        const list = await Promise.all(Object.entries(value).map(async ([id, text]) => [id, await decryptJson(key, text, `equipe/${team.id}/map/${id}`)]));
        return Object.fromEntries(list.filter(([, map]) => map).map(([id, map]) => [id, normalizeMap(map)]));
      }, (maps) => callback(maps ?? {}));
    },
    async getTeamPhotos(team, id, slots) {
      return readPhotos(slots, (slot) => at('teams', team.id, 'photos', id, slot), await keyOf(team.key), (slot) => `equipe/${team.id}/photo/${id}/${slot}`);
    },

    /** Copie dans l'équipe ce qui est coché, et rien d'autre. La copie est indépendante de ma map. */
    async publish(team, map, selection) {
      const { id } = needMe();
      const key = await keyOf(team.key);
      const copy = selectMap(map, selection);
      const wanted = photoSlots(copy);
      const photos = await store.getPhotos(wanted);
      const patch = { [`maps/${id}`]: await encryptJson(key, copy, `equipe/${team.id}/map/${id}`) };
      for (const slot of SLOTS) {
        const bytes = photos[slot];
        patch[`photos/${id}/${slot}`] = bytes ? await encryptBytes(key, bytes, `equipe/${team.id}/photo/${id}/${slot}`) : null;
      }
      await db.update(at('teams', team.id), patch);
      await store.keepTeam({ ...team, selection });
    },
    unpublish(tid) {
      const { id } = needMe();
      return db.update(at('teams', tid), { [`maps/${id}`]: null, [`photos/${id}`]: null });
    },
    async leaveTeam(tid) {
      const { id } = needMe();
      const status = (await db.get(at('teams', tid, 'members', id)).catch(() => null))?.status;
      if (status === 'active') {
        const meta = await db.get(at('teams', tid, 'meta')).catch(() => null);
        if (meta?.host === id) throw userError('Vous animez cette équipe : nommez d\'abord un autre animateur, ou supprimez-la.');
        await store.unpublish(tid);
      }
      if (status) await db.remove(at('teams', tid, 'members', id));
      await store.forgetTeam(tid);
    },

    // ------------------------------------------------------------ Animateur

    setApproval: (tid, approval) => db.set(at('teams', tid, 'meta/approval'), Boolean(approval)),
    acceptMember: (tid, id) => db.set(at('teams', tid, 'members', id, 'status'), 'active'),
    /** Retire la personne et sa map, puis change le code pour qu'elle ne puisse pas revenir. */
    async removeMember(team, id) {
      await db.update(at('teams', team.id), { [`members/${id}`]: null, [`maps/${id}`]: null, [`photos/${id}`]: null });
      await store.renewCode(team);
    },
    handOver: (tid, id) => db.set(at('teams', tid, 'meta/host'), id),
    async deleteTeam(team) {
      const code = await store.getCode(team);
      await db.update(ROOT, {
        [`teams/${team.id}`]: null, [`expiry/teams/${team.id}`]: null, ...(code ? { [`invites/${code.invite}`]: null } : {}),
      });
      await store.forgetTeam(team.id);
    },

    startStage: (tid, order, minutes) => db.set(at('teams', tid, 'stage'), { order: order.join(','), index: 0, until: db.serverNow() + minutes * 60000 }),
    moveStage: (tid, index, minutes) => db.update(at('teams', tid, 'stage'), { index, until: db.serverNow() + minutes * 60000 }),
    stopStage: (tid) => db.remove(at('teams', tid, 'stage')),
    watchStage: (tid, callback) => db.onValue(at('teams', tid, 'stage'), callback),

    // ------------------------------------------------------------ Tout effacer

    /** Efface ma map, mes photos et mes copies. Refusé si j'anime une équipe où il reste du monde. */
    async deleteEverything() {
      const { id } = needMe();
      const teams = await new Promise((resolve) => { let stop = null; stop = store.watchTeams((list) => { resolve(list); queueMicrotask(() => stop?.()); }); });
      const hosted = [];
      for (const team of teams) {
        const meta = await db.get(at('teams', team.id, 'meta')).catch(() => null);
        if (meta?.host !== id) continue;
        const members = await db.get(at('teams', team.id, 'members')).catch(() => null);
        if (Object.keys(members ?? {}).length > 1) throw userError(`Vous animez « ${team.name} » : nommez d'abord un autre animateur, ou supprimez l'équipe.`);
        hosted.push(team.id);
      }
      for (const team of teams) await (hosted.includes(team.id) ? store.deleteTeam(team) : store.leaveTeam(team.id));
      await db.update(ROOT, { [`persons/${id}/map`]: null, [`persons/${id}/photos`]: null, [`persons/${id}/teams`]: null, [`expiry/persons/${id}`]: null });
      await db.remove(at('devices', db.uid));
      me = null;
    },
  };

  async function memberName(team, id, name) {
    return encryptJson(await keyOf(team.key), clean(name, NAME_MAX), `equipe/${team.id}/membre/${id}`);
  }
  async function readPhotos(slots, path, key, context) {
    const out = {};
    await Promise.all(slots.map(async (slot) => {
      const text = await db.get(path(slot)).catch(() => null);
      if (typeof text !== 'string') return;
      try { out[slot] = await decryptBytes(key, text, context(slot)); } catch { /* photo illisible : ignorée */ }
    }));
    return out;
  }
  return store;
}
