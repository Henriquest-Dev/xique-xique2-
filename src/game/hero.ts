// =============================================================================
// Capitão Thumb — o herói da música, do canal 2Thumbs (outro perfil do dono do jogo).
// Palco com dois polegares gigantes, fato de herói e o efeito "Poder da Música".
// Tudo procedural: sem ficheiros externos nem luzes extra (só materiais emissivos).
// =============================================================================
import * as THREE from 'three';
import { createTextSprite } from './labels';
import { THUMBS_URL } from '../config';
import type { Actor } from './actors';

export const HERO_NAME = 'Capitão Thumb';
export const HERO_CHANNEL = '2Thumbs';
export const HERO_CHANNEL_URL = THUMBS_URL;
export const HERO_MODEL = 'mini/male-a';
/** Centro do palco; o público fica do lado +z. */
export const HERO_STAGE = { x: 34, z: 42 };
export const HERO_SPOT = { x: HERO_STAGE.x, z: HERO_STAGE.z + 5.2 };
export const HERO_REACH = 7;
export const POWER_SECONDS = 17;
export const POWER_COOLDOWN = 45;
export const POWER_RADIUS = 38;
export const POWER_SPEED = 1.4;

const PURPLE = '#7c3aed', GOLD = '#fbbf24', PINK = '#ec4899', CYAN = '#22d3ee', DARK = '#1e1b4b';
const solid = (color: string) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.75 });
const glow = (color: string, k = 0.9) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: k });

function add(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  parent.add(m);
  return m;
}

/** Mão fechada com o polegar para cima. `side` espelha a mão. */
function thumb(side: 1 | -1): THREE.Group {
  const g = new THREE.Group();
  const skin = solid(GOLD), cuff = solid(PURPLE);
  add(g, new THREE.BoxGeometry(1.7, 0.7, 1.5), cuff, 0, 0.35, 0);
  add(g, new THREE.BoxGeometry(1.5, 1.7, 1.3), skin, 0, 1.55, 0);
  for (let i = 0; i < 4; i++) add(g, new THREE.BoxGeometry(0.5, 0.36, 1.34), skin, side * 0.78, 0.92 + i * 0.41, 0);
  const t = add(g, new THREE.CapsuleGeometry(0.36, 1.1, 4, 8), skin, -side * 0.35, 3, 0);
  t.rotation.z = side * 0.14;
  return g;
}

function signTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 1024, 0);
  bg.addColorStop(0, '#4c1d95'); bg.addColorStop(0.5, '#be185d'); bg.addColorStop(1, '#4c1d95');
  g.fillStyle = bg; g.fillRect(0, 0, 1024, 256);
  g.strokeStyle = GOLD; g.lineWidth = 14; g.strokeRect(12, 12, 1000, 232);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 150px "Plus Jakarta Sans", system-ui, sans-serif';
  g.fillStyle = '#1e1b4b'; g.fillText('2THUMBS', 518, 122);
  g.fillStyle = '#ffffff'; g.fillText('2THUMBS', 512, 114);
  g.font = '800 38px "Plus Jakarta Sans", system-ui, sans-serif';
  g.fillStyle = '#fde68a'; g.fillText('O PODER DA MÚSICA', 512, 212);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface HeroStage {
  group: THREE.Group;
  colliders: { minX: number; maxX: number; minZ: number; maxZ: number; tag: 'static' }[];
  /** `party` 0..1: intensidade do Poder da Música */
  update: (t: number, party: number) => void;
}

