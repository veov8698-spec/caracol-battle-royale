import * as THREE from "three";
import * as CANNON from "cannon-es";
import { MODELS, ModelData } from "./models";
import { makeUniforms, skinMaterial, retractedFootMaterial, shellMaterial, gearMaterial, WetUniforms, weaponMats } from "./materials";
import { buildMount, buildWeapon, Mount, SPECS, WEAPON_TYPES, WeaponModel, WeaponType } from "./weapons";
import { FX } from "./fx";
import { Env, CLIMB_LIMIT_R, SUN_DIR } from "./env";
import { hud, settings } from "./store";
import { sfx } from "./audio";

export const S = 0.18; // caracóis pequenos (~18 cm): mapa gigante e alta nitidez sem ruído!
const sm = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const angDiff = (a: number, b: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export type Hit = {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  dist: number;
  kind: "ground" | "rock" | "wood" | "snail" | "frog" | "other";
  snail?: Snail;
  zone?: string;
  object: THREE.Object3D;
};

export type KillInfo = {
  victim: Snail;
  killer?: Snail;
  zone: "body" | "head" | "shell";
  dist: number;
  weapon: WeaponType;
  oneShot: boolean;
  cleanShot: boolean;
  aiming: boolean;
  ram?: boolean;
};

export type ProjectileSpawn = {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  drag: number;
  maxLife: number;
  width: number;
  headLen: number;
  tailLife: number;
  color: number;
  owner: Snail;
  wtype: WeaponType;
  spec: { dmg: number; impulse: number };
  isAiming: boolean;
};

export interface Ctx {
  fx: FX;
  env: Env;
  world: CANNON.World;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  snails: Snail[];
  player: Snail | null;
  mSnail: CANNON.Material;
  mWalk: CANNON.Material;
  time: number;
  raycast(o: THREE.Vector3, d: THREE.Vector3, exclude?: Snail, max?: number): Hit | null;
  raycastEnv(o: THREE.Vector3, d: THREE.Vector3, max?: number): Hit | null;
  spawnProjectile(p: ProjectileSpawn): void;
  shake(a: number): void;
  onKill(info: KillInfo): void;
  hitMarker(kill: boolean, zone: "body" | "head" | "shell", point: THREE.Vector3, dmg: number, victim: Snail): void;
  hurtFlash(a: number): void;
  hitFrog?: (f: any, p: THREE.Vector3, dir: THREE.Vector3, by: Snail) => void;
}

export type Input = {
  mx: number;
  mz: number;
  camYaw: number;
  jump: boolean;
  boost: boolean;
  fire: boolean;
  aim: boolean;
};

// ---------- pesos / fragmentos por modelo (calculados uma vez) ----------
type SkinW = {
  base: Float32Array;
  u: Float32Array;
  wHead: Float32Array;
  wAnt: Float32Array;
  wLow: Float32Array;
  wFoot: Float32Array;
  side: Float32Array;
  zN: number;
  zMin: number;
  zMax: number;
};
const skinCache = new Map<string, SkinW>();
function skinWeights(m: ModelData): SkinW {
  let c = skinCache.get(m.id);
  if (c) return c;
  const n = m.skin.n;
  const p = m.skin.pos;
  let zmin = 1e9,
    zmax = -1e9;
  for (let i = 0; i < n; i++) {
    zmin = Math.min(zmin, p[i * 3 + 2]);
    zmax = Math.max(zmax, p[i * 3 + 2]);
  }
  const u = new Float32Array(n),
    wHead = new Float32Array(n),
    wAnt = new Float32Array(n),
    wLow = new Float32Array(n),
    wFoot = new Float32Array(n),
    side = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = p[i * 3],
      y = p[i * 3 + 1];
    const uu = (p[i * 3 + 2] - zmin) / (zmax - zmin);
    u[i] = uu;
    wHead[i] = sm(0.76, 0.9, uu);
    wAnt[i] = sm(0.27, 0.4, y) * sm(0.8, 0.9, uu);
    wLow[i] = sm(0.94, 0.985, uu) * (1 - sm(0.25, 0.31, y)) * sm(0.02, 0.05, Math.abs(x));
    wFoot[i] = 1 - sm(0.08, 0.22, y);
    side[i] = x < 0 ? -1 : 1;
  }
  c = { base: p.slice(), u, wHead, wAnt, wLow, wFoot, side, zN: zmin + (zmax - zmin) * 0.74, zMin: zmin, zMax: zmax };
  skinCache.set(m.id, c);
  return c;
}

type Frag = { geo: THREE.BufferGeometry; centroid: THREE.Vector3; radius: number; kind: "shell" | "gear" };
const fragCache = new Map<string, Frag[]>();
function fragments(m: ModelData): Frag[] {
  let c = fragCache.get(m.id);
  if (c) return c;
  c = [];
  const cen = new THREE.Vector3(...m.shellCenter);
  const build = (g: ModelData["shell"], kind: "shell" | "gear", sectors: number) => {
    const buckets = new Map<number, number[]>();
    for (let t = 0; t < g.idx.length; t += 3) {
      let cx = 0,
        cy = 0,
        cz = 0;
      for (let k = 0; k < 3; k++) {
        cx += g.pos[g.idx[t + k] * 3] / 3;
        cy += g.pos[g.idx[t + k] * 3 + 1] / 3;
        cz += g.pos[g.idx[t + k] * 3 + 2] / 3;
      }
      const qy = cy - cen.y,
        qz = cz - cen.z;
      const ang = Math.atan2(qy, qz);
      const sec = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * sectors) % sectors;
      const key = sec * 2 + (Math.abs(cx) > 0.1 ? 1 : 0);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(t);
    }
    for (const [, tris] of buckets) {
      if (tris.length < 8) continue;
      const pos: number[] = [],
        col: number[] = [];
      const ce = new THREE.Vector3();
      for (const t of tris)
        for (let k = 0; k < 3; k++) {
          const vi = g.idx[t + k];
          pos.push(g.pos[vi * 3], g.pos[vi * 3 + 1], g.pos[vi * 3 + 2]);
          col.push(g.col[vi * 3], g.col[vi * 3 + 1], g.col[vi * 3 + 2]);
          ce.x += g.pos[vi * 3];
          ce.y += g.pos[vi * 3 + 1];
          ce.z += g.pos[vi * 3 + 2];
        }
      ce.multiplyScalar(1 / (pos.length / 3));
      let rad = 0;
      for (let i = 0; i < pos.length; i += 3) {
        pos[i] -= ce.x;
        pos[i + 1] -= ce.y;
        pos[i + 2] -= ce.z;
        rad = Math.max(rad, Math.hypot(pos[i], pos[i + 1], pos[i + 2]));
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      geo.computeVertexNormals();
      c!.push({ geo, centroid: ce, radius: rad, kind });
    }
  };
  build(m.shell, "shell", 8);
  build(m.gear, "gear", 4);
  fragCache.set(m.id, c);
  return c;
}

// Continuação sólida e orgânica do corpo do caracol para DENTRO do casco (mesma textura/shader de pele!)
// Evita 100% qualquer área invisível dentro do casco ou embaixo do caracol ao pular/inclinar!
function buildInnerBodyCore(m: ModelData): { shellCore: THREE.Mesh; torsoBridge: THREE.Mesh } {
  // Calcula a cor exata da pele deste modelo na borda do casco para emendar sem costura
  const n = m.skin.n;
  const p = m.skin.pos;
  const c = m.skin.col;
  let r = 0,
    g = 0,
    b = 0,
    cnt = 0;
  for (let i = 0; i < n; i++) {
    const y = p[i * 3 + 1],
      z = p[i * 3 + 2];
    if (y > 0.06 && y < 0.24 && Math.abs(z) < 0.25) {
      r += c[i * 3];
      g += c[i * 3 + 1];
      b += c[i * 3 + 2];
      cnt++;
    }
  }
  const cr = cnt ? r / cnt : 0.14;
  const cg = cnt ? g / cnt : 0.08;
  const cb = cnt ? b / cnt : 0.035;

  const paintGeo = (geo: THREE.BufferGeometry, darkBottom = 0.65, darkTop = 0.45) => {
    const pa = geo.attributes.position as THREE.BufferAttribute;
    const cols = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i);
      const shade = clamp(1 - Math.abs(y) * 1.4, darkTop, 1.0) * (y < 0 ? darkBottom : 1.0);
      cols[i * 3] = cr * shade;
      cols[i * 3 + 1] = cg * shade;
      cols[i * 3 + 2] = cb * shade;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    return geo;
  };

  // 1) Miolo visceral dentro do casco (acompanha o shellPivot): fecha totalmente a boca interna do casco!
  const rx = m.shellSize[0] * 0.43;
  const ry = m.shellSize[1] * 0.43;
  const rz = m.shellSize[2] * 0.44;
  const coreGeo = new THREE.SphereGeometry(1, 18, 14);
  coreGeo.scale(rx, ry, rz);
  paintGeo(coreGeo, 0.88, 0.42);
  const shellCore = new THREE.Mesh(coreGeo);
  shellCore.position.set(0, -m.shellSize[1] * 0.14, 0.025);

  // 2) Ponte muscular contínua entre a barriga e a entrada do casco (fecha completamente o vão ao pular!)
  const brGeo = new THREE.SphereGeometry(1, 16, 12);
  brGeo.scale(m.shellSize[0] * 0.36, m.shellSize[1] * 0.38, m.shellSize[2] * 0.56);
  paintGeo(brGeo, 0.82, 0.68);
  const torsoBridge = new THREE.Mesh(brGeo);
  torsoBridge.position.set(0, m.shellCenter[1] * 0.46, 0.01);

  return { shellCore, torsoBridge };
}

// Geometria orgânica da sola/parte de baixo do caracol encolhido dentro da abertura do casco
function buildRetractedUnderfoot(shellSize: [number, number, number]): THREE.Group {
  const g = new THREE.Group();
  const rx = shellSize[0] * 0.41;
  const rz = shellSize[2] * 0.4;
  const soleGeo = new THREE.SphereGeometry(1, 22, 14, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.65);
  const p = soleGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const r = Math.hypot(x, z);
    const wrinkle = Math.sin(r * 18) * 0.05 + Math.cos(z * 14) * 0.035;
    const groove = Math.exp(-x * x * 16) * 0.065;
    p.setXYZ(i, x * rx, (y * 0.46 + wrinkle + groove) * 0.19, z * rz);
  }
  soleGeo.computeVertexNormals();
  const soleMesh = new THREE.Mesh(soleGeo);
  soleMesh.name = "sole";
  g.add(soleMesh);

  const mantleGeo = new THREE.TorusGeometry((rx + rz) * 0.48, 0.032, 10, 24);
  mantleGeo.rotateX(Math.PI / 2);
  mantleGeo.scale(rx / ((rx + rz) * 0.5), 0.72, rz / ((rx + rz) * 0.5));
  const mantle = new THREE.Mesh(mantleGeo);
  mantle.position.y = -0.015;
  mantle.name = "mantle";
  g.add(mantle);

  for (const s of [-1, 1]) {
    const nub = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8));
    nub.scale.set(0.85, 0.72, 1.2);
    nub.position.set(s * rx * 0.28, -0.048, rz * 0.42);
    nub.name = "nub";
    g.add(nub);
  }
  return g;
}

// ---------- rastro de muco ----------
class Trail {
  n = 110;
  mesh: THREE.Mesh;
  pts: { x: number; y: number; z: number; nx: number; nz: number; w: number; age: number }[] = [];
  pos: Float32Array;
  col: Float32Array;
  last = new THREE.Vector3(1e9, 0, 1e9);
  seed = Math.random() * 100;
  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(this.n * 9);
    this.col = new Float32Array(this.n * 12);
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < this.n - 1; i++) {
      const a = i * 3,
        b = (i + 1) * 3;
      idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
    g.setIndex(idx);
    const m = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      transparent: true,
      roughness: 0.04,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 2.4,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
    this.rebuild();
  }
  add(x: number, z: number, dx: number, dz: number, y: number, width: number) {
    const dl = Math.hypot(this.last.x - x, this.last.z - z);
    if (dl < 0.1) return;
    this.last.set(x, y, z);
    const l = Math.hypot(dx, dz) || 1;
    const w = width * (0.82 + 0.3 * Math.sin(this.seed + this.pts.length * 0.7) * Math.cos(this.pts.length * 0.31));
    this.pts.push({ x, y, z, nx: -dz / l, nz: dx / l, w, age: 0 });
    if (this.pts.length > this.n) this.pts.shift();
  }
  update(dt: number, env: Env) {
    for (const p of this.pts) p.age += dt;
    while (this.pts.length && this.pts[0].age > 16) this.pts.shift();
    for (const p of this.pts) {
      const gh = env.groundHeight(p.x, p.z) + 0.018;
      if (p.y < gh + 0.06) p.y = gh;
    }
    this.rebuild();
  }
  rebuild() {
    const k = this.pts.length;
    for (let i = 0; i < this.n; i++) {
      const p = this.pts[Math.max(0, i - (this.n - k))] ?? { x: 0, y: -50, z: 0, nx: 0, nz: 0, w: 0, age: 99 };
      const valid = i >= this.n - k;
      const fade = valid ? Math.max(0, 1 - Math.pow(p.age / 16, 1.6)) : 0;
      const w = valid ? p.w * (0.6 + 0.4 * Math.min(1, p.age * 4)) : 0;
      const o = i * 9;
      this.pos[o] = p.x + p.nx * w;
      this.pos[o + 1] = p.y;
      this.pos[o + 2] = p.z + p.nz * w;
      this.pos[o + 3] = p.x;
      this.pos[o + 4] = p.y + 0.004;
      this.pos[o + 5] = p.z;
      this.pos[o + 6] = p.x - p.nx * w;
      this.pos[o + 7] = p.y;
      this.pos[o + 8] = p.z - p.nz * w;
      const c = i * 12;
      const edge = 0.0,
        mid = 0.38 * fade;
      this.col.set([0.8, 0.9, 0.78, edge, 0.85, 0.95, 0.82, mid, 0.8, 0.9, 0.78, edge], c);
    }
    (this.mesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.mesh.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }
  clear() {
    this.pts.length = 0;
    this.rebuild();
  }
  dispose(scene: THREE.Scene) {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
}

class Spring3 {
  p = new THREE.Vector3();
  v = new THREE.Vector3();
  step(dt: number, target: THREE.Vector3, k: number, c: number, max = 0.11) {
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v.x += (-k * (this.p.x - target.x) - c * this.v.x) * h;
      this.v.y += (-k * (this.p.y - target.y) - c * this.v.y) * h;
      this.v.z += (-k * (this.p.z - target.z) - c * this.v.z) * h;
      this.p.addScaledVector(this.v, h);
    }
    const l = this.p.length();
    if (l > max) this.p.multiplyScalar(max / l);
  }
}

export type Mode = "walk" | "retracting" | "ball" | "extending";

