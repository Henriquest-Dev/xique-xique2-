// Liga o motor financeiro ao jogo (carteira, lotes, licenças, mundo 3D).
import { ledger, PLAYER_ACCOUNT, cityAccountId, getLedgerCity } from '../data';
import { gameState } from '../services/gameState';
import { economy, type LicenseId } from '../services/economy';
import { Finance, freshFin, type FinState } from './engine';
import { LAND, PLATFORM } from './catalog';
import { multiplayer } from '../net/multiplayer';
import { OWNER_CODE } from '../config';

const KEY = 'xx2_fin_v1';
function load(): FinState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as FinState;
      if (s?.v === 1) return { ...freshFin(), ...s };
    }
  } catch { /* save corrompido: recomeça */ }
  return freshFin();
}

/** O mundo 3D regista aqui a verificação "dá para construir?" (o motor não conhece o Three.js). */
let buildableFn: (x: number, z: number) => { ok: boolean; reason?: string } = () => ({ ok: true });
export const setBuildable = (fn: typeof buildableFn) => { buildableFn = fn; };

const isDev = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);

export const finance = new Finance(
  {
    now: () => Date.now(),
    ledger,
    player: PLAYER_ACCOUNT,
    cityAccount: () => cityAccountId(getLedgerCity()),
    lots: () => gameState.getState().lots.map((l) => ({ id: l.id, x: l.x, z: l.z, ownerId: l.ownerId, price: l.price, hasHouse: l.hasHouse })),
    lotValue: (id) => {
      const l = gameState.getLot(id);
      return l ? Math.round(l.price * 0.6 + l.interiorItems.length * 25) : 0;
    },
    hasLicense: (id) => economy.hasLicense(id as LicenseId),
    isOwner: () => isDev || (!!OWNER_CODE && multiplayer.selfId === OWNER_CODE),
    buildable: (x, z) => buildableFn(x, z),
    resolve: (h) => {
      if (!/^[a-z0-9_.]{2,30}$/.test(h)) return null;
      if (h === 'seu_tiago') return null; // o agiota não recebe transferências
      const peer = multiplayer.findByHandle(h);
      if (peer) return ledger.ensure(`player:net:${peer}`, 'player', `@${h}`).id;
      for (const id of [`player:${h}`, `npc:${h}`]) if (ledger.account(id)) return id;
      return null;
    },
    addLot: (a) => gameState.addBuiltLot(a),
    freeLot: (id) => gameState.releaseLot(id),
    syncWallet: (b) => gameState.setWalletFromLedger(b),
    persist: (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* sem espaço */ } },
    event: (t) => gameState.recordCityEvent('registo', t),
  },
  load(),
);

/** Posição atual do jogador (atualizada pelo App) para marcar terrenos. */
export const playerPos = { x: 0, z: 0 };

export { LAND };

/**
 * Envia dinheiro a um cidadão. Se for um jogador online, só fica pago quando o
 * aparelho dele confirma; senão o valor e a comissão voltam para a carteira.
 */
export async function sendMoney(handle: string, amount: number): Promise<{ ok: boolean; message: string }> {
  const h = handle.replace(/^@/, '').trim().toLowerCase();
  const peer = multiplayer.findByHandle(h);
  const r = finance.transfer(h, amount);
  if (!r.ok || !peer) return r;
  if (await multiplayer.pay(peer, Math.floor(amount))) return r;
  ledger.transfer({ from: `player:net:${peer}`, to: PLAYER_ACCOUNT, amount: Math.floor(amount), category: 'refund', reason: `Devolução: @${h} não recebeu` });
  ledger.transfer({ from: PLATFORM.revenue, to: PLAYER_ACCOUNT, amount: r.fee, category: 'refund', reason: 'Devolução da comissão' });
  gameState.setWalletFromLedger(ledger.balance(PLAYER_ACCOUNT));
  return { ok: false, message: `@${h} não confirmou a receção. O dinheiro voltou para ti.` };
}
/** Limite do que se aceita de outros jogadores por dia: um aparelho adulterado não inunda a cidade. */
const RECEIVE_PER_DAY = 5000;
multiplayer.onPay(({ from, amount }) => {
  const day = Math.floor(Date.now() / 86_400_000);
  let got = { day, total: 0 };
  try { const s = JSON.parse(localStorage.getItem('xx2_recebido') ?? 'null') as typeof got | null; if (s?.day === day) got = s; } catch { /* começa do zero */ }
  if (got.total + amount > RECEIVE_PER_DAY) return false;
  const r = ledger.transfer({ from: 'world:mint', to: PLAYER_ACCOUNT, amount, category: 'transfer', reason: `Recebido de @${from}` });
  if (!r.ok) return false;
  try { localStorage.setItem('xx2_recebido', JSON.stringify({ day, total: got.total + amount })); } catch { /* sem espaço */ }
  gameState.setWalletFromLedger(ledger.balance(PLAYER_ACCOUNT));
  gameState.toast(`@${from} enviou-te X$ ${amount}.`, 'reward');
  return true;
});

gameState.mintGuard = (n) => finance.capMint(n);
if (isDev) { (window as unknown as Record<string, unknown>).__fin = finance; (window as unknown as Record<string, unknown>).__econ = economy; }

if (typeof window !== 'undefined') {
  window.setInterval(() => {
    for (const msg of finance.tick()) gameState.toast(msg, 'warning');
  }, 30_000);
}
