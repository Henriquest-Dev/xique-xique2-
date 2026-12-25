// =============================================================================
// Livro das casas partilhado. Cada dono assina as suas casas; todos os jogadores
// guardam uma cópia e passam-na a quem chega, mesmo com o dono offline.
// Ninguém consegue mudar nem apagar a casa de outra pessoa sem a chave dela.
// =============================================================================
import { FURNITURE_CATALOG } from '../game/constants';
import { gameState } from '../services/gameState';
import type { HouseStyle, LotData, PlacedFurniture } from '../types/game';
import { displayHandle, myIdentity, pubOf, signText, verifyText } from './identity';
import { clean, color, multiplayer } from './multiplayer';

export interface HouseRecord {
  k: string; x: number; z: number; p: number;
  w: string; r: string; s: string; a: string; i: [string, number, number, number][];
  /** amigos que podem entrar */
  c: string[];
  h: string; n: string; pub: string;
  /** versão (hora da última alteração) */
  v: number;
  /** 1 = vendida/libertada */
  d: 0 | 1;
  sig: string;
}
const KEY = 'xx2_city_v1';
const MAX_RECORDS = 1500, MAX_PER_OWNER = 12, MAX_ITEMS = 60;
const STYLES = ['colonial', 'moderna', 'sobrado', 'terrea'];
const FURN = new Set(FURNITURE_CATALOG.map((f) => f.id as string));
export const lotKey = (x: number, z: number) => `${Math.round(x)}_${Math.round(z)}`;
const payload = (r: Omit<HouseRecord, 'sig'>) => 'xx2-casa|' + JSON.stringify([r.k, r.x, r.z, r.p, r.w, r.r, r.s, r.a, r.i, r.c, r.h, r.n, r.pub, r.v, r.d]);

/** Formato e limites; devolve null se algo estiver fora do sítio. */
export function parseRecord(raw: unknown, now = Date.now()): HouseRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as HouseRecord;
  const okNum = (v: unknown, lo: number, hi: number) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
  if (!okNum(m.x, -3000, 3000) || !okNum(m.z, -3000, 3000) || !okNum(m.p, 0, 1e6) || !okNum(m.v, 1.7e12, now + 60_000)) return null;
  if (m.k !== lotKey(m.x, m.z) || (m.d !== 0 && m.d !== 1) || !STYLES.includes(m.s) || !['public', 'friends', 'private'].includes(m.a)) return null;
  if (color(m.w, '') !== m.w || color(m.r, '') !== m.r || clean(m.h, 30) !== m.h || clean(m.n, 24) !== m.n || typeof m.pub !== 'string' || typeof m.sig !== 'string') return null;
  if (!Array.isArray(m.i) || m.i.length > MAX_ITEMS || !m.i.every((f) => Array.isArray(f) && f.length === 4 && FURN.has(f[0]) && okNum(f[1], -30, 30) && okNum(f[2], -30, 30) && [0, 90, 180, 270].includes(f[3]))) return null;
  if (!Array.isArray(m.c) || m.c.length > 3 || !m.c.every((q) => clean(q, 30) === q)) return null;
  const { k, x, z, p, w, r, s, a, i, c, h, n, pub, v, d, sig } = m;
  return { k, x, z, p, w, r, s, a, i, c, h, n, pub, v, d, sig };
}

/** Regra de posse: o mesmo dono atualiza; outro dono só entra se a casa estiver livre. */
export function accepts(cur: HouseRecord | undefined, next: HouseRecord): boolean {
  if (!cur) return true;
  if (cur.pub === next.pub) return next.v > cur.v;
  return cur.d === 1 && next.d === 0 && next.v > cur.v;
}

let book = new Map<string, HouseRecord>();
let mePub = '';
let buildable: (x: number, z: number) => boolean = () => true;
let started = false;

function load() {
  try { book = new Map((JSON.parse(localStorage.getItem(KEY) ?? '[]') as HouseRecord[]).map((r) => [r.k, r])); } catch { book = new Map(); }
}
let saveTimer = 0;
function save() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify([...book.values()])); } catch { /* sem espaço */ } }, 800);
}

function toLot(r: HouseRecord): Partial<LotData> {
  return {
    ownerId: `net:${r.pub.slice(0, 16)}`, ownerName: r.n || r.h, ownerHandle: displayHandle(r.h, r.pub), hasHouse: true,
    wallColor: r.w, roofColor: r.r, houseStyle: r.s as HouseStyle, visitorAccess: r.a as LotData['visitorAccess'], coResidents: r.c,
    interiorItems: r.i.map(([itemId, x, z, rotation], n) => ({ id: `net_${n}`, itemId, x, z, rotation }) as PlacedFurniture),
  };
}

