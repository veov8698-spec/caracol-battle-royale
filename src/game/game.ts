import * as THREE from "three";
import * as CANNON from "cannon-es";
import { Env, SIZE, SUN_DIR } from "./env";
import { FX } from "./fx";
import { Snail, Ctx, Hit, Input, KillInfo, S } from "./snail";
import { Post } from "./post";
import { api, hud, KillCalloutId, KillEvent, settings, WEAPON_NAMES } from "./store";
import { initAudio, sfx } from "./audio";
import { WeaponType, SPECS } from "./weapons";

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
};

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, 1, 0.06, 2600);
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
  // Câmera próxima envolvente para caracol de 90 cm!
  camDist = 1.45;
  shoulder = 0.34;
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

  constructor(public container: HTMLElement, public overlay: HTMLElement, cssHost?: HTMLElement) {
    this.cssHost = cssHost ?? overlay;
    const w = container.clientWidth || window.innerWidth,
      h = container.clientHeight || window.innerHeight;
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.cursor = "none";
    this.camera.aspect = w / h;
    this.camera.layers.set(0);

    // ---- física ----
    const world = this.world;
    world.gravity.set(0, -9.82, 0);
    world.allowSleep = true;
    (world.solver as any).iterations = 14;
    (world.solver as any).tolerance = 0.0005;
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

    // ---- caracóis na fazenda rural (spawns livres ao longo do pátio, pedras e horta) ----
    const defs: { m: number; pos: [number, number]; w: WeaponType; name: string; tint: number[] }[] = [
      { m: 0, pos: [-1.5, 13.5], w: "assault", name: "SOLDADO-01", tint: [1, 1, 1] },
      { m: 1, pos: [-5.5, 6.2], w: "shotgun", name: "ALVO-01", tint: [1, 0.93, 0.85] },
      { m: 0, pos: [4.5, 2.5], w: "mg", name: "ALVO-02", tint: [0.92, 1, 0.9] },
      { m: 1, pos: [13.8, 10.8], w: "sniper", name: "ALVO-03", tint: [1, 0.9, 0.95] },
      { m: 0, pos: [-10.2, 14.2], w: "assault", name: "ALVO-04", tint: [0.95, 0.95, 1.05] },
      { m: 1, pos: [-3.2, -11.5], w: "mg", name: "ALVO-05", tint: [1.05, 0.97, 0.9] },
    ];
    defs.forEach((d, i) => {
      const s = new Snail(i, d.m, d.name, new THREE.Color(...(d.tint as [number, number, number])), this.ctx, new THREE.Vector3(d.pos[0], 0, d.pos[1]), d.w);
      this.snails.push(s);
    });
    this.player = this.snails[0];
    this.player.controlled = true;
    this.ctx.player = this.player;
    this.yaw = this.player.yaw - Math.PI;
    this.focus.set(this.player.body.position.x, this.player.body.position.y + 0.45, this.player.body.position.z);
    this.rebuildRayList();
    this.buildBars();

    // pós-processamento
    this.post = new Post(this.renderer, this.scene, this.camera, w, h);
    this.post.setSize(w, h);

    (window as any).__game = this;
    (window as any).__settings = settings;
    this.bindEvents();
    this.bindApi();
    this.updateHudSnails();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- raycast ----------
  rebuildRayList() {
    this.rayList = [...this.env.solids];
    for (const s of this.snails) this.rayList.push(...s.proxies);
  }

  raycast(o: THREE.Vector3, d: THREE.Vector3, exclude?: Snail, max = 150): Hit | null {
    this.raycaster.set(o, d);
    this.raycaster.far = max;
    this.raycaster.near = 0.02;
    this.raycaster.layers.set(1);
    const hits = this.raycaster.intersectObjects(this.rayList, false);
    for (const h of hits) {
      const sn = h.object.userData.snail as Snail | undefined;
      if (sn && sn === exclude) continue;
      if (sn && !sn.alive) continue;
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
      const kind = sn ? "snail" : h.object.userData.kind === "ground" ? "ground" : h.object.userData.kind === "wood" ? "wood" : h.object.userData.kind === "rock" ? "rock" : "other";
      return { point: h.point.clone(), normal: n, dist: h.distance, kind, snail: sn, zone: h.object.userData.zone, object: h.object };
    }
    return null;
  }

  raycastEnv(o: THREE.Vector3, d: THREE.Vector3, max = 4): Hit | null {
    this.raycaster.set(o, d);
    this.raycaster.far = max;
    this.raycaster.near = 0.02;
    this.raycaster.layers.set(1);
    const hits = this.raycaster.intersectObjects(this.env.solids, false);
    for (const h of hits) {
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
      const kind = h.object.userData.kind === "ground" ? "ground" : h.object.userData.kind === "wood" ? "wood" : h.object.userData.kind === "rock" ? "rock" : "other";
      return { point: h.point.clone(), normal: n, dist: h.distance, kind, object: h.object };
    }
    return null;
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
      sfx.cue("combat_start", 12000);
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(e.code)) e.preventDefault();
      if (e.code === "KeyC") this.controlled().toggleRetract();
      if (e.code === "KeyR") this.controlled().reload();
      if (e.code === "KeyQ") api.next();
      if (e.code === "Enter") this.controlled().alive || api.restart();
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
        sfx.cue("combat_start", 12000);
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
      if (this.mouse.over) this.camDist = clamp(this.camDist + e.deltaY * 0.0022, 0.85, 3.4);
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
      this.snails.forEach((s) => {
        if (!s.controlled) {
          s.reset();
          s.inWorldSet(this.ctx, true);
        }
      });
      this.env.resetDynamic();
      this.fx.clearAll();
      this.matchKills = 0;
      this.comboCount = 0;
      this.comboTimer = 0;
      hud.streak = 0;
      hud.killFeed = [];
    };
    api.restartAll = () => {
      this.snails.forEach((s) => {
        s.reset();
        s.inWorldSet(this.ctx, true);
      });
      this.env.resetDynamic();
      this.fx.clearAll();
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
    const byPlayer = info.killer === this.player || info.killer === undefined;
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
    for (const b of this.bars) {
      const s = b.s;
      if (s.controlled || !s.alive) {
        b.el.style.display = "none";
        b.lagPct = 100;
        continue;
      }
      const pct = clamp(s.hp / s.maxHp, 0, 1) * 100;
      b.lagPct += (pct - b.lagPct) * (1 - Math.exp(-4.5 * dt));
      if (b.lagPct < pct) b.lagPct = pct;
      b.hitFlash = Math.max(0, b.hitFlash - dt * 3.8);

      v.set(s.body.position.x, s.body.position.y + 0.92, s.body.position.z);
      const d = v.distanceTo(this.camera.position);
      v.project(this.camera);
      if (v.z > 1 || v.z < -1 || d > 38 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) {
        b.el.style.display = "none";
        continue;
      }
      const lockedOn = hud.aimTarget === s.name;
      b.el.style.display = "block";
      b.el.style.transform = `translate(${((v.x + 1) / 2) * w}px,${((1 - v.y) / 2) * h}px) scale(${b.hitFlash > 0.1 ? 1 + b.hitFlash * 0.16 : 1})`;
      b.el.style.opacity = String(clamp(1.35 - d / 34, 0.4, 1));
      b.fill.style.width = `${pct}%`;
      b.lag.style.width = `${b.lagPct}%`;
      b.bracket.style.color = b.hitFlash > 0.15 ? "#fde047" : lockedOn ? "#fca5a5" : "#e8f0dc";
      b.bracket.textContent = b.hitFlash > 0.15 || lockedOn ? `[ ${s.name} ]` : s.name;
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

    if (this.post.gtao) this.post.gtao.enabled = settings.post && settings.ao;
    this.post.bloom.enabled = settings.post;
    this.fx.setCamera(this.camera, this.renderer.domElement.height);
    if (settings.post) this.post.render(rawDt);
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
    world.step(1 / 60, dt, 5);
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
      if (!isCtl && settings.aggressive && s.alive && pl.alive && s.mode === "walk") this.aggressiveAI(s, pl, dt);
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
    const movers = this.snails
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
            this.fx.dirt(p, "leaf", 2, 10);
            sfx.impact("rock");
            if (a === this.player) this.ctx.shake(0.5);
          }
        }
      } else if (this.impactCd <= 0 && imp > 3.2 && Math.abs(eq.ni.y) < 0.6 && sn.mode === "ball") {
        this.impactCd = 0.12;
        const p = new THREE.Vector3(sn.body.position.x, sn.body.position.y, sn.body.position.z);
        this.fx.dirt(p, "leaf", Math.min(4, imp * 0.45), 8);
        for (let i = 0; i < 3; i++) this.fx.spark(p, new THREE.Vector3(Math.random() - 0.5, Math.random(), Math.random() - 0.5).multiplyScalar(3), 0.04, 0xffd090, 0.25);
        sfx.thud(Math.min(1, imp / 8));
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

    // Foco próximo sobre o caracol de 90 cm
    const fx = pl.body.position.x,
      fz = pl.body.position.z;
    const fy = pl.body.position.y + (ball ? 0.18 : 0.24);
    const f = 1 - Math.exp(-(ball ? 8 : 10) * rawDt);
    this.focus.x += (fx - this.focus.x) * f;
    this.focus.y += (fy - this.focus.y) * (1 - Math.exp(-7 * rawDt));
    this.focus.z += (fz - this.focus.z) * f;

    // Câmera próxima no modo marcha (~1.32m) + aproximação ao eixo da luneta ao mirar!
    const userZoomOffset = (this.camDist - 1.45) * 0.65;
    const baseDist = ball ? 1.95 + userZoomOffset : 1.32 + userZoomOffset;
    const adsDist = isOpticRifle ? 0.15 : 0.95;
    const dist = baseDist * (1 - this.zoomK) + adsDist * this.zoomK + this.speedFx * 0.42;

    const targetShoulder = ball ? 0.18 : isOpticRifle ? 0.34 * (1 - this.zoomK) : 0.34 * (1 - this.zoomK * 0.15);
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
    focus.y += (ball ? 0.10 : 0.16) * (1 - this.zoomK) + (isOpticRifle ? 0.29 : 0.22) * this.zoomK;
    if (pl.onWall) focus.addScaledVector(pl.surfNormal, 0.22);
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
      if (len > 0.05) {
        toCam.divideScalar(len);
        this.raycaster.set(focus, toCam);
        this.raycaster.far = len + 0.25;
        this.raycaster.near = 0.05;
        this.raycaster.layers.set(1);
        const hits = this.raycaster.intersectObjects(this.env.solids, false);
        let use = len;
        for (const h of hits) {
          if (h.object.userData.kind === "ground") continue;
          use = Math.max(0.28, h.distance - 0.16);
          break;
        }
        pos = focus.clone().addScaledVector(toCam, use);
      }
    }
    pos.y = Math.max(pos.y, this.env.groundHeight(pos.x, pos.z) + 0.18);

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