const _v = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _v3 = new THREE.Vector3(),
  _v4 = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _q2 = new THREE.Quaternion(),
  _m4 = new THREE.Matrix4(),
  _e = new THREE.Euler(),
  WORLD_UP = new THREE.Vector3(0, 1, 0),
  WORLD_DOWN = new THREE.Vector3(0, -1, 0);

const SPINE_N = 7;

let _contactTex: THREE.CanvasTexture | null = null;
let _contactGeo: THREE.PlaneGeometry | null = null;
function snailContactResources() {
  if (!_contactTex) {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d")!;
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    gr.addColorStop(0, "rgba(0,0,0,0.88)");
    gr.addColorStop(0.45, "rgba(0,0,0,0.52)");
    gr.addColorStop(0.8, "rgba(0,0,0,0.14)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    _contactTex = new THREE.CanvasTexture(c);
  }
  if (!_contactGeo) {
    _contactGeo = new THREE.PlaneGeometry(1, 1);
    _contactGeo.rotateX(-Math.PI / 2);
  }
  return { tex: _contactTex, geo: _contactGeo };
}

export class Snail {
  id: number;
  name: string;
  model: ModelData;
  controlled = false;
  // física
  body: CANNON.Body;
  R: number;
  inWorld = true;
  // visual
  root = new THREE.Group();
  shellPivot = new THREE.Group();
  skin: THREE.Mesh;
  shell: THREE.Mesh;
  gear: THREE.Mesh;
  innerCore: THREE.Mesh;
  torsoBridge: THREE.Mesh;
  retractedFoot: THREE.Group;
  skinMat: THREE.MeshPhysicalMaterial;
  shellMat: THREE.MeshPhysicalMaterial;
  underMat: THREE.MeshPhysicalMaterial;
  wet: WetUniforms;
  proxies: THREE.Mesh[] = [];
  trail: Trail;
  mount: Mount;
  weapons = new Map<WeaponType, WeaponModel>();
  weapon!: WeaponModel;
  wtype: WeaponType = "assault";
  ammo: Record<string, { mag: number; reserve: number }> = {};
  // estado
  hp = 100;
  maxHp = 100;
  alive = true;
  dying = 0;
  deathKind: "curl" | "shatter" = "curl";
  deathRoll = 0;
  deathRollDir = 1;
  shattered = false;
  mode: Mode = "walk";
  retract = 0;
  stage = 0;
  stageT = 0;
  yaw = 0;
  prevYaw = 0;
  yawRate = 0;
  headYaw = 0;
  headPitch = 0;
  heading = 0;
  grounded = false;
  wasGrounded = false;
  groundN = new THREE.Vector3(0, 1, 0);
  airT = 0;
  lastVy = 0;
  prevV = new THREE.Vector3();
  acc = new THREE.Vector3();
  stagger = 0;
  flinch = 0;
  hurt = 0;
  flatten = 0;
  jumpPre = 0;
  dash = 0;
  dashCd = 0;
  squash = 0;
  squashV = 0;
  tilt = new THREE.Vector2();
  tiltV = new THREE.Vector2();
  lean = new THREE.Vector2();
  // balanço orgânico suave do casco
  shellSway = new THREE.Vector2();
  shellSwayV = new THREE.Vector2();
  shellBob = 0;
  // ---- Sistema real de conformação 7-pontos & escalada em troncos, pedras e árvores (ZERO clipping!) ----
  climbing = false;
  onWall = false;
  surfNormal = new THREE.Vector3(0, 1, 0);
  surfTargetNormal = new THREE.Vector3(0, 1, 0);
  surfFwd = new THREE.Vector3(0, 0, 1);
  surfPos = new THREE.Vector3();
  hasSurfHit = false;
  approachK = 0; // 0..1: antes de encostar na árvore/tronco/parede, ergue a cabeça apoiando e inclina o casco para baixo!
  climbStretch = 0;
  spineY = new Float32Array(SPINE_N);
  climbProbeT = 0;
  wallDetachCd = 0;
  // curvatura orgânica do corpo ao virar + perseguição visual do caracol mais próximo
  bodyBend = 0;
  tailLag = 0;
  nearTrackX = 0;
  nearTrackY = 0;
  nearTrackZ = 0;
  nearWeight = 0;
  // deformação gelatinosa localizada ao levar tiro no corpo mole
  squishT = 0;
  squishLocal = new THREE.Vector3(0, 0.14, 0.2);
  // estatísticas de dano para o sistema de abates
  shotsReceived = 0;
  hitShellBefore = false;
  lastHitZone: "body" | "head" | "shell" = "body";
  // locomoção & antenas
  locoPh = 0;
  swayPh = 0;
  speed = 0;
  fwdSpeed = 0;
  antL = new Spring3();
  antR = new Spring3();
  lowJ = new Spring3();
  fragMeshes: { mesh: THREE.Mesh; body: CANNON.Body; delay: number }[] = [];
  // arma
  aimYaw = 0;
  aimPitch = 0.1;
  cooldown = 0;
  reloadT = 0;
  heat = 0;
  recoilT = 0;
  boltT = 0;
  pumpT = 0;
  flashT = 0;
  burst = 0;
  timers: { t: number; fn: () => void }[] = [];
  // IA
  wanderT = 0;
  wanderTo = new THREE.Vector2();
  aiFire = 1.5;
  aiGoal: THREE.Vector2 | null = null;
  aiHold = false;
  aiPace = 0.42;
  aiTarget: Snail | null = null;
  aiThink = Math.random() * 0.5;
  aiStrafe = 1;
  spawn = new THREE.Vector3();
  terrainNow = { mud: 0, sand: 0, water: 0 };
  stampT = 0;
  rollSnd = 0;
  moveDir = new THREE.Vector2();
  skinPos: Float32Array;
  sw: SkinW;
  normalTick = 0;
  contactShadow: THREE.Mesh;
  private envRef: Env;

  constructor(id: number, modelIdx: number, name: string, tint: THREE.Color, ctx: Ctx, spawn: THREE.Vector3, wtype: WeaponType) {
    this.id = id;
    this.name = name;
    this.envRef = ctx.env;
    this.model = MODELS[modelIdx];
    const m = this.model;
    this.R = m.shellCenter[1] * S;
    this.spawn.copy(spawn);
    this.sw = skinWeights(m);
    this.wet = makeUniforms(new THREE.Vector3(...m.shellCenter), id * 13.7);
    const mk = (g: ModelData["skin"], dyn = false) => {
      const geo = new THREE.BufferGeometry();
      const pos = g.pos.slice();
      const pa = new THREE.BufferAttribute(pos, 3);
      if (dyn) pa.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute("position", pa);
      geo.setAttribute("color", new THREE.BufferAttribute(g.col, 3));
      geo.setIndex(new THREE.BufferAttribute(g.idx, 1));
      geo.computeVertexNormals();
      return geo;
    };
    this.skinMat = skinMaterial(this.wet, tint);
    this.skin = new THREE.Mesh(mk(m.skin, true), this.skinMat);
    this.skinPos = (this.skin.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array;
    this.skin.frustumCulled = false;
    this.skin.castShadow = true;
    this.skin.receiveShadow = true;

    this.shellMat = shellMaterial(this.wet, true);
    this.shell = new THREE.Mesh(mk(m.shell), this.shellMat);
    this.gear = new THREE.Mesh(mk(m.gear), gearMaterial(this.wet));
    for (const o of [this.shell, this.gear]) {
      o.castShadow = true;
      o.receiveShadow = true;
      o.position.set(-m.shellCenter[0], -m.shellCenter[1], -m.shellCenter[2]);
    }

    this.underMat = retractedFootMaterial(this.wet, tint);
    this.retractedFoot = buildRetractedUnderfoot(m.shellSize);
    this.retractedFoot.traverse((ch) => {
      if ((ch as THREE.Mesh).isMesh) {
        const ms = ch as THREE.Mesh;
        ms.material = this.underMat;
        ms.castShadow = false;
        ms.receiveShadow = true;
      }
    });
    this.retractedFoot.position.set(0, -m.shellSize[1] * 0.34, 0.045);
    this.retractedFoot.visible = false;

    // Continuação sólida do corpo do caracol dentro do casco + ponte do tronco (mesma textura de pele!)
    const cores = buildInnerBodyCore(m);
    this.innerCore = cores.shellCore;
    this.innerCore.material = this.skinMat;
    this.innerCore.castShadow = false;
    this.innerCore.receiveShadow = true;
    this.torsoBridge = cores.torsoBridge;
    this.torsoBridge.material = this.skinMat;
    this.torsoBridge.castShadow = false;
    this.torsoBridge.receiveShadow = true;

    this.root.scale.setScalar(S);
    this.root.add(this.skin, this.torsoBridge);
    this.shellPivot.position.set(...m.shellCenter);
    this.shellPivot.add(this.shell, this.gear, this.innerCore, this.retractedFoot);
    this.root.add(this.shellPivot);

    this.mount = buildMount();
    this.mount.root.scale.setScalar(0.64);
    this.mount.root.position.set(m.mount[0] - m.shellCenter[0], m.mount[1] - m.shellCenter[1] - 0.01, m.mount[2] - m.shellCenter[2]);
    this.shellPivot.add(this.mount.root);

    const mkProxy = (x: number, y: number, z: number, sx: number, sy: number, sz: number, zone: string, parent: THREE.Object3D) => {
      const p = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial());
      p.position.set(x, y, z);
      p.scale.set(sx, sy, sz);
      p.layers.set(1);
      p.userData = { snail: this, zone };
      p.visible = false;
      parent.add(p);
      this.proxies.push(p);
    };
    const sz = m.shellSize;
    mkProxy(0, m.shellCenter[1], 0, sz[0] * 0.56, sz[1] * 0.56, sz[2] * 0.56, "shell", this.root);
    mkProxy(0, 0.25, 0.43, 0.14, 0.16, 0.15, "head", this.root);
    mkProxy(0, 0.11, -0.22, 0.15, 0.12, 0.32, "body", this.root);
    mkProxy(0, 0.11, 0.24, 0.16, 0.12, 0.2, "body", this.root);

    ctx.scene.add(this.root);
    const cs = snailContactResources();
    const csMat = new THREE.MeshBasicMaterial({
      map: cs.tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
      opacity: 0.78,
    });
    this.contactShadow = new THREE.Mesh(cs.geo, csMat);
    this.contactShadow.renderOrder = 3;
    ctx.scene.add(this.contactShadow);
    this.trail = new Trail(ctx.scene);
    this.body = new CANNON.Body({ mass: 7, material: ctx.mSnail, linearDamping: 0.02, angularDamping: 0.9, allowSleep: false });
    this.body.addShape(new CANNON.Sphere(this.R));
    this.body.fixedRotation = true;
    this.body.updateMassProperties();
    (this.body as any).userData = { snail: this };
    ctx.world.addBody(this.body);
    for (const t of WEAPON_TYPES) this.ammo[t] = { mag: SPECS[t].mag, reserve: SPECS[t].reserve };
    this.setWeapon(wtype);
    this.reset(spawn);
  }

  // ---------- armas ----------
  setWeapon(t: WeaponType) {
    if (this.weapon) this.mount.pitch.remove(this.weapon.group);
    this.wtype = t;
    let w = this.weapons.get(t);
    if (!w) {
      w = buildWeapon(t);
      this.weapons.set(t, w);
    }
    this.weapon = w;
    this.mount.pitch.add(w.group);
    this.reloadT = 0;
    this.cooldown = 0.22;
    this.heat = 0;
  }

  get spec() {
    return SPECS[this.wtype];
  }

  reload() {
    const a = this.ammo[this.wtype];
    if (this.reloadT > 0 || a.mag >= this.spec.mag || a.reserve <= 0 || this.retract > 0.05 || this.mode !== "walk") return;
    this.reloadT = this.spec.reload;
    if (this.controlled) {
      sfx.reload(0);
      sfx.reload(this.spec.reload * 0.45);
      sfx.reload(this.spec.reload * 0.85);
    }
  }

  // ---------- reset ----------
  reset(pos?: THREE.Vector3) {
    const p = pos ?? this.spawn;
    this.hp = this.maxHp;
    this.alive = true;
    this.dying = 0;
    this.deathKind = "curl";
    this.deathRoll = 0;
    this.deathRollDir = Math.random() < 0.5 ? -1 : 1;
    this.shattered = false;
    this.mode = "walk";
    this.retract = 0;
    this.stage = 0;
    this.flatten = 0;
    this.flinch = 0;
    this.hurt = 0;
    this.stagger = 0;
    this.squash = 0;
    this.squashV = 0;
    this.squishT = 0;
    this.shotsReceived = 0;
    this.hitShellBefore = false;
    this.climbing = false;
    this.onWall = false;
    this.surfNormal.set(0, 1, 0);
    this.surfTargetNormal.set(0, 1, 0);
    const spawnGh = this.envRef.groundHeight(p.x, p.z);
    this.surfPos.set(p.x, spawnGh, p.z);
    this.hasSurfHit = false;
    this.approachK = 0;
    this.climbStretch = 0;
    this.spineY.fill(0);
    this.wallDetachCd = 0;
    this.bodyBend = 0;
    this.tailLag = 0;
    this.nearTrackX = this.nearTrackY = this.nearTrackZ = this.nearWeight = 0;
    this.tilt.set(0, 0);
    this.tiltV.set(0, 0);
    this.shellSway.set(0, 0);
    this.shellSwayV.set(0, 0);
    this.shellBob = 0;
    this.wet.uCrack.value = 0;
    this.wet.uHurt.value = 0;
    this.wet.uDirt.value = 0;
    this.skinMat.opacity = 1;
    this.skin.visible = true;
    this.torsoBridge.visible = true;
    this.innerCore.visible = true;
    this.shell.visible = true;
    this.gear.visible = true;
    this.retractedFoot.visible = false;
    this.mount.root.visible = true;
    this.shellPivot.quaternion.identity();
    this.shellPivot.position.set(...this.model.shellCenter);
    this.root.quaternion.identity();
    this.yaw = this.prevYaw = this.heading = Math.atan2(-p.x, -p.z);
    this.surfFwd.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.headYaw = 0;
    this.headPitch = 0;
    this.aimYaw = 0;
    this.aimPitch = 0.1;
    this.heat = 0;
    this.reloadT = 0;
    this.timers.length = 0;
    for (const t of WEAPON_TYPES) this.ammo[t] = { mag: SPECS[t].mag, reserve: SPECS[t].reserve };
    const startGh = this.envRef.groundHeight(p.x, p.z);
    this.body.position.set(p.x, startGh + this.R + 0.03, p.z);
    this.body.velocity.setZero();
    this.body.angularVelocity.setZero();
    this.body.quaternion.setFromEuler(0, 0, 0);
    this.body.fixedRotation = true;
    this.body.updateMassProperties();
    this.body.linearDamping = 0.02;
    this.body.angularDamping = 0.9;
    this.body.collisionResponse = true;
    this.antL.p.set(0, 0, 0);
    this.antL.v.set(0, 0, 0);
    this.antR.p.set(0, 0, 0);
    this.antR.v.set(0, 0, 0);
    this.proxies.forEach((x) => x.layers.set(1));
    this.trail.clear();
    this.clearFragments();
    this.root.visible = true;
    this.root.position.set(p.x, startGh, p.z);
  }
  inWorldSet(ctx: Ctx, v: boolean) {
    if (v && !this.inWorld) ctx.world.addBody(this.body);
    if (!v && this.inWorld) ctx.world.removeBody(this.body);
    this.inWorld = v;
  }
  clearFragments() {
    for (const f of this.fragMeshes) {
      f.mesh.parent?.remove(f.mesh);
      (f as any).world?.removeBody(f.body);
      f.mesh.material instanceof THREE.Material && f.mesh.material.dispose();
    }
    this.fragMeshes.length = 0;
  }

  // ---------- dano (casco resistente vs corpo mole vulnerável e gelatinoso) ----------
  damage(
    ctx: Ctx,
    dmg: number,
    point: THREE.Vector3,
    dir: THREE.Vector3,
    zone: string,
    impulse: number,
    by?: Snail,
    opts?: { normal?: THREE.Vector3; forceShatter?: boolean; aiming?: boolean; ram?: boolean }
  ) {
    if (!this.alive) return;
    const zNorm: "body" | "head" | "shell" = zone === "head" ? "head" : zone === "shell" ? "shell" : "body";
    const isShellHit = zNorm === "shell" || this.retract > 0.85;
    const isSoftHit = !isShellHit;

    const retractedMul = this.retract > 0.85 ? 0.2 : 1;
    const zm = isShellHit ? (this.retract > 0.85 ? 1 : 0.32) : zNorm === "head" ? 2.6 : 1.55;
    const d = dmg * zm * retractedMul;

    const wasFullHp = this.hp >= this.maxHp - 0.5;
    this.shotsReceived++;
    if (isShellHit) this.hitShellBefore = true;
    this.lastHitZone = isShellHit ? "shell" : zNorm;
    this.hp = Math.max(0, this.hp - d);

    this.hurt = isSoftHit ? 1.0 : 0.45;
    this.flinch = isSoftHit ? 1.35 : 0.4;
    this.stagger = Math.max(this.stagger, isSoftHit ? 0.48 + impulse * 0.05 : 0.16 + impulse * 0.02);

    _v.copy(dir).setY(0).normalize().multiplyScalar(impulse * (isSoftHit ? 1.05 : 0.55));
    this.body.applyImpulse(new CANNON.Vec3(_v.x, impulse * (isSoftHit ? 0.14 : 0.07), _v.z), new CANNON.Vec3(0, 0, 0));

    const lx = _v.x * Math.cos(this.yaw) - _v.z * Math.sin(this.yaw);
    const lz = _v.x * Math.sin(this.yaw) + _v.z * Math.cos(this.yaw);
    this.tiltV.x += lz * 0.075;
    this.tiltV.y -= lx * 0.075;
    this.shellSwayV.x += lz * 0.09;
    this.shellSwayV.y -= lx * 0.09;

    const antKick = isSoftHit ? 1.5 : 0.7;
    this.antL.v.add(new THREE.Vector3((Math.random() - 0.5) * 3.0 * antKick, Math.random() * 1.8 * antKick, (-1.6 - Math.random()) * antKick));
    this.antR.v.add(new THREE.Vector3((Math.random() - 0.5) * 3.0 * antKick, Math.random() * 1.8 * antKick, (-1.6 - Math.random()) * antKick));
    this.lowJ.v.add(new THREE.Vector3(Math.random() - 0.5, 0, -1.2 * antKick));

    const nearAud = this === ctx.player || ctx.camera.position.distanceToSquared(this.body.position) < 22 * 22;
    if (isShellHit) {
      if (nearAud) sfx.impact("shell");
      ctx.fx.shellHit(point, dir, opts?.normal);
      this.wet.uCrack.value = Math.min(1, Math.max(this.wet.uCrack.value, (1 - this.hp / this.maxHp) * 0.65 + 0.06));
    } else {
      if (nearAud) sfx.impact("flesh");
      this.squishT = 1.0;
      this.root.updateWorldMatrix(true, false);
      this.squishLocal.copy(point);
      this.root.worldToLocal(this.squishLocal);
      this.squashV -= zNorm === "head" ? 2.4 : 1.7;

      const sprayPower = zNorm === "head" ? 1.1 : clamp(0.65 + d / 60, 0.65, 1.3);
      ctx.fx.liquidSpray(point, dir, sprayPower, zNorm === "head");
      ctx.env.stamp(point.x + dir.x * 0.16, point.z + dir.z * 0.16, 0.16, 0, 0.95, 0.68);
      if (this.mode === "walk" && this.alive) this.retract = Math.max(this.retract, zNorm === "head" ? 0.24 : 0.16);
    }

    const killed = this.hp <= 0;
    if (by === ctx.player || by === undefined) {
      ctx.hitMarker(killed, isShellHit ? "shell" : zNorm, point, Math.round(d), this);
    }
    if (this === ctx.player) ctx.hurtFlash(isSoftHit ? 0.85 : 0.4);

    if (killed) {
      this.alive = false;
      this.dying = 0.0001;
      this.onWall = false;
      this.climbing = false;
      this.deathKind = opts?.forceShatter || (isShellHit && !isSoftHit) ? "shatter" : "curl";
      this.deathRollDir = Math.random() < 0.5 ? -1 : 1;
      this.proxies.forEach((x) => x.layers.set(2));

      if (this.deathKind === "curl") {
        if (nearAud) sfx.curlDeath();
        ctx.fx.liquidSpray(point, dir, zNorm === "head" ? 1.5 : 1.2, zNorm === "head");
        ctx.env.stamp(this.body.position.x, this.body.position.z, 0.28, 0, 1.0, 0.85);
      }

      const dist = by ? Math.hypot(by.body.position.x - this.body.position.x, by.body.position.z - this.body.position.z) : 0;
      ctx.onKill({
        victim: this,
        killer: by,
        zone: isShellHit ? "shell" : zNorm,
        dist,
        weapon: by ? by.wtype : "assault",
        oneShot: wasFullHp && this.shotsReceived <= 1 && !opts?.ram,
        cleanShot: !this.hitShellBefore && isSoftHit && !opts?.ram,
        aiming: Boolean(opts?.aiming),
        ram: opts?.ram,
      });
    }
  }

  // ---------- tiro ----------
  tryFire(ctx: Ctx, aimPoint: THREE.Vector3 | null, accuracy: number, isAiming = false): boolean {
    const spec = this.spec;
    const a = this.ammo[this.wtype];
    if (!this.alive || this.mode !== "walk" || this.retract > 0.06 || this.reloadT > 0 || this.cooldown > 0) return false;
    if (a.mag <= 0) {
      if (this.controlled) sfx.click();
      this.cooldown = 0.25;
      this.reload();
      return false;
    }
    a.mag--;
    this.cooldown = spec.interval;
    this.heat = Math.min(1.2, this.heat + spec.heatPerShot);
    this.recoilT = 1;
    this.boltT = 1;
    this.flashT = 0.06;
    this.burst++;
    const w = this.weapon;
    if (!this.onWall) {
      this.root.position.set(this.body.position.x, this.body.position.y - this.R, this.body.position.z);
    }
    this.animateWeapon(0, ctx, null, aimPoint);
    this.root.updateMatrixWorld(true);
    const mp = w.muzzle.getWorldPosition(new THREE.Vector3());
    const quat = w.muzzle.getWorldQuaternion(_q);
    const muzzleFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize();

    let baseDir = muzzleFwd;
    if (aimPoint) {
      const toAim = aimPoint.clone().sub(mp);
      if (toAim.lengthSq() > 0.09) {
        toAim.normalize();
        if (toAim.dot(muzzleFwd) > 0.35) baseDir = toAim;
      }
    }

    const distCam = ctx.camera.position.distanceTo(mp);
    w.flash.visible = true;
    w.flash.rotation.z = Math.random() * 6;
    w.flash.scale.setScalar(spec.pellets > 1 ? 0.9 : this.wtype === "sniper" ? 1.05 : 0.72);
    if (distCam < 28 || this === ctx.player) {
      ctx.fx.flash(mp, 5 * spec.vol);
      ctx.fx.flashGlow(mp, 0.09 * spec.vol);
      const puffN = this.wtype === "sniper" || spec.pellets > 1 ? 2 : 1;
      for (let i = 0; i < puffN; i++) {
        ctx.fx.puff(
          mp,
          _v2
            .copy(baseDir)
            .multiplyScalar(0.55 + Math.random() * 0.55)
            .add(_v3.set((Math.random() - 0.5) * 0.1, 0.06 + Math.random() * 0.1, (Math.random() - 0.5) * 0.1)),
          0.015,
          2.2,
          0xc8c7bc,
          0.18,
          0.65 + Math.random() * 0.35,
          1.2,
          -0.08
        );
      }
      if (this.wtype === "sniper" || this.wtype === "shotgun") {
        ctx.fx.impactRing(mp, baseDir, 0xffd288, this.wtype === "sniper" ? 0.06 : 0.05, 0.08);
      }
    }

    if (this === ctx.player || distCam < 30) {
      const shotVol = this === ctx.player ? 1 : clamp((1 - distCam / 30) * 0.58, 0, 0.58);
      if (shotVol > 0.03) sfx.shot(this.wtype, spec.vol * shotVol);
    }

    const mulSpread = (1 + this.speed * 0.1 + (this.heat > 0.8 ? 0.5 : 0)) * accuracy;
    // Parâmetros balísticos reais por arma: velocidade, gravidade, arrasto e rastro luminoso curvo
    const bSpeed = this.wtype === "sniper" ? 72 : this.wtype === "assault" ? 48 : this.wtype === "mg" ? 44 : 36;
    const bGrav = this.wtype === "sniper" ? 6.6 : this.wtype === "assault" ? 9.4 : this.wtype === "mg" ? 10.2 : 12.2;
    const bDrag = this.wtype === "sniper" ? 0.008 : this.wtype === "assault" ? 0.015 : this.wtype === "mg" ? 0.018 : 0.042;
    const bTail = this.wtype === "sniper" ? 0.34 : this.wtype === "assault" ? 0.22 : this.wtype === "mg" ? 0.20 : 0.17;
    const bWidth = this.wtype === "sniper" ? 0.0044 : this.wtype === "shotgun" ? 0.0024 : 0.0032;
    const bHeadLen = this.wtype === "sniper" ? 0.14 : this.wtype === "shotgun" ? 0.06 : 0.10;
    const bColor = this.wtype === "sniper" ? 0xfff0b8 : this.wtype === "shotgun" ? 0xff9840 : 0xffcc68;

    // Compensação suave de mira (zeroing) em curta/média distância mantendo queda balística real e visível
    let zeroLift = 0;
    if (aimPoint) {
      const aimDist = Math.min(26, mp.distanceTo(aimPoint));
      if (aimDist > 1.2) {
        const flightT = aimDist / bSpeed;
        zeroLift = (0.5 * bGrav * flightT * flightT) / aimDist * 0.68;
      }
    }

    for (let p = 0; p < spec.pellets; p++) {
      const d = baseDir.clone();
      d.y += zeroLift;
      const sp = spec.spread * mulSpread;
      d.x += (Math.random() - 0.5) * 2 * sp;
      d.y += (Math.random() - 0.5) * 2 * sp;
      d.z += (Math.random() - 0.5) * 2 * sp;
      d.normalize();
      const spd = this.wtype === "shotgun" ? bSpeed * (0.88 + Math.random() * 0.24) : bSpeed;
      ctx.spawnProjectile({
        pos: mp.clone(),
        vel: d.multiplyScalar(spd),
        gravity: bGrav,
        drag: bDrag,
        maxLife: this.wtype === "shotgun" ? 1.4 : 3.2,
        width: bWidth,
        headLen: bHeadLen,
        tailLife: bTail,
        color: bColor,
        owner: this,
        wtype: this.wtype,
        spec: { dmg: spec.dmg, impulse: spec.impulse },
        isAiming,
      });
    }

    if (this === ctx.player || distCam < 16) {
      const eject = () => {
        this.root.updateMatrixWorld(true);
        const ep = w.eject.getWorldPosition(new THREE.Vector3());
        const eq = w.eject.getWorldQuaternion(_q2);
        const vel = new THREE.Vector3(0.62 + Math.random() * 0.42, 0.65 + Math.random() * 0.42, -(0.22 + Math.random() * 0.3)).applyQuaternion(eq);
        ctx.fx.casing(ep, vel, spec.casing);
      };
      if (this.wtype === "shotgun") {
        this.pumpT = 1;
        this.timers.push({ t: 0.36, fn: eject });
      } else eject();
    } else if (this.wtype === "shotgun") {
      this.pumpT = 1;
    }

    const k = spec.kick * settings.recoil;
    this.tiltV.x -= 0.48 * k;
    this.shellSwayV.x -= 0.72 * k;
    this.squashV -= 0.16 * k;
    this.body.applyImpulse(new CANNON.Vec3(-baseDir.x * 0.35 * k, 0, -baseDir.z * 0.35 * k), new CANNON.Vec3(0, 0, 0));
    this.antL.v.z -= 1.0 * k;
    this.antR.v.z -= 1.0 * k;
    this.antL.v.y += 0.65 * k;
    this.antR.v.y += 0.65 * k;
    if (this === ctx.player) ctx.shake(spec.shake * settings.recoil * (isAiming ? 0.65 : 1));
    if (a.mag <= 0) this.timers.push({ t: 0.35, fn: () => this.reload() });
    return true;
  }

  applyHit(ctx: Ctx, hit: Hit, dir: THREE.Vector3, spec: { dmg: number; impulse: number }, isAiming = false) {
    const hearHit = this === ctx.player || ctx.camera.position.distanceToSquared(hit.point) < 22 * 22;
    if (hit.kind === "snail" && hit.snail) {
      hit.snail.damage(ctx, spec.dmg * (this.controlled ? 1 : hit.snail.controlled ? 0.3 : 0.85), hit.point, dir, hit.zone ?? "body", spec.impulse, this, {
        normal: hit.normal,
        aiming: isAiming,
      });
    } else if (hit.kind === "frog") {
      ctx.fx.dirt(hit.point, "mud", 1.1, 8, hit.normal);
      if (hearHit) sfx.impact("mud");
      (ctx as any).hitFrog?.(hit.object.userData.frog, hit.point, dir, this);
    } else if (hit.kind === "ground") {
      const t = ctx.env.terrain(hit.point.x, hit.point.z);
      const kind = t.sand > 0.5 ? "sand" : t.mud > 0.4 ? "mud" : "leaf";
      ctx.fx.dirt(hit.point, kind, 1.0, 5, hit.normal);
      ctx.env.stamp(hit.point.x, hit.point.z, 0.09, 0.4, 0.45);
      if (hearHit) sfx.impact("mud");
    } else {
      const isWood = hit.kind === "wood";
      ctx.fx.dirt(hit.point, "leaf", isWood ? 0.9 : 0.7, isWood ? 4 : 3, hit.normal);
      if (hearHit) {
        for (let i = 0; i < (isWood ? 4 : 3); i++) {
          ctx.fx.spark(
            hit.point,
            _v2
              .copy(hit.normal)
              .multiplyScalar(1.8)
              .add(_v3.set(Math.random() - 0.5, Math.random() * 1.0, Math.random() - 0.5).multiplyScalar(1.8)),
            0.03,
            hit.kind === "rock" ? 0xffd590 : 0xd49c5a,
            0.2
          );
        }
        sfx.impact(hit.kind === "rock" ? "rock" : isWood ? "wood" : "mud");
      }
      const dyn = (hit.object.userData as any).dyn as CANNON.Body | undefined;
      if (dyn) {
        dyn.wakeUp();
        dyn.applyImpulse(
          new CANNON.Vec3(dir.x * spec.impulse * 0.1, dir.y * spec.impulse * 0.1 + 0.04, dir.z * spec.impulse * 0.1),
          new CANNON.Vec3(hit.point.x - dyn.position.x, hit.point.y - dyn.position.y, hit.point.z - dyn.position.z)
        );
      }
    }
  }

  // ---------- recolher ----------
  toggleRetract() {
    if (!this.alive) return;
    if (this.mode === "walk") {
      this.mode = "retracting";
      this.stage = 0;
      this.reloadT = 0;
      this.climbing = false;
      this.onWall = false;
      sfx.retract();
    } else if (this.mode === "ball") {
      this.mode = "extending";
      this.stage = 0;
      this.stageT = 0;
      sfx.retract();
    } else if (this.mode === "retracting") {
      this.mode = "extending";
      this.stage = 2;
      this.stageT = 0;
    }
  }

  // ---------- Sistema Real de Conformação 7-Pontos + Escalada em Troncos, Pedras e Árvores (ZERO clipping!) ----------
  updateSurfaceClimb(dt: number, ctx: Ctx, input: Input | null, moving: boolean, dirx: number, dirz: number) {
    this.wallDetachCd = Math.max(0, this.wallDetachCd - dt);
    const bp = _v4.set(this.body.position.x, this.body.position.y, this.body.position.z);
    const farBot = !this.controlled && ctx.camera.position.distanceToSquared(bp) > 18 * 18;

    if (!settings.climb || this.mode !== "walk" || !this.alive || farBot) {
      this.climbing = false;
      this.onWall = false;
      this.hasSurfHit = false;
      this.surfNormal.lerp(WORLD_UP, 1 - Math.exp(-8 * dt)).normalize();
      this.approachK += (0 - this.approachK) * (1 - Math.exp(-8 * dt));
      this.climbStretch += (0 - this.climbStretch) * (1 - Math.exp(-7 * dt));
      for (let i = 0; i < SPINE_N; i++) this.spineY[i] *= Math.exp(-10 * dt);
      return;
    }

    const body = this.body;
    const up = this.surfNormal;

    // 1) Calcula o vetor frontal tangente atual sobre a superfície
    if (this.onWall && up.y < 0.72) {
      // Escalando parede / tronco vertical de árvore!
      // Tangente para cima da árvore + tangente lateral ao redor do tronco
      const wallUp = _v2.copy(WORLD_UP).addScaledVector(up, -up.y);
      if (wallUp.lengthSq() > 1e-4) wallUp.normalize();
      else wallUp.set(0, 1, 0);
      const wallRight = _v3.crossVectors(wallUp, up).normalize();

      const mz = input ? input.mz : moving ? 1 : 0;
      const mx = input ? input.mx : 0;
      const wish = new THREE.Vector3().addScaledVector(wallUp, mz).addScaledVector(wallRight, mx);
      if (wish.lengthSq() > 0.01) {
        wish.normalize();
        this.surfFwd.lerp(wish, 1 - Math.exp(-7 * dt)).normalize();
      } else {
        // projeta surfFwd atual para permanecer tangente ao tronco
        this.surfFwd.addScaledVector(up, -this.surfFwd.dot(up));
        if (this.surfFwd.lengthSq() < 1e-4) this.surfFwd.copy(wallUp);
        else this.surfFwd.normalize();
      }
      // mantém yaw sincronizado com o tronco para câmera/armas/antenas
      if (Math.hypot(this.surfFwd.x, this.surfFwd.z) > 0.15) {
        this.yaw = Math.atan2(this.surfFwd.x, this.surfFwd.z);
      }
    } else {
      const hFwd = _v2.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      hFwd.addScaledVector(up, -hFwd.dot(up));
      if (hFwd.lengthSq() > 1e-4) hFwd.normalize();
      else hFwd.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      this.surfFwd.lerp(hFwd, 1 - Math.exp(-14 * dt)).normalize();
    }

    const fwd = this.surfFwd;

    // 2) Sondagem de ANTECIPAÇÃO antes de encostar na árvore/tronco/pedra/parede (escala ~14 cm)
    const chest = _v.copy(bp).addScaledVector(fwd, 0.045).addScaledVector(up, -this.R * 0.22);
    const fwdHit = ctx.raycastEnv(chest, fwd, 0.30);
    const highDir = _v2.copy(fwd).addScaledVector(up, 0.36).normalize();
    const highHit = ctx.raycastEnv(chest, highDir, 0.34);
    const aheadHit = fwdHit && fwdHit.kind !== "ground" ? fwdHit : highHit && highHit.kind !== "ground" ? highHit : null;

    // Quanto o caracol está se aproximando de uma superfície mais alta / parede / árvore
    let targetApproach = 0;
    if (aheadHit && this.wallDetachCd <= 0 && this.retract < 0.08) {
      const sameWall = aheadHit.normal.dot(up) > 0.85;
      if (!sameWall) {
        const prox = clamp(1 - (aheadHit.dist - 0.035) / 0.24, 0, 1);
        const pushing = moving ? 1.0 : 0.45;
        targetApproach = prox * pushing;
      }
    }
    this.approachK += (targetApproach - this.approachK) * (1 - Math.exp(-7.5 * dt));

    // 3) Transição suave de aderência (para subir troncos, pedras, caixotes e árvores!)
    const bellyOrig = _v.copy(bp).addScaledVector(up, 0.14);
    const downDir = _v2.copy(up).negate();
    const bellyHit = ctx.raycastEnv(bellyOrig, downDir, 0.56);

    const pushingForward = moving && (this.onWall ? (input ? input.mz > 0.1 || Math.abs(input.mx) > 0.1 : true) : Math.sin(this.yaw) * dirx + Math.cos(this.yaw) * dirz > 0.15);
    if (aheadHit && aheadHit.dist < 0.28 && pushingForward && this.wallDetachCd <= 0 && this.retract < 0.08 && bp.y < 8.5) {
      if (aheadHit.normal.y > -0.18 && aheadHit.normal.dot(up) < 0.88) {
        this.surfTargetNormal.copy(aheadHit.normal).normalize();
        this.surfPos.copy(aheadHit.point);
        this.hasSurfHit = true;
        if (aheadHit.normal.y < 0.72) {
          this.onWall = true;
          this.climbing = true;
          const wUp = _v3.copy(WORLD_UP).addScaledVector(aheadHit.normal, -aheadHit.normal.y);
          if (wUp.lengthSq() > 1e-4) this.surfFwd.lerp(wUp.normalize(), 0.45).normalize();
        } else {
          this.climbing = true;
        }
      }
    } else if (bellyHit) {
      this.surfPos.copy(bellyHit.point);
      this.hasSurfHit = true;
      if (bellyHit.kind === "ground") {
        this.surfTargetNormal.copy(bellyHit.normal).normalize();
        this.onWall = bellyHit.normal.y < 0.62;
        this.climbing = bellyHit.normal.y < 0.86;
      } else {
        this.surfTargetNormal.copy(bellyHit.normal).normalize();
        this.onWall = bellyHit.normal.y < 0.72;
        this.climbing = true;
      }
    } else {
      // Sem superfície embaixo: volta suavemente à gravidade normal
      this.hasSurfHit = false;
      this.onWall = false;
      this.climbing = false;
      this.surfTargetNormal.copy(WORLD_UP);
    }

    // Desgruda da árvore ao descer até o chão ou atingir topo máximo
    if (this.onWall) {
      const groundCheck = ctx.raycastEnv(bp, WORLD_DOWN, this.R + 0.08);
      const wantsDown = input ? input.mz < -0.2 : false;
      if ((groundCheck && groundCheck.kind === "ground" && wantsDown) || bp.y > 7.2) {
        if (groundCheck && groundCheck.kind === "ground" && wantsDown) {
          this.onWall = false;
          this.climbing = false;
          this.surfTargetNormal.copy(WORLD_UP);
          this.wallDetachCd = 0.45;
        }
      }
    }

    // Suaviza a rotação da normal da superfície (orgânica e sem trancos)
    this.surfNormal.lerp(this.surfTargetNormal, 1 - Math.exp(-9.5 * dt)).normalize();

    // 4) Física de aderência & movimento na parede/árvore/tronco (impede de atravessar ou cair!)
    if ((this.onWall || this.climbing) && this.hasSurfHit && this.retract < 0.08) {
      const targetBody = _v.copy(this.surfPos).addScaledVector(this.surfNormal, this.R * 0.94);
      // Corrige suavemente a distância à superfície (mantém o casco e o pé exatamente sobre o objeto, ZERO clipping!)
      const diff = _v2.copy(targetBody).sub(bp);
      const corrAlongN = diff.dot(this.surfNormal);
      const pull = clamp(corrAlongN * 14, -4.5, 6.5);
      body.velocity.x += this.surfNormal.x * pull * dt * 6;
      body.velocity.y += this.surfNormal.y * pull * dt * 6;
      body.velocity.z += this.surfNormal.z * pull * dt * 6;

      if (this.onWall) {
        // Anula a gravidade enquanto o caracol está grudado no tronco da árvore!
        body.velocity.y += 9.82 * settings.gravity * dt;
        // Move suavemente sobre a casca da árvore conforme WASD
        const wallSpd = 1.15 * settings.speed;
        const mz = input ? input.mz : 0;
        const mx = input ? input.mx : 0;
        const wUp = _v2.copy(WORLD_UP).addScaledVector(this.surfNormal, -this.surfNormal.y).normalize();
        const wRight = _v3.crossVectors(wUp, this.surfNormal).normalize();
        const wishV = new THREE.Vector3().addScaledVector(wUp, mz).addScaledVector(wRight, mx);
        if (wishV.lengthSq() > 1) wishV.normalize();
        wishV.multiplyScalar(wallSpd);
        const kW = 1 - Math.exp(-8 * dt);
        body.velocity.x += (wishV.x - body.velocity.x) * kW;
        body.velocity.y += (wishV.y - body.velocity.y) * kW;
        body.velocity.z += (wishV.z - body.velocity.z) * kW;
        // Garante que o corpo não penetre o cilindro do tronco
        if (corrAlongN > 0.01) {
          body.position.x += this.surfNormal.x * corrAlongN * 0.45;
          body.position.y += this.surfNormal.y * corrAlongN * 0.45;
          body.position.z += this.surfNormal.z * corrAlongN * 0.45;
        }
        this.grounded = true;
        (this as any).groundT = 0.14;
      } else if (this.climbing) {
        // Sobre troncos caídos, pedras, rampas e caixotes: assistência suave para subir sem escorregar nem afundar
        if (corrAlongN > 0.015) {
          body.position.x += this.surfNormal.x * corrAlongN * 0.42;
          body.position.y += this.surfNormal.y * corrAlongN * 0.42;
          body.position.z += this.surfNormal.z * corrAlongN * 0.42;
        }
        if (aheadHit && aheadHit.dist < 0.21 && pushingForward) {
          const liftV = clamp(1.4 * settings.speed, 0.6, 2.0);
          body.velocity.y += (liftV - body.velocity.y) * Math.min(1, dt * 10);
        }
        this.grounded = true;
        (this as any).groundT = 0.12;
      }
    }

    // 5) Amostragem suavizada de 7 pontos ao longo da espinha com limite de inclinação (ZERO esticamento de chiclete ou pontas!)
    const rootPos = _v3.copy(bp).addScaledVector(this.surfNormal, -this.R);
    const zMin = this.sw.zMin * S;
    const zMax = this.sw.zMax * S;
    const rayNegN = _v2.copy(this.surfNormal).negate();
    const kSpin = 1 - Math.exp(-12 * dt);
    const rawArr = (this as any)._rawSp ?? ((this as any)._rawSp = new Float32Array(SPINE_N));
    const tmpArr = (this as any)._tmpSp ?? ((this as any)._tmpSp = new Float32Array(SPINE_N));

    // Só refaz os 7 raycasts quando está se mexendo, escalando ou perto de obstáculo (grande ganho de CPU!)
    if (this.speed > 0.06 || this.climbing || this.onWall || this.approachK > 0.02) {
      for (let i = 0; i < SPINE_N; i++) {
        const u = i / (SPINE_N - 1);
        const zOff = zMin + (zMax - zMin) * u;
        const pSample = _v.copy(rootPos).addScaledVector(fwd, zOff).addScaledVector(this.surfNormal, 0.14);
        const sh = ctx.raycastEnv(pSample, rayNegN, 0.34);
        let rawH = 0;
        if (sh) {
          const dx = sh.point.x - rootPos.x;
          const dy = sh.point.y - rootPos.y;
          const dz = sh.point.z - rootPos.z;
          rawH = (dx * this.surfNormal.x + dy * this.surfNormal.y + dz * this.surfNormal.z) / S;
        }
        // Em borda de degrau/rampa, NÃO puxa a cauda para o abismo! Limita naturalmente a [-0.075, +0.14]
        rawH = clamp(rawH, -0.075, 0.14);
        if (this.approachK > 0.02 && u > 0.55) {
          const lift = sm(0.55, 1.0, u) * this.approachK * 0.16;
          rawH = Math.max(rawH, lift);
        }
        rawArr[i] = rawH;
      }
      // Filtro de continuidade (máximo 0.042 entre pontos vizinhos) + suavização Gaussiana 2 passos!
      // Impede completamente qualquer salto brusco ou triângulo pontudo!
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 3; i < SPINE_N - 1; i++) {
          const d = rawArr[i + 1] - rawArr[i];
          if (Math.abs(d) > 0.042) rawArr[i + 1] = rawArr[i] + Math.sign(d) * 0.042;
        }
        for (let i = 3; i > 0; i--) {
          const d = rawArr[i - 1] - rawArr[i];
          if (Math.abs(d) > 0.042) rawArr[i - 1] = rawArr[i] + Math.sign(d) * 0.042;
        }
        for (let i = 0; i < SPINE_N; i++) {
          const a = rawArr[Math.max(0, i - 1)];
          const b = rawArr[i];
          const c = rawArr[Math.min(SPINE_N - 1, i + 1)];
          tmpArr[i] = a * 0.25 + b * 0.5 + c * 0.25;
        }
        for (let i = 0; i < SPINE_N; i++) rawArr[i] = tmpArr[i];
      }
      for (let i = 0; i < SPINE_N; i++) {
        this.spineY[i] += (rawArr[i] - this.spineY[i]) * kSpin;
      }
    } else {
      for (let i = 0; i < SPINE_N; i++) this.spineY[i] *= Math.exp(-6 * dt);
    }

    // Alongamento natural contido do corpo ao esticar para subir troncos/árvores
    const targetStretch = clamp(this.approachK * 0.18 + (this.climbing ? 0.1 : 0) + (this.onWall ? 0.08 : 0), 0, 0.22);
    this.climbStretch += (targetStretch - this.climbStretch) * (1 - Math.exp(-6.5 * dt));
  }

  // ---------- atualização principal ----------
  update(dt: number, ctx: Ctx, input: Input | null, aimPoint: THREE.Vector3 | null, t: number) {
    const body = this.body;
    for (let i = this.timers.length - 1; i >= 0; i--) {
      this.timers[i].t -= dt;
      if (this.timers[i].t <= 0) {
        const f = this.timers[i].fn;
        this.timers.splice(i, 1);
        f();
      }
    }
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.hurt = Math.max(0, this.hurt - dt * 3.0);
    this.flinch = Math.max(0, this.flinch - dt * 2.2);
    this.stagger = Math.max(0, this.stagger - dt);
    this.squishT = Math.max(0, this.squishT - dt * 2.4);
    this.dashCd = Math.max(0, this.dashCd - dt);
    this.dash = Math.max(0, this.dash - dt);
    this.heat = Math.max(0, this.heat - dt * (this.wtype === "mg" ? 0.12 : 0.2));
    this.wet.uHurt.value = this.hurt;

    if (this.alive && this.mode === "walk" && this.retract > 0) {
      this.retract = Math.max(0, this.retract - dt * 0.9);
    }

    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        const a = this.ammo[this.wtype];
        const need = this.spec.mag - a.mag;
        const take = Math.min(need, a.reserve);
        a.mag += take;
        a.reserve -= take;
        this.reloadT = 0;
      }
    }
    const wantWalk = this.mode === "walk" || this.mode === "retracting" || !this.alive;
    if (wantWalk !== (this as any)._w) {
      body.material = wantWalk ? ctx.mWalk : ctx.mSnail;
      (this as any)._w = wantWalk;
    }
    this.terrainNow = ctx.env.terrain(body.position.x, body.position.z);
    const tr = this.terrainNow;

    if (this.dying > 0) this.updateDeath(dt, ctx);

    const ctl = this.alive && input !== null;
    const px = body.position.x,
      pz = body.position.z;
    const vx = body.velocity.x,
      vy = body.velocity.y,
      vz = body.velocity.z;
    const hs = this.onWall ? Math.hypot(vx, vy, vz) : Math.hypot(vx, vz);
    this.speed = hs;
    this.fwdSpeed = vx * this.surfFwd.x + vy * this.surfFwd.y + vz * this.surfFwd.z;

    _v.set(vx, 0, vz);
    this.acc.lerp(_v2.copy(_v).sub(this.prevV).multiplyScalar(1 / Math.max(dt, 1e-3)), 1 - Math.exp(-10 * dt));
    this.prevV.copy(_v);

    const terrainSpeed = 1 - tr.mud * 0.4 - tr.sand * 0.14 - tr.water * 0.12;
    const frictionSink = tr.mud * 2.2 + tr.sand * 1.0 + tr.water * 1.2;
    let dirx = 0,
      dirz = 0;
    if (this.alive) {
      if (input && this.mode !== "extending") {
        const cy = input.camYaw;
        const fx = -Math.sin(cy),
          fz = -Math.cos(cy);
        const rx = Math.cos(cy),
          rz = -Math.sin(cy);
        dirx = fx * input.mz + rx * input.mx;
        dirz = fz * input.mz + rz * input.mx;
        const l = Math.hypot(dirx, dirz);
        if (l > 1) {
          dirx /= l;
          dirz /= l;
        }
      } else if (!input) {
        this.runAI(dt, ctx, px, pz);
        dirx = this.moveDir.x;
        dirz = this.moveDir.y;
      }
    }
    if ((this as any).groundFlag === true) (this as any).groundT = 0.08;
    (this as any).groundFlag = false;
    (this as any).groundT = ((this as any).groundT ?? 0) - dt;
    this.grounded = (this as any).groundT > 0;
    if (this.grounded) this.airT = 0;
    else this.airT += dt;

    this.prevYaw = this.yaw;

    if (this.alive && (this.mode === "walk" || this.mode === "retracting")) {
      const canMove = this.mode === "walk" && this.stagger <= 0 && this.retract < 0.08;
      const aiming = input?.aim || false;
      const moving = canMove && Math.hypot(dirx, dirz) > 0.1;

      // ---- 1) Conformação real 7-pontos + escalada em troncos, pedras e árvores ----
      this.climbProbeT -= dt;
      if (this.controlled || this.climbProbeT <= 0) {
        const cp = ctx.camera.position;
        const dist2 = (cp.x - px) ** 2 + (cp.z - pz) ** 2;
        this.climbProbeT = this.controlled ? 0 : dist2 > 18 * 18 ? 0.35 : 0.12;
        this.updateSurfaceClimb(dt, ctx, input, moving, dirx, dirz);
      }

      // ---- 2) Movimento horizontal e curvas naturais (escala ~18 cm) ----
      let maxV = 1.15 * settings.speed * terrainSpeed * (aiming ? 0.65 : 1) * (this.climbing ? 0.88 : 1);
      if (this.dash > 0) maxV *= 2.6;

      let targetHeading = this.heading;
      if (moving && !this.onWall) targetHeading = Math.atan2(dirx, dirz);
      let turnRate = 3.1;
      if (input && (input.aim || input.fire) && canMove && !this.onWall) {
        targetHeading = input.camYaw + Math.PI;
        turnRate = moving ? 2.8 : 2.3;
      }
      const turnDiff = angDiff(this.yaw, targetHeading);
      if (!this.onWall && this.mode === "walk" && (moving || (input && (input.aim || input.fire)))) {
        const easeStep = turnDiff * (1 - Math.exp(-turnRate * dt));
        const maxStep = turnRate * 1.45 * dt;
        this.yaw += clamp(easeStep, -maxStep, maxStep) * (this.stagger > 0 ? 0.3 : 1);
      }
      this.heading = targetHeading;

      // Curvatura natural do corpo ao virar
      const bendTarget = this.onWall
        ? clamp((input ? input.mx : 0) * 0.45, -0.55, 0.55)
        : moving
          ? clamp(turnDiff * 0.95 + this.yawRate * 0.12, -0.85, 0.85)
          : clamp(turnDiff * 0.55 + this.yawRate * 0.14, -0.65, 0.65);
      this.bodyBend += (bendTarget - this.bodyBend) * (1 - Math.exp(-7.5 * dt));
      this.tailLag += (this.bodyBend * 0.72 - this.tailLag) * (1 - Math.exp(-3.4 * dt));

      if (!this.onWall) {
        let moveX = dirx,
          moveZ = dirz;
        if (moving && !(input && input.aim)) {
          const align = Math.cos(clamp(turnDiff, -Math.PI, Math.PI));
          const curveSpeed = clamp(0.42 + 0.58 * Math.max(0, align), 0.38, 1.0);
          const fxNow = Math.sin(this.yaw),
            fzNow = Math.cos(this.yaw);
          moveX = (fxNow * 0.78 + dirx * 0.22) * curveSpeed;
          moveZ = (fzNow * 0.78 + dirz * 0.22) * curveSpeed;
        }
        let tx = canMove ? moveX * maxV : 0,
          tz = canMove ? moveZ * maxV : 0;
        const acc = canMove && (dirx || dirz) ? (this.dash > 0 ? 18 : 5.4) : 3.4 * clamp(settings.friction, 0.4, 2);
        let dvx = tx - vx,
          dvz = tz - vz;
        const dl = Math.hypot(dvx, dvz);
        const step = acc * dt * (this.grounded || this.climbing ? 1 : 0.15);
        if (dl > step) {
          dvx *= step / dl;
          dvz *= step / dl;
        }
        body.velocity.x += dvx;
        body.velocity.z += dvz;
      }

      // ---- 3) Perseguição natural da cabeça e anteninhas ao caracol mais próximo ----
      let nearSnail: Snail | null = null;
      let nearDist = 11.5;
      for (const other of ctx.snails) {
        if (other === this || !other.alive) continue;
        const dd = Math.hypot(other.body.position.x - px, other.body.position.z - pz);
        if (dd < nearDist) {
          nearDist = dd;
          nearSnail = other;
        }
      }

      let headT = clamp(this.bodyBend * 0.85, -0.78, 0.78);
      // Antes de encostar em parede/tronco/árvore, ergue a cabeça para cima já apoiando!
      let targetHeadPitch = aiming ? -0.22 : -this.approachK * 0.52;

      if (nearSnail && !aiming && this.approachK < 0.25 && this.mode === "walk" && this.retract < 0.2) {
        const dxN = nearSnail.body.position.x - px;
        const dyN = nearSnail.body.position.y + 0.12 - (body.position.y + 0.08);
        const dzN = nearSnail.body.position.z - pz;
        const worldAng = Math.atan2(dxN, dzN);
        const relYaw = angDiff(this.yaw, worldAng);
        const prox = clamp(1 - (nearDist - 1.8) / 9.7, 0.15, 1.0);
        const inArc = clamp(1 - Math.max(0, Math.abs(relYaw) - 1.45) / 1.0, 0, 1);
        const trackW = prox * inArc;
        this.nearWeight += (trackW - this.nearWeight) * (1 - Math.exp(-5.5 * dt));

        const desiredHeadYaw = clamp(relYaw, -0.92, 0.92);
        headT = headT * (1 - trackW * 0.88) + desiredHeadYaw * (trackW * 0.88);
        const desiredPitch = clamp(-Math.atan2(dyN, Math.max(0.5, nearDist)), -0.45, 0.35);
        targetHeadPitch = targetHeadPitch * (1 - trackW * 0.75) + desiredPitch * (trackW * 0.75);

        const sy = Math.sin(this.yaw),
          cy2 = Math.cos(this.yaw);
        const invL = 1 / Math.max(0.4, Math.hypot(dxN, dyN, dzN));
        const localX = (dxN * cy2 - dzN * sy) * invL;
        const localZ = (dxN * sy + dzN * cy2) * invL;
        const localY = dyN * invL;
        const kN = 1 - Math.exp(-6.5 * dt);
        this.nearTrackX += (localX - this.nearTrackX) * kN;
        this.nearTrackY += (localY - this.nearTrackY) * kN;
        this.nearTrackZ += (localZ - this.nearTrackZ) * kN;
      } else {
        this.nearWeight += (0 - this.nearWeight) * (1 - Math.exp(-4.5 * dt));
        if (input && !moving && !this.onWall) {
          headT = clamp(angDiff(this.yaw, input.camYaw + Math.PI) * 0.5 + headT * 0.5, -0.75, 0.75);
        }
      }
      this.headYaw += (headT - this.headYaw) * (1 - Math.exp(-4.6 * dt));
      this.headPitch += (targetHeadPitch - this.headPitch) * (1 - Math.exp(-5.4 * dt));

      // salto / descolar da árvore
      if (ctl && input!.jump && (this.grounded || this.climbing || this.onWall) && this.jumpPre <= 0 && canMove) {
        if (this.onWall) {
          // Salta para fora do tronco da árvore!
          body.velocity.x = this.surfNormal.x * 2.1;
          body.velocity.y = 2.5 * Math.sqrt(settings.impulse);
          body.velocity.z = this.surfNormal.z * 2.1;
          this.onWall = false;
          this.climbing = false;
          this.surfTargetNormal.copy(WORLD_UP);
          this.wallDetachCd = 0.55;
          this.squashV += 1.4;
          sfx.thud(0.4);
        } else {
          this.jumpPre = 0.14;
          this.squashV -= 1.3;
          this.climbing = false;
        }
      }
      if (input && this.mode === "walk" && input.boost && this.dashCd <= 0 && canMove && (dirx || dirz) && !this.onWall) {
        this.dash = 0.32;
        this.dashCd = 1.8 / Math.max(0.4, settings.impulse);
        const dy = Math.max(ctx.env.groundHeight(px, pz) + 0.02, body.position.y - this.R);
        ctx.fx.dirt(_v.set(px, dy, pz), tr.sand > 0.4 ? "sand" : tr.mud > 0.3 ? "mud" : "leaf", 0.9, 6);
        sfx.squelch();
      }
      if (this.jumpPre > 0) {
        this.jumpPre -= dt;
        if (this.jumpPre <= 0) {
          body.velocity.y = 2.45 * Math.sqrt(settings.impulse) * (1 - tr.mud * 0.15);
          this.squashV += 1.4;
          const dy = Math.max(ctx.env.groundHeight(px, pz) + 0.02, body.position.y - this.R);
          ctx.fx.dirt(_v.set(px, dy, pz), tr.sand > 0.4 ? "sand" : tr.mud > 0.3 ? "mud" : "leaf", 1.0, 6);
          sfx.thud(0.35);
        }
      }

      if (this.mode === "retracting") {
        const rate = 1 / 1.1;
        this.retract = Math.min(1, this.retract + dt * rate);
        if (this.retract >= 1) {
          this.mode = "ball";
          this.onWall = false;
          this.climbing = false;
          body.fixedRotation = false;
          body.updateMassProperties();
          body.angularDamping = 0.12;
          body.linearDamping = 0.03;
          _q.setFromEuler(_e.set(0, this.yaw, 0));
          body.quaternion.set(_q.x, _q.y, _q.z, _q.w);
          body.angularVelocity.set(vz / this.R, 0, -vx / this.R);
          this.shellPivot.quaternion.copy(_q);
        }
      }
    } else if (this.alive && this.mode === "ball") {
      this.climbing = false;
      this.onWall = false;
      this.updateBall(dt, ctx, input, dirx, dirz, tr, frictionSink);
    } else if (this.alive && this.mode === "extending") {
      this.climbing = false;
      this.onWall = false;
      this.updateExtending(dt, ctx);
    } else if (!this.alive) {
      this.climbing = false;
      this.onWall = false;
      body.velocity.x *= Math.exp(-6 * dt);
      body.velocity.z *= Math.exp(-6 * dt);
    }

    this.yawRate = clamp(angDiff(this.prevYaw, this.yaw) / Math.max(dt, 0.004), -6, 6);

    if (this.mode === "ball" || this.mode === "extending") {
      const dr = Math.exp(-frictionSink * 0.35 * dt);
      if (this.grounded) {
        body.velocity.x *= dr;
        body.velocity.z *= dr;
      }
    }

    if (!this.wasGrounded && this.grounded && this.lastVy < -2.2 && !this.onWall) {
      const p = clamp(-this.lastVy / 8, 0.2, 1.4);
      const dy = Math.max(ctx.env.groundHeight(body.position.x, body.position.z) + 0.02, body.position.y - this.R);
      ctx.fx.dirt(_v.set(body.position.x, dy, body.position.z), tr.sand > 0.4 ? "sand" : tr.mud > 0.3 ? "mud" : "leaf", 0.8 + p * 1.1, 8);
      if (this === ctx.player || ctx.camera.position.distanceToSquared(body.position) < 20 * 20) sfx.thud(p * 0.7);
      this.squashV -= 2.2 * p;
      this.shellSwayV.x += 1.4 * p;
      ctx.env.stamp(body.position.x, body.position.z, 0.22 * p + 0.12, 0.55 + tr.mud * 0.4, 0.6);
      if (this === ctx.player) ctx.shake(0.4 * p);
    }
    this.wasGrounded = this.grounded;
    this.lastVy = body.velocity.y;

    // Limite externo alargado (CLIMB_LIMIT_R) para permitir encostar e escalar as árvores da floresta!
    const rr = Math.hypot(body.position.x, body.position.z);
    if (rr > CLIMB_LIMIT_R) {
      const nx = body.position.x / rr,
        nz = body.position.z / rr;
      body.position.x = nx * CLIMB_LIMIT_R;
      body.position.z = nz * CLIMB_LIMIT_R;
      const vn = body.velocity.x * nx + body.velocity.z * nz;
      if (vn > 0) {
        body.velocity.x -= nx * vn * 1.3;
        body.velocity.z -= nz * vn * 1.3;
      }
    }

    this.leaveMarks(dt, ctx, t);
    this.animate(dt, ctx, input, aimPoint, t);
  }

  // ---------- IA simples dos alvos ----------
  runAI(dt: number, ctx: Ctx, px: number, pz: number) {
    this.moveDir.set(0, 0);
    if (this.mode !== "walk" || this.aiHold) return;
    let pace = 0.42;
    if (this.aiGoal) {
      this.wanderTo.copy(this.aiGoal);
      pace = this.aiPace;
    } else {
      if (!settings.wander) return;
      this.wanderT -= dt;
      if (this.wanderT <= 0) {
        this.wanderT = 3 + Math.random() * 5.5;
        let tx = px, tz = pz;
        for (let tries = 0; tries < 8; tries++) {
          const a = Math.random() * 6.28;
          const r = 3 + Math.random() * 13;
          const cx = this.spawn.x + Math.cos(a) * r;
          const cz = this.spawn.z + Math.sin(a) * r;
          const nearHouse = Math.abs(cx - 7.5) < 5.5 && Math.abs(cz + 8.5) < 4.5;
          if (Math.hypot(cx, cz) < 60 && !nearHouse && ctx.env.terrain(cx, cz).water < 0.25) {
            tx = cx;
            tz = cz;
            break;
          }
        }
        this.wanderTo.set(tx, tz);
      }
    }
    const dx = this.wanderTo.x - px,
      dz = this.wanderTo.y - pz;
    const d = Math.hypot(dx, dz);
    if (d > 0.6) this.moveDir.set((dx / d) * pace, (dz / d) * pace);
  }

  // ---------- bola ----------
  updateBall(dt: number, ctx: Ctx, input: Input | null, dirx: number, dirz: number, tr: { mud: number; sand: number; water: number }, sink: number) {
    const body = this.body;
    const boost = input?.boost ? 1.9 : 1;
    const R = this.R;
    const ctrl = this.grounded ? 1 : 0.3;
    if (dirx || dirz) {
      const T = 8.5 * settings.roll * boost * ctrl * (1 - tr.mud * 0.1);
      body.torque.x += dirz * T;
      body.torque.z += -dirx * T;
      body.applyForce(new CANNON.Vec3(dirx * 14 * settings.roll * boost * ctrl, 0, dirz * 14 * settings.roll * boost * ctrl));
    }
    const maxV = 10 * settings.roll * boost;
    const w = body.angularVelocity;
    const wl = Math.hypot(w.x, w.z);
    const maxW = maxV / R;
    if (wl > maxW) {
      w.x *= maxW / wl;
      w.z *= maxW / wl;
    }
    if (input?.jump && this.grounded && this.jumpPre <= 0) {
      this.jumpPre = 0.13;
      this.squashV -= 1.8;
    }
    if (this.jumpPre > 0) {
      this.jumpPre -= dt;
      if (this.jumpPre <= 0) {
        body.velocity.y = 6.6 * Math.sqrt(settings.impulse);
        this.squashV += 2.0;
        ctx.fx.dirt(_v.set(body.position.x, 0.05, body.position.z), tr.sand > 0.4 ? "sand" : tr.mud > 0.3 ? "mud" : "leaf", 2.4, 16);
        sfx.thud(0.8);
        if (this === ctx.player) ctx.shake(0.25);
      }
    }
    body.angularDamping = 0.1 + sink * 0.05;
    this.shellPivot.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
  }

  updateExtending(dt: number, ctx: Ctx) {
    const body = this.body;
    this.stageT += dt;
    if (this.stage === 0) {
      body.angularDamping = 0.88;
      body.linearDamping = 0.5;
      this.shellPivot.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
      const sp = Math.hypot(body.velocity.x, body.velocity.z);
      const wl = body.angularVelocity.length();
      if ((sp < 0.9 && wl < 2.2 && this.grounded) || this.stageT > 2.4) {
        this.stage = 1;
        this.stageT = 0;
        (this as any).q0 = this.shellPivot.quaternion.clone();
        body.fixedRotation = true;
        body.updateMassProperties();
        body.angularVelocity.setZero();
        body.velocity.x *= 0.2;
        body.velocity.z *= 0.2;
        body.quaternion.set(0, 0, 0, 1);
        body.linearDamping = 0.02;
        body.angularDamping = 0.9;
        this.yaw = this.yaw % (Math.PI * 2);
      }
    } else if (this.stage === 1) {
      const T = 0.65;
      const k = clamp(this.stageT / T, 0, 1);
      const e = 1 + 2.2 * Math.pow(k - 1, 3) + 1.4 * Math.pow(k - 1, 2);
      const target = _q.setFromEuler(_e.set(0, this.yaw, 0));
      this.shellPivot.quaternion.copy((this as any).q0).slerp(target, e);
      body.velocity.x *= Math.exp(-4 * dt);
      body.velocity.z *= Math.exp(-4 * dt);
      if (k >= 1) {
        this.stage = 2;
        this.stageT = 0;
        this.root.quaternion.setFromEuler(_e.set(0, this.yaw, 0));
        this.shellPivot.quaternion.identity();
        ctx.fx.dirt(_v.set(body.position.x, 0.05, body.position.z), "leaf", 1, 6);
        sfx.thud(0.5);
        this.squashV -= 1.6;
      }
    } else {
      this.retract = Math.max(0, this.retract - dt / 1.1);
      this.root.quaternion.setFromEuler(_e.set(0, this.yaw, 0));
      this.shellPivot.quaternion.identity();
      if (this.retract <= 0) {
        this.mode = "walk";
        this.stage = 0;
      }
    }
  }

  // ---------- morte ----------
  updateDeath(dt: number, ctx: Ctx) {
    this.dying += dt;
    const t = this.dying;
    this.stagger = 1;

    if (this.deathKind === "curl") {
      const k = clamp(t / 0.85, 0, 1);
      const ease = 1 - Math.pow(1 - k, 3);
      this.retract = Math.max(this.retract, ease * 0.9);
      this.flatten = Math.min(0.45, this.flatten + dt * 0.32);
      this.deathRoll = clamp(sm(0.25, 1.35, t) * 1.18, 0, 1.18) * this.deathRollDir;
      if (t < 1.1) {
        const trem = (1 - t / 1.1) * 0.008;
        this.shellPivot.position.x = this.model.shellCenter[0] + Math.sin(t * 75) * trem;
        if (Math.random() < dt * 16 * (1 - t / 1.2)) {
          _v.set(this.body.position.x + (Math.random() - 0.5) * 0.35, this.body.position.y, this.body.position.z + (Math.random() - 0.5) * 0.35);
          ctx.fx.drop(_v, _v2.set((Math.random() - 0.5) * 2.5, 0.8 + Math.random() * 1.8, (Math.random() - 0.5) * 2.5), 0.016 + Math.random() * 0.02, 0xbcd63a, 3.0);
        }
      }
      if (t < 3.0) {
        const pk = clamp(t / 2.6, 0, 1);
        ctx.env.stamp(this.body.position.x, this.body.position.z, 0.35 + pk * 0.85, 0, 0.75, 0.06 * (1 - pk * 0.65));
      }
      if (t > 2.2 && this.inWorld) {
        this.inWorldSet(ctx, false);
      }
      return;
    }

    if (this.mode === "ball" || this.mode === "extending") {
      this.body.angularDamping = 0.5;
    }
    if (t > 0.4 && !this.shattered) {
      const k = clamp((t - 0.4) / 1.1, 0, 1);
      if (this.mode === "walk" || this.mode === "retracting") {
        this.mode = "retracting";
        this.retract = Math.max(this.retract, k);
      }
      this.wet.uCrack.value = Math.max(this.wet.uCrack.value, 0.35 + 0.65 * k);
      this.shellPivot.position.x = this.model.shellCenter[0] + Math.sin(t * 90) * 0.004 * k;
      if (Math.random() < dt * 14 * k) {
        _v.set(this.body.position.x + (Math.random() - 0.5) * 0.4, this.body.position.y + 0.2 + Math.random() * 0.15, this.body.position.z + (Math.random() - 0.5) * 0.4);
        ctx.fx.spark(_v, _v2.set(Math.random() - 0.5, 1, Math.random() - 0.5).multiplyScalar(1.5), 0.04, 0xffe0a0, 0.3);
        ctx.fx.puff(_v, _v2.set(0, 0.3, 0), 0.1, 3, 0xd8d4a0, 0.3, 0.6, 2);
        if (Math.random() < 0.25) sfx.impact("shell");
      }
    }
    if (t > 1.5 && !this.shattered) this.shatter(ctx);
    if (this.shattered) {
      this.flatten = Math.min(1, this.flatten + dt * 0.7);
      this.retract = Math.max(0.45, this.retract - dt * 0.3);
      const k = clamp((t - 1.5) / 3, 0, 1);
      ctx.env.stamp(this.body.position.x, this.body.position.z, 0.25 + k * 0.9, 0, 0.4, 0.04 * (1 - k * 0.7));
      this.skinMat.roughness = 0.4;
      if (t > 3.2 && this.inWorld) {
        this.inWorldSet(ctx, false);
      }
    }
  }

  shatter(ctx: Ctx) {
    this.shattered = true;
    if (this === ctx.player || ctx.camera.position.distanceToSquared(this.body.position) < 22 * 22) sfx.crack();
    const frags = fragments(this.model);
    this.shell.updateWorldMatrix(true, false);
    this.gear.updateWorldMatrix(true, false);
    const center = _v3.set(this.body.position.x, this.body.position.y, this.body.position.z).clone();
    const fm = shellMaterial(this.wet, true);
    const gm = gearMaterial(this.wet);
    for (const f of frags) {
      const mesh = new THREE.Mesh(f.geo, f.kind === "shell" ? fm : gm);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const src = f.kind === "shell" ? this.shell : this.gear;
      const wp = f.centroid.clone();
      src.localToWorld(wp);
      mesh.scale.setScalar(S);
      mesh.position.copy(wp);
      src.getWorldQuaternion(mesh.quaternion);
      ctx.scene.add(mesh);
      const rad = clamp(f.radius * S * 0.55, 0.05, 0.22);
      const b = new CANNON.Body({ mass: 0.4 + rad * 3, material: ctx.env.phys.mObj, linearDamping: 0.15, angularDamping: 0.3 });
      b.addShape(new CANNON.Sphere(rad));
      b.position.set(wp.x, wp.y, wp.z);
      b.quaternion.set(mesh.quaternion.x, mesh.quaternion.y, mesh.quaternion.z, mesh.quaternion.w);
      const out = _v.copy(wp).sub(center);
      out.y = Math.max(out.y, 0.1);
      out.normalize();
      const sp = 2.2 + Math.random() * 2.8;
      b.velocity.set(out.x * sp, 2.2 + Math.random() * 3.2 + out.y * 2, out.z * sp);
      b.angularVelocity.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
      b.collisionFilterGroup = 2;
      b.collisionFilterMask = 1;
      b.allowSleep = true;
      b.sleepSpeedLimit = 0.2;
      b.sleepTimeLimit = 0.6;
      ctx.world.addBody(b);
      this.fragMeshes.push({ mesh, body: b, delay: 0 });
      (this.fragMeshes[this.fragMeshes.length - 1] as any).world = ctx.world;
    }
    this.shell.visible = false;
    this.gear.visible = false;
    this.innerCore.visible = false;
    this.torsoBridge.visible = false;
    this.retractedFoot.visible = false;
    this.mount.root.visible = false;
    ctx.fx.liquidSpray(center, new THREE.Vector3(0, 1, 0), 2.5, false);
    for (let i = 0; i < 14; i++) {
      ctx.fx.puff(center, _v2.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(2.2), 0.3, 4, i % 2 ? 0xcfc79a : 0x8a7a55, 0.45, 1.2 + Math.random(), 2);
    }
    for (let i = 0; i < 18; i++) ctx.fx.chunk(center, _v2.set(Math.random() - 0.5, Math.random(), Math.random() - 0.5).multiplyScalar(5), 0.02 + Math.random() * 0.03, 0xa0602a, 3);
    ctx.fx.flash(center, 12);
    ctx.shake(0.9);
    this.skinMat.roughness = 0.3;
  }

  // ---------- marcas no terreno ----------
  leaveMarks(dt: number, ctx: Ctx, t: number) {
    const env = ctx.env;
    const b = this.body;
    const tr = this.terrainNow;
    const spd = this.speed;
    if (!this.alive && !this.shattered) return;
    this.stampT -= dt;
    const gh = env.groundHeight(b.position.x, b.position.z);
    const ground = (this.grounded || b.position.y - this.R - gh < 0.08) && !this.onWall;
    if (this.mode === "ball" || (this.mode === "extending" && this.stage === 0)) {
      if (ground && this.stampT <= 0 && spd > 0.4) {
        this.stampT = 0.03;
        const depth = 0.18 + tr.mud * 0.6 + tr.sand * 0.3 + tr.water * 0.2;
        env.stamp(b.position.x, b.position.z, this.R * 0.5, depth, 0.7);
        if (spd > 2 && Math.random() < dt * 20) {
          const dir = _v3.set(-b.velocity.x, 0, -b.velocity.z).normalize();
          ctx.fx.dirt(_v.set(b.position.x, gh + 0.04, b.position.z), tr.sand > 0.4 ? "sand" : tr.mud > 0.3 ? "mud" : "leaf", 1.2 + spd * 0.25, 1 + Math.floor(spd / 5), dir);
        }
      }
      return;
    }
    if (this.mode === "walk" && this.retract < 0.05 && ground) {
      if (this.stampT <= 0 && (spd > 0.12 || this.stagger > 0) && b.position.y - this.R - gh < 0.22) {
        this.stampT = 0.04;
        const sx = Math.sin(this.yaw),
          sz = Math.cos(this.yaw);
        const depth = 0.06 + tr.mud * 0.55 + tr.sand * 0.28 + tr.water * 0.15;
        for (const off of [-0.5, -0.25, 0.05, 0.35]) {
          env.stamp(b.position.x + sx * off * S, b.position.z + sz * off * S, 0.13 * S * (off > 0.2 ? 0.85 : 1), depth, 0.9);
        }
        if (spd > 0.5 && Math.random() < dt * 8 * (tr.mud + tr.sand)) {
          const side = Math.random() < 0.5 ? -1 : 1;
          const dxp = b.position.x + sx * -0.2 * S + sz * side * 0.2 * S;
          const dzp = b.position.z + sz * -0.2 * S - sx * side * 0.2 * S;
          _v.set(dxp, env.groundHeight(dxp, dzp) + 0.04, dzp);
          ctx.fx.dirt(_v, tr.sand > tr.mud ? "sand" : "mud", 0.6, 2);
        }
      }
      if (spd > 0.1 && !this.climbing) {
        const nearTrail = this.controlled || ctx.camera.position.distanceToSquared(b.position) < 24 * 24;
        if (nearTrail) {
          const wd = 0.17 * S;
          const ty = Math.max(env.groundHeight(b.position.x, b.position.z) + 0.008, b.position.y - this.R + 0.006);
          this.trail.add(b.position.x - Math.sin(this.yaw) * 0.3 * S, b.position.z - Math.cos(this.yaw) * 0.3 * S, Math.sin(this.yaw), Math.cos(this.yaw), ty, wd);
        }
        this.rollSnd -= dt;
        if (tr.mud > 0.4 && this.rollSnd <= 0 && this === ctx.player) {
          this.rollSnd = 0.45;
          sfx.squelch();
        }
      }
    }
    void t;
  }

  // ---------- animação procedural ----------
  animate(dt: number, ctx: Ctx, input: Input | null, aimPoint: THREE.Vector3 | null, t: number) {
    const b = this.body;
    const sp = this.speed;
    const sK = clamp(sp / 2.6, 0, 1.4) * (this.mode === "walk" ? 1 : 0);
    this.locoPh += dt * (2.2 + sp * 2.5 + (this.climbing ? 1.8 : 0));
    this.swayPh += dt * (1.7 + sp * 0.9);

    const kS = 120,
      cS = 11;
    this.squashV += (-kS * this.squash - cS * this.squashV) * dt;
    this.squash += this.squashV * dt;
    this.squash = clamp(this.squash, -0.4, 0.4);
    const kT = 55,
      cT = 6;
    this.tiltV.x += (-kT * this.tilt.x - cT * this.tiltV.x) * dt;
    this.tiltV.y += (-kT * this.tilt.y - cT * this.tiltV.y) * dt;
    this.tilt.x += this.tiltV.x * dt;
    this.tilt.y += this.tiltV.y * dt;

    const fx = Math.sin(this.yaw),
      fz = Math.cos(this.yaw);
    const aF = this.acc.x * fx + this.acc.z * fz;
    const aL = this.acc.x * fz - this.acc.z * fx;
    this.lean.x += (clamp(-aF * 0.015, -0.1, 0.1) - this.lean.x) * (1 - Math.exp(-6 * dt));
    this.lean.y += (clamp(aL * 0.013, -0.09, 0.09) - this.lean.y) * (1 - Math.exp(-6 * dt));

    // Posição & orientação exata pela base ortonormal (surfNormal, surfFwd) — ZERO atravessamento!
    const lowering = this.flatten * 0.02;
    const physical = this.mode === "ball" || (this.mode === "extending" && this.stage < 2);
    const up = this.surfNormal;

    if (physical) {
      this.root.position.set(b.position.x, b.position.y - this.R - lowering, b.position.z);
      this.root.quaternion.identity();
    } else {
      // Raiz encostada exatamente na superfície (chão, tronco, pedra ou árvore!)
      const rx = b.position.x - up.x * (this.R + lowering);
      const ry = b.position.y - up.y * (this.R + lowering);
      const rz = b.position.z - up.z * (this.R + lowering);
      this.root.position.set(rx, ry, rz);

      // Base ortonormal direita [X = cross(up, fwd), Y = up, Z = fwd]
      const zAxis = _v.copy(this.surfFwd).normalize();
      const xAxis = _v2.crossVectors(up, zAxis);
      if (xAxis.lengthSq() < 1e-4) xAxis.set(1, 0, 0);
      else xAxis.normalize();
      const yAxis = _v3.crossVectors(zAxis, xAxis).normalize();
      _m4.makeBasis(xAxis, yAxis, zAxis);
      this.root.quaternion.setFromRotationMatrix(_m4);
      if (this.deathRoll !== 0) {
        _q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.deathRoll);
        this.root.quaternion.multiply(_q);
      }
      if (this.mode === "extending" && this.stage === 2) {
        this.root.quaternion.setFromEuler(_e.set(0, this.yaw, 0));
      }
    }

    // Gravidade local no casco: quando o caracol ergue a frente antes de chegar numa árvore/tronco
    // OU sobe verticalmente na casca, o casco pesado se inclina naturalmente para baixo/trás!
    const invRootQ = _q2.copy(this.root.quaternion).invert();
    const downLocal = _v.copy(WORLD_DOWN).applyQuaternion(invRootQ);
    // downLocal.z < 0 quando apontando para cima -> inclina casco para trás/baixo (+X pitch local)!
    const gravShellDroopPitch = clamp(Math.max(0, -downLocal.z) * 0.42 + this.approachK * 0.34, 0, 0.56);
    const gravShellDroopRoll = clamp(downLocal.x * 0.22, -0.25, 0.25);

    const swayTgtX = clamp(-aF * 0.022 + Math.sin(this.locoPh * 0.55) * (0.016 + 0.032 * sK) + gravShellDroopPitch, -0.28, 0.62);
    const swayTgtZ = clamp(aL * 0.02 - this.yawRate * 0.038 + Math.sin(this.swayPh) * (0.018 + 0.044 * sK) + gravShellDroopRoll, -0.32, 0.32);
    const kSh = 22,
      cSh = 4.5;
    this.shellSwayV.x += (-kSh * (this.shellSway.x - swayTgtX) - cSh * this.shellSwayV.x) * dt;
    this.shellSwayV.y += (-kSh * (this.shellSway.y - swayTgtZ) - cSh * this.shellSwayV.y) * dt;
    this.shellSway.x = clamp(this.shellSway.x + this.shellSwayV.x * dt, -0.35, 0.65);
    this.shellSway.y = clamp(this.shellSway.y + this.shellSwayV.y * dt, -0.35, 0.35);
    this.shellBob = Math.sin(this.locoPh) * (0.004 + 0.008 * sK) + Math.sin(t * 1.6 + this.id) * 0.0025;

    if (!physical) {
      if (this.stage === 1 && this.mode === "extending") {
        /* controlado em updateExtending */
      } else {
        this.shellPivot.rotation.set(this.tilt.x + this.lean.x + this.shellSway.x, 0, this.tilt.y + this.lean.y + this.shellSway.y);
      }
    }
    const sq = 1 + this.squash;
    if (physical) {
      this.shellPivot.scale.set(1, 1, 1);
      this.root.scale.set(S / Math.sqrt(sq), S * sq, S / Math.sqrt(sq));
    } else {
      this.root.scale.setScalar(S);
      this.shellPivot.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
    }
    // Casco sempre bem encaixado sobre o corpo contínuo (zero vão visível!)
    const midSpine = clamp(this.spineY[3], -0.04, 0.07);
    this.shellPivot.position.y = this.model.shellCenter[1] + this.shellBob + midSpine * 0.65 - this.approachK * 0.018;
    // Ponte muscular do tronco se oculta apenas quando o caracol está 100% recolhido em modo bola
    const bridgeShow = this.retract < 0.85 && !this.shattered;
    this.torsoBridge.visible = bridgeShow;
    if (bridgeShow) {
      const bScale = 1 - sm(0.4, 0.88, this.retract) * 0.55;
      this.torsoBridge.scale.set(bScale, bScale, bScale);
      this.torsoBridge.position.y = this.model.shellCenter[1] * 0.48 + midSpine * 0.5;
    }

    // Parte de baixo recolhida dentro da abertura do casco
    const underShow = sm(0.32, 0.85, this.retract);
    if (underShow > 0.01 && !this.shattered) {
      this.retractedFoot.visible = true;
      const sc = 0.55 + underShow * 0.48;
      const pulse = this.alive ? 1 + Math.sin(t * 2.4 + this.id) * 0.025 : 1;
      this.retractedFoot.scale.set(sc * pulse, sc * (0.7 + underShow * 0.35), sc * pulse);
      this.retractedFoot.position.y = -this.model.shellSize[1] * (0.31 + 0.04 * (1 - underShow));
    } else {
      this.retractedFoot.visible = false;
    }

    // Antenas com física secundária + curiosidade na escalada + perseguição ao caracol mais próximo
    const lxA = this.acc.x * fz - this.acc.z * fx;
    const lzA = this.acc.x * fx + this.acc.z * fz;
    const tgtL = _v.set(-lxA * 0.011, 0.0, -lzA * 0.013 - this.fwdSpeed * 0.01);
    const droop = sm(0.0, 0.32, this.retract);
    const fall = this.flatten * 0.7;
    const climbProbe = (this.climbing ? 0.032 : 0) + this.approachK * 0.055;
    const nw = this.nearWeight * (1 - droop);
    tgtL.x += Math.sin(t * 1.4 + this.id) * 0.014 + this.nearTrackX * 0.068 * nw + this.bodyBend * 0.028;
    tgtL.y += Math.cos(t * 1.0 + this.id * 2) * 0.009 - droop * 0.11 - fall * 0.1 + climbProbe + (0.018 + this.nearTrackY * 0.045) * nw;
    tgtL.z += Math.sin(t * 1.2 + this.id * 3) * 0.011 - droop * 0.05 + climbProbe * 0.85 + Math.max(0, this.nearTrackZ) * 0.052 * nw;
    this.antL.step(dt, tgtL, 68, 7.2);
    const tgtR = _v2.copy(tgtL);
    tgtR.x += Math.sin(t * 1.9 + this.id * 5) * 0.013 + this.nearTrackX * 0.012 * nw;
    tgtR.y += Math.sin(t * 1.3 + this.id) * 0.006;
    tgtR.z += Math.cos(t * 0.9 + 1.3) * 0.01;
    this.antR.step(dt, tgtR, 60, 6.6);
    const tgtJ = _v3.set(Math.sin(t * 3.1) * 0.01 + this.nearTrackX * 0.015 * nw, Math.cos(t * 2.3) * 0.006, -this.fwdSpeed * 0.006 + nw * 0.012);
    this.lowJ.step(dt, tgtJ, 120, 9, 0.04);

    // LOD + visibilidade por distância para alto FPS mesmo com 20 caracóis!
    this.normalTick++;
    const cp = ctx.camera.position, bpz = this.body.position;
    const cd2 = (cp.x - bpz.x) ** 2 + (cp.z - bpz.z) ** 2;
    const nearSkin = this.controlled || cd2 < 24 * 24;
    const shadowOn = this.controlled || cd2 < 14 * 14;
    if (this.skin.castShadow !== shadowOn) {
      this.skin.castShadow = this.shell.castShadow = this.gear.castShadow = shadowOn;
    }
    this.mount.root.visible = this.alive && (this.controlled || cd2 < 32 * 32);
    this.gear.visible = this.controlled || cd2 < 26 * 26;
    this.innerCore.visible = this.torsoBridge.visible = this.controlled || cd2 < 20 * 20;

    if (this.mount.root.visible) {
      this.animateWeapon(dt, ctx, input, aimPoint);
    }

    // Oclusão de contato realista colando o caracol no chão / tronco
    const csMat = this.contactShadow.material as THREE.MeshBasicMaterial;
    if (cd2 < 28 * 28 && !this.shattered) {
      this.contactShadow.visible = true;
      const retractK = this.retract;
      if (this.onWall && this.hasSurfHit) {
        this.contactShadow.position.copy(this.surfPos).addScaledVector(this.surfNormal, 0.006);
        this.contactShadow.quaternion.setFromUnitVectors(WORLD_UP, this.surfNormal);
        this.contactShadow.scale.set(1.45 * S, 1, 2.2 * S);
        csMat.opacity = 0.72 * (1 - this.flatten * 0.4);
      } else {
        const gh = ctx.env.groundHeight(bpz.x, bpz.z);
        const airH = Math.max(0, bpz.y - this.R - gh);
        const fadeH = clamp(1 - airH * 1.4, 0.06, 1);
        this.contactShadow.position.set(bpz.x, gh + 0.006, bpz.z);
        this.contactShadow.rotation.set(0, this.yaw, 0);
        const spread = 1 + airH * 0.9;
        this.contactShadow.scale.set(1.42 * S * spread, 1, (2.25 - retractK * 0.85) * S * spread);
        csMat.opacity = 0.78 * fadeH * (this.alive ? 1 : 0.65);
      }
    } else {
      this.contactShadow.visible = false;
    }

    const lodN = cd2 > 45 * 45 ? 24 : cd2 > 24 * 24 ? 12 : 4;
    if (this.controlled || (nearSkin && (sK > 0.05 || this.squishT > 0 || this.retract > 0 || this.climbing || this.approachK > 0.02)) || this.normalTick % lodN === 0) {
      this.deformSkin(dt, t, sK);
    }

    const hidden = this.retract > 0.96 && this.alive;
    this.skin.visible = !hidden;

    const exposed = this.alive && this.retract < 0.55;
    this.proxies[1].layers.set(exposed ? 1 : 2);
    this.proxies[2].layers.set(exposed ? 1 : 2);
    this.proxies[3].layers.set(exposed ? 1 : 2);
    if (this.alive) this.proxies[0].layers.set(1);

    for (const f of this.fragMeshes) {
      f.mesh.position.set(f.body.position.x, f.body.position.y, f.body.position.z);
      f.mesh.quaternion.set(f.body.quaternion.x, f.body.quaternion.y, f.body.quaternion.z, f.body.quaternion.w);
    }
  }

  animateWeapon(dt: number, ctx: Ctx, input: Input | null, aimPoint: THREE.Vector3 | null) {
    const m = this.mount;
    const w = this.weapon;
    const fold = sm(0.25, 0.8, this.retract);
    let target: THREE.Vector3 | null = aimPoint;
    if (!target && this.alive && this.mode === "walk" && ctx.player && ctx.player !== this && ctx.player.alive) {
      target = _v3.set(ctx.player.body.position.x, ctx.player.body.position.y + 0.10, ctx.player.body.position.z);
    }
    m.root.updateWorldMatrix(true, false);
    let yawT = this.aimYaw,
      pitchT = 0.12;
    if (target && fold < 0.2 && this.alive) {
      w.muzzle.updateWorldMatrix(true, false);
      const mp = _v.setFromMatrixPosition(w.muzzle.matrixWorld);
      _v2.copy(target).sub(mp);
      if (_v2.lengthSq() < 1.2) {
        _v2.copy(ctx.camera.getWorldDirection(_v3));
      }
      _v2.normalize();
      _m4.copy(m.root.matrixWorld).invert();
      _v2.transformDirection(_m4);
      yawT = Math.atan2(_v2.x, _v2.z);
      pitchT = Math.asin(clamp(_v2.y, -1, 1));
    } else if (!target || !this.alive) {
      pitchT = 0.1;
      yawT = this.aimYaw * 0.98;
    }
    if (fold > 0.01) {
      const toYaw = Math.PI;
      yawT = this.aimYaw + angDiff(this.aimYaw, toYaw) * Math.min(1, fold * 2.2);
      pitchT = this.aimPitch * (1 - Math.min(1, fold * 2.5));
    }
    pitchT = clamp(pitchT, -0.35, 1.15);
    const dY = angDiff(this.aimYaw, yawT);
    const maxStep = (fold > 0.01 ? 7 : 11) * dt;
    const alpha = 1 - Math.exp(-(this.controlled ? 26 : 8) * dt);
    this.aimYaw += clamp(dY * alpha, -maxStep, maxStep);
    this.aimPitch += clamp((pitchT - this.aimPitch) * alpha, -maxStep, maxStep);
    m.yaw.rotation.y = this.aimYaw;
    let reloadK = 0;
    if (this.reloadT > 0) {
      const p = 1 - this.reloadT / this.spec.reload;
      reloadK = Math.sin(clamp(p, 0, 1) * Math.PI);
    }
    m.pitch.rotation.x = -this.aimPitch + reloadK * 0.35 + this.recoilT * 0.055 * settings.recoil * this.spec.kick;
    m.lift.position.y = -fold * 0.34;
    const sc = 1 - fold * 0.8;
    m.lift.scale.set(sc, sc, sc);
    m.lid.scale.set(Math.max(0.001, sm(0.55, 0.95, this.retract)), 1, Math.max(0.001, sm(0.55, 0.95, this.retract)));
    this.recoilT = Math.max(0, this.recoilT - dt * 9);
    this.boltT = Math.max(0, this.boltT - dt * 8);
    this.pumpT = Math.max(0, this.pumpT - dt * 2.4);
    w.group.position.z = -this.recoilT * 0.055 * settings.recoil * this.spec.kick;
    w.group.position.y = -reloadK * 0.04;
    if (w.bolt) w.bolt.position.z = w.boltBase - Math.sin(Math.min(1, this.boltT) * Math.PI * 0.5) * w.boltTravel * (this.boltT > 0 ? 1 : 0);
    if (w.pump) {
      const pk = this.pumpT > 0 ? Math.sin(this.pumpT * Math.PI) : 0;
      w.pump.position.z = w.pumpBase - pk * 0.11;
    }
    if (w.mag) {
      w.mag.position.copy(w.magBase);
      w.mag.position.y -= reloadK * 0.16;
    }
    if (w.barrels && this.alive) {
      (this as any).spin = ((this as any).spin ?? 0) + (this.flashT > 0 || this.cooldown > 0.02 ? dt * 38 : 0) * (this.cooldown > 0 ? 1 : 0.2);
      w.barrels.rotation.z = (this as any).spin;
    }
    this.flashT = Math.max(0, this.flashT - dt);
    w.flash.visible = this.flashT > 0;
    for (const hm of w.heatMats) hm.emissiveIntensity = clamp(this.heat, 0, 1.2) * 1.6;
    if (this.heat > 0.55 && Math.random() < dt * 14 * (this.heat - 0.4)) {
      w.muzzle.updateWorldMatrix(true, false);
      _v.setFromMatrixPosition(w.muzzle.matrixWorld);
      ctx.fx.puff(_v, _v2.set(0, 0.5, 0), 0.07, 4, 0xcccccc, 0.18, 1.2, 1.2, -0.3);
    }

    // ---- Reflexo realista do sol passando pelas lentes da mira em 3ª pessoa! ----
    const hideOwnInAds = this.controlled && hud.adsProgress > 0.3;
    for (const gl of w.lensGlints) {
      if (hideOwnInAds || fold > 0.35 || !this.alive) {
        gl.sprite.visible = false;
        continue;
      }
      gl.anchor.updateWorldMatrix(true, false);
      const lp = _v.setFromMatrixPosition(gl.anchor.matrixWorld);
      const lq = _q.setFromRotationMatrix(gl.anchor.matrixWorld);
      const nWorld = _v2.copy(gl.localNormal).applyQuaternion(lq).normalize();
      const toCam = _v3.copy(ctx.camera.position).sub(lp);
      const dist = toCam.length();
      if (dist < 0.05) {
        gl.sprite.visible = false;
        continue;
      }
      toCam.divideScalar(dist);
      const facing = nWorld.dot(toCam);
      if (facing < 0.08) {
        gl.sprite.visible = false;
        continue;
      }
      // Reflexo solar suave e realista (aparece apenas quando o sol incide próximo ao ângulo de reflexão da lente!)
      const half = _v4.copy(SUN_DIR).add(toCam).normalize();
      const spec = Math.pow(Math.max(0, nWorld.dot(half)), 26);
      const graze = Math.pow(Math.max(0, nWorld.dot(half)), 7);
      const intensity = clamp(spec * 0.55 + graze * 0.08 * facing, 0, 0.42);
      if (intensity < 0.025) {
        gl.sprite.visible = false;
        continue;
      }
      gl.sprite.visible = true;
      (gl.sprite.material as THREE.SpriteMaterial).opacity = intensity;
      const scG = gl.baseScale * (0.65 + intensity * 0.8) * clamp(1 + dist * 0.025, 1, 1.6);
      gl.sprite.scale.set(scG * 1.2, scG * 0.9, 1);
    }
    void input;
    void weaponMats;
  }

  // ---------- deformação orgânica 7-pontos (ZERO clipping + cabeça erguendo antes de encostar!) ----------
  deformSkin(dt: number, t: number, sK: number) {
    const sw = this.sw;
    const p = this.skinPos;
    const base = sw.base;
    const n = this.model.skin.n;
    const stretch =
      clamp(this.fwdSpeed * 0.015 + (this.stagger > 0 ? -0.035 : 0), -0.06, 0.07) +
      this.squash * 0.2 +
      this.climbStretch * 0.55;
    const zN = sw.zN;
    const hy = this.headYaw,
      hp = this.headPitch;
    const cyaw = Math.cos(hy),
      syaw = Math.sin(hy);
    const cp = Math.cos(hp),
      spn = Math.sin(hp);
    const R = this.retract;
    const aL = this.antL.p,
      aR = this.antR.p,
      lj = this.lowJ.p;
    const yb = 0.27;
    const antShrink = sm(0.0, 0.3, R);
    const flat = this.flatten;
    const fl = this.flinch;
    const yc = this.model.shellCenter[1];
    const px = 0,
      py = yc - this.model.shellSize[1] * 0.34,
      pz = 0.05;
    const fin = 0.16;
    const phase = this.locoPh * 2.6;
    const swp = this.swayPh;
    const breath = Math.sin(t * 1.8 + this.id) * 0.004;

    const spine = this.spineY;
    const appK = this.approachK;
    const cStretch = this.climbStretch;

    const sqT = this.squishT;
    const sqOsc = sqT > 0.005 ? Math.sin(sqT * 24) * sqT * 0.042 : 0;
    const sqX = this.squishLocal.x,
      sqY = this.squishLocal.y,
      sqZ = this.squishLocal.z;

    for (let i = 0; i < n; i++) {
      const bx = base[i * 3],
        by = base[i * 3 + 1],
        bz = base[i * 3 + 2];
      const u = sw.u[i];
      let x = bx,
        y = by,
        z = bz;

      // 1) Alongamento elástico natural (estica a frente ao subir/apoiar!)
      const frontStretch = stretch + cStretch * sm(0.42, 0.96, u) * 0.38;
      z += z * frontStretch;
      const thin = 1 - clamp(frontStretch * 0.4, -0.1, 0.22);
      x *= thin;
      y -= y * frontStretch * 0.22;

      const wf = sw.wFoot[i];

      // 2) Ondas peristálticas do pé ao deslizar/escalar
      const waveAmp = Math.max(sK, this.climbing || this.onWall ? 0.9 : 0);
      if (waveAmp > 0.001) {
        const ph = u * 13 - phase;
        z += Math.sin(ph) * 0.012 * waveAmp * wf;
        y += (0.5 + 0.5 * Math.cos(ph)) * 0.007 * waveAmp * wf;
        x += Math.sin(swp + u * 3.2) * 0.016 * waveAmp * (1 - u) * (0.4 + wf * 0.6);
      }
      y += breath * (1 - wf);

      // 3) Curvatura natural em arco do corpo ao virar para andar
      if (Math.abs(this.bodyBend) + Math.abs(this.tailLag) > 0.005) {
        const uC = u - 0.46;
        const angBend = uC >= 0 ? this.bodyBend * Math.pow(uC / 0.54, 1.35) * 0.72 : -this.tailLag * Math.pow(-uC / 0.46, 1.4) * 0.55;
        const cb = Math.cos(angBend),
          sb = Math.sin(angBend);
        const rx = x,
          rz = z;
        x = rx * cb + rz * sb;
        z = -rx * sb + rz * cb;
      }

      // 4) Onda gelatinosa ao levar tiro no corpo mole
      if (sqT > 0.005) {
        const distSq = (x - sqX) * (x - sqX) + (y - sqY) * (y - sqY) + (z - sqZ) * (z - sqZ);
        const falloff = Math.exp(-distSq * 14);
        const dent = sqT * 0.055 * falloff;
        x += (x - sqX) * sqOsc * falloff * 3.2 - Math.sign(x || 1) * dent * 0.4;
        y += sqOsc * falloff - dent * 0.5;
        z += (z - sqZ) * sqOsc * falloff * 2.0;
      }

      // 5) Cabeça
      const wh = sw.wHead[i];
      if (wh > 0) {
        const a = hy * wh,
          ca = wh === 1 ? cyaw : Math.cos(a),
          sa = wh === 1 ? syaw : Math.sin(a);
        const dx = x,
          dz = z - zN;
        x = dx * ca + dz * sa;
        z = -dx * sa + dz * ca + zN;
        if (hp !== 0) {
          const b = hp * wh;
          const cb = wh === 1 ? cp : Math.cos(b),
            sb = wh === 1 ? spn : Math.sin(b);
          const dy = y - 0.14,
            dz2 = z - zN;
          y = 0.14 + dy * cb - dz2 * sb;
          z = zN + dy * sb + dz2 * cb;
        }
        y -= fl * 0.036 * wh;
      }

      // 6) Antenas superiores
      const wa = sw.wAnt[i];
      if (wa > 0.001) {
        const sh = 1 - 0.8 * antShrink * wa;
        y = yb + (y - yb) * sh;
        const a = sw.side[i] < 0 ? aR : aL;
        const w2 = wa * wa;
        x += a.x * w2;
        y += a.y * w2;
        z += a.z * w2;
      }

      // 7) Antenas inferiores / lábios
      const wl = sw.wLow[i];
      if (wl > 0.001) {
        x += lj.x * wl * (sw.side[i] < 0 ? 1 : -1);
        y += lj.y * wl;
        z += lj.z * wl;
      }

      // 8) CONFORMAÇÃO SUAVE 7-PONTOS SOBRE O OBJETO (sem pontas ou esticamento exagerado!) + ANTECIPAÇÃO ERGUENDO A CABEÇA!
      if (R < 0.45 && this.alive) {
        const fu = clamp(u, 0, 1) * (SPINE_N - 1);
        const i0 = Math.min(SPINE_N - 2, Math.floor(fu));
        const frac = fu - i0;
        const surfH = spine[i0] * (1 - frac) + spine[i0 + 1] * frac;

        // Antes de chegar na parede/árvore/tronco: a frente ergue suavemente apoiando na superfície!
        let rearUp = 0;
        if (appK > 0.01 && u > 0.48) {
          const rk = Math.pow(sm(0.48, 1.0, u), 1.35) * appK;
          rearUp = rk * 0.17;
          z += rk * 0.055;
        }

        // Elevação suave contínua (sem clamp duro por vértice que gerava pontas pontudas!)
        y += surfH + rearUp;
      }

      // 9) Recolhimento para dentro da abertura inferior do casco
      let q = R * 1.72 - (1 - u) * 0.52 + fl * 0.38 * sw.wHead[i];
      q = q < 0 ? 0 : q > 1 ? 1 : q;
      if (q > 0) {
        const e = q * q * (3 - 2 * q);
        const tx = px + (x - px) * fin,
          ty = py + (y - py) * fin,
          tz = pz + (z - pz) * fin;
        x += (tx - x) * e;
        y += (ty - y) * e;
        z += (tz - z) * e;
        const mid = Math.sin(e * Math.PI) * 0.025 * (1 - u * 0.4);
        y += mid;
      }

      // 10) Morte
      if (flat > 0) {
        y *= 1 - 0.72 * flat;
        x *= 1 + 0.42 * flat;
        z *= 1 + 0.12 * flat;
      }

      p[i * 3] = x;
      p[i * 3 + 1] = y;
      p[i * 3 + 2] = z;
    }
    const geo = this.skin.geometry;
    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    if (this.controlled || this.normalTick % 2 === 0) {
      geo.computeVertexNormals();
    }
    void dt;
  }

  dispose(ctx: Ctx) {
    ctx.scene.remove(this.root);
    ctx.scene.remove(this.contactShadow);
    (this.contactShadow.material as THREE.Material).dispose();
    this.trail.dispose(ctx.scene);
    this.clearFragments();
    if (this.inWorld) ctx.world.removeBody(this.body);
  }
}