export function buildHeroStage(groundY: number): HeroStage {
  const { x, z } = HERO_STAGE;
  const g = new THREE.Group();
  g.name = 'palco_2thumbs';
  g.position.set(x, groundY, z);
  // estrado e degrau de luz
  add(g, new THREE.BoxGeometry(14, 0.9, 6), solid(DARK), 0, 0.45, -0.4);
  add(g, new THREE.BoxGeometry(14.1, 0.18, 0.12), glow(PINK), 0, 0.72, 2.62, false);
  // pórtico com o nome do canal
  for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.5, 7.4, 0.5), solid('#475569'), s * 6.4, 3.7, -2.8);
  const face = add(g, new THREE.PlaneGeometry(12.2, 3.05), new THREE.MeshBasicMaterial({ map: signTexture() }), 0, 6.3, -2.5, false);
  add(g, new THREE.BoxGeometry(12.6, 3.4, 0.3), solid(DARK), 0, 6.3, -2.7);
  const back = face.clone();
  back.rotation.y = Math.PI; back.position.z = -2.9;
  g.add(back);
  // os dois polegares
  for (const s of [-1, 1] as const) { const th = thumb(s); th.position.set(s * 4.4, 0.9, -0.6); g.add(th); }
  // colunas de som
  const cones: THREE.Mesh[] = [];
  const coneMat = solid('#94a3b8');
  for (const s of [-1, 1]) {
    add(g, new THREE.BoxGeometry(1.6, 3.2, 1.4), solid('#0f172a'), s * 8, 1.6, 0.6);
    for (const [y, r] of [[1, 0.55], [2.35, 0.38]]) {
      const c = add(g, new THREE.CylinderGeometry(r, r * 0.6, 0.16, 14), coneMat, s * 8, y, 1.34, false);
      c.rotation.x = Math.PI / 2;
      cones.push(c);
    }
  }
  // equalizador ao fundo
  const bars: THREE.Mesh[] = [];
  const cols = [glow(CYAN), glow(PINK), glow(GOLD)];
  for (let i = 0; i < 9; i++) {
    const geo = new THREE.BoxGeometry(0.42, 1, 0.2);
    geo.translate(0, 0.5, 0);
    bars.push(add(g, geo, cols[i % 3], -2.4 + i * 0.6, 0.9, -2.2, false));
  }
  const W = 9, col = (minX: number, maxX: number, minZ: number, maxZ: number) => ({ minX: x + minX, maxX: x + maxX, minZ: z + minZ, maxZ: z + maxZ, tag: 'static' as const });
  return {
    group: g,
    colliders: [col(-W, W, -3.4, 2.6)],
    update(t, party) {
      const beat = Math.abs(Math.sin(t * 5.86)); // 112 BPM
      bars.forEach((b, i) => { b.scale.y = 0.35 + (0.35 + party * 1.9) * Math.abs(Math.sin(t * (2 + party * 4) + i * 0.9)); });
      cones.forEach((c) => c.scale.setScalar(1 + party * beat * 0.16));
    },
  };
}

