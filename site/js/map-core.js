// Logique pure des personal maps : contenu d'une map, sélection à partager, tour de parole. Ni DOM ni base.

export const NAME_MAX = 30;
export const TEAM_MAX = 60;
export const TITLE_MAX = 24;
export const ITEM_MAX = 60;
export const ITEMS_MAX = 8;
export const BRANCHES_MAX = 10;
/** Emplacement 0 : photo du centre ; 1 à 5 : photos de branches. */
export const PHOTO_SLOTS = 6;
export const PHOTO_BYTES_MAX = 100_000;
/** Une équipe ou un espace personnel s'efface après 12 mois sans visite. */
export const TTL_MS = 365 * 24 * 60 * 60 * 1000;
export const TIMER_MINUTES = 5;

export const SUGGESTIONS = Object.freeze([
  { title: 'Chez moi', icon: '🏠', hint: 'Où je vis, d\'où je viens' },
  { title: 'Parcours', icon: '🎓', hint: 'Études, tournants, lieux' },
  { title: 'Travail', icon: '💼', hint: 'Ce que j\'aime faire, mes fiertés' },
  { title: 'Loisirs', icon: '🎸', hint: 'Ce que je fais pour le plaisir' },
  { title: 'Famille', icon: '👪', hint: 'Seulement ce que je veux partager' },
  { title: 'Amis', icon: '🤝', hint: 'Ce qui nous réunit' },
  { title: 'Objectifs', icon: '🎯', hint: 'Mes envies, mes projets' },
  { title: 'Valeurs', icon: '🧭', hint: 'Ce qui compte pour moi' },
].map(Object.freeze));
export const ICONS = Object.freeze(['✨', '🏠', '🎓', '💼', '🎸', '👪', '🤝', '🎯', '🧭', '⚽', '🎨', '📚', '🎮', '🍳', '🌍', '🐾', '🌱', '🎬']);

export const clean = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();

let seq = 0;
export function newBranch({ title = '', icon = '✨' } = {}, random = Math.random) {
  seq += 1;
  return { id: `b${seq.toString(36)}${Math.floor(random() * 36 ** 6).toString(36)}`, title, icon, items: [], slot: null };
}
export const emptyMap = () => ({ name: '', photo: false, branches: [] });

/** Éléments d'une branche, un par ligne ; lignes vides ignorées. */
export function parseItems(text) {
  return String(text ?? '').split(/\r?\n/).map((line) => clean(line, ITEM_MAX)).filter(Boolean).slice(0, ITEMS_MAX);
}

/** Map assainie : toute valeur venue de la base passe par ici avant l'affichage. */
export function normalizeMap(raw) {
  const slots = new Set();
  const ids = new Set();
  const branches = (Array.isArray(raw?.branches) ? raw.branches : []).slice(0, BRANCHES_MAX).map((b, i) => {
    let id = /^[a-z0-9]{1,20}$/.test(b?.id) ? b.id : `x${i}`;
    if (ids.has(id)) id = `x${i}${id}`.slice(0, 20);
    ids.add(id);
    const slot = Number.isInteger(b?.slot) && b.slot >= 1 && b.slot < PHOTO_SLOTS && !slots.has(b.slot) ? b.slot : null;
    if (slot) slots.add(slot);
    return {
      id, slot, title: clean(b?.title, TITLE_MAX), icon: ICONS.includes(b?.icon) ? b.icon : '✨',
      items: (Array.isArray(b?.items) ? b.items : []).map((t) => clean(t, ITEM_MAX)).filter(Boolean).slice(0, ITEMS_MAX),
    };
  });
  return { name: clean(raw?.name, NAME_MAX), photo: raw?.photo === true, branches };
}

export const isFilled = (branch) => Boolean(branch.items.length || branch.slot);
export const photoSlots = (map) => [...(map.photo ? [0] : []), ...map.branches.map((b) => b.slot).filter(Boolean)];

/** Premier emplacement de photo libre pour une branche, null si les cinq sont pris. */
export function freeSlot(map) {
  const used = new Set(map.branches.map((b) => b.slot));
  for (let slot = 1; slot < PHOTO_SLOTS; slot += 1) if (!used.has(slot)) return slot;
  return null;
}

/* ---------- Partage : l'auteur choisit ce que chaque équipe voit ---------- */

/** Sélection par défaut : toutes les branches remplies et leurs photos. */
export function defaultSelection(map) {
  return { photo: map.photo, branches: map.branches.filter(isFilled).map((b) => b.id), photos: map.branches.filter((b) => b.slot).map((b) => b.id) };
}

/** Reprend une sélection passée ; les branches ajoutées depuis restent décochées, jamais partagées par surprise. */
export function keepSelection(map, previous) {
  if (!previous) return defaultSelection(map);
  const has = (list, id) => Array.isArray(list) && list.includes(id);
  return {
    photo: map.photo && previous.photo === true,
    branches: map.branches.filter((b) => isFilled(b) && has(previous.branches, b.id)).map((b) => b.id),
    photos: map.branches.filter((b) => b.slot && has(previous.photos, b.id)).map((b) => b.id),
  };
}

/** Copie de la map limitée à la sélection. */
export function selectMap(map, selection) {
  return normalizeMap({
    name: map.name,
    photo: map.photo && selection.photo,
    branches: map.branches.filter((b) => isFilled(b) && selection.branches.includes(b.id))
      .map((b) => ({ ...b, slot: selection.photos.includes(b.id) ? b.slot : null }))
      .filter(isFilled),
  });
}

/* ---------- Mode atelier ---------- */

export function shuffle(list, random = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** { order, index, speaker, next, until } ou null si aucun tour n'est en cours. */
export function readStage(stage) {
  const order = typeof stage?.order === 'string' ? stage.order.split(',').filter(Boolean) : [];
  const index = Number.isInteger(stage?.index) ? stage.index : -1;
  if (index < 0 || index >= order.length) return null;
  return { order, index, speaker: order[index], next: order[index + 1] ?? null, until: Number(stage.until) || 0 };
}

export function formatRemaining(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
export const plural = (count, one, many = `${one}s`) => `${count} ${count > 1 ? many : one}`;
export const initials = (name) => (name.match(/[\p{L}\p{N}]+/gu) ?? ['?']).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
