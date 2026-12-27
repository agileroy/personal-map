// Dessin d'une map en SVG : placement calculé (pur, testé), puis rendu. Version large (carte mentale) et version
// étroite (branches en colonne) pour les téléphones. Couleurs écrites dans le SVG : l'export en image est identique.

import { isFilled } from './map-core.js?v=__VERSION__';

export const COLORS = Object.freeze(['#2f6f5e', '#b4531a', '#3b5ba9', '#a0356b', '#7a5b00', '#5b4bb7', '#0f7285', '#a83232', '#4b6b1f', '#6b4a3a']);
const INK = '#1f2a26';
const PAPER = '#fffdf8';
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const LINE = 21;
const PHOTO = 96;

/** Coupe un texte en lignes de `max` caractères au plus ; les mots trop longs sont coupés. */
export function wrapText(text, max) {
  const lines = [];
  let line = '';
  for (let word of text.split(' ')) {
    while (word.length > max) {
      if (line) { lines.push(line); line = ''; }
      lines.push(word.slice(0, max));
      word = word.slice(max);
    }
    if (!word) continue;
    if (line && line.length + 1 + word.length > max) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

const itemsHeight = (items) => items.reduce((sum, lines) => sum + lines.length * LINE + 9, -9);
const pillWidth = (title) => Math.min(230, Math.max(110, title.length * 9.2 + 58));

/** Largeur estimée d'un élément (texte de 16 px). */
const textWidth = (item) => Math.max(...item.lines.map((l) => l.length)) * 8.2;

function wide(branches, cx = 0) {
  const blocks = branches.map((b, i) => {
    const items = b.items.map((t) => wrapText(t, 25));
    const height = Math.max(items.length ? itemsHeight(items) : 0, 42 + (b.slot ? PHOTO + 10 : 0));
    return { ...b, color: COLORS[i % COLORS.length], items, height };
  });
  const sides = [[], []];
  const heights = [0, 0];
  for (const block of blocks) {
    const side = heights[1] < heights[0] ? 1 : 0;
    sides[side].push(block);
    heights[side] += block.height + 34;
  }
  const height = Math.max(320, ...heights.map((h) => h + 30));
  const cy = height / 2;
  const nodes = [];
  sides.forEach((side, s) => {
    const dir = s === 0 ? 1 : -1; // première branche à droite
    let y = cy - (heights[s] - 34) / 2;
    for (const block of side) {
      const mid = y + block.height / 2;
      const w = pillWidth(block.title);
      const inner = cx + dir * 126;
      const stack = 42 + (block.slot ? PHOTO + 10 : 0);
      const pill = { x: dir > 0 ? inner : inner - w, y: mid - stack / 2, w, h: 42 };
      const pillMid = pill.y + 21;
      const outer = inner + dir * w;
      const tx = outer + dir * 34;
      let ty = mid - itemsHeight(block.items) / 2;
      const items = block.items.map((lines) => {
        const item = { x: tx, y: ty + 15, lines, anchor: dir > 0 ? 'start' : 'end', link: `M${outer} ${pillMid} C${outer + dir * 20} ${pillMid} ${tx - dir * 24} ${ty + LINE / 2} ${tx - dir * 7} ${ty + LINE / 2}` };
        ty += lines.length * LINE + 9;
        return item;
      });
      nodes.push({
        id: block.id, title: block.title, icon: block.icon, color: block.color, slot: block.slot, pill, items,
        photo: block.slot ? { x: pill.x + w / 2 - PHOTO / 2, y: pill.y + 52, size: PHOTO } : null,
        link: `M${cx} ${cy} C${cx + dir * 100} ${cy} ${inner - dir * 60} ${pillMid} ${inner} ${pillMid}`,
      });
      y += block.height + 34;
    }
  });
  return { height, center: { x: cx, y: cy, r: 66 }, nodes };
}

/** Cadre ajusté au contenu : une petite map ne flotte pas dans un grand vide. */
function wideFitted(branches) {
  let [left, right] = [-100, 100];
  for (const n of wide(branches).nodes) {
    left = Math.min(left, n.pill.x, n.photo?.x ?? 0, ...n.items.map((i) => (i.anchor === 'end' ? i.x - textWidth(i) : i.x)));
    right = Math.max(right, n.pill.x + n.pill.w, n.photo ? n.photo.x + n.photo.size : 0, ...n.items.map((i) => (i.anchor === 'end' ? i.x : i.x + textWidth(i))));
  }
  const pad = Math.max(32, (760 - (right - left)) / 2);
  return { width: right - left + 2 * pad, ...wide(branches, pad - left) };
}

function narrow(branches) {
  const width = 390;
  const nodes = [];
  const center = { x: width / 2, y: 82, r: 58 };
  let y = 190;
  branches.forEach((b, i) => {
    const items = b.items.map((t) => wrapText(t, b.slot ? 23 : 34));
    const pill = { x: 44, y, w: pillWidth(b.title), h: 42 };
    let ty = y + 54;
    const placed = items.map((lines) => {
      const item = { x: 66, y: ty + 15, lines, anchor: 'start', dot: { x: 53, y: ty + LINE / 2 } };
      ty += lines.length * LINE + 9;
      return item;
    });
    const bottom = Math.max(ty - 9, b.slot ? y + 54 + PHOTO : 0, y + 42);
    nodes.push({
      id: b.id, title: b.title, icon: b.icon, color: COLORS[i % COLORS.length], slot: b.slot, pill, items: placed,
      photo: b.slot ? { x: width - PHOTO - 16, y: items.length ? y + 50 : y + 50, size: PHOTO } : null,
      link: `M${center.x} ${center.y} C${center.x - 60} 165 20 110 20 172 L20 ${y + 1} Q20 ${y + 21} 44 ${y + 21}`,
    });
    y = bottom + 30;
  });
  return { width, height: Math.max(230, y), center, nodes };
}

export function layoutMap(map, { compact = false } = {}) {
  const branches = map.branches.filter(isFilled);
  return { ...(compact ? narrow : wideFitted)(branches), name: map.name, photo: map.photo };
}

/* ---------------------------------------------------------------- Rendu */

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) node.setAttribute(k, v);
  node.append(...children.flat().filter((c) => c !== null && c !== undefined));
  return node;
}
let clipSeq = 0;