/** Veste o modelo base: máscara, auscultadores, capa e emblema. As peças seguem os ossos. */
export function dressHero(actor: Actor): void {
  const root = actor.group;
  root.updateMatrixWorld(true);
  const find = (re: RegExp) => { let hit: THREE.Object3D | null = null; actor.body.traverse((o) => { if (!hit && re.test(o.name)) hit = o; }); return hit as THREE.Object3D | null; };
  const headMesh = find(/^head-mesh/) ?? find(/^head/), torso = find(/^torso/);
  const head = find(/^head$/) ?? headMesh;
  if (!head || !headMesh || !torso) return;
  const hb = new THREE.Box3().setFromObject(headMesh), hs = hb.getSize(new THREE.Vector3()), hc = hb.getCenter(new THREE.Vector3());
  const on = (bone: THREE.Object3D, m: THREE.Object3D) => { root.add(m); m.updateMatrixWorld(true); bone.attach(m); };
  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m; };
  // máscara
  on(head, mk(new THREE.BoxGeometry(hs.x * 0.86, hs.y * 0.2, hs.z * 0.1), solid(PURPLE), hc.x, hb.min.y + hs.y * 0.42, hb.max.z));
  for (const s of [-1, 1]) on(head, mk(new THREE.BoxGeometry(hs.x * 0.17, hs.y * 0.1, hs.z * 0.04), glow('#ffffff', 0.5), hc.x + s * hs.x * 0.2, hb.min.y + hs.y * 0.42, hb.max.z + hs.z * 0.06));
  // auscultadores
  const band = mk(new THREE.TorusGeometry(hs.x * 0.56, hs.x * 0.05, 6, 18, Math.PI), solid(GOLD), hc.x, hc.y, hc.z);
  on(head, band);
  for (const s of [-1, 1]) {
    const cup = mk(new THREE.CylinderGeometry(hs.y * 0.2, hs.y * 0.2, hs.x * 0.14, 14), glow(PINK, 0.45), hc.x + s * hs.x * 0.56, hc.y - hs.y * 0.04, hc.z);
    cup.rotation.z = Math.PI / 2;
    on(head, cup);
  }
  // capa
  const neck = hb.min.y;
  const capeGeo = new THREE.BoxGeometry(hs.x * 0.92, neck * 0.92, 0.03);
  const p = capeGeo.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) { p.setX(i, p.getX(i) * 1.35); p.setZ(i, p.getZ(i) - neck * 0.32); }
  capeGeo.computeVertexNormals();
  on(torso, mk(capeGeo, solid(PINK), hc.x, neck * 0.55, hc.z - hs.z * 0.32));
  // emblema (disco dourado no peito)
  const badge = mk(new THREE.CylinderGeometry(hs.x * 0.17, hs.x * 0.17, 0.05, 18), glow(GOLD, 0.4), hc.x, neck * 0.74, hc.z + hs.z * 0.36);
  badge.rotation.x = Math.PI / 2;
  on(torso, badge);
}

export function heroLabel(height: number): THREE.Sprite {
  const s = createTextSprite(`${HERO_NAME} · ${HERO_CHANNEL}`, { scale: 0.011, fontSize: 44, background: 'rgba(91,33,182,0.95)', accent: GOLD });
  s.position.y = height + 0.75;
  s.userData.isLabel = true;
  return s;
}

/** Ondas e notas musicais do Poder da Música. */
export class MusicFx {
  readonly group = new THREE.Group();
  private rings: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>[] = [];
  private notes: THREE.Sprite[] = [];
  constructor() {
    this.group.name = 'poder_da_musica';
    this.group.visible = false;
    [PINK, CYAN, GOLD].forEach((c) => {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 56), new THREE.MeshBasicMaterial({ color: c, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.25;
      this.rings.push(m);
      this.group.add(m);
    });
    const mats = [PINK, CYAN, GOLD].map((c) => new THREE.SpriteMaterial({ map: noteTexture(c), transparent: true, depthWrite: false }));
    for (let i = 0; i < 18; i++) { const s = new THREE.Sprite(mats[i % 3]); this.notes.push(s); this.group.add(s); }
  }
  update(t: number, on: boolean) {
    this.group.visible = on;
    if (!on) return;
    this.rings.forEach((r, i) => {
      const k = (t * 0.55 + i / 3) % 1;
      r.scale.setScalar(1 + k * (POWER_RADIUS - 1));
      r.material.opacity = (1 - k) * 0.85;
    });
    this.notes.forEach((n, i) => {
      const k = (t * 0.28 + i / this.notes.length) % 1, a = i * 2.4 + t * 0.5, r = 1.5 + k * 9;
      n.position.set(Math.cos(a) * r, 1 + k * 6 + Math.sin(t * 3 + i) * 0.3, Math.sin(a) * r);
      n.scale.setScalar(Math.sin(k * Math.PI) * 1.3 + 0.01);
    });
  }
}
function noteTexture(color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = color; g.strokeStyle = '#ffffff'; g.lineWidth = 7; g.lineJoin = 'round';
  const path = new Path2D();
  path.ellipse(34, 98, 19, 14, -0.35, 0, Math.PI * 2);
  path.closePath();
  path.ellipse(88, 86, 19, 14, -0.35, 0, Math.PI * 2);
  path.closePath();
  path.addPath(new Path2D('M42 96 V28 L106 14 V84 H96 V38 L52 48 V96 Z'));
  g.stroke(path); g.fill(path);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
