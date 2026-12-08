// Estado compartilhado entre o motor 3D e a interface React.
export const settings = {
  speed: 1,
  impulse: 1,
  gravity: 1,
  friction: 1,
  recoil: 1,
  roll: 1,
  sens: 1,
  timeScale: 1,
  particles: true,
  post: true,
  ao: false,
  wander: true,
  aggressive: true,
  climb: true,
  announcer: true,
};

export type SnailInfo = {
  name: string;
  model: string;
  hp: number;
  alive: boolean;
  state: string;
  weapon: string;
};

export type KillCalloutId =
  | "first_blood"
  | "headshot"
  | "double_kill"
  | "triple_kill"
  | "quad_kill"
  | "one_shot"
  | "long_range"
  | "sniper_eliminated"
  | "precision_kill"
  | "clean_shot"
  | "hostile_down"
  | "target_eliminated";

export type KillEvent = {
  id: number;
  callout: KillCalloutId;
  title: string;
  subtitle: string;
  accent: string;
  glow: string;
  victim: string;
  killer: string;
  weapon: string;
  dist: number;
  headshot: boolean;
  combo: number;
  ts: number;
};

export const hud = {
  fps: 0,
  hp: 100,
  maxHp: 100,
  state: "MARCHA",
  weapon: "assault",
  weaponName: "Rifle de Assalto",
  ammo: 30,
  mag: 30,
  reserve: 120,
  reloading: false,
  heat: 0,
  speed: 0,
  terrain: "Solo",
  kills: 0,
  total: 5,
  controlled: 0,
  snails: [] as SnailInfo[],
  dash: 1,
  retracted: false,
  aiming: false,
  adsProgress: 0,
  aimDist: 0,
  aimTarget: "",
  scopeSwayX: 0,
  scopeSwayY: 0,
  scopeRoll: 0,
  sunGlare: 0,
  sunAngle: 0,
  antennaX: 0,
  antennaY: 0,
  climbing: false,
  locked: false,
  freeLook: false,
  hit: 0,
  hitZone: "" as "" | "body" | "head" | "shell",
  hitKill: false,
  jumpReady: true,
  message: "",
  activeCallout: null as KillEvent | null,
  killFeed: [] as KillEvent[],
  streak: 0,
  // ---- partida / mapa ----
  phase: "playing" as "playing" | "won" | "lost",
  alive: 0,
  frogsAlive: 0,
  frogsKilled: 0,
  zoneR: 64,
  zoneCx: 2,
  zoneCz: 6,
  zoneTxt: "",
  zoneShrinking: false,
  zoneOut: false,
  matchTime: 0,
  quality: 3,
  yaw: 0,
  map: [] as { x: number; z: number; k: number }[],
};

export const api: Record<string, (...a: any[]) => any> = {};

export const WEAPON_NAMES: Record<string, string> = {
  sniper: "Rifle de Precisão",
  assault: "Rifle de Assalto",
  shotgun: "Shotgun",
  mg: "Metralhadora",
};
