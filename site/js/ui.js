// Interface des personal maps : accueil, ma map (éditeur), entrée dans une équipe, équipe et mode atelier.
// Aucune règle métier ici : elles sont dans map-core.js, les accès et le chiffrement dans map-store.js et crypto.js.

import {
  BRANCHES_MAX, ICONS, NAME_MAX, SUGGESTIONS, TIMER_MINUTES, clean, emptyMap, formatRemaining, freeSlot, initials, isFilled,
  keepSelection, newBranch, normalizeMap, parseItems, photoSlots, plural, readStage, shuffle,
} from './map-core.js?v=__VERSION__';
import { CODE_LENGTH, formatCode, isSecret, normalizeSecret } from './crypto.js?v=__VERSION__';
import { COLORS, drawMap, mapToPng } from './map-draw.js?v=__VERSION__';
import { photoUrl, photoUrls, preparePhoto } from './photo.js?v=__VERSION__';

const $ = (id) => document.getElementById(id);
const UNREACHABLE = 'Service injoignable : vérifiez votre réseau, le VPN de l\'entreprise le bloque peut-être.';

/* ---------------------------------------------------------------- Outils */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined) node.append(child);
  return node;
}

function loadScript(src) {
  return new Promise((resolve) => {
    if (window.qrcode) { resolve(); return; }
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => resolve();
    document.head.append(script);
  });
}

function qrSvg(url) {
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true, alt: `QR code : ${url}` });
  } catch {
    return '';
  }
}

/** Copie dans le presse-papiers, avec repli par sélection d'un champ caché ; renvoie true si c'est copié. */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = el('textarea', { readonly: true, 'aria-hidden': 'true', class: 'visually-hidden' });
    field.value = text;
    document.body.append(field);
    field.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    field.remove();
    return ok;
  }
}

/** Boîte de confirmation ; renvoie true si l'utilisateur confirme. */
function confirmAction(title, message, okLabel) {
  const dialog = $('confirm-dialog');
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = message;
  $('confirm-ok').textContent = okLabel;
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
    dialog.returnValue = 'cancel';
    dialog.showModal();
  });
}

/* ---------------------------------------------------------------- Application */

const EXAMPLE = normalizeMap({
  name: 'Camille',
  branches: [
    { id: 'e1', title: 'Chez moi', icon: '🏠', items: ['Lille, après 10 ans à Lyon', 'Un potager trop ambitieux'] },
    { id: 'e2', title: 'Travail', icon: '💼', items: ['Développeuse depuis 2014', 'Fière du nouveau paiement'] },
    { id: 'e3', title: 'Loisirs', icon: '🎸', items: ['Contrebasse le jeudi', 'Romans policiers'] },
    { id: 'e4', title: 'Objectifs', icon: '🎯', items: ['Traverser la Corse à pied'] },
    { id: 'e5', title: 'Valeurs', icon: '🧭', items: ['Dire les choses simplement', 'Tenir parole'] },
    { id: 'e6', title: 'Parcours', icon: '🎓', items: ['Études de géologie', 'Virage vers le code à 28 ans'] },
  ],
});

export function showFatal(message) {
  $('loading').hidden = false;
  $('loading').textContent = message;
}