function place(r: HouseRecord): boolean {
  if (r.d === 1) { gameState.removeRemoteLot(r.x, r.z); return true; }
  return gameState.applyRemoteLot(r.x, r.z, r.p, toLot(r), buildable);
}

async function receive(raw: unknown[]) {
  let changed = false;
  for (const it of raw) {
    const r = parseRecord(it);
    if (!r || r.pub === mePub || !accepts(book.get(r.k), r)) continue;
    if (!book.has(r.k) && (book.size >= MAX_RECORDS || [...book.values()].filter((q) => q.pub === r.pub && !q.d).length >= MAX_PER_OWNER)) continue;
    const { sig, ...body } = r;
    if (!(await verifyText(r.pub, payload(body), sig)) || !accepts(book.get(r.k), r)) continue;
    if (!place(r)) continue;                       // sítio impossível ou já ocupado aqui
    book.set(r.k, r);
    changed = true;
  }
  if (changed) { save(); gameState.lotsChanged(); }
}

// ---- as minhas casas ---------------------------------------------------------------
let publishing = false, again = false;
async function publishMine() {
  if (publishing) { again = true; return; }
  publishing = true;
  try {
    const st = gameState.getState(), out: HouseRecord[] = [], mine = new Set<string>();
    const put = async (b: Omit<HouseRecord, 'sig' | 'v' | 'pub'>) => {
      const cur = book.get(b.k);
      if (cur && cur.pub !== mePub && !cur.d) return;  // outro jogador registou primeiro
      if (cur && cur.pub === mePub) { const { sig: _s, v: _v, pub: _p, ...old } = cur; if (JSON.stringify(old) === JSON.stringify(b)) return; }
      const body = { ...b, pub: mePub, v: Math.max(Date.now(), (cur?.v ?? 0) + 1) };
      const rec = { ...body, sig: await signText(payload(body)) };
      book.set(b.k, rec); out.push(rec);
    };
    for (const l of st.lots) {
      if (l.ownerId !== 'player' || !l.hasHouse) continue;
      const k = lotKey(l.x, l.z);
      mine.add(k);
      await put({
        k, x: l.x, z: l.z, p: l.price, w: color(l.wallColor), r: color(l.roofColor, '#884433'), s: STYLES.includes(l.houseStyle) ? l.houseStyle : 'colonial', a: l.visitorAccess,
        i: l.interiorItems.filter((f) => FURN.has(f.itemId)).slice(0, MAX_ITEMS).map((f) => [f.itemId, f.x, f.z, f.rotation]),
        c: l.coResidents.map((q) => clean(q, 30)).slice(0, 3), h: clean(st.playerHandle, 30), n: clean(st.playerName, 24), d: 0,
      });
    }
    for (const r of [...book.values()]) if (r.pub === mePub && !r.d && !mine.has(r.k)) { const { sig: _s, v: _v, pub: _p, ...old } = r; await put({ ...old, i: [], d: 1 }); }
    if (out.length) { save(); for (let i = 0; i < out.length; i += 20) multiplayer.broadcastLots(out.slice(i, i + 20)); }
  } finally {
    publishing = false;
    if (again) { again = false; void publishMine(); }
  }
}

/** Liga o livro das casas ao jogo. Chamar quando o mundo 3D estiver pronto. */
export async function startCity(canBuild: (x: number, z: number) => boolean) {
  buildable = canBuild;
  if (started) return;
  started = true;
  mePub = pubOf(await myIdentity());
  load();
  for (const r of book.values()) if (r.pub !== mePub) place(r);
  gameState.lotsChanged();
  multiplayer.bindCity({
    digest: () => Object.fromEntries([...book.values()].map((r) => [r.k, r.v])),
    missing: (d) => [...book.values()].filter((r) => !(Object.hasOwn(d, r.k) && d[r.k] >= r.v)),
    receive: (r) => { void receive(r); },
  });
  await publishMine();
  let t = 0;
  // o estado do jogo muda a toda a hora: publica no máximo de 1,5 em 1,5 s, sem reiniciar a contagem
  gameState.subscribe(() => { if (!t) t = window.setTimeout(() => { t = 0; void publishMine(); }, 1500); });
}
if (import.meta.env.DEV) (window as unknown as { __city?: unknown }).__city = { all: () => [...book.values()], receive };
