// Photos : réduites et réencodées sur l'appareil avant tout envoi. Le réencodage retire aussi les données cachées
// du fichier d'origine (lieu, date, appareil).

import { PHOTO_BYTES_MAX } from './map-core.js?v=__VERSION__';
import { toBase64 } from './crypto.js?v=__VERSION__';

const toBlob = (canvas, quality) => new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', quality); });

/** Fichier choisi → octets JPEG de 100 Ko au plus. `square` : recadrage carré au centre (photo de profil). */
export async function preparePhoto(file, { square = false } = {}) {
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const [w, h] = [picture.naturalWidth, picture.naturalHeight];
    const crop = square ? Math.min(w, h) : null;
    const [sw, sh] = square ? [crop, crop] : [w, h];
    for (const side of [square ? 480 : 900, 640, 480, 320]) {
      const scale = Math.min(1, side / Math.max(sw, sh));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(sw * scale));
      canvas.height = Math.max(1, Math.round(sh * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(picture, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.82, 0.7, 0.55]) {
        const blob = await toBlob(canvas, quality);
        if (blob && blob.size <= PHOTO_BYTES_MAX) return new Uint8Array(await blob.arrayBuffer());
      }
    }
    throw new Error('Photo trop lourde');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** URL « data: » : fonctionne à l'écran comme dans l'export en image. */
export const photoUrl = (bytes) => `data:image/jpeg;base64,${toBase64(bytes)}`;
export const photoUrls = (photos) => Object.fromEntries(Object.entries(photos).map(([slot, bytes]) => [slot, photoUrl(bytes)]));
