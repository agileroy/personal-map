// Chiffrement dans le navigateur (Web Crypto, AES-256-GCM). La base ne reçoit que des textes et photos chiffrés :
// ni l'administrateur de Firebase ni l'hébergeur ne peuvent les lire. Les secrets ne quittent jamais l'appareil,
// sauf dans les liens que l'utilisateur partage lui-même (après le #, donc jamais envoyés au serveur).

/** Sans I, L, O, 0 ni 1 : facile à recopier. */
export const SECRET_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 10; // environ 49 bits, renforcés par PBKDF2
export const PERSON_LENGTH = 26; // environ 128 bits
const PBKDF2_ROUNDS = 600_000;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();
const { subtle } = globalThis.crypto;

export function toBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
export function fromBase64(text) {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** Tirage sans biais dans l'alphabet. */
export function randomSecret(length) {
  const limit = 256 - (256 % SECRET_ALPHABET.length);
  let out = '';
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < limit && out.length < length) out += SECRET_ALPHABET[byte % SECRET_ALPHABET.length];
    }
  }
  return out;
}
export const randomId = () => toHex(crypto.getRandomValues(new Uint8Array(16)));
export const randomKey = () => toBase64(crypto.getRandomValues(new Uint8Array(32)));

export function normalizeSecret(text) {
  return String(text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
export const isSecret = (text, length) => new RegExp(`^[${SECRET_ALPHABET}]{${length}}$`).test(text);
/** « ABCDE-FGHJK » : plus facile à dicter. */
export const formatCode = (code) => `${code.slice(0, 5)}-${code.slice(5)}`;

export function importKey(base64) {
  return subtle.importKey('raw', fromBase64(base64), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Code d'équipe → identifiant d'invitation et clé. PBKDF2 rend l'essai de codes au hasard très lent. */
export async function deriveInvite(code) {
  const base = await subtle.importKey('raw', utf8.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: utf8.encode('personal-map/equipe/v1'), iterations: PBKDF2_ROUNDS }, base, 384));
  return { id: toHex(bits.subarray(0, 16)), key: await importKey(toBase64(bits.subarray(16))) };
}

/** Secret personnel → identifiant public, preuve d'identité et clé. Le secret est aléatoire : HKDF suffit. */
export async function derivePerson(secret) {
  const base = await subtle.importKey('raw', utf8.encode(secret), 'HKDF', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8.encode('personal-map/personne/v1'), info: new Uint8Array() }, base, 512));
  return { id: toHex(bits.subarray(0, 16)), proof: toHex(bits.subarray(16, 32)), key: await importKey(toBase64(bits.subarray(32))) };
}

/** Chiffre des octets. `context` lie le contenu à son emplacement : déplacé ailleurs, il ne se déchiffre plus. */
export async function encryptBytes(key, bytes, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(context) }, key, bytes));
  const out = new Uint8Array(12 + sealed.length);
  out.set(iv);
  out.set(sealed, 12);
  return toBase64(out);
}
export async function decryptBytes(key, text, context) {
  const bytes = fromBase64(text);
  return new Uint8Array(await subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: utf8.encode(context) }, key, bytes.subarray(12)));
}
export const encryptJson = (key, value, context) => encryptBytes(key, utf8.encode(JSON.stringify(value)), context);
/** Valeur déchiffrée, ou null si le contenu est absent, illisible ou déplacé. */
export async function decryptJson(key, text, context) {
  if (typeof text !== 'string') return null;
  try { return JSON.parse(fromUtf8.decode(await decryptBytes(key, text, context))); } catch { return null; }
}
