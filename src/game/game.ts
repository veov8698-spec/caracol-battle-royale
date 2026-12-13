import * as THREE from "three";
import * as CANNON from "cannon-es";
import { Env, SIZE, SUN_DIR } from "./env";
import { FX } from "./fx";
import { Snail, Ctx, Hit, Input, KillInfo, ProjectileSpawn, S } from "./snail";
import { Post } from "./post";
import { api, hud, KillCalloutId, KillEvent, settings, WEAPON_NAMES } from "./store";
import { initAudio, sfx } from "./audio";
import { WeaponType, SPECS } from "./weapons";
import { Frogs, Frog } from "./frogs";
import { REGISTRY, inHouse, inGarden } from "../scene/layout";
import { streamZ, streamHalfW, forestness } from "../scene/terrain";

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const angDiff = (a: number, b: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
void SIZE;

type CalloutMeta = {
  title: string;
  subtitle: string;
  accent: string;
  glow: string;
  flash: [number, number, number];
  hitStop: number;
};

const CALLOUT_META: Record<KillCalloutId, CalloutMeta> = {
  first_blood: { title: "FIRST BLOOD", subtitle: "PRIMEIRO SANGUE", accent: "#ff2a2a", glow: "rgba(255,34,34,0.65)", flash: [1.0, 0.1, 0.08], hitStop: 0.08 },
  headshot: { title: "HEADSHOT!", subtitle: "EXECUÇÃO NA CABEÇA", accent: "#ff3b1f", glow: "rgba(255,140,24,0.7)", flash: [1.0, 0.25, 0.05], hitStop: 0.085 },
  double_kill: { title: "DOUBLE KILL", subtitle: "ABATE DUPLO · ×2", accent: "#ff5c1c", glow: "rgba(255,92,28,0.68)", flash: [1.0, 0.32, 0.06], hitStop: 0.075 },
  triple_kill: { title: "TRIPLE KILL", subtitle: "MASSACRE TRIPLO · ×3", accent: "#ff2640", glow: "rgba(255,28,72,0.78)", flash: [1.0, 0.12, 0.2], hitStop: 0.095 },
  quad_kill: { title: "QUAD KILL", subtitle: "ANIQUILAÇÃO QUÁDRUPLA · ×4", accent: "#ffaa00", glow: "rgba(255,60,15,0.88)", flash: [1.0, 0.55, 0.06], hitStop: 0.12 },
  one_shot: { title: "ONE SHOT · ONE KILL", subtitle: "UM TIRO · UM ABATE", accent: "#ffd038", glow: "rgba(255,208,56,0.72)", flash: [1.0, 0.72, 0.16], hitStop: 0.09 },
  long_range: { title: "LONG RANGE KILL", subtitle: "ABATE A LONGA DISTÂNCIA", accent: "#38e8ff", glow: "rgba(56,232,255,0.6)", flash: [0.2, 0.85, 1.0], hitStop: 0.065 },
  sniper_eliminated: { title: "SNIPER ELIMINATED", subtitle: "ATIRADOR ABATIDO", accent: "#ff4f4f", glow: "rgba(255,70,70,0.62)", flash: [0.95, 0.2, 0.2], hitStop: 0.07 },
  precision_kill: { title: "PRECISION KILL", subtitle: "ABATE DE PRECISÃO", accent: "#facc15", glow: "rgba(250,204,21,0.62)", flash: [1.0, 0.78, 0.14], hitStop: 0.065 },
  clean_shot: { title: "CLEAN SHOT", subtitle: "TIRO LIMPO NO CORPO", accent: "#a3e635", glow: "rgba(163,230,53,0.62)", flash: [0.6, 0.95, 0.2], hitStop: 0.055 },
  hostile_down: { title: "HOSTILE DOWN", subtitle: "HOSTIL ABATIDO", accent: "#f97316", glow: "rgba(249,115,22,0.6)", flash: [1.0, 0.36, 0.08], hitStop: 0.05 },
  target_eliminated: { title: "TARGET ELIMINATED", subtitle: "ALVO ELIMINADO", accent: "#ef4444", glow: "rgba(239,68,68,0.58)", flash: [0.92, 0.18, 0.14], hitStop: 0.05 },
};

type HitPopup = {
  el: HTMLElement;
  world: THREE.Vector3;
  vy: number;
  vx: number;
  life: number;
  maxLife: number;
};

type SnailBar = {
  el: HTMLElement;
  fill: HTMLElement;
  lag: HTMLElement;
  bracket: HTMLElement;
  s: Snail;
  lagPct: number;
  hitFlash: number;
  hidden?: boolean;
  color?: string;
  text?: string;
};

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, 1, 0.035, 1400);
  world = new CANNON.World();
  env!: Env;
  fx!: FX;
  post!: Post;
  snails: Snail[] = [];
  player!: Snail;
  ctx!: Ctx;
  raycaster = new THREE.Raycaster();
  rayList: THREE.Object3D[] = [];
  keys = new Set<string>();
  mouse = { left: false, right: false, leftEdge: false, x: 0.5, y: 0.5, over: false };
  started = false;
  yaw = 0;
  pitch = 0.14;
  focus = new THREE.Vector3();
  // Câmera próxima envolvente bem rente ao caracol pequeno (~18 cm) abaixo das gramas!
  camDist = 0.31;
  shoulder = 0.060;
  camRoll = 0;
  camSwayVelX = 0;
  camSwayVelY = 0;
  scopeSwayX = 0;
  scopeSwayY = 0;
  wasAiming = false;
  fov = 62;
  shakeAmt = 0;
  speedFx = 0;
  hurtAmt = 0;
  killFlashAmt = 0;
  killFlashCol = new THREE.Color(1, 0.16, 0.08);
  hitStopT = 0;
  aimPoint = new THREE.Vector3();
  time = 0;
  last = 0;
  raf = 0;
  fpsAcc = 0;
  fpsN = 0;
  hudT = 0;
  locked = false;
  disposed = false;
  groundCM!: CANNON.ContactMaterial;
  bars: SnailBar[] = [];
  popups: HitPopup[] = [];
  ramCd = new Map<string, number>();
  impactCd = 0;
  zoomK = 0;
  hitCount = 0;
  msgTimer: ReturnType<typeof setTimeout> | null = null;
  calloutTimer: ReturnType<typeof setTimeout> | null = null;
  // Estado de abates brutais e combo
  matchKills = 0;
  comboCount = 0;
  comboTimer = 0;
  killIdSeq = 0;

  cssHost: HTMLElement;
  frogs!: Frogs;
  zone!: THREE.Mesh;
  matchTime = 0;
  zoneTick = 0;
  hudSnailsT = 0;
  qualityLevel = 2;
  perfAcc = 0;
  perfN = 0;
  perfGood = 0;
  private _im = new THREE.Matrix4();
  // Pool de projéteis balísticos reais (com gravidade, arrasto, rastro curvo e ricochete)
  private projectiles: (ProjectileSpawn & { active: boolean; life: number; idx: number; ricocheted: boolean; smokeT: number })[] = [];
  private pPrev = new THREE.Vector3();
  private pSeg = new THREE.Vector3();
  private pDir = new THREE.Vector3();
  private shadowFrame = 0;

  constructor(public container: HTMLElement, public overlay: HTMLElement, cssHost?: HTMLElement) {
    this.cssHost = cssHost ?? overlay;
    const w = container.clientWidth || window.innerWidth,
      h = container.clientHeight || window.innerHeight;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.15));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.cursor = "none";
    this.camera.aspect = w / h;
    this.camera.layers.set(0);

    // ---- física ----
    const world = this.world;
    world.gravity.set(0, -9.82, 0);
    world.allowSleep = true;
    world.broadphase = new CANNON.SAPBroadphase(world);
    (world.solver as any).iterations = 8;
    (world.solver as any).tolerance = 0.001;
    world.defaultContactMaterial.contactEquationStiffness = 1e7;
    world.defaultContactMaterial.contactEquationRelaxation = 3;
    const mGround = new CANNON.Material("ground"),
      mSnail = new CANNON.Material("snail"),
      mWalk = new CANNON.Material("walk"),
      mObj = new CANNON.Material("obj");
    this.groundCM = new CANNON.ContactMaterial(mGround, mSnail, { friction: 0.6, restitution: 0.05, contactEquationStiffness: 1e7, contactEquationRelaxation: 3 });
    world.addContactMaterial(this.groundCM);
    world.addContactMaterial(new CANNON.ContactMaterial(mWalk, mGround, { friction: 0.0, restitution: 0.0, contactEquationStiffness: 1e7, contactEquationRelaxation: 3 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mWalk, mObj, { friction: 0.02, restitution: 0.08, contactEquationStiffness: 1e7, contactEquationRelaxation: 3 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mWalk, mSnail, { friction: 0.05, restitution: 0.2 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mWalk, mWalk, { friction: 0.05, restitution: 0.1 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mSnail, mObj, { friction: 0.45, restitution: 0.28, contactEquationStiffness: 1e7, contactEquationRelaxation: 3 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mObj, mGround, { friction: 0.55, restitution: 0.2 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mObj, mObj, { friction: 0.4, restitution: 0.2 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mSnail, mSnail, { friction: 0.2, restitution: 0.3 }));

    this.env = new Env(this.scene, { world, mObj, mGround });
    this.env.setEnv(this.renderer);
    this.buildZone();
    this.fx = new FX(this.scene);
    this.fx.groundH = this.env.groundHeight;
    this.fx.onCasingLand = () => sfx.casing();

    const self = this;
    this.ctx = {
      fx: this.fx,
      env: this.env,
      world,
      scene: this.scene,
      camera: this.camera,
      snails: this.snails,
      player: null,
      mSnail,
      mWalk,
      time: 0,
      raycast: (o, d, ex, max) => self.raycast(o, d, ex, max),
      raycastEnv: (o, d, max) => self.raycastEnv(o, d, max),
      spawnProjectile: (p) => self.spawnProjectile(p),
      shake: (a) => (self.shakeAmt = Math.max(self.shakeAmt, a)),
      onKill: (info) => self.onKill(info),
      hitMarker: (kill, zone, point, dmg, victim) => {
        self.hitCount++;
        hud.hit = self.hitCount;
        hud.hitZone = zone;
        hud.hitKill = kill;
        sfx.hitTick(zone, kill);
        self.spawnHitPopup(point, dmg, zone, kill);
        const bar = self.bars.find((b) => b.s === victim);
        if (bar) bar.hitFlash = 1.0;
        if (!kill) {
          hud.message = zone === "head" ? "CRÍTICO · CABEÇA" : zone === "shell" ? "CASCO BLINDADO" : "";
          if (self.msgTimer) clearTimeout(self.msgTimer);
          if (hud.message) {
            self.msgTimer = setTimeout(() => {
              hud.message = "";
            }, 950);
          }
        }
      },
      hurtFlash: (a) => (self.hurtAmt = Math.max(self.hurtAmt, a)),
    };

    // ---- 14 caracóis (~18 cm) espalhados pelo mapa gigante (campo, horta, riacho e mata) ----
    this.frogs = new Frogs(this.scene, this.env, 10);
    const WEAPONS: WeaponType[] = ["assault", "shotgun", "mg", "sniper"];
    const spawns = this.pickSpawns(14);
    spawns.forEach((pos, i) => {
      const hue = (i * 0.137) % 1;
      const tint = i === 0 ? new THREE.Color(1, 1, 1) : new THREE.Color().setHSL(hue, 0.18, 0.62).multiplyScalar(1.5);
      const s = new Snail(i, i % 2, i === 0 ? "VOCÊ" : `RIVAL-${String(i).padStart(2, "0")}`, tint, this.ctx, new THREE.Vector3(pos[0], 0, pos[1]), i === 0 ? "assault" : WEAPONS[(i + (i >> 2)) % 4]);
      this.snails.push(s);
    });
    this.ctx.hitFrog = (f: Frog, point: THREE.Vector3) => {
      if (this.frogs.hit_(f)) {
        this.fx.dirt(point, "mud", 1.8, 12);
        hud.frogsKilled = this.frogs.killed;
        hud.message = "SAPO ABATIDO";
        if (this.msgTimer) clearTimeout(this.msgTimer);
        this.msgTimer = setTimeout(() => (hud.message = ""), 900);
      }
    };
    this.player = this.snails[0];
    this.player.controlled = true;
    this.ctx.player = this.player;
    this.yaw = this.player.yaw - Math.PI;
    this.focus.set(this.player.body.position.x, this.player.body.position.y + 0.10, this.player.body.position.z);
    this.rebuildRayList();
    this.buildBars();

    // pós-processamento
    this.post = new Post(this.renderer, this.scene, this.camera, w, h);
    this.setQuality(2);

    (window as any).__game = this;
    (window as any).__settings = settings;
    (window as any).__hud = hud;
    this.bindEvents();
    this.bindApi();
    this.updateHudSnails();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- distribuição inicial dos caracóis ----------
  pickSpawns(n: number): [number, number][] {
    const out: [number, number][] = [[-1.5, 13.5]];
    let seed = 20240;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const valid = (x: number, z: number) => {
      if (Math.hypot(x, z) > 58) return false;
      if (inHouse(x, z, 1.5) || inGarden(x, z, 0.6)) return false;
      const tr = this.env.terrain(x, z);
      if (tr.water > 0.12 || Math.abs(z - streamZ(x)) < streamHalfW(x) + 1.6) return false;
      const e = 0.8, gh = this.env.groundHeight;
      if (Math.hypot(gh(x + e, z) - gh(x - e, z), gh(x, z + e) - gh(x, z - e)) > 0.9) return false;
      for (const t of REGISTRY) {
        if (t.scale.x < 0.001 || (t.type !== "tree" && t.type !== "rock")) continue;
        if ((t.x - x) ** 2 + (t.z - z) ** 2 < (t.r + 1.4) ** 2) return false;
      }
      for (const b of this.env.blockers) if ((b.x - x) ** 2 + (b.z - z) ** 2 < (b.r + 1.4) ** 2) return false;
      for (const o of out) if ((o[0] - x) ** 2 + (o[1] - z) ** 2 < 10 * 10) return false;
      return true;
    };
    // 1/3 dos caracóis nascem dentro da mata, o resto espalhado na zona ativa (ação intensa mesmo em 14cm!)
    let forestWanted = 6;
    for (let i = 1; i < n; i++) {
      const ang0 = (i / (n - 1)) * Math.PI * 2 + rnd() * 0.3;
      let placed = false;
      for (let k = 0; k < 160 && !placed; k++) {
        const ang = ang0 + (rnd() - 0.5) * (0.3 + k * 0.02);
        const wantForest = forestWanted > 0 && i % 3 === 0;
        const r = wantForest ? 24 + rnd() * 18 : 5 + rnd() * 24;
        const x = 2 + Math.cos(ang) * r, z = 6 + Math.sin(ang) * r;
        if (wantForest && forestness(x, z) < 0.4) continue;
        if (valid(x, z)) {
          out.push([x, z]);
          if (wantForest) forestWanted--;
          placed = true;
        }
      }
      if (!placed) {
        for (let k = 0; k < 400 && !placed; k++) {
          const x = (rnd() * 2 - 1) * 56, z = (rnd() * 2 - 1) * 56;
          if (valid(x, z)) {
            out.push([x, z]);
            placed = true;
          }
        }
      }
    }
    return out;
  }

  // ---------- zona de tempestade (battle royale) ----------
  static ZONE = { cx: 2, cz: 6, r0: 64, steps: [{ hold: 50, to: 44, shrink: 45, dmg: 2 }, { hold: 35, to: 28, shrink: 40, dmg: 4 }, { hold: 30, to: 16, shrink: 35, dmg: 7 }, { hold: 25, to: 7, shrink: 30, dmg: 11 }] };

  zoneState(t: number) {
    const Z = Game.ZONE;
    let r = Z.r0, time = t;
    for (let i = 0; i < Z.steps.length; i++) {
      const st = Z.steps[i];
      if (time < st.hold) return { r, shrinking: false, idx: i, left: st.hold - time, dmg: Z.steps[Math.max(0, i - 1)].dmg * (i === 0 ? 0.5 : 1) };
      time -= st.hold;
      if (time < st.shrink) {
        const k = time / st.shrink;
        return { r: r + (st.to - r) * k, shrinking: true, idx: i, left: st.shrink - time, dmg: st.dmg };
      }
      time -= st.shrink;
      r = st.to;
    }
    return { r, shrinking: false, idx: Z.steps.length, left: 0, dmg: Z.steps[Z.steps.length - 1].dmg + 3 };
  }

  buildZone() {
    const g = new THREE.CylinderGeometry(1, 1, 70, 96, 1, true);
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: `uniform float uTime; varying vec2 vUv;
        void main(){ float h = 1.0 - vUv.y; float bands = 0.65 + 0.35*sin(vUv.x*180.0 + uTime*1.5 + vUv.y*6.0);
          float a = (0.10 + 0.5*pow(1.0 - vUv.y, 3.0)) * bands; gl_FragColor = vec4(vec3(1.0,0.22,0.12)*a, 1.0); }`,
    });
    this.zone = new THREE.Mesh(g, m);
    this.zone.position.set(Game.ZONE.cx, 15, Game.ZONE.cz);
    this.zone.frustumCulled = false;
    this.zone.renderOrder = 5;
    this.scene.add(this.zone);
  }

  updateZone(dt: number) {
    const st = this.zoneState(this.matchTime);
    this.zone.scale.set(st.r, 1, st.r);
    (this.zone.material as THREE.ShaderMaterial).uniforms.uTime.value = this.time;
    this.zone.visible = st.r < 63;
    hud.zoneR = st.r;
    hud.zoneShrinking = st.shrinking;
    const sec = Math.ceil(st.left);
    hud.zoneTxt = st.idx >= Game.ZONE.steps.length && !st.shrinking ? "ZONA FINAL" : `${st.shrinking ? "ZONA FECHANDO" : "PRÓXIMA ZONA"} ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    this.zoneTick -= dt;
    if (this.zoneTick > 0) return;
    this.zoneTick = 1;
    const Z = Game.ZONE;
    for (const s of this.snails) {
      if (!s.alive) continue;
      const out = Math.hypot(s.body.position.x - Z.cx, s.body.position.z - Z.cz) > st.r;
      if (s === this.player) hud.zoneOut = out;
      if (!out || st.idx === 0 && !st.shrinking && st.r > 60) continue;
      (s as any).zoneHitAt = this.time;
      s.damage(this.ctx, st.dmg, new THREE.Vector3(s.body.position.x, s.body.position.y + 0.3, s.body.position.z), new THREE.Vector3(0, 1, 0), "body", 0.1);
      if (s === this.player) this.hurtAmt = Math.max(this.hurtAmt, 0.5);
    }
  }

  // ---------- IA de batalha: cada caracol caça o inimigo mais próximo ----------
  battleAI(s: Snail, dt: number) {
    if (s.mode !== "walk" || !s.alive) return;
    s.aiThink -= dt;
    const Z = Game.ZONE;
    const st = this.zoneState(this.matchTime);
    const sx = s.body.position.x, sz = s.body.position.z;
    if (s.aiThink <= 0) {
      s.aiThink = 0.45 + Math.random() * 0.35;
      let best: Snail | null = null, bd = 1e9;
      for (const o of this.snails) {
        if (o === s || !o.alive) continue;
        const d = Math.hypot(o.body.position.x - sx, o.body.position.z - sz);
        if (d < bd && d < 36) {
          bd = d;
          best = o;
        }
      }
      s.aiTarget = best;
      const zd = Math.hypot(sx - Z.cx, sz - Z.cz);
      const range = s.wtype === "sniper" ? 26 : s.wtype === "assault" ? 16 : s.wtype === "mg" ? 13 : 7;
      s.aiHold = false;
      s.aiGoal = null;
      s.aiPace = 0.7;
      (s as any).aiLos = false;
      if (zd > st.r - 4) {
        s.aiGoal = new THREE.Vector2(Z.cx + (Math.random() - 0.5) * 6, Z.cz + (Math.random() - 0.5) * 6);
        s.aiPace = 1;
      } else if (best) {
        const from = new THREE.Vector3(sx, s.body.position.y + 0.08, sz);
        const tp = new THREE.Vector3(best.body.position.x, best.body.position.y + 0.06, best.body.position.z);
        const dir = tp.clone().sub(from);
        const dist = dir.length();
        dir.normalize();
        const h = dist < range + 6 ? this.raycast(from, dir, s, dist + 0.5) : null;
        const los = dist < 3 || (!!h && h.snail === best);
        (s as any).aiLos = los;
        if (los && dist < range) {
          s.aiHold = dist > Math.max(3.2, range * 0.35);
          if (!s.aiHold) {
            // muito perto: afasta em arco
            const a = Math.atan2(sx - best.body.position.x, sz - best.body.position.z) + s.aiStrafe * 0.9;
            s.aiGoal = new THREE.Vector2(sx + Math.sin(a) * 3, sz + Math.cos(a) * 3);
            s.aiPace = 0.5;
          }
          if (Math.random() < 0.2) s.aiStrafe *= -1;
        } else {
          s.aiGoal = new THREE.Vector2(best.body.position.x, best.body.position.z);
          s.aiPace = 0.75;
        }
      } else {
        s.aiGoal = null; // vaga pela região
      }
    }
    const t = s.aiTarget;
    if (t && t.alive && (s as any).aiLos) {
      const dx = t.body.position.x - sx, dz = t.body.position.z - sz;
      const dd = Math.hypot(dx, dz);
      s.yaw += clamp(angDiff(s.yaw, Math.atan2(dx, dz)), -2.4 * dt, 2.4 * dt);
      s.aiFire -= dt;
      const facing = Math.abs(angDiff(s.yaw, Math.atan2(dx, dz))) < 0.35;
      const range = s.wtype === "sniper" ? 32 : s.wtype === "assault" ? 21 : s.wtype === "mg" ? 17 : 9;
      if (s.aiFire <= 0 && s.stagger <= 0 && facing && dd < range) {
        const aim = new THREE.Vector3(t.body.position.x, t.body.position.y + 0.06, t.body.position.z);
        s.tryFire(this.ctx, aim, 1.6 + dd * 0.07 + (t === this.player ? 0.6 : 0));
        s.aiFire = s.wtype === "mg" || s.wtype === "assault" ? 0.12 + Math.random() * 0.16 : 1.1 + Math.random() * 0.9;
        if ((s.wtype === "mg" || s.wtype === "assault") && Math.random() < 0.07) s.aiFire = 0.9 + Math.random();
      }
    }
  }

  // ---------- qualidade adaptativa (sombras SEMPRE ativas + nitidez garantida em todos os níveis!) ----------
  setQuality(level: number) {
    this.qualityLevel = level;
    hud.quality = level;
    const dpr = window.devicePixelRatio || 1;
    const pr = [0.92, 1.0, 1.0, Math.min(dpr, 1.2)][level];
    this.renderer.setPixelRatio(Math.min(dpr, pr));
    const cw = this.container.clientWidth || window.innerWidth;
    const ch = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(cw, ch);
    this.post.setSize(cw, ch);
    settings.post = level >= 3;
    this.env.sun.castShadow = true;
    const smSize = level >= 3 ? 2048 : level >= 2 ? 1536 : 1024;
    if (this.env.sun.shadow.mapSize.x !== smSize) {
      this.env.sun.shadow.mapSize.set(smSize, smSize);
      this.env.sun.shadow.map?.dispose();
      this.env.sun.shadow.map = null;
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  adaptQuality(rawDt: number) {
    this.perfAcc += rawDt;
    this.perfN++;
    if (this.perfAcc < 3.0) return;
    const fps = this.perfN / this.perfAcc;
    this.perfAcc = 0;
    this.perfN = 0;
    if (fps < 24 && this.qualityLevel > 0) {
      this.setQuality(this.qualityLevel - 1);
      this.perfGood = 0;
    } else if (fps > 45 && this.qualityLevel < 3) {
      if (++this.perfGood >= 3) {
        this.setQuality(this.qualityLevel + 1);
        this.perfGood = 0;
      }
    } else this.perfGood = 0;
  }

  // ---------- raycast ----------
  rebuildRayList() {
    this.rayList = [...this.env.props];
    for (const s of this.snails) this.rayList.push(...s.proxies);
    if (this.frogs) this.rayList.push(...this.frogs.proxies);
  }

  /** normal da face no mundo — considera a matriz da instância (árvores instanciadas!) */
  private hitNormal(h: THREE.Intersection): THREE.Vector3 {
    const n = h.face ? h.face.normal.clone() : new THREE.Vector3(0, 1, 0);
    const o = h.object as THREE.InstancedMesh;
    if (o.isInstancedMesh && h.instanceId !== undefined) {
      o.getMatrixAt(h.instanceId, this._im);
      n.transformDirection(this._im);
    }
    return n.transformDirection(h.object.matrixWorld);
  }

  private envKind(o: THREE.Object3D): Hit["kind"] {
    const k = o.userData.kind;
    return k === "ground" ? "ground" : k === "wood" ? "wood" : k === "rock" ? "rock" : "other";
  }

  raycast(o: THREE.Vector3, d: THREE.Vector3, exclude?: Snail, max = 150): Hit | null {
    this.raycaster.set(o, d);
    this.raycaster.far = max;
    this.raycaster.near = 0.02;
    this.raycaster.layers.set(1);
    const hits = this.raycaster.intersectObjects(this.rayList, false);
    let best: Hit | null = null;
    for (const h of hits) {
      const sn = h.object.userData.snail as Snail | undefined;
      if (sn && sn === exclude) continue;
      if (sn && !sn.alive) continue;
      const frog = h.object.userData.frog as Frog | undefined;
      const kind: Hit["kind"] = sn ? "snail" : frog ? "frog" : this.envKind(h.object);
      best = { point: h.point.clone(), normal: this.hitNormal(h), dist: h.distance, kind, snail: sn, zone: h.object.userData.zone, object: h.object };
      break;
    }
    const obs = this.env.rayObstacles(o, d, best ? best.dist : max);
    if (obs) best = { point: obs.point, normal: obs.normal, dist: obs.dist, kind: obs.kind, object: this.env.groundMesh };
    const g = this.env.rayGround(o, d, best ? best.dist : max);
    if (g) return { point: g.point, normal: g.normal, dist: g.dist, kind: "ground", object: this.env.groundMesh };
    return best;
  }

  raycastEnv(o: THREE.Vector3, d: THREE.Vector3, max = 4): Hit | null {
    this.raycaster.set(o, d);
    this.raycaster.far = max;
    this.raycaster.near = 0.02;
    this.raycaster.layers.set(1);
    const hits = this.raycaster.intersectObjects(this.env.props, false);
    let best: Hit | null = null;
    for (const h of hits) {
      best = { point: h.point.clone(), normal: this.hitNormal(h), dist: h.distance, kind: this.envKind(h.object), object: h.object };
      break;
    }
    const obs = this.env.rayObstacles(o, d, best ? best.dist : max);
    if (obs) best = { point: obs.point, normal: obs.normal, dist: obs.dist, kind: obs.kind, object: this.env.groundMesh };
    const g = this.env.rayGround(o, d, best ? best.dist : max);
    if (g) return { point: g.point, normal: g.normal, dist: g.dist, kind: "ground", object: this.env.groundMesh };
    return best;
  }

  // ---------- sistema balístico físico (trajetória curva, queda por gravidade e ricochetes) ----------
  spawnProjectile(p: ProjectileSpawn) {
    let slot = this.projectiles.find((x) => !x.active);
    if (!slot) {
      if (this.projectiles.length < this.fx.nHead) {
        slot = { ...p, active: true, life: 0, idx: this.projectiles.length, ricocheted: false, smokeT: 0 };
        this.projectiles.push(slot);
      } else {
        slot = this.projectiles[0];
        Object.assign(slot, p, { active: true, life: 0, ricocheted: false, smokeT: 0 });
      }
    } else {
      Object.assign(slot, p, { active: true, life: 0, ricocheted: false, smokeT: 0 });
    }
    this.fx.setBulletHead(slot.idx, slot.pos, slot.vel, slot.width, slot.headLen);
  }

  clearProjectiles() {
    for (const p of this.projectiles) {
      if (p.active) {
        p.active = false;
        this.fx.setBulletHead(p.idx, p.pos, p.vel, 0, 0);
      }
    }
  }

  updateProjectiles(dt: number) {
    if (this.projectiles.length === 0) return;
    const sub = dt > 0.02 ? 2 : 1;
    const hdt = dt / sub;
    const camP = this.camera.position;

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p.active) continue;
      let hitDone = false;

      for (let s = 0; s < sub && p.active; s++) {
        p.life += hdt;
        if (p.life >= p.maxLife || p.pos.y < -10) {
          p.active = false;
          this.fx.setBulletHead(p.idx, p.pos, p.vel, 0, 0);
          break;
        }
        this.pPrev.copy(p.pos);
        // Arrasto aerodinâmico + gravidade real
        const damp = Math.exp(-p.drag * hdt * 2.4);
        p.vel.multiplyScalar(damp);
        p.vel.y -= p.gravity * hdt;
        p.pos.addScaledVector(p.vel, hdt);

        this.pSeg.copy(p.pos).sub(this.pPrev);
        const segLen = this.pSeg.length();
        if (segLen < 1e-4) continue;
        this.pDir.copy(this.pSeg).divideScalar(segLen);

        const hit = this.raycast(this.pPrev, this.pDir, p.owner, segLen + 0.015);
        if (hit) {
          this.fx.trailSeg(this.pPrev, hit.point, p.width, p.tailLife, p.color);
          const speed = p.vel.length();
          const graze = Math.abs(this.pDir.dot(hit.normal));
          // Ricochete realista em ângulo rasante sobre pedra ou madeira
          if (!p.ricocheted && p.wtype !== "shotgun" && (hit.kind === "rock" || hit.kind === "wood") && graze < 0.28 && speed > 18) {
            p.ricocheted = true;
            p.vel.reflect(hit.normal).multiplyScalar(0.56);
            p.vel.x += (Math.random() - 0.5) * 3.5;
            p.vel.y += 1.2 + Math.random() * 2.0;
            p.vel.z += (Math.random() - 0.5) * 3.5;
            p.pos.copy(hit.point).addScaledVector(hit.normal, 0.025);
            p.spec = { dmg: p.spec.dmg * 0.48, impulse: p.spec.impulse * 0.45 };
            for (let spk = 0; spk < 5; spk++) {
              this.fx.spark(
                hit.point,
                new THREE.Vector3(
                  hit.normal.x * 2.2 + (Math.random() - 0.5) * 3.2,
                  hit.normal.y * 2.2 + 0.8 + Math.random() * 2.0,
                  hit.normal.z * 2.2 + (Math.random() - 0.5) * 3.2
                ),
                0.055,
                0xffcc66,
                0.24
              );
            }
            if (camP.distanceToSquared(hit.point) < 26 * 26) sfx.impact(hit.kind === "rock" ? "rock" : "wood");
            continue;
          }
          p.owner.applyHit(this.ctx, hit, this.pDir.clone(), p.spec, p.isAiming);
          p.active = false;
          this.fx.setBulletHead(p.idx, hit.point, this.pDir, 0, 0);
          hitDone = true;
          break;
        }

        // Rastro luminoso contínuo que evidencia o arco físico da bala no ar
        this.fx.trailSeg(this.pPrev, p.pos, p.width, p.tailLife, p.color);

        // Sutil fio de vapor supersônico em tiros de sniper ou disparos próximos à câmera
        p.smokeT -= hdt;
        if (p.smokeT <= 0 && (p.wtype === "sniper" || camP.distanceToSquared(p.pos) < 16 * 16)) {
          p.smokeT = p.wtype === "sniper" ? 0.026 : 0.052;
          this.fx.puff(p.pos, new THREE.Vector3(0, 0.04, 0), p.wtype === "sniper" ? 0.016 : 0.01, 1.8, 0xd9d4c4, p.wtype === "sniper" ? 0.14 : 0.07, 0.36, 2.2, -0.02);
        }
      }

      if (p.active && !hitDone) {
        this.fx.setBulletHead(p.idx, p.pos, p.vel, p.width, p.headLen);
      }
    }
  }

  // ---------- eventos / entrada ----------
  handlers: [EventTarget, string, (e: any) => void, any?][] = [];
  on(t: EventTarget, ev: string, fn: (e: any) => void, opt?: any) {
    t.addEventListener(ev, fn, opt);
    this.handlers.push([t, ev, fn, opt]);
  }

  bindEvents() {
    const canvas = this.renderer.domElement;
    this.on(window, "keydown", (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "SELECT") return;
      if (e.repeat) {
        if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
        return;
      }
      this.started = true;
      this.keys.add(e.code);
      initAudio();
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(e.code)) e.preventDefault();
      if (e.code === "KeyC") this.controlled().toggleRetract();
      if (e.code === "KeyR") this.controlled().reload();
      if (e.code === "KeyQ") api.next();
      if (e.code === "Enter" && (!this.controlled().alive || hud.phase !== "playing")) api.restartAll();
      if (e.code === "Digit1") api.setWeapon("sniper");
      if (e.code === "Digit2") api.setWeapon("assault");
      if (e.code === "Digit3") api.setWeapon("shotgun");
      if (e.code === "Digit4") api.setWeapon("mg");
    });
    this.on(window, "keyup", (e: KeyboardEvent) => this.keys.delete(e.code));
    this.on(window, "blur", () => {
      this.keys.clear();
      this.mouse.left = this.mouse.right = false;
    });
    this.on(canvas, "mousedown", (e: MouseEvent) => {
      initAudio();
      if (!this.locked) canvas.requestPointerLock?.()?.catch?.(() => {});
      // O primeiro clique apenas inicia e captura o mouse, sem disparar tiro acidental!
      if (!this.started) {
        this.started = true;
        initAudio();
        return;
      }
      if (e.button === 0) {
        this.mouse.left = true;
        this.mouse.leftEdge = true;
      }
      if (e.button === 2) this.mouse.right = true;
    });
    this.on(window, "mouseup", (e: MouseEvent) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });
    this.on(canvas, "contextmenu", (e: Event) => e.preventDefault());
    this.on(canvas, "mouseenter", () => (this.mouse.over = true));
    this.on(canvas, "mouseleave", () => (this.mouse.over = false));
    this.on(document, "pointerlockchange", () => {
      this.locked = document.pointerLockElement === canvas;
      hud.locked = this.locked;
      canvas.style.cursor = "none";
    });
    this.on(document, "pointerlockerror", () => {
      hud.freeLook = true;
    });
    this.on(window, "mousemove", (e: MouseEvent) => {
      this.mouse.x = e.clientX / window.innerWidth;
      this.mouse.y = e.clientY / window.innerHeight;
      const free = !this.locked && this.mouse.over;
      if (this.locked || free) {
        const k = 0.0022 * settings.sens * (this.zoomK > 0.5 ? (this.controlled().wtype === "sniper" ? 0.36 : 0.56) : 1);
        this.yaw -= e.movementX * k;
        this.pitch = clamp(this.pitch + e.movementY * k, -0.58, 1.18);
        // paralaxe orgânica da luneta + balanço suave da câmera
        this.camSwayVelX = clamp(this.camSwayVelX + e.movementX * 0.0005, -0.06, 0.06);
        this.camSwayVelY = clamp(this.camSwayVelY + e.movementY * 0.0005, -0.06, 0.06);
      }
    });
    this.on(window, "resize", () => this.resize());
    this.on(window, "wheel", (e: WheelEvent) => {
      if (this.mouse.over) this.camDist = clamp(this.camDist + e.deltaY * 0.0008, 0.16, 1.35);
    });
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth,
      h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post.setSize(w, h);
  }

  controlled() {
    return this.snails.find((s) => s.controlled) ?? this.player;
  }

  // ---------- API do painel ----------
  bindApi() {
    api.select = (i: number) => {
      const s = this.snails[i];
      if (!s) return;
      this.snails.forEach((x) => (x.controlled = false));
      s.controlled = true;
      this.player = s;
      this.ctx.player = s;
      if (s.mode === "walk" || s.mode === "retracting") this.yaw = s.yaw - Math.PI;
      this.focus.set(s.body.position.x, 0.8, s.body.position.z);
      this.updateHudSnails();
    };
    api.next = () => {
      const i = this.snails.findIndex((s) => s.controlled);
      api.select((i + 1) % this.snails.length);
    };
    api.setWeapon = (t: WeaponType) => {
      this.controlled().setWeapon(t);
      this.updateHudSnails();
    };
    api.setWeaponAll = (t: WeaponType) => {
      this.snails.forEach((s) => s.setWeapon(t));
      this.updateHudSnails();
    };
    api.restart = () => {
      const s = this.controlled();
      s.reset();
      s.inWorldSet(this.ctx, true);
      this.yaw = s.yaw - Math.PI;
    };
    api.restartTarget = (i: number) => {
      const s = this.snails[i];
      s.reset();
      s.inWorldSet(this.ctx, true);
    };
    api.restartTargets = () => {
      this.matchTime = 0;
      hud.phase = "playing";
      this.snails.forEach((s) => {
        if (!s.controlled) {
          s.reset();
          s.inWorldSet(this.ctx, true);
        }
      });
      this.env.resetDynamic();
      this.fx.clearAll();
    this.clearProjectiles();
      this.matchKills = 0;
      this.comboCount = 0;
      this.comboTimer = 0;
      hud.streak = 0;
      hud.killFeed = [];
    };
    api.restartAll = () => {
      this.matchTime = 0;
      hud.phase = "playing";
      hud.zoneOut = false;
      this.snails.forEach((s) => {
        s.reset();
        s.inWorldSet(this.ctx, true);
      });
      this.env.resetDynamic();
      this.fx.clearAll();
    this.clearProjectiles();
      this.yaw = this.controlled().yaw - Math.PI;
      this.matchKills = 0;
      this.comboCount = 0;
      this.comboTimer = 0;
      hud.streak = 0;
      hud.killFeed = [];
    };
    api.testCallout = (id: KillCalloutId) => {
      initAudio();
      this.triggerKillBanner(id, {
        victim: this.snails[1] ?? this.controlled(),
        killer: this.controlled(),
        zone: id === "headshot" ? "head" : "body",
        dist: id === "long_range" ? 18.4 : 9.2,
        weapon: this.controlled().wtype,
        oneShot: id === "one_shot",
        cleanShot: id === "clean_shot",
        aiming: id === "precision_kill",
      });
    };
    api.anim = (name: string, idx?: number) => {
      const s = idx !== undefined ? this.snails[idx] : this.controlled();
      if (!s || (!s.alive && name !== "restart")) return;
      switch (name) {
        case "hit":
          s.damage(this.ctx, 12, new THREE.Vector3(s.body.position.x, s.body.position.y + 0.15, s.body.position.z + 0.25), new THREE.Vector3(-Math.sin(s.yaw), 0, -Math.cos(s.yaw)), "body", 4);
          s.hp = Math.min(s.maxHp, s.hp + 12 * 1.55);
          break;
        case "shellhit":
          s.damage(this.ctx, 16, new THREE.Vector3(s.body.position.x, s.body.position.y + 0.35, s.body.position.z), new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw)), "shell", 5);
          break;
        case "antennae":
          s.antL.v.set((Math.random() - 0.5) * 6, 3, -5);
          s.antR.v.set((Math.random() - 0.5) * 6, 3, -5);
          s.lowJ.v.set(2, 1, -2);
          break;
        case "jump":
          if (s.grounded && s.jumpPre <= 0) s.jumpPre = 0.14;
          break;
        case "fire":
          s.cooldown = 0;
          s.tryFire(this.ctx, null, 1);
          break;
        case "retract":
          s.toggleRetract();
          break;
        case "death":
          s.damage(this.ctx, 9999, new THREE.Vector3(s.body.position.x, s.body.position.y + 0.2, s.body.position.z + 0.2), new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw)), "body", 6, this.controlled());
          break;
        case "shatter":
          s.damage(this.ctx, 9999, new THREE.Vector3(s.body.position.x, s.body.position.y + 0.35, s.body.position.z), new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw)), "shell", 6, this.controlled(), { forceShatter: true });
          break;
        case "reload":
          s.reload();
          break;
      }
    };
  }

  // ---------- sistema brutal de abates + falas reais sincronizadas ----------
  onKill(info: KillInfo) {
    this.updateHudSnails();
    const zoneDeath = info.killer === undefined && this.time - ((info.victim as any).zoneHitAt ?? -99) < 0.4;
    const byPlayer = info.killer === this.player || (info.killer === undefined && !zoneDeath);
    if (!byPlayer || info.victim === this.player) return;

    this.matchKills++;
    if (this.comboTimer > 0) this.comboCount++;
    else this.comboCount = 1;
    this.comboTimer = 6.5;
    hud.streak = this.matchKills;

    // Classifica o abate para escolher a fala e efeito visual mais épicos e coerentes!
    let primary: KillCalloutId;
    let secondary: KillCalloutId | null = null;

    if (this.comboCount >= 4) {
      primary = "quad_kill";
    } else if (this.comboCount === 3) {
      primary = "triple_kill";
    } else if (this.comboCount === 2) {
      primary = "double_kill";
      if (info.zone === "head") secondary = "headshot";
    } else if (this.matchKills === 1) {
      primary = "first_blood";
      if (info.zone === "head") secondary = "headshot";
      else if (info.oneShot) secondary = "one_shot";
    } else if (info.oneShot && info.weapon === "sniper") {
      primary = "one_shot";
    } else if (info.zone === "head") {
      primary = "headshot";
    } else if (info.oneShot) {
      primary = "one_shot";
    } else if (info.victim.wtype === "sniper") {
      primary = "sniper_eliminated";
    } else if (info.dist >= 12.2) {
      primary = "long_range";
    } else if (info.aiming && (info.weapon === "sniper" || info.weapon === "assault")) {
      primary = "precision_kill";
    } else if (info.cleanShot) {
      primary = "clean_shot";
    } else {
      primary = this.matchKills % 2 === 0 ? "hostile_down" : "target_eliminated";
    }

    this.triggerKillBanner(primary, info, secondary);
  }

  triggerKillBanner(callout: KillCalloutId, info: KillInfo, secondary: KillCalloutId | null = null) {
    const meta = CALLOUT_META[callout];
    sfx.announce(callout, true);
    if (secondary && secondary !== callout) sfx.announce(secondary, false);

    // Efeitos viscerais sincronizados na tela: flash de borda, tremor, micro hit-stop dramático!
    this.killFlashAmt = 1.0;
    this.killFlashCol.setRGB(meta.flash[0], meta.flash[1], meta.flash[2]);
    this.hitStopT = Math.max(this.hitStopT, meta.hitStop);
    this.shakeAmt = Math.max(this.shakeAmt, callout === "quad_kill" || callout === "headshot" ? 1.15 : 0.72);

    const distStr = info.dist > 0.5 ? ` · ${info.dist.toFixed(1)}m` : "";
    const ev: KillEvent = {
      id: ++this.killIdSeq,
      callout,
      title: meta.title,
      subtitle: `${meta.subtitle}${callout === "long_range" ? distStr : ""}`,
      accent: meta.accent,
      glow: meta.glow,
      victim: info.victim.name,
      killer: info.killer?.name ?? this.player.name,
      weapon: info.ram ? "ABALROAMENTO" : WEAPON_NAMES[info.weapon] ?? info.weapon,
      dist: Math.round(info.dist * 10) / 10,
      headshot: info.zone === "head",
      combo: this.comboCount,
      ts: performance.now(),
    };

    hud.activeCallout = ev;
    hud.killFeed = [ev, ...hud.killFeed].slice(0, 5);
    if (this.calloutTimer) clearTimeout(this.calloutTimer);
    this.calloutTimer = setTimeout(() => {
      if (hud.activeCallout?.id === ev.id) hud.activeCallout = null;
    }, 2600);
  }

  // ---------- hit popups flutuantes em cima dos caracóis ----------
  spawnHitPopup(point: THREE.Vector3, dmg: number, zone: "body" | "head" | "shell", kill: boolean) {
    const el = document.createElement("div");
    const isHead = zone === "head";
    const isShell = zone === "shell";
    const color = kill ? "#ff3b2f" : isHead ? "#ffd83b" : isShell ? "#94b8d8" : "#d9f94e";
    const tag = kill
      ? isHead
        ? "☠ CRÍTICO"
        : "☠ ABATE"
      : isHead
        ? "CRÍTICO"
        : isShell
          ? "🛡 CASCO"
          : "💧";
    el.style.cssText = `position:absolute;left:0;top:0;pointer-events:none;will-change:transform,opacity;font-family:ui-monospace,monospace;font-weight:900;text-align:center;white-space:nowrap;color:${color};text-shadow:0 2px 6px rgba(0,0,0,0.95),0 0 12px ${color}80;letter-spacing:0.06em;transform-origin:center bottom;`;
    el.innerHTML = `<div style="font-size:${isHead || kill ? 15 : isShell ? 11 : 13}px;line-height:1">${tag} <span style="font-size:${isHead || kill ? 17 : 14}px">-${Math.max(1, dmg)}</span></div>`;
    this.overlay.appendChild(el);
    this.popups.push({
      el,
      world: point.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.32, (Math.random() - 0.5) * 0.2)),
      vy: isHead || kill ? 1.5 : 1.05,
      vx: (Math.random() - 0.5) * 0.45,
      life: kill || isHead ? 1.05 : 0.78,
      maxLife: kill || isHead ? 1.05 : 0.78,
    });
  }

  updatePopups(dt: number) {
    const w = this.container.clientWidth,
      h = this.container.clientHeight;
    const v = new THREE.Vector3();
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.el.remove();
        this.popups.splice(i, 1);
        continue;
      }
      p.world.y += p.vy * dt;
      p.vy *= Math.exp(-3.2 * dt);
      v.copy(p.world).project(this.camera);
      if (v.z > 1 || v.z < -1) {
        p.el.style.display = "none";
        continue;
      }
      const k = 1 - p.life / p.maxLife;
      const sc = k < 0.14 ? 0.65 + (k / 0.14) * 0.55 : 1.2 - clamp((k - 0.14) * 0.35, 0, 0.25);
      const op = k > 0.6 ? clamp(1 - (k - 0.6) / 0.4, 0, 1) : 1;
      const sx = ((v.x + 1) / 2) * w + p.vx * k * 42;
      const sy = ((1 - v.y) / 2) * h;
      p.el.style.display = "block";
      p.el.style.opacity = String(op);
      p.el.style.transform = `translate(${sx}px,${sy}px) translate(-50%,-100%) scale(${sc.toFixed(2)})`;
    }
  }

  updateHudSnails() {
    hud.snails = this.snails.map((s) => ({
      name: s.name,
      model: s.model.name,
      hp: Math.round(s.hp),
      alive: s.alive,
      state: s.alive
        ? s.mode === "walk"
          ? s.climbing
            ? "ESCALANDO"
            : "MARCHA"
          : s.mode === "ball"
            ? "BOLA"
            : s.mode === "retracting"
              ? "RECOLHENDO"
              : "EXTENDENDO"
        : "MORTO",
      weapon: s.wtype,
    }));
    hud.controlled = this.snails.findIndex((s) => s.controlled);
    hud.kills = this.snails.filter((s) => !s.controlled && !s.alive).length;
    hud.total = this.snails.filter((s) => !s.controlled).length;
    hud.alive = this.snails.filter((s) => s.alive).length;
    const enemiesLeft = this.snails.filter((s) => !s.controlled && s.alive).length;
    const me = this.snails.find((s) => s.controlled);
    if (hud.phase === "playing" && this.started) {
      if (me && !me.alive) hud.phase = "lost";
      else if (enemiesLeft === 0) hud.phase = "won";
      if (hud.phase !== "playing") document.exitPointerLock?.();
    }
  }

  buildBars() {
    for (const s of this.snails) {
      const el = document.createElement("div");
      el.style.cssText =
        "position:absolute;left:0;top:0;width:82px;margin-left:-41px;pointer-events:none;will-change:transform;display:none;text-align:center;font:700 9px/1 ui-monospace,monospace;letter-spacing:.1em;color:#e8f0dc;text-shadow:0 1px 3px #000";
      el.innerHTML = `<div class="br" style="display:flex;align-items:center;justify-content:center;gap:4px;margin-bottom:3px;opacity:.92"><span>${s.name}</span></div><div style="position:relative;height:6px;background:rgba(0,0,0,.72);border:1px solid rgba(255,255,255,.28);border-radius:1px;overflow:hidden"><div class="lag" style="position:absolute;inset:0;width:100%;background:rgba(255,235,160,.85)"></div><div class="fill" style="position:relative;height:100%;width:100%;background:linear-gradient(90deg,#b91c1c,#ef4444)"></div></div>`;
      this.overlay.appendChild(el);
      this.bars.push({
        el,
        fill: el.querySelector(".fill") as HTMLElement,
        lag: el.querySelector(".lag") as HTMLElement,
        bracket: el.querySelector(".br") as HTMLElement,
        s,
        lagPct: 100,
        hitFlash: 0,
      });
    }
  }

  updateBars(dt: number) {
    const w = this.container.clientWidth,
      h = this.container.clientHeight;
    const v = new THREE.Vector3();
    const cam = this.camera.position;
    for (const b of this.bars) {
      const s = b.s;
      if (s.controlled || !s.alive) {
        if (!b.hidden) {
          b.el.style.display = "none";
          b.hidden = true;
        }
        b.lagPct = 100;
        continue;
      }
      const dx = s.body.position.x - cam.x, dz = s.body.position.z - cam.z;
      if (dx * dx + dz * dz > 24 * 24) {
        if (!b.hidden) {
          b.el.style.display = "none";
          b.hidden = true;
        }
        continue;
      }
      const pct = clamp(s.hp / s.maxHp, 0, 1) * 100;
      b.lagPct += (pct - b.lagPct) * (1 - Math.exp(-4.5 * dt));
      if (b.lagPct < pct) b.lagPct = pct;
      b.hitFlash = Math.max(0, b.hitFlash - dt * 3.8);

      v.set(s.body.position.x, s.body.position.y + 0.20, s.body.position.z);
      const d = v.distanceTo(this.camera.position);
      v.project(this.camera);
      if (v.z > 1 || v.z < -1 || d > 22 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) {
        if (!b.hidden) {
          b.el.style.display = "none";
          b.hidden = true;
        }
        continue;
      }
      const lockedOn = hud.aimTarget === s.name;
      if (b.hidden) {
        b.el.style.display = "block";
        b.hidden = false;
      }
      b.el.style.transform = `translate(${(((v.x + 1) / 2) * w).toFixed(1)}px,${(((1 - v.y) / 2) * h).toFixed(1)}px) scale(${b.hitFlash > 0.1 ? 1 + b.hitFlash * 0.16 : 1})`;
      b.el.style.opacity = String(clamp(1.35 - d / 34, 0.4, 1).toFixed(2));
      b.fill.style.width = `${pct.toFixed(1)}%`;
      b.lag.style.width = `${b.lagPct.toFixed(1)}%`;
      const col = b.hitFlash > 0.15 ? "#fde047" : lockedOn ? "#fca5a5" : "#e8f0dc";
      if (b.color !== col) {
        b.bracket.style.color = col;
        b.color = col;
      }
      const txt = b.hitFlash > 0.15 || lockedOn ? `[ ${s.name} ]` : s.name;
      if (b.text !== txt) {
        b.bracket.textContent = txt;
        b.text = txt;
      }
    }
  }

  // ---------- loop ----------
  loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const rawDt = clamp((now - this.last) / 1000, 0.0005, 0.05);
    this.last = now;
    // Micro hit-stop cinematográfico em abates brutais (deixa o impacto extremamente satisfatório!)
    let hitStopMul = 1;
    if (this.hitStopT > 0) {
      this.hitStopT = Math.max(0, this.hitStopT - rawDt);
      hitStopMul = 0.24;
    }
    const dt = rawDt * settings.timeScale * hitStopMul;
    this.fpsAcc += rawDt;
    this.fpsN++;
    if (this.started) this.adaptQuality(rawDt);
    if (this.fpsAcc > 0.5) {
      hud.fps = Math.round(this.fpsN / this.fpsAcc);
      this.fpsAcc = 0;
      this.fpsN = 0;
    }
    this.time += dt;
    this.ctx.time = this.time;
    try {
      this.step(dt, rawDt);
    } catch (e) {
      console.error(e);
    }

    const pl = this.controlled();
    const wtype = pl.wtype;
    const scopeStyle = wtype === "sniper" ? 2 : wtype === "assault" ? 1 : 3;
    // Raio exato da abertura circular das miras Nano Banana (scope_sniper.png 116vh*0.2007 | scope_assault.png 96vh*0.2251)!
    const scopeRadius = wtype === "sniper" ? 0.236 : 0.219;

    // Calcula ângulo ao vivo do sol em relação à lente da mira para reflexo solar realista dentro do vidro!
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const sunDot = clamp(camFwd.dot(SUN_DIR), -1, 1);
    const sunGlare = clamp(Math.pow(Math.max(0, sunDot * 0.5 + 0.5), 2.4), 0.12, 1.0);
    const sunAng = Math.atan2(camUp.dot(SUN_DIR), camRight.dot(SUN_DIR));
    hud.sunGlare = sunGlare;
    hud.sunAngle = sunAng;

    this.post.speed.uniforms.uSpeed.value = this.speedFx;
    this.post.speed.uniforms.uHurt.value = this.hurtAmt;
    this.post.speed.uniforms.uAim.value = this.zoomK;
    this.post.speed.uniforms.uScopeStyle.value = scopeStyle;
    this.post.speed.uniforms.uScopeRadius.value = scopeRadius;
    this.post.speed.uniforms.uScopeOffset.value.set(this.scopeSwayX * 0.45, -this.scopeSwayY * 0.45);
    this.post.speed.uniforms.uSunGlare.value = sunGlare;
    this.post.speed.uniforms.uKillFlash.value = this.killFlashAmt;
    this.post.speed.uniforms.uKillColor.value.copy(this.killFlashCol);

    const hasScreenFx = this.zoomK > 0.02 || this.speedFx > 0.01 || this.hurtAmt > 0.01 || this.killFlashAmt > 0.01;
    // Atualiza o mapa de sombras a cada 2 quadros (Q2/Q3) ou 3 quadros (Q0/Q1), cortando 50-67% do custo de sombra na GPU
    const shStep = this.qualityLevel >= 2 ? 2 : 3;
    if (++this.shadowFrame >= shStep) {
      this.shadowFrame = 0;
      this.renderer.shadowMap.needsUpdate = true;
    }
    if (this.post.gtao) this.post.gtao.enabled = settings.post && this.qualityLevel >= 3 && settings.ao;
    this.post.bloom.enabled = settings.post && this.qualityLevel >= 3;
    this.fx.setCamera(this.camera, this.renderer.domElement.height);
    if ((settings.post && this.qualityLevel >= 3) || hasScreenFx) this.post.render(rawDt);
    else this.renderer.render(this.scene, this.camera);
  };

  step(dt: number, rawDt: number) {
    const world = this.world;
    const pl = this.controlled();
    this.player = pl;
    this.ctx.player = pl;
    world.gravity.set(0, -9.82 * settings.gravity, 0);
    const tr = this.env.terrain(pl.body.position.x, pl.body.position.z);
    this.groundCM.friction = 0.62 * settings.friction * (1 + tr.mud * 0.35 - tr.water * 0.2 - tr.sand * 0.05);

    if (this.comboTimer > 0) {
      this.comboTimer -= rawDt;
      if (this.comboTimer <= 0) this.comboCount = 0;
    }

    // ---- teclado -> input ----
    const k = this.keys;
    const mz = (k.has("KeyW") ? 1 : 0) - (k.has("KeyS") ? 1 : 0);
    const mx = (k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0);
    if (k.has("ArrowLeft")) this.yaw += rawDt * 1.8 * settings.sens;
    if (k.has("ArrowRight")) this.yaw -= rawDt * 1.8 * settings.sens;
    if (k.has("ArrowUp")) this.pitch = clamp(this.pitch - rawDt * 1.2 * settings.sens, -0.58, 1.18);
    if (k.has("ArrowDown")) this.pitch = clamp(this.pitch + rawDt * 1.2 * settings.sens, -0.58, 1.18);
    if (!this.locked && this.mouse.over) {
      const ex = this.mouse.x < 0.05 ? -(0.05 - this.mouse.x) / 0.05 : this.mouse.x > 0.95 ? (this.mouse.x - 0.95) / 0.05 : 0;
      this.yaw -= ex * rawDt * 1.6 * settings.sens;
    }
    const input: Input = {
      mx,
      mz,
      camYaw: this.yaw,
      jump: k.has("Space"),
      boost: k.has("ShiftLeft") || k.has("ShiftRight"),
      fire: this.mouse.left,
      aim: this.mouse.right,
    };
    const inputActive = pl.alive;

    // som tático ao abrir/fechar a luneta
    const isAimingNow = input.aim && pl.alive && pl.mode === "walk";
    if (isAimingNow !== this.wasAiming) {
      this.wasAiming = isAimingNow;
      if (this.started) sfx.ads(isAimingNow);
    }

    // ---- câmera / mira ----
    this.updateCamera(dt, rawDt, pl, input);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const hit = this.raycast(this.camera.position, fwd, pl, 140);
    if (hit) {
      this.aimPoint.copy(hit.point);
      hud.aimDist = hit.dist;
      hud.aimTarget = hit.kind === "snail" && hit.snail ? hit.snail.name : "";
    } else {
      this.aimPoint.copy(this.camera.position).addScaledVector(fwd, 100);
      hud.aimDist = 100;
      hud.aimTarget = "";
    }

    // ---- física ----
    world.step(1 / 60, dt, 2);
    this.processContacts(dt);

    // ---- caracóis ----
    if (inputActive && pl.mode === "walk") {
      const spec = pl.spec;
      if (spec.auto ? input.fire : this.mouse.leftEdge) {
        pl.tryFire(this.ctx, this.aimPoint, input.aim ? 0.35 : 1, this.zoomK > 0.45);
      }
    }
    this.mouse.leftEdge = false;
    for (const s of this.snails) {
      const isCtl = s === pl;
      if (!isCtl && this.started && settings.aggressive && s.alive) this.battleAI(s, dt);
      s.update(
        dt,
        this.ctx,
        isCtl && inputActive ? input : isCtl ? { mx: 0, mz: 0, camYaw: this.yaw, jump: false, boost: false, fire: false, aim: false } : null,
        isCtl ? this.aimPoint : null,
        this.time
      );
      s.trail.update(dt, this.env);
    }

    // ---- ambiente ----
    const movers = [pl, ...this.snails.filter((s) => s !== pl)]
      .filter((s) => s.alive || s.shattered)
      .map((s) => ({
        x: s.body.position.x,
        z: s.body.position.z,
        r: s.R * (s.mode === "ball" ? 1.05 : 1.0) + (s.mode === "walk" ? 0.25 : 0),
        speed: s.speed,
        vx: s.body.velocity.x,
        vz: s.body.velocity.z,
      }));
    this.env.update(dt, this.time, movers, this.camera);
    this.env.atmosphere(rawDt, this.camera.position.x, this.camera.position.z, this.time);
    if (this.started && hud.phase === "playing") {
      this.matchTime += dt;
      hud.matchTime = this.matchTime;
    }
    this.updateZone(this.started && hud.phase === "playing" ? dt : 0);
    this.frogs.update(dt, this.time, this.snails.filter((x) => x.alive).map((x) => ({ x: x.body.position.x, z: x.body.position.z })), this.camera.position);
    this.updateProjectiles(dt);
    this.fx.update(dt);

    // ---- efeitos de velocidade e flashes ----
    const sp = pl.speed;
    const target = pl.mode === "ball" || pl.mode === "extending" ? sstep(5.5, 13, sp) : pl.dash > 0 ? 0.55 : 0;
    this.speedFx += (target - this.speedFx) * (1 - Math.exp(-(target > this.speedFx ? 3.2 : 1.3) * rawDt));
    this.hurtAmt = Math.max(0, this.hurtAmt - rawDt * 1.6);
    this.killFlashAmt = Math.max(0, this.killFlashAmt - rawDt * 2.4);
    this.shakeAmt = Math.max(0, this.shakeAmt - rawDt * 4.5);
    sfx.rollLevel(pl.mode === "ball" ? sp / 12 : 0, pl.grounded);

    // ---- HUD e popups em tempo real ----
    this.hudT -= rawDt;
    this.updateBars(rawDt);
    this.updatePopups(rawDt);
    // Telemetria contínua para a luneta suave (sem travar no intervalo de 80ms)
    hud.adsProgress = this.zoomK;
    hud.scopeSwayX = this.scopeSwayX;
    hud.scopeSwayY = this.scopeSwayY;
    hud.scopeRoll = this.camRoll;
    hud.antennaX = (pl.antL.p.x + pl.antR.p.x) * 0.5;
    hud.antennaY = (pl.antL.p.y + pl.antR.p.y) * 0.5;
    if (this.hudT <= 0) {
      this.hudT = 0.06;
      this.fillHud(pl, tr);
    }
    this.cssHost.style.setProperty("--spread", `${(6 + pl.speed * 1.6 + pl.recoilT * 16 + (input.aim ? -3.5 : 0)) * (pl.spec.spread > 0.03 ? 2 : 1)}px`);
  }

  aggressiveAI(s: Snail, pl: Snail, dt: number) {
    const dx = pl.body.position.x - s.body.position.x,
      dz = pl.body.position.z - s.body.position.z;
    const d = Math.hypot(dx, dz);
    if (d > 22) return;
    s.yaw += clamp(angDiff(s.yaw, Math.atan2(dx, dz)), -1.4 * dt, 1.4 * dt);
    s.aiFire -= dt;
    if (s.aiFire <= 0 && s.stagger <= 0) {
      const from = new THREE.Vector3(s.body.position.x, s.body.position.y + 0.5, s.body.position.z);
      const dir = new THREE.Vector3(dx, pl.body.position.y - s.body.position.y, dz).normalize();
      const h = this.raycast(from, dir, s, d + 1);
      if (!h || h.snail === pl) {
        s.tryFire(this.ctx, null, 2.4);
        s.aiFire = s.wtype === "mg" || s.wtype === "assault" ? 0.1 + Math.random() * 0.12 : 1.2 + Math.random();
        if ((s.wtype === "mg" || s.wtype === "assault") && Math.random() < 0.06) s.aiFire = 1 + Math.random();
      } else s.aiFire = 0.5;
    }
  }

  processContacts(dt: number) {
    for (const s of this.snails) (s as any).groundFlag = (s as any).groundFlag === true;
    this.impactCd -= dt;
    for (const [k, v] of this.ramCd) {
      if (v - dt <= 0) this.ramCd.delete(k);
      else this.ramCd.set(k, v - dt);
    }
    for (const eq of this.world.contacts) {
      const bi = eq.bi as any,
        bj = eq.bj as any;
      const si: Snail | undefined = bi.userData?.snail,
        sj: Snail | undefined = bj.userData?.snail;
      if (si && eq.ni.y < -0.45) (si as any).groundFlag = true;
      if (sj && eq.ni.y > 0.45) (sj as any).groundFlag = true;
      const sn = si ?? sj;
      if (!sn) continue;
      const imp = Math.abs(eq.getImpactVelocityAlongNormal());
      if (si && sj) {
        const a = si.mode === "ball" ? si : sj.mode === "ball" ? sj : null;
        const b = a === si ? sj : si;
        if (a && b && b.alive) {
          const key = `${a.id}-${b.id}`;
          const rel = Math.hypot(a.body.velocity.x - b.body.velocity.x, a.body.velocity.z - b.body.velocity.z);
          if (rel > 3 && !this.ramCd.has(key)) {
            this.ramCd.set(key, 0.45);
            const dir = new THREE.Vector3(b.body.position.x - a.body.position.x, 0, b.body.position.z - a.body.position.z).normalize();
            const p = new THREE.Vector3((a.body.position.x + b.body.position.x) / 2, a.body.position.y, (a.body.position.z + b.body.position.z) / 2);
            b.damage(this.ctx, (rel - 2) * 5.5, p, dir, "body", rel * 0.5, a, { ram: true });
            this.fx.dirt(p, "leaf", 1.2, 6);
            if (a === this.player || b === this.player) {
              sfx.impact("rock");
              if (a === this.player) this.ctx.shake(0.5);
            }
          }
        }
      } else if (this.impactCd <= 0 && imp > 3.2 && Math.abs(eq.ni.y) < 0.6 && sn.mode === "ball") {
        this.impactCd = 0.12;
        const p = new THREE.Vector3(sn.body.position.x, sn.body.position.y, sn.body.position.z);
        this.fx.dirt(p, "leaf", Math.min(2.5, imp * 0.35), 6);
        if (sn === this.player || this.camera.position.distanceToSquared(p) < 18 * 18) {
          for (let i = 0; i < 2; i++) this.fx.spark(p, new THREE.Vector3(Math.random() - 0.5, Math.random(), Math.random() - 0.5).multiplyScalar(2.4), 0.025, 0xffd090, 0.2);
          sfx.thud(Math.min(1, imp / 8));
        }
        if (sn === this.player) this.ctx.shake(Math.min(0.6, imp / 14));
      }
    }
  }

  // ---------- câmera próxima com balanço orgânico suave + luneta óptica com anteninhas desfocadas ----------
  updateCamera(dt: number, rawDt: number, pl: Snail, input: Input) {
    const cam = this.camera;
    const ball = pl.mode === "ball" || (pl.mode === "extending" && pl.stage < 2);
    const aiming = input.aim && pl.alive && !ball && pl.mode === "walk";
    this.zoomK += ((aiming ? 1 : 0) - this.zoomK) * (1 - Math.exp(-10 * rawDt));

    const spec = pl.spec;
    const isOpticRifle = pl.wtype === "sniper" || pl.wtype === "assault";
    const baseFov = ball ? 66 : 62;
    const aimFov = baseFov * (1 - this.zoomK + this.zoomK * spec.zoom);
    const targetFov = aimFov + this.speedFx * 12;
    this.fov += (targetFov - this.fov) * (1 - Math.exp(-11 * rawDt));
    cam.fov = this.fov;
    cam.updateProjectionMatrix();

    // Foco bem próximo sobre o caracol pequeno (~18 cm) abaixo das gramas gigantes!
    const fx = pl.body.position.x,
      fz = pl.body.position.z;
    const fy = pl.body.position.y + (ball ? 0.045 : 0.06);
    const f = 1 - Math.exp(-(ball ? 8 : 10) * rawDt);
    this.focus.x += (fx - this.focus.x) * f;
    this.focus.y += (fy - this.focus.y) * (1 - Math.exp(-7 * rawDt));
    this.focus.z += (fz - this.focus.z) * f;

    // Câmera bem próxima (~0.29m) + aproximação exata na luneta ao mirar!
    const userZoomOffset = (this.camDist - 0.31) * 0.65;
    const baseDist = ball ? 0.42 + userZoomOffset : 0.29 + userZoomOffset;
    const adsDist = isOpticRifle ? 0.032 : 0.20;
    const dist = baseDist * (1 - this.zoomK) + adsDist * this.zoomK + this.speedFx * 0.16;

    const targetShoulder = ball ? 0.036 : isOpticRifle ? 0.060 * (1 - this.zoomK) : 0.060 * (1 - this.zoomK * 0.15);
    this.shoulder += (targetShoulder - this.shoulder) * (1 - Math.exp(-10 * rawDt));

    const cp = Math.cos(this.pitch),
      sp = Math.sin(this.pitch);
    const fwd = new THREE.Vector3(-Math.sin(this.yaw) * cp, -sp, -Math.cos(this.yaw) * cp);
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    // Balanço orgânico suave da câmera (respiração + ritmo de rastejo + inércia de curva)
    const t = this.time;
    const moveK = clamp(pl.speed / 2.6, 0, 1.2) * (ball ? 0.25 : 1);
    const breatheX = Math.sin(t * 1.15) * 0.022 + Math.sin(pl.swayPh) * 0.032 * moveK;
    const breatheY = Math.cos(t * 0.85) * 0.016 + Math.sin(pl.locoPh) * 0.022 * moveK;
    const swayScale = 1 - this.zoomK * 0.72;

    // Rolagem sutil da câmera ao virar/andar (super natural, nunca enjoativo)
    const targetRoll = clamp(-pl.yawRate * 0.014 - input.mx * 0.018 * moveK + Math.sin(pl.swayPh) * 0.008 * moveK, -0.055, 0.055) * (1 - this.zoomK * 0.5);
    this.camRoll += (targetRoll - this.camRoll) * (1 - Math.exp(-6.5 * rawDt));

    // Paralaxe / balanço suave da luneta (eye-relief)
    this.camSwayVelX *= Math.exp(-9 * rawDt);
    this.camSwayVelY *= Math.exp(-9 * rawDt);
    const scTgtX = clamp(this.camSwayVelX + Math.sin(t * 1.4) * 0.0045 + Math.sin(pl.swayPh) * 0.006 * moveK, -0.045, 0.045);
    const scTgtY = clamp(this.camSwayVelY + Math.cos(t * 1.05) * 0.0038 + pl.recoilT * 0.024, -0.045, 0.045);
    this.scopeSwayX += (scTgtX - this.scopeSwayX) * (1 - Math.exp(-10 * rawDt));
    this.scopeSwayY += (scTgtY - this.scopeSwayY) * (1 - Math.exp(-10 * rawDt));

    // Altura do foco: durante ADS com rifle óptico, posiciona a altura exatamente na linha da luneta acima do casco,
    // deixando as anteninhas do caracol visíveis na frente/baixo levemente desfocadas!
    const focus = this.focus.clone();
    focus.y += (ball ? 0.028 : 0.04) * (1 - this.zoomK) + (isOpticRifle ? 0.068 : 0.048) * this.zoomK;
    if (pl.onWall) focus.addScaledVector(pl.surfNormal, 0.055);
    const desired = focus
      .clone()
      .addScaledVector(fwd, -dist)
      .addScaledVector(right, this.shoulder + breatheX * swayScale);
    desired.y += breatheY * swayScale;

    // colisão da câmera com o cenário (somente fora do ADS óptico colado no casco)
    let pos = desired;
    if (this.zoomK < 0.7 || !isOpticRifle) {
      const toCam = desired.clone().sub(focus);
      const len = toCam.length();
      if (len > 0.03) {
        toCam.divideScalar(len);
        this.raycaster.set(focus, toCam);
        this.raycaster.far = len + 0.14;
        this.raycaster.near = 0.035;
        this.raycaster.layers.set(1);
        const hits = this.raycaster.intersectObjects(this.env.props, false);
        let use = len;
        for (const h of hits) {
          if (h.object.userData.kind === "ground") continue;
          use = Math.max(0.10, h.distance - 0.05);
          break;
        }
        pos = focus.clone().addScaledVector(toCam, use);
      }
    }
    pos.y = Math.max(pos.y, this.env.groundHeight(pos.x, pos.z) + 0.032);

    // vibração / tremor
    const shake = this.shakeAmt * 0.035 + this.speedFx * 0.004;
    const sx = (Math.sin(t * 63) + Math.sin(t * 41.3)) * 0.5 * shake;
    const sy = (Math.sin(t * 57.7) + Math.cos(t * 37.1)) * 0.5 * shake;
    cam.position.copy(pos);
    cam.position.y += sy * 0.6;
    const e = new THREE.Euler(-this.pitch + sy * 0.5 + breatheY * 0.35 * swayScale, this.yaw + sx * 0.5 + breatheX * 0.28 * swayScale, this.camRoll + sx * 0.4, "YXZ");
    cam.quaternion.setFromEuler(e);
    cam.updateMatrixWorld(true);
    void dt;
  }

  fillHud(pl: Snail, tr: { mud: number; sand: number; water: number }) {
    const a = pl.ammo[pl.wtype];
    hud.hp = Math.round(pl.hp);
    hud.maxHp = pl.maxHp;
    hud.weapon = pl.wtype;
    hud.weaponName = WEAPON_NAMES[pl.wtype];
    hud.ammo = a.mag;
    hud.mag = SPECS[pl.wtype].mag;
    hud.reserve = a.reserve;
    hud.reloading = pl.reloadT > 0;
    hud.heat = Math.min(1, pl.heat);
    hud.speed = Math.round(pl.speed * 10) / 10;
    hud.aiming = this.zoomK > 0.35;
    hud.climbing = pl.climbing;
    hud.retracted = pl.mode === "ball";
    hud.dash = pl.mode === "walk" ? 1 - pl.dashCd / 1.8 : 1;
    hud.jumpReady = pl.grounded || pl.climbing;
    hud.terrain = pl.onWall ? "Árvore / Parede" : pl.climbing ? "Escalando" : tr.water > 0.3 ? "Poça d'água" : tr.mud > 0.4 ? "Lama" : tr.sand > 0.4 ? "Areia" : "Folhas e solo";
    hud.state = !pl.alive
      ? "ELIMINADO"
      : pl.mode === "walk"
        ? this.zoomK > 0.4
          ? "MIRANDO"
          : pl.climbing
            ? "ESCALANDO"
            : "MARCHA"
        : pl.mode === "retracting"
          ? "RECOLHENDO"
          : pl.mode === "ball"
            ? "CASCO · ROLAGEM"
            : pl.stage === 0
              ? "FREANDO"
              : pl.stage === 1
                ? "ESTABILIZANDO"
                : "EXTENDENDO";
    this.updateHudSnails();
    hud.frogsAlive = this.frogs.alive;
    hud.yaw = this.yaw;
    const map: { x: number; z: number; k: number }[] = [];
    for (const sn of this.snails) if (sn.alive) map.push({ x: sn.body.position.x, z: sn.body.position.z, k: sn.controlled ? 1 : 0 });
    for (const f of this.frogs.frogs) if (f.state !== "dead") map.push({ x: f.group.position.x, z: f.group.position.z, k: 3 });
    hud.map = map;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.msgTimer) clearTimeout(this.msgTimer);
    if (this.calloutTimer) clearTimeout(this.calloutTimer);
    for (const [t, ev, fn, opt] of this.handlers) t.removeEventListener(ev, fn, opt);
    if (document.pointerLockElement) document.exitPointerLock();
    for (const b of this.bars) b.el.remove();
    for (const p of this.popups) p.el.remove();
    sfx.rollLevel(0, false);
    this.post.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

export { S };
