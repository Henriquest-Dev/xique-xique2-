// =============================================================================
// Multiplayer sem servidor: os navegadores ligam-se diretamente uns aos outros
// (WebRTC). Relays públicos só servem para se encontrarem; posições, chat e casas
// passam de jogador para jogador. Uma única cidade para todos.
// =============================================================================
import { getRelaySockets, joinRoom, scale } from 'trystero';
import { displayHandle, myIdentity, pubOf, signText, verifyText } from './identity';

const APP_ID = 'henriquest-dev.github.io/xique-xique2-';
const ROOM = 'cidade-1';
/** ligações diretas por aparelho; acima disto as mensagens saltam de vizinho em vizinho */
const MAX_DIRECT = 10;

export interface NetAvatar { a: string; st?: string; sk: string; sh: string; pa: string; ha: string; hat: string; fam: string; comp: string; rep: string; rig: string }
export interface RemoteState { id: string; h: string; n: string; av: NetAvatar; x: number; z: number; r: number; s: number; v: string | null; t: number }
export interface SelfInfo { h: string; n: string; av: NetAvatar; x: number; z: number; r: number; s: number; v: string | null }
export interface NetChat { id: string; h: string; n: string; text: string }
export interface NetPay { from: string; amount: number }
/** Livro das casas (cityLots.ts): o que tenho, o que falta ao outro, e receber. */
export interface CityBook { digest: () => Record<string, number>; missing: (d: Record<string, number>) => unknown[]; receive: (r: unknown[]) => void }

const num = (v: unknown, lo: number, hi: number, d = 0) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
export const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N}_.\- ]/gu, '').slice(0, max) : '');
/** Caminho de modelo/sprite (ex.: mini/female-a): mantém a barra, mas nunca sai da pasta de recursos. */
const assetPath = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max && /^[\w-]+(\/[\w-]+)*(\.png)?$/.test(v) ? v : '');
export const color = (v: unknown, d = '#888888') => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);

/** Valida SEMPRE o que vem da rede: nunca confiar em dados de outros jogadores. */
export function cleanAvatar(raw: unknown): NetAvatar {
  const av = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    a: assetPath(av.a, 64) || 'mini/female-a', st: assetPath(av.st, 64) || undefined, sk: color(av.sk), sh: color(av.sh), pa: color(av.pa), ha: color(av.ha),
    hat: clean(av.hat, 16) || 'none', fam: clean(av.fam, 12) || 'mini', comp: clean(av.comp, 16) || 'none', rep: clean(av.rep, 12) || '3d', rig: clean(av.rig, 16) || 'humanoid',
  };
}
export function cleanPos(raw: unknown): { x: number; z: number; r: number; s: number; v: string | null } | null {
  if (!Array.isArray(raw) || typeof raw[0] !== 'number' || typeof raw[1] !== 'number') return null;
  return { x: num(raw[0], -3000, 3000), z: num(raw[1], -3000, 3000), r: num(raw[2], -10, 10), s: num(raw[3], 0, 40), v: raw[4] ? clean(raw[4], 24) : null };
}
const profileText = (userId: string, h: string, n: string) => `xx2-perfil|${userId}|${h}|${n}`;

type Room = ReturnType<typeof joinRoom>;
type Listener = () => void;
interface Profile { h: string; n: string; av: NetAvatar }

class Multiplayer {
  status: 'off' | 'connecting' | 'online' | 'error' = 'off';
  error = '';
  online = 0;
  /** ligações que a rede do jogador (ou do outro) não deixou fazer */
  blocked = 0;
  selfId = '';
  private room: Room | null = null;
  private starting: Promise<void> | null = null;
  private listeners = new Set<Listener>();
  private chatFns = new Set<(c: NetChat) => void>();
  private payFn: ((p: NetPay) => boolean) | null = null;
  private book: CityBook | null = null;
  private people = new Map<string, Profile>();
  private remotes = new Map<string, RemoteState>();
  private last = new Map<string, number>();
  private rate = new Map<string, { n: number; t: number }>();
  private lastSend = 0;
  private lastSig = '';
  private myProfile = '';
  private syncs = 0;
  private send: {
    pos: (d: number[] | (number | string)[], target?: string[]) => void;
    chat: (d: string) => void;
    profile: (p: Record<string, unknown>) => void;
    lots: (d: unknown[], target?: string) => void;
    want: (d: Record<string, number>, target: string) => void;
    pay: (amount: number, target: string) => Promise<unknown>;
  } | null = null;