export async function startApp(store, { demo = false } = {}) {
  let offline = false;
  let everConnected = false;
  let teardown = null;
  let teams = [];
  let stopTeams = null;
  const compact = window.matchMedia('(max-width: 760px)');
  // En démo, chaque onglet est une personne différente.
  const vault = demo ? sessionStorage : localStorage;
  const SECRET_KEY = demo ? 'personalmap.demo-secret' : 'personalmap.secret';

  $('demo-chip').hidden = !demo;
  try {
    await Promise.race([
      store.start(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('délai dépassé')), 15000)),
    ]);
  } catch (error) {
    console.error('Connexion refusée :', error?.code ?? error);
    offline = true;
  }
  if (!offline) {
    store.onConnection((connected) => {
      everConnected ||= connected;
      $('banner').hidden = connected || !everConnected;
      $('banner').textContent = 'Connexion perdue, reconnexion… Vos dernières modifications partiront au retour du réseau.';
    });
  }

  /* ------------------------------------------------------------ Navigation : tout est après le #, jamais envoyé au serveur */

  const base = `${location.pathname}${demo ? '?demo' : ''}`;
  const link = (hash) => `${location.origin}${base}#${hash}`;
  function go(hash) { history.pushState(null, '', `${base}${hash ? `#${hash}` : ''}`); route(); }
  function replace(hash) { history.replaceState(null, '', `${base}${hash ? `#${hash}` : ''}`); }
  function showScreen(id) {
    $('loading').hidden = true;
    for (const screen of document.querySelectorAll('.screen')) screen.hidden = screen.id !== id;
    window.scrollTo(0, 0);
  }
  function wait(message) {
    for (const screen of document.querySelectorAll('.screen')) screen.hidden = true;
    $('loading').hidden = false;
    $('loading').textContent = message;
  }
  window.addEventListener('popstate', () => route());
  window.addEventListener('hashchange', () => route());
  for (const node of document.querySelectorAll('[data-go]')) node.addEventListener('click', (e) => { e.preventDefault(); go(node.dataset.go); });

  /** Message d'erreur lisible : celui prévu pour l'utilisateur, sinon `fallback`. */
  const messageOf = (error, fallback) => { if (!error?.user) console.error(error); return error?.user ? error.message : fallback; };
  const RETRY = 'Action impossible pour l\'instant : vérifiez votre connexion, puis réessayez.';

  function remember() { try { vault.setItem(SECRET_KEY, store.person.secret); } catch { /* stockage indisponible */ } }
  function watchTeams() {
    stopTeams?.();
    stopTeams = store.watchTeams((list) => { teams = list; renderTeams(); editor.renderShares?.(); });
  }
  async function needPerson() {
    if (store.person) return;
    await store.ensurePerson();
    remember();
    watchTeams();
  }
  const myName = async () => (await store.getMap().catch(() => null))?.name ?? '';

  if (!offline) {
    let secret = null;
    try { secret = vault.getItem(SECRET_KEY); } catch { /* stockage indisponible */ }
    if (secret && await store.attach(secret)) watchTeams();
    store.purge();
  }

  let turn = 0;
  let routed = null;
  async function route() {
    const hash = location.hash.slice(1);
    if (hash === routed && teardown) return; // popstate et hashchange arrivent ensemble
    teardown?.();
    teardown = null;
    routed = hash;
    turn += 1;
    const mine = turn;
    const [name, value = ''] = hash.split('=');
    if (offline) { showHome(UNREACHABLE); return; }
    try {
      if (name === 'moi') { replace(''); await openPersonal(value); return; }
      if (name === 'rejoindre') { replace(''); await openInvite(value); return; }
      if (name === 'ma-map') { await showEditor(() => mine === turn); return; }
      if (name === 'equipe' && store.person) {
        wait('Ouverture de l\'équipe…');
        const team = await store.getTeam(value);
        if (mine !== turn) return;
        if (team) { showTeam(team); return; }
        replace('');
        showHome('Cette équipe n\'est pas dans votre espace.');
        return;
      }
      showHome();
    } catch (error) {
      console.error(error);
      showHome(UNREACHABLE);
    }
  }

  /* ------------------------------------------------------------ Accueil */

  const drawExample = () => $('example').replaceChildren(drawMap(
    compact.matches ? { ...EXAMPLE, branches: EXAMPLE.branches.slice(0, 3) } : EXAMPLE, {}, { compact: compact.matches }));
  drawExample();
  compact.addEventListener('change', drawExample);

  function showHome(message = '', kind = '') {
    routed = location.hash.slice(1);
    document.title = 'Personal map';
    showScreen('screen-home');
    $('home-message').hidden = !message;
    $('home-message').className = `notice${kind ? ` is-${kind}` : ''}`;
    $('home-message').textContent = message;
    for (const id of ['create-error', 'code-error']) $(id).textContent = '';
    $('personal-panel').hidden = !store.person;
    $('open-map').textContent = store.person ? 'Ouvrir ma map' : 'Créer ma map';
    renderTeams();
    if (store.person) myName().then((name) => { if (!$('create-name').value) $('create-name').value = name; });
    for (const id of ['create-submit', 'code-submit', 'open-map']) $(id).disabled = offline;
  }

  function renderTeams() {
    $('teams-panel').hidden = !teams.length || !store.person;
    $('teams-list').replaceChildren(...teams.map((team) => el('li', { class: 'mine-item' },
      el('div', { class: 'mine-main' },
        el('span', { class: 'mine-name', text: team.name }),
        el('span', { class: 'mine-meta', text: team.selection ? 'Ma map y est partagée' : 'Ma map n\'y est pas partagée' })),
      el('div', { class: 'mine-actions' }, el('button', { type: 'button', class: 'button button-ghost button-small', text: 'Ouvrir', 'aria-label': `Ouvrir ${team.name}`, onclick: () => go(`equipe=${team.id}`) })))));
  }

  $('open-map').addEventListener('click', () => go('ma-map'));

  $('create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (offline) return;
    $('create-submit').disabled = true;
    $('create-error').textContent = '';
    try {
      if (!clean($('create-team').value, 99)) throw Object.assign(new Error('Donnez un nom à l\'équipe.'), { user: true });
      if (!clean($('create-name').value, 99)) throw Object.assign(new Error('Indiquez votre prénom.'), { user: true });
      await needPerson();
      const team = await store.createTeam($('create-team').value, $('create-name').value, { approval: $('create-approval').checked });
      $('create-team').value = '';
      $('create-approval').checked = false;
      go(`equipe=${team.id}`);
    } catch (error) {
      $('create-error').textContent = messageOf(error, RETRY);
    } finally { $('create-submit').disabled = false; }
  });

  $('code-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (offline) return;
    const code = normalizeSecret($('code-input').value);
    if (!isSecret(code, CODE_LENGTH)) { $('code-error').textContent = 'Le code fait 10 caractères, comme ABCDE-FGHJK.'; return; }
    $('code-submit').disabled = true;
    try { await openInvite(code); } catch (error) { $('code-error').textContent = messageOf(error, RETRY); }
    $('code-submit').disabled = false;
  });

  /* ------------------------------------------------------------ Entrer dans une équipe */

  let invite = null;
  async function openInvite(code) {
    wait('Vérification du code…');
    invite = await store.readInvite(code);
    if (!invite) { showHome('Ce code ne correspond à aucune équipe. Il a peut-être été renouvelé : demandez le nouveau à l\'animateur.'); return; }
    if (store.person && await store.getTeam(invite.id)) { go(`equipe=${invite.id}`); return; }
    showScreen('screen-join');
    document.title = `Rejoindre ${invite.name} · Personal map`;
    $('join-team').textContent = invite.name;
    $('join-error').textContent = '';
    $('join-name').value = await myName();
  }
  $('join-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!invite) return;
    $('join-submit').disabled = true;
    try {
      if (!clean($('join-name').value, 99)) throw Object.assign(new Error('Indiquez votre prénom.'), { user: true });
      await needPerson();
      await store.joinTeam(invite, $('join-name').value);
      if (!(await store.getMap())) await store.saveMap({ ...emptyMap(), name: $('join-name').value });
      go(`equipe=${invite.id}`);
    } catch (error) {
      $('join-error').textContent = messageOf(error, RETRY);
    } finally { $('join-submit').disabled = false; }
  });

  /* ------------------------------------------------------------ Lien personnel */

  const qrReady = loadScript('vendor/qrcode-generator-1.4.4.js?v=__VERSION__');

  async function openPersonal(raw) {
    const secret = normalizeSecret(raw);
    if (store.person?.secret === secret) { showHome('Cet appareil est déjà relié à votre espace.', 'ok'); return; }
    if (store.person && !(await confirmAction('Changer d\'espace personnel ?', 'Cet appareil est déjà relié à un autre espace. Sans le lien personnel de cet espace, vous ne pourrez plus y revenir.', 'Changer'))) { showHome(); return; }
    wait('Ouverture de votre espace…');
    if (await store.attach(secret)) { remember(); watchTeams(); showHome('Votre espace est relié à cet appareil.', 'ok'); } else showHome('Ce lien personnel n\'est pas reconnu.');
  }
  $('personal-copy').addEventListener('click', () => flash($('personal-copy'), copyText(link(`moi=${store.person.secret}`)), 'Lien copié', 'Copie impossible ici'));
  $('personal-qr').addEventListener('click', async () => {
    const box = $('personal-qr-box');
    box.hidden = !box.hidden;
    $('personal-qr').textContent = box.hidden ? 'Afficher le QR code' : 'Masquer le QR code';
    await qrReady;
    box.innerHTML = box.hidden ? '' : qrSvg(link(`moi=${store.person.secret}`));
  });
  $('personal-delete').addEventListener('click', async () => {
    if (!(await confirmAction('Tout effacer ?', 'Votre map, vos photos et toutes les copies partagées avec vos équipes seront supprimées. C\'est définitif.', 'Tout effacer'))) return;
    try {
      await store.deleteEverything();
      stopTeams?.();
      teams = [];
      try { vault.removeItem(SECRET_KEY); } catch { /* stockage indisponible */ }
      $('create-name').value = '';
      showHome('Toutes vos données sont effacées.', 'ok');
    } catch (error) { showHome(messageOf(error, RETRY)); }
  });

  /** Affiche un résultat sur le bouton pendant quelques secondes. */
  async function flash(button, result, ok, ko) {
    const label = button.dataset.label ?? button.textContent;
    button.dataset.label = label;
    button.textContent = (await result) ? ok : ko;
    clearTimeout(button.timer);
    button.timer = setTimeout(() => { button.textContent = label; }, 2500);
  }

  /* ------------------------------------------------------------ Photo agrandie */

  function zoom(url) { $('zoom-image').src = url; $('zoom-dialog').showModal(); }
  $('zoom-dialog').addEventListener('click', () => $('zoom-dialog').close());

  /* ------------------------------------------------------------ Ma map */

  const editor = { map: null, photos: {}, dirty: false, timer: null };

  function setSaved(text, kind = '') { $('saved').className = `hint${kind ? ` is-${kind}` : ''}`; $('saved').textContent = text; }
  async function save() {
    clearTimeout(editor.timer);
    if (!editor.dirty) return true;
    editor.dirty = false;
    setSaved('Enregistrement…');
    // L'espace personnel naît à la première saisie, pas à la simple visite.
    try { await needPerson(); await store.saveMap(editor.map); if (!editor.dirty) setSaved('Enregistré, visible de vous seul', 'ok'); return true; } catch (error) {
      editor.dirty = true;
      setSaved(messageOf(error, 'Enregistrement impossible : vérifiez votre connexion.'), 'error');
      return false;
    }
  }
  function changed() {
    editor.dirty = true;
    setSaved('Modifications en cours…');
    clearTimeout(editor.timer);
    editor.timer = setTimeout(save, 700);
    renderPreview();
    editor.renderShares?.();
  }
  function renderPreview() {
    if (!editor.map) return;
    const map = normalizeMap(editor.map);
    $('preview').replaceChildren(drawMap(map, editor.photos, { compact: compact.matches, onPhoto: (slot) => zoom(editor.photos[slot]) }));
    $('preview-empty').hidden = map.branches.some(isFilled);
  }
  compact.addEventListener('change', renderPreview);
  window.addEventListener('beforeunload', (event) => { if (editor.dirty) { save(); event.preventDefault(); } });

  function photoButton({ slot, label, onPick, onRemove }) {
    const input = el('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', 'aria-label': label });
    const status = el('span', { class: 'small is-error', role: 'alert' });
    input.addEventListener('change', async () => {
      const [file] = input.files;
      input.value = '';
      if (!file) return;
      status.textContent = '';
      try { await onPick(file); } catch (error) { status.textContent = messageOf(error, 'Cette photo ne peut pas être lue ici. Essayez en JPEG ou PNG.'); }
    });
    const has = slot !== null && editor.photos[slot];
    return el('div', { class: 'photo-field' },
      has ? el('img', { class: 'photo-thumb', src: editor.photos[slot], alt: '' }) : null,
      el('label', { class: 'button button-ghost button-small photo-pick' }, input, has ? 'Changer la photo' : 'Ajouter une photo'),
      has ? el('button', { type: 'button', class: 'button button-ghost button-small', text: 'Retirer', onclick: onRemove }) : null, status);
  }
  async function setPhoto(slot, file, square) {
    const bytes = file ? await preparePhoto(file, { square }) : null;
    await needPerson();
    await store.savePhoto(slot, bytes);
    if (bytes) editor.photos[slot] = photoUrl(bytes); else delete editor.photos[slot];
  }

  function renderEditor() {
    const { map } = editor;
    $('photo-main').replaceChildren(photoButton({
      slot: map.photo ? 0 : null, label: 'Photo au centre',
      onPick: async (file) => { await setPhoto(0, file, true); map.photo = true; renderEditor(); changed(); },
      onRemove: async () => { map.photo = false; renderEditor(); changed(); await setPhoto(0, null).catch(() => {}); },
    }));
    $('branches').replaceChildren(...map.branches.map((branch, i) => {
      const hint = SUGGESTIONS.find((s) => s.title === branch.title)?.hint ?? 'Un élément par ligne';
      const move = (step) => { map.branches.splice(i, 1); map.branches.splice(i + step, 0, branch); renderEditor(); changed(); };
      const items = el('textarea', { rows: String(Math.max(2, Math.min(6, branch.items.length + 1))), placeholder: `${hint} (un élément par ligne)`, 'aria-label': `Contenu de ${branch.title || 'la branche'}` });
      items.value = branch.draft ?? branch.items.join('\n');
      items.addEventListener('input', () => { branch.draft = items.value; branch.items = parseItems(items.value); changed(); });
      const title = el('input', { maxlength: '24', placeholder: 'Titre de la branche', 'aria-label': 'Titre de la branche', value: branch.title });
      title.addEventListener('input', () => { branch.title = clean(title.value, 24); changed(); });
      const icon = el('select', { 'aria-label': 'Icône' }, ICONS.map((c) => el('option', { value: c, text: c, selected: c === branch.icon })));
      icon.addEventListener('change', () => { branch.icon = icon.value; changed(); });
      const tool = (label, text, onclick, disabled = false) => el('button', { type: 'button', class: 'icon-button', 'aria-label': `${label} : ${branch.title || 'branche'}`, title: label, text, onclick, disabled });
      return el('li', { class: 'branch', style: `--branch: ${COLORS[map.branches.filter(isFilled).indexOf(branch) % COLORS.length] ?? 'var(--border)'}` },
        el('div', { class: 'branch-head' }, icon, title,
          tool('Monter', '↑', () => move(-1), i === 0), tool('Descendre', '↓', () => move(1), i === map.branches.length - 1),
          tool('Supprimer', '×', async () => {
            if (isFilled(branch) && !(await confirmAction('Supprimer cette branche ?', `« ${branch.title || 'Sans titre'} » et sa photo seront effacées de votre map.`, 'Supprimer'))) return;
            const { slot } = branch;
            map.branches.splice(map.branches.indexOf(branch), 1);
            renderEditor();
            changed();
            if (slot) setPhoto(slot, null).catch(() => {});
          })),
        items,
        photoButton({
          slot: branch.slot, label: `Photo de ${branch.title || 'la branche'}`,
          onPick: async (file) => {
            const slot = branch.slot ?? freeSlot(map);
            if (!slot) throw Object.assign(new Error('5 photos de branches au plus : retirez-en une d\'abord.'), { user: true });
            await setPhoto(slot, file, false);
            branch.slot = slot;
            renderEditor();
            changed();
          },
          onRemove: async () => { const { slot } = branch; branch.slot = null; renderEditor(); changed(); await setPhoto(slot, null).catch(() => {}); },
        }));
    }));
    const full = map.branches.length >= BRANCHES_MAX;
    const add = (seed) => () => { map.branches.push(newBranch(seed)); renderEditor(); changed(); $('branches').lastElementChild.querySelector(seed.title ? 'textarea' : 'input:not([type])').focus(); };
    $('suggestions').hidden = full;
    $('suggestions').replaceChildren(
      ...SUGGESTIONS.filter((s) => !map.branches.some((b) => b.title === s.title)).map((s) => el('button', { type: 'button', class: 'example', text: `${s.icon} ${s.title}`, onclick: add(s) })),
      el('button', { type: 'button', class: 'example', text: '+ Autre branche', onclick: add({}) }));
  }

  $('map-name').addEventListener('input', () => { editor.map.name = clean($('map-name').value, NAME_MAX); changed(); });
  $('export').addEventListener('click', () => exportPng(normalizeMap(editor.map), editor.photos, $('export')));

  async function exportPng(map, photos, button) {
    const run = async () => {
      try {
        const url = URL.createObjectURL(await mapToPng(map, photos));
        el('a', { href: url, download: 'personal-map.png' }).click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return true;
      } catch (error) { console.error(error); return false; }
    };
    await flash(button, run(), 'Image enregistrée', 'Export impossible ici');
  }

  async function showEditor(current) {
    wait('Ouverture de votre map…');
    const map = store.person ? await store.getMap() : null;
    const photos = map ? photoUrls(await store.getPhotos(photoSlots(map))) : {};
    if (!current()) return;
    Object.assign(editor, { map: map ?? emptyMap(), photos, dirty: false });
    showScreen('screen-map');
    document.title = 'Ma map · Personal map';
    $('map-name').value = editor.map.name;
    setSaved(map ? 'Enregistré, visible de vous seul' : 'Rien n\'est enregistré tant que vous n\'écrivez rien', map ? 'ok' : '');
    renderEditor();
    renderPreview();
    editor.renderShares = () => {
      const filled = editor.map.branches.some(isFilled);
      $('shares-empty').hidden = teams.length > 0;
      $('shares-hint').hidden = filled || !teams.length;
      $('shares').replaceChildren(...teams.map((team) => el('li', { class: 'mine-item' },
        el('div', { class: 'mine-main' }, el('span', { class: 'mine-name', text: team.name }), el('span', { class: 'mine-meta', text: team.selection ? 'Copie partagée' : 'Rien de partagé' })),
        el('div', { class: 'mine-actions' }, el('button', {
          type: 'button', class: `button button-small ${team.selection ? 'button-ghost' : 'button-primary'}`, disabled: !filled,
          text: team.selection ? 'Mettre à jour' : 'Partager', 'aria-label': `${team.selection ? 'Mettre à jour' : 'Partager'} : ${team.name}`, onclick: () => openShare(team),
        })))));
    };
    editor.renderShares();
    teardown = () => { save(); editor.renderShares = null; };
  }

  /* ------------------------------------------------------------ Partager */

  const sharing = { team: null, map: null };
  async function openShare(team) {
    if (editor.dirty) await save();
    const map = await store.getMap();
    if (!map?.branches.some(isFilled)) { go('ma-map'); return; }
    const fresh = await store.getTeam(team.id);
    Object.assign(sharing, { team: fresh, map });
    const selection = keepSelection(map, fresh.selection);
    $('share-title').textContent = `Partager avec ${fresh.name}`;
    $('share-error').textContent = '';
    $('share-stop').hidden = !fresh.selection;
    const box = (value, group, text, checked, cls = '') => el('label', { class: `check ${cls}` }, el('input', { type: 'checkbox', 'data-group': group, value, checked }), el('span', { text }));
    $('share-list').replaceChildren(
      ...(map.photo ? [box('0', 'photo', 'Ma photo au centre', selection.photo)] : []),
      ...map.branches.filter(isFilled).flatMap((b) => [
        box(b.id, 'branches', `${b.icon} ${b.title || 'Sans titre'}`, selection.branches.includes(b.id)),
        ...(b.slot ? [box(b.id, 'photos', 'avec sa photo', selection.photos.includes(b.id), 'check-sub')] : []),
      ]));
    $('share-dialog').showModal();
  }
  // Décocher une branche décoche sa photo ; cocher la photo coche la branche.
  $('share-list').addEventListener('change', ({ target }) => {
    const pair = (group) => $('share-list').querySelector(`[data-group="${group}"][value="${target.value}"]`);
    if (target.dataset.group === 'branches' && !target.checked && pair('photos')) pair('photos').checked = false;
    if (target.dataset.group === 'photos' && target.checked) pair('branches').checked = true;
  });
  $('share-form').addEventListener('submit', async (event) => {
    if (event.submitter?.value === 'cancel') return;
    event.preventDefault();
    const values = (group) => [...$('share-list').querySelectorAll(`[data-group="${group}"]:checked`)].map((i) => i.value);
    const selection = { photo: values('photo').length > 0, branches: values('branches'), photos: values('photos') };
    if (!selection.branches.length) { $('share-error').textContent = 'Cochez au moins une branche.'; return; }
    $('share-ok').disabled = true;
    try { await store.publish(sharing.team, sharing.map, selection); $('share-dialog').close(); sharing.done?.(); } catch (error) {
      $('share-error').textContent = messageOf(error, 'Partage impossible : l\'animateur doit peut-être encore valider votre entrée.');
    } finally { $('share-ok').disabled = false; }
  });
  $('share-stop').addEventListener('click', async () => {
    try {
      await store.unpublish(sharing.team.id);
      await store.keepTeam({ ...sharing.team, selection: null });
      $('share-dialog').close();
      sharing.done?.();
    } catch (error) { $('share-error').textContent = messageOf(error, RETRY); }
  });

  /* ------------------------------------------------------------ Équipe */

  const room = {};
  const minutes = () => Math.min(30, Math.max(1, Number($('stage-minutes').value) || TIMER_MINUTES));
  async function act(promise) {
    try { await promise; $('team-error').textContent = ''; return true; } catch (error) { $('team-error').textContent = messageOf(error, RETRY); return false; }
  }

  $('team-share').addEventListener('click', () => openShare(room.team));
  $('invite-copy').addEventListener('click', () => flash($('invite-copy'), copyText(link(`rejoindre=${room.code}`)), 'Lien copié', 'Copie impossible ici'));
  $('invite-renew').addEventListener('click', async () => {
    if (!(await confirmAction('Changer le code ?', 'L\'ancien lien et l\'ancien code ne marcheront plus. Les membres actuels gardent leur accès.', 'Changer le code'))) return;
    if (await act(store.renewCode(room.team))) loadCode();
  });
  $('approval').addEventListener('change', () => act(store.setApproval(room.team.id, $('approval').checked)));
  $('team-leave').addEventListener('click', async () => {
    const { team } = room;
    if (room.isHost) {
      if (!(await confirmAction('Supprimer cette équipe ?', `« ${team.name} » et toutes les maps partagées ici seront effacées pour tout le monde. Chacun garde sa map personnelle.`, 'Supprimer'))) return;
      room.leaving = true;
      if (await act(store.deleteTeam(team))) { replace(''); teardown?.(); teardown = null; showHome('Équipe supprimée.', 'ok'); }
    } else {
      if (!(await confirmAction('Quitter cette équipe ?', 'La copie de votre map y sera effacée. Votre map personnelle ne change pas.', 'Quitter'))) return;
      room.leaving = true;
      if (await act(store.leaveTeam(team.id))) { replace(''); teardown?.(); teardown = null; showHome('Vous avez quitté l\'équipe.', 'ok'); }
    }
    room.leaving = false;
  });

  async function loadCode() {
    const { team } = room;
    const entry = await store.getCode(team);
    if (room.team !== team || !entry) return;
    room.code = entry.code;
    $('invite-code').textContent = formatCode(entry.code);
    await qrReady;
    $('invite-qr').innerHTML = qrSvg(link(`rejoindre=${entry.code}`));
  }

  $('stage-start').addEventListener('click', () => {
    const order = shuffle(room.members.filter((m) => m.status === 'active' && room.maps[m.id]).map((m) => m.id));
    if (order.length) act(store.startStage(room.team.id, order, minutes()));
  });
  $('stage-next').addEventListener('click', () => {
    const stage = readStage(room.stage);
    if (stage?.next) act(store.moveStage(room.team.id, stage.index + 1, minutes())); else act(store.stopStage(room.team.id));
  });
  $('stage-stop').addEventListener('click', () => act(store.stopStage(room.team.id)));
  $('viewer-close').addEventListener('click', () => closeMap());
  $('viewer-export').addEventListener('click', () => exportPng(room.maps[room.open], room.photos, $('viewer-export')));

  function closeMap() { room.open = null; $('viewer').hidden = true; }
  async function openMap(id, scroll = true) {
    const map = room.maps[id];
    if (!map) return;
    room.open = id;
    room.photos = {};
    renderViewer();
    if (scroll) $('viewer').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const { team } = room;
    const photos = photoUrls(await store.getTeamPhotos(team, id, photoSlots(map)));
    if (room.team !== team || room.open !== id || room.maps[id] !== map) return;
    room.photos = photos;
    renderViewer();
  }
  function renderViewer() {
    const map = room.maps?.[room.open];
    $('viewer').hidden = !map;
    if (!map) { room.open = null; return; }
    $('viewer-title').textContent = map.name || room.members.find((m) => m.id === room.open)?.name || 'Map';
    $('viewer-export').hidden = room.open !== store.person.id;
    $('viewer-map').replaceChildren(drawMap(map, room.photos, { compact: compact.matches, onPhoto: (slot) => zoom(room.photos[slot]) }));
  }
  compact.addEventListener('change', () => { if (room.open) renderViewer(); });

  function renderRoom() {
    const { team, meta, members, maps } = room;
    if (!meta || !members || !maps) return;
    showIf('team-body', true);
    const me = store.person.id;
    const wasHost = room.isHost;
    room.isHost = meta.host === me;
    if (room.isHost && !wasHost) loadCode();
    const active = members.filter((m) => m.status === 'active');
    const pending = members.filter((m) => m.status === 'pending');
    const shared = active.filter((m) => maps[m.id]);
    const stage = readStage(room.stage);
    $('team-meta').textContent = `${plural(active.length, 'membre')} · ${plural(shared.length, 'map partagée', 'maps partagées')}`;
    $('team-share').textContent = maps[me] ? 'Mettre à jour ma map' : 'Partager ma map';
    $('team-share').className = `button ${maps[me] ? 'button-ghost' : 'button-primary'}`;
    $('team-leave').textContent = room.isHost ? 'Supprimer l\'équipe' : 'Quitter l\'équipe';
    $('host-panel').hidden = !room.isHost;
    $('approval').checked = meta.approval;

    $('pending-panel').hidden = !room.isHost || !pending.length;
    $('pending-list').replaceChildren(...pending.map((m) => el('li', { class: 'mine-item' },
      el('div', { class: 'mine-main' }, el('span', { class: 'mine-name', text: m.name })),
      el('div', { class: 'mine-actions' },
        el('button', { type: 'button', class: 'button button-primary button-small', text: 'Accepter', 'aria-label': `Accepter ${m.name}`, onclick: () => act(store.acceptMember(team.id, m.id)) }),
        el('button', { type: 'button', class: 'button button-ghost button-small', text: 'Refuser', 'aria-label': `Refuser ${m.name}`, onclick: () => act(store.removeMember(team, m.id).then(loadCode)) })))));

    $('members').replaceChildren(...active.map((m) => {
      const map = maps[m.id];
      const speaking = stage?.speaker === m.id;
      const main = el('button', { type: 'button', class: 'member-open', disabled: !map, onclick: () => openMap(m.id) },
        el('span', { class: 'avatar', 'aria-hidden': 'true', text: initials(m.name) }),
        el('span', { class: 'member-text' }, el('strong', { text: `${m.name}${m.id === me ? ' (moi)' : ''}` }),
          el('span', { class: 'muted small', text: speaking ? 'À l\'écran' : map ? plural(map.branches.length, 'branche') : 'Map pas encore partagée' })),
        m.id === meta.host ? el('span', { class: 'status-pill status-revealed', text: 'Animateur' }) : null);
      const manage = room.isHost && m.id !== me ? el('div', { class: 'member-tools' },
        el('button', { type: 'button', class: 'link-button', text: 'Nommer animateur', 'aria-label': `Nommer ${m.name} animateur`, onclick: async () => {
          if (await confirmAction(`Passer la main à ${m.name} ?`, 'Vous restez membre, mais vous ne pourrez plus gérer l\'équipe.', 'Passer la main')) act(store.handOver(team.id, m.id));
        } }),
        el('button', { type: 'button', class: 'link-button is-error', text: 'Retirer', 'aria-label': `Retirer ${m.name}`, onclick: async () => {
          if (await confirmAction(`Retirer ${m.name} ?`, 'Sa map sera effacée de l\'équipe et le code d\'invitation changera.', 'Retirer') && await act(store.removeMember(team, m.id))) loadCode();
        } })) : null;
      return el('li', { class: `member${speaking ? ' is-speaking' : ''}${map ? '' : ' is-empty'}` }, main, manage);
    }));

    // Mode atelier : la map de l'orateur s'ouvre chez tout le monde au changement de tour.
    const nameOf = (id) => members.find((m) => m.id === id)?.name ?? 'Quelqu\'un';
    $('stage-setup').hidden = !room.isHost || Boolean(stage);
    $('stage-start').disabled = !shared.length;
    $('stage-hint').textContent = shared.length ? `${plural(shared.length, 'map')} dans le tour, ordre tiré au sort.` : 'Il faut au moins une map partagée.';
    $('stage-live').hidden = !stage;
    if (stage) {
      $('stage-title').textContent = maps[stage.speaker] ? `Au tour de ${nameOf(stage.speaker)}` : 'Cette map n\'est plus partagée';
      $('stage-next-name').textContent = stage.next ? `Ensuite : ${nameOf(stage.next)}` : 'Dernière map du tour';
      $('stage-controls').hidden = !room.isHost;
      $('stage-next').textContent = stage.next ? 'Personne suivante' : 'Terminer le tour';
      $('stage-stop').hidden = !stage.next;
      if (room.followed !== `${stage.index}:${stage.speaker}`) { room.followed = `${stage.index}:${stage.speaker}`; openMap(stage.speaker, false); }
    } else room.followed = null;
    tick();
  }
  function showIf(id, visible) { $(id).hidden = !visible; }
  function tick() {
    const stage = readStage(room.stage);
    if (!stage) return;
    const left = stage.until - store.serverNow();
    $('stage-timer').textContent = left > 0 ? formatRemaining(left) : 'Temps écoulé';
    $('stage-timer').classList.toggle('is-over', left <= 0);
  }

  function showTeam(team) {
    for (const key of Object.keys(room)) delete room[key];
    Object.assign(room, { team, meta: null, members: null, maps: null, stage: null, open: null, photos: {}, isHost: false });
    showScreen('screen-team');
    document.title = `${team.name} · Personal map`;
    $('team-name').textContent = team.name;
    $('team-meta').textContent = '';
    $('team-error').textContent = '';
    for (const id of ['team-body', 'viewer', 'stage-live', 'team-pending']) $(id).hidden = true;
    $('invite-qr').replaceChildren();
    $('invite-code').textContent = '…';
    sharing.done = null;
    let stops = [];
    let status;
    const stopStatus = store.watchMyStatus(team.id, async (next) => {
      if (room.team !== team || next === status) return;
      const before = status;
      status = next;
      stops.forEach((stop) => stop?.());
      stops = [];
      $('team-pending').hidden = next !== 'pending';
      if (next !== 'active') $('team-body').hidden = true;
      if (next === null) {
        if (room.leaving) return;
        await store.forgetTeam(team.id).catch(() => {});
        if (room.team !== team) return;
        replace('');
        teardown?.();
        teardown = null;
        showHome(before === 'pending' ? 'Votre demande n\'a pas été acceptée.' : 'Vous n\'avez plus accès à cette équipe : elle a été supprimée ou l\'animateur vous a retiré.');
        return;
      }
      if (next !== 'active') return;
      store.touchTeam(team.id);
      stops = [
        store.watchMeta(team, (meta) => { if (meta) { room.meta = meta; renderRoom(); } }),
        store.watchMembers(team, (members) => { room.members = members; renderRoom(); }),
        store.watchMaps(team, (maps) => {
          const old = room.maps?.[room.open];
          room.maps = maps;
          renderRoom();
          if (room.open && JSON.stringify(old) !== JSON.stringify(maps[room.open])) { if (maps[room.open]) openMap(room.open, false); else closeMap(); }
        }),
        store.watchStage(team.id, (stage) => { room.stage = stage; renderRoom(); }),
      ];
    });
    const timer = setInterval(tick, 500);
    sharing.done = () => { if (room.open === store.person?.id) openMap(room.open, false); };
    teardown = () => { room.team = null; clearInterval(timer); stopStatus?.(); stops.forEach((stop) => stop?.()); sharing.done = null; };
  }

  route();
}
