// Identidade do jogador sem servidor: um par de chaves criado no aparelho.
// Quem não tem a chave privada não consegue assinar em nome de outro jogador.
import { createUserIdentity, exportUserIdentity, importUserIdentity, type UserIdentity } from 'trystero';

const KEY = 'xx2_identity';
let cached: Promise<UserIdentity> | null = null;

export function myIdentity(): Promise<UserIdentity> {
  return (cached ??= (async () => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved) return await importUserIdentity(saved);
    } catch { /* chave estragada ou sem armazenamento: cria outra */ }
    const fresh = await createUserIdentity();
    try { localStorage.setItem(KEY, exportUserIdentity(fresh)); } catch { /* só para esta visita */ }
    return fresh;
  })());
}
export const pubOf = (id: UserIdentity) => `${id.signPubJwk.x}.${id.signPubJwk.y}`;

const enc = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function signText(text: string): Promise<string> {
  const me = await myIdentity();
  return b64(new Uint8Array(await me.sign(enc.encode(text))));
}

const keys = new Map<string, Promise<CryptoKey>>();
export async function verifyText(pub: string, text: string, sig: string): Promise<boolean> {
  if (!/^[\w-]{43}\.[\w-]{43}$/.test(pub) || typeof sig !== 'string' || sig.length > 100) return false;
  try {
    let k = keys.get(pub);
    if (!k) {
      if (keys.size > 2000) keys.clear();
      const [x, y] = pub.split('.');
      k = crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x, y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      keys.set(pub, k);
    }
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await k, unb64(sig), enc.encode(text));
  } catch { return false; }
}

// ---- a quem pertence cada @: o primeiro que este aparelho conheceu com aquele nome ----------
const HKEY = 'xx2_handles';
let handles: Record<string, string> = {};
try { handles = JSON.parse(localStorage.getItem(HKEY) ?? '{}') as Record<string, string>; } catch { handles = {}; }

/** Devolve o @ a mostrar. Se outra pessoa já usa esse @, junta um código para se distinguirem. */
export function displayHandle(handle: string, pub: string): string {
  const h = handle.toLowerCase();
  if (!h) return 'jogador';
  if (!Object.hasOwn(handles, h)) {
    if (Object.keys(handles).length < 5000) {
      handles[h] = pub;
      try { localStorage.setItem(HKEY, JSON.stringify(handles)); } catch { /* sem espaço */ }
    }
    return handle;
  }
  return handles[h] === pub ? handle : `${handle}_${pub.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toLowerCase()}`;
}