  subscribe(fn: Listener) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  onChat(fn: (c: NetChat) => void) { this.chatFns.add(fn); return () => { this.chatFns.delete(fn); }; }
  onPay(fn: (p: NetPay) => boolean) { this.payFn = fn; }
  private emit() { this.listeners.forEach((f) => f()); }
  players(): RemoteState[] { return [...this.remotes.values()]; }
  private count() { this.online = this.room ? Object.keys(this.room.getUsers()).length + 1 : 0; this.emit(); }
  /** false se o mesmo jogador repetir antes de `ms` */
  private every(key: string, ms: number) { const now = Date.now(); if (now - (this.last.get(key) ?? 0) < ms) return false; this.last.set(key, now); return true; }

  /** Entra na rede da cidade (já no ecrã inicial, para mostrar quantos estão online). */
  start(): Promise<void> {
    return (this.starting ??= this.connect().catch((e: unknown) => {
      this.status = 'error'; this.error = e instanceof Error ? e.message : String(e); this.starting = null; this.emit();
    }));
  }

  private async connect() {
    if (typeof RTCPeerConnection === 'undefined' || !crypto.subtle) throw new Error('Este navegador não suporta ligações diretas.');
    this.status = 'connecting'; this.emit();
    const me = await myIdentity();
    this.selfId = me.userId;
    const relays = import.meta.env.DEV ? new URLSearchParams(location.search).get('relay') : null;
    const room = joinRoom({ appId: APP_ID, identity: me, use: [scale({ maxDirectPeers: MAX_DIRECT })], relayConfig: relays ? { urls: [relays] } : { warnOnRelayFailure: false } }, ROOM);
    this.room = room;
    const pos = room.makeAction<(number | string)[]>('pos');
    const chat = room.makeAction<string>('chat');
    const lots = room.makeAction<any[]>('casas'); // eslint-disable-line @typescript-eslint/no-explicit-any
    const want = room.makeAction<Record<string, number>>('faltam');
    const pay = room.makeAction<number, boolean>('pagar', { kind: 'request' });
    const profile = room.makeUserState<Record<string, unknown> | null>('perfil', null, { maxBytes: 2048 });
    const quiet = (p: Promise<unknown>) => { void p.catch(() => { /* o outro saiu a meio */ }); };
    this.send = {
      pos: (d) => quiet(Promise.resolve(pos.send(d as (number | string)[]))),
      chat: (d) => quiet(Promise.resolve(chat.send(d))),
      profile: (p) => quiet(Promise.resolve(profile.set(p as never))),
      lots: (d, target) => quiet(Promise.resolve(lots.send(d as never, target ? { target } : undefined))),
      want: (d, target) => quiet(Promise.resolve(want.send(d, { target }))),
      pay: (amount, target) => pay.request(amount, { target, timeoutMs: 8000 }),
    };

    room.onUserJoin(({ userId }) => {
      this.count();
      // quem chega pede a cidade aos primeiros vizinhos que encontrar
      if (this.syncs < 3) { this.syncs++; this.askCity(userId); }
    });
    room.onUserLeave(({ userId }) => { this.remotes.delete(userId); this.people.delete(userId); this.rate.delete(userId); this.count(); });
    room.onError((e) => { if (e.code === 'peer-connect-failed') { this.blocked++; this.emit(); } });
    profile.onChange((p, { userId, self, removed }) => { if (!self && !removed && p) void this.onProfile(userId, p); });
    pos.onMessage((d, { userId }) => this.onPos(userId, d));
    chat.onMessage((d, { userId }) => {
      const p = this.people.get(userId);
      if (!p || typeof d !== 'string' || !this.every('c' + userId, 800)) return;
      // eslint-disable-next-line no-control-regex
      const text = d.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 140);
      if (text) this.chatFns.forEach((f) => f({ id: userId, h: p.h, n: p.n, text }));
    });
    lots.onMessage((d, { userId }) => { if (Array.isArray(d) && this.every('l' + userId, 40)) this.book?.receive(d.slice(0, 40)); });
    want.onMessage((d, { userId }) => {
      if (!this.book || !d || typeof d !== 'object' || !this.every('w' + userId, 5000)) return;
      const all = this.book.missing(d);
      for (let i = 0; i < all.length; i += 20) window.setTimeout(() => this.send?.lots(all.slice(i, i + 20), userId), (i / 20) * 120);
    });
    pay.onRequest((amount, { userId }) => {
      const p = this.people.get(userId);
      if (!p || !this.payFn || !Number.isInteger(amount) || amount < 1 || !this.every('p' + userId, 2000)) return false;
      return this.payFn({ from: p.h, amount });
    });
    window.setInterval(() => this.pulse(), 2000);
    window.addEventListener('pagehide', () => { void room.leave(); });
    this.pulse();
  }

  private pulse() {
    if (!this.room) return;
    const up = Object.values(getRelaySockets()).some((s) => (s as WebSocket).readyState === 1);
    const next = up || this.online > 1 ? 'online' : 'connecting';
    if (next !== this.status) { this.status = next; }
    this.count();
    // de vez em quando compara a cidade com um vizinho ao acaso
    const users = Object.keys(this.room.getUsers());
    if (users.length && this.every('sync', 60000)) this.askCity(users[Math.floor(Math.random() * users.length)]);
  }
  private askCity(userId: string) { if (this.book) this.send?.want(this.book.digest(), userId); }
  bindCity(book: CityBook) { this.book = book; this.room && Object.keys(this.room.getUsers()).slice(0, 3).forEach((u) => this.askCity(u)); }
  broadcastLots(records: unknown[]) { if (records.length) this.send?.lots(records); }

  private async onProfile(userId: string, raw: Record<string, unknown>) {
    const h = clean(raw.h, 30), n = clean(raw.n, 24);
    if (h !== raw.h || n !== raw.n || typeof raw.pub !== 'string' || typeof raw.sig !== 'string') return;
    if (!(await verifyText(raw.pub, profileText(userId, h, n), raw.sig))) return;
    const p = { h: displayHandle(h, raw.pub), n, av: cleanAvatar(raw.av) };
    this.people.set(userId, p);
    const r = this.remotes.get(userId);
    if (r) Object.assign(r, p);
  }

  private onPos(userId: string, raw: unknown) {
    const now = Date.now();
    const q = this.rate.get(userId) ?? { n: 0, t: now };
    if (now - q.t > 1000) { q.n = 0; q.t = now; }
    this.rate.set(userId, q);
    if (++q.n > 30) return;                                  // anti-spam
    const p = this.people.get(userId), d = cleanPos(raw);
    if (!p || !d) return;
    const isNew = !this.remotes.has(userId);
    this.remotes.set(userId, { id: userId, ...p, ...d, t: now });
    if (isNew) this.emit();
  }

  /** Chamar todos os frames. Quanto mais gente, menos vezes por segundo cada um envia. */
  tick(self: SelfInfo) {
    if (!this.send) return;
    const prof = JSON.stringify([self.h, self.n, self.av]);
    if (prof !== this.myProfile) { this.myProfile = prof; void this.publishProfile(self); }
    const now = performance.now();
    const hz = this.online <= 8 ? 8 : Math.max(2, 48 / this.online);
    const sig = `${self.x.toFixed(1)}|${self.z.toFixed(1)}|${self.r.toFixed(2)}|${self.v ?? ''}`;
    if (this.online > 1 && now - this.lastSend >= 1000 / hz && (sig !== this.lastSig || now - this.lastSend > 1500)) {
      this.lastSend = now; this.lastSig = sig;
      const f = (v: number) => Math.round(v * 100) / 100;
      this.send.pos([f(self.x), f(self.z), f(self.r), f(self.s), self.v ?? '']);
    }
    const wall = Date.now(); let changed = false;
    for (const [id, s] of this.remotes) if (wall - s.t > 8000) { this.remotes.delete(id); changed = true; }
    if (changed) this.emit();
  }
  private async publishProfile(self: SelfInfo) {
    const me = await myIdentity();
    const h = clean(self.h, 30), n = clean(self.n, 24);
    this.send?.profile({ h, n, av: { ...self.av, st: self.av.st ?? '' }, pub: pubOf(me), sig: await signText(profileText(me.userId, h, n)) });
  }
  /** O jogador saiu do mundo 3D, mas continua ligado à cidade. */
  leaveWorld() { this.remotes.clear(); this.emit(); }

  sendChat(text: string): boolean {
    const t = text.trim().slice(0, 140);
    if (!this.send || !t || !this.every('eu', 1200)) return false;
    this.send.chat(t);
    return true;
  }

  /** Jogador online com este @ (para transferências). */
  findByHandle(h: string): string | null {
    for (const [id, p] of this.people) if (p.h.toLowerCase() === h) return id;
    return null;
  }
  /** Entrega dinheiro a um jogador online; true só se o outro confirmou. */
  async pay(userId: string, amount: number): Promise<boolean> {
    try { return (await this.send?.pay(amount, userId)) === true; } catch { return false; }
  }
}

export const multiplayer = new Multiplayer();
if (import.meta.env.DEV) (window as unknown as { __mp?: Multiplayer }).__mp = multiplayer;