/** `photos` : { [emplacement]: URL }. `onPhoto(slot)` : clic sur une photo. */
export function drawMap(map, photos = {}, { compact = false, onPhoto = null } = {}) {
  const plan = layoutMap(map, { compact });
  clipSeq += 1;
  const uid = `m${clipSeq}`;
  const defs = svg('defs', {});
  const image = (slot, box, radius) => {
    const id = `${uid}-${slot}`;
    defs.append(svg('clipPath', { id }, svg('rect', { x: box.x, y: box.y, width: box.size, height: box.size, rx: radius })));
    const frame = svg('rect', { x: box.x, y: box.y, width: box.size, height: box.size, rx: radius, fill: '#e8e0d2' });
    if (!photos[slot]) return [frame];
    const picture = svg('image', { href: photos[slot], x: box.x, y: box.y, width: box.size, height: box.size, preserveAspectRatio: 'xMidYMid slice', 'clip-path': `url(#${id})` });
    if (onPhoto) {
      picture.setAttribute('role', 'button');
      picture.setAttribute('tabindex', '0');
      picture.setAttribute('aria-label', 'Agrandir la photo');
      picture.setAttribute('style', 'cursor: zoom-in');
      picture.addEventListener('click', () => onPhoto(slot));
      picture.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPhoto(slot); } });
    }
    return [frame, picture];
  };
  const { center } = plan;
  const nameLines = wrapText(map.name || 'Moi', 13).slice(0, 2);
  const links = plan.nodes.map((n) => svg('path', { d: n.link, fill: 'none', stroke: n.color, 'stroke-width': 4, 'stroke-linecap': 'round' }));
  const branches = plan.nodes.map((n) => svg('g', {},
    n.items.map((item) => [
      item.link ? svg('path', { d: item.link, fill: 'none', stroke: n.color, 'stroke-width': 1.8, 'stroke-opacity': 0.55 }) : null,
      item.dot ? svg('circle', { cx: item.dot.x, cy: item.dot.y, r: 3.5, fill: n.color }) : null,
      svg('text', { x: item.x, y: item.y, 'text-anchor': item.anchor, 'font-size': 16, fill: INK },
        item.lines.map((line, i) => svg('tspan', { x: item.x, dy: i ? LINE : 0 }, line))),
    ]).flat(),
    svg('rect', { x: n.pill.x, y: n.pill.y, width: n.pill.w, height: n.pill.h, rx: 21, fill: n.color }),
    svg('text', { x: n.pill.x + n.pill.w / 2, y: n.pill.y + 27, 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 700, fill: '#ffffff' }, `${n.icon} ${n.title || 'Sans titre'}`),
    n.photo ? image(n.slot, n.photo, 14) : []));
  const middle = map.photo
    ? [svg('circle', { cx: center.x, cy: center.y, r: center.r + 4, fill: INK }),
      ...image(0, { x: center.x - center.r, y: center.y - center.r, size: center.r * 2 }, center.r),
      svg('rect', { x: center.x - 68, y: center.y + center.r - 12, width: 136, height: 30, rx: 15, fill: INK }),
      svg('text', { x: center.x, y: center.y + center.r + 9, 'text-anchor': 'middle', 'font-size': 16, 'font-weight': 700, fill: '#ffffff' }, wrapText(map.name || 'Moi', 14)[0])]
    : [svg('circle', { cx: center.x, cy: center.y, r: center.r, fill: INK }),
      svg('text', { x: center.x, y: center.y + (nameLines.length > 1 ? -3 : 7), 'text-anchor': 'middle', 'font-size': nameLines.some((l) => l.length > 9) ? 16 : 20, 'font-weight': 700, fill: '#ffffff' },
        nameLines.map((line, i) => svg('tspan', { x: center.x, dy: i ? 22 : 0 }, line)))];
  return svg('svg', {
    xmlns: NS, viewBox: `0 0 ${plan.width} ${plan.height}`, width: plan.width, height: plan.height, 'font-family': FONT, class: 'map-svg',
    role: 'group', 'aria-label': `Personal map de ${map.name || 'moi'}`,
  }, defs, svg('rect', { width: plan.width, height: plan.height, fill: PAPER }), ...links, ...middle, ...branches);
}

/** Image PNG de la map (les photos doivent être des URL « data: »). */
export async function mapToPng(map, photos) {
  const node = drawMap(map, photos);
  const [width, height] = [Number(node.getAttribute('width')), Number(node.getAttribute('height'))];
  const picture = new Image();
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(node))}`;
  await picture.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => { canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Image vide'))), 'image/png'); });
}
