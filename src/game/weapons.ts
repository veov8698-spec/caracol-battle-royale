import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { makeLensGlintSprite, weaponMats as M } from "./materials";
import { makeFlashMesh } from "./fx";

export type WeaponType = "sniper" | "assault" | "shotgun" | "mg";
export const WEAPON_TYPES: WeaponType[] = ["sniper", "assault", "shotgun", "mg"];

export type Spec = {
  name: string;
  dmg: number;
  interval: number;
  mag: number;
  reserve: number;
  pellets: number;
  spread: number;
  auto: boolean;
  reload: number;
  casing: "rifle" | "shell" | "small";
  impulse: number;
  kick: number;
  shake: number;
  zoom: number;
  heatPerShot: number;
  tracerSpeed: number;
  vol: number;
};

export const SPECS: Record<WeaponType, Spec> = {
  sniper: { name: "Rifle de Precisão", dmg: 96, interval: 1.05, mag: 5, reserve: 30, pellets: 1, spread: 0.0005, auto: false, reload: 2.4, casing: "rifle", impulse: 10, kick: 1.65, shake: 1.05, zoom: 0.34, heatPerShot: 0.28, tracerSpeed: 440, vol: 1.15 },
  assault: { name: "Rifle de Assalto", dmg: 22, interval: 0.095, mag: 30, reserve: 150, pellets: 1, spread: 0.01, auto: true, reload: 1.9, casing: "rifle", impulse: 2.5, kick: 0.72, shake: 0.28, zoom: 0.62, heatPerShot: 0.03, tracerSpeed: 320, vol: 0.95 },
  shotgun: { name: "Shotgun", dmg: 14, interval: 0.85, mag: 6, reserve: 36, pellets: 9, spread: 0.048, auto: false, reload: 2.5, casing: "shell", impulse: 8, kick: 1.45, shake: 0.9, zoom: 0.84, heatPerShot: 0.08, tracerSpeed: 220, vol: 1.15 },
  mg: { name: "Metralhadora", dmg: 12, interval: 0.062, mag: 100, reserve: 300, pellets: 1, spread: 0.02, auto: true, reload: 3.3, casing: "small", impulse: 1.5, kick: 0.48, shake: 0.22, zoom: 0.78, heatPerShot: 0.014, tracerSpeed: 300, vol: 0.85 },
};

export type LensGlint = {
  sprite: THREE.Sprite;
  anchor: THREE.Object3D;
  localNormal: THREE.Vector3;
  baseScale: number;
};

export type WeaponModel = {
  group: THREE.Group;
  muzzle: THREE.Object3D;
  eject: THREE.Object3D;
  bolt?: THREE.Object3D;
  boltBase: number;
  boltTravel: number;
  pump?: THREE.Object3D;
  pumpBase: number;
  mag?: THREE.Object3D;
  magBase: THREE.Vector3;
  barrels?: THREE.Object3D;
  heatMats: THREE.MeshStandardMaterial[];
  lensGlints: LensGlint[];
  flash: THREE.Group;
};

// Caixa chanfrada (sem quinas quadradas de brinquedo!)
function box(w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, parent: THREE.Object3D) {
  const bv = Math.min(w, h, d) * 0.14;
  let geo: THREE.BufferGeometry;
  if (bv > 0.0025 && Math.min(w, h) >= 0.024) {
    const hw = w * 0.5 - bv,
      hh = h * 0.5 - bv;
    const sh = new THREE.Shape();
    sh.moveTo(-hw, -hh - bv);
    sh.lineTo(hw, -hh - bv);
    sh.lineTo(hw + bv, -hh);
    sh.lineTo(hw + bv, hh);
    sh.lineTo(hw, hh + bv);
    sh.lineTo(-hw, hh + bv);
    sh.lineTo(-hw - bv, hh);
    sh.lineTo(-hw - bv, -hh);
    sh.closePath();
    geo = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.002, d - bv * 2), bevelEnabled: true, bevelSegments: 1, steps: 1, bevelSize: bv, bevelThickness: bv });
    geo.translate(0, 0, -(d - bv * 2) * 0.5);
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 5.5, uv.getY(i) * 5.5);
    uv.needsUpdate = true;
  } else {
    geo = new THREE.BoxGeometry(w, h, d);
  }
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
function cyl(r: number, len: number, x: number, y: number, z: number, mat: THREE.Material, parent: THREE.Object3D, seg = 16) {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
function taperCyl(rFront: number, rBack: number, len: number, x: number, y: number, z: number, mat: THREE.Material, parent: THREE.Object3D, seg = 18) {
  const g = new THREE.CylinderGeometry(rFront, rBack, len, seg);
  g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}
function picatinny(len: number, x: number, y: number, z: number, parent: THREE.Object3D) {
  box(0.032, 0.011, len, x, y, z, M.dark, parent);
  const slots = Math.max(4, Math.floor(len / 0.028));
  for (let i = 0; i < slots; i++) {
    const zz = z - len / 2 + (i + 0.5) * (len / slots);
    box(0.036, 0.008, 0.012, x, y + 0.007, zz, M.steel, parent);
  }
}

// Lente óptica convexa curva real + sprite de reflexo solar dinâmico!
function addConvexLens(
  radius: number,
  x: number,
  y: number,
  z: number,
  facingSign: 1 | -1,
  mat: THREE.Material,
  parent: THREE.Object3D,
  glints: LensGlint[],
  tint = 0xfff0c4
) {
  // calota esférica convexa realista
  const geo = new THREE.SphereGeometry(radius * 1.45, 20, 12, 0, Math.PI * 2, 0, Math.asin(Math.min(0.95, 1 / 1.45)));
  geo.rotateX(facingSign > 0 ? Math.PI / 2 : -Math.PI / 2);
  const lens = new THREE.Mesh(geo, mat);
  const inset = radius * Math.sqrt(1.45 * 1.45 - 1);
  lens.position.set(x, y, z - facingSign * inset);
  lens.castShadow = false;
  parent.add(lens);

  // anel metálico chanfrado segurando o vidro
  const bezel = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.02, 0.0045, 8, 22), M.opticBody);
  bezel.position.set(x, y, z);
  parent.add(bezel);

  // âncora + sprite de brilho solar suave (sem pontas cartoon!)
  const anchor = new THREE.Object3D();
  anchor.position.set(x, y, z + facingSign * 0.01);
  parent.add(anchor);
  const sprite = makeLensGlintSprite(tint);
  anchor.add(sprite);
  glints.push({
    sprite,
    anchor,
    localNormal: new THREE.Vector3(0, 0, facingSign),
    baseScale: radius * 3.4,
  });
}

// Perfil extrudado chanfrado para coronhas e empunhaduras mais realistas
function extrudeSide(pts: [number, number][], thickness: number, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: thickness,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.004,
    bevelThickness: 0.004,
  });
  // perfil desenhado em (Z, Y) -> rotaciona para ficar no plano YZ centrado em X
  geo.rotateY(-Math.PI / 2);
  geo.translate(thickness / 2 + x, y, z);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 5.5, uv.getY(i) * 5.5);
  uv.needsUpdate = true;
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function heatMat() {
  const m = M.steel.clone();
  m.emissive = new THREE.Color(1, 0.3, 0.04);
  m.emissiveIntensity = 0;
  return m;
}

export function buildWeapon(type: WeaponType): WeaponModel {
  const g = new THREE.Group();
  const heatMats: THREE.MeshStandardMaterial[] = [];
  const lensGlints: LensGlint[] = [];
  const muzzle = new THREE.Object3D();
  const eject = new THREE.Object3D();
  g.add(muzzle, eject);
  const w: WeaponModel = {
    group: g,
    muzzle,
    eject,
    boltBase: 0,
    boltTravel: 0.06,
    pumpBase: 0,
    magBase: new THREE.Vector3(),
    heatMats,
    lensGlints,
    flash: makeFlashMesh(type === "sniper" ? 0.24 : type === "shotgun" ? 0.22 : 0.17),
  };
  const hm = heatMat();
  heatMats.push(hm);

  if (type === "assault") {
    // ---- HK416 / M4A1 SOPMOD Tático Ultra-Detalhado ----
    box(0.064, 0.072, 0.34, 0, 0.015, 0.0, M.dark, g);
    // lower receiver esculpido + poço de carregador chanfrado
    extrudeSide(
      [
        [-0.14, -0.02],
        [0.15, -0.02],
        [0.15, -0.08],
        [0.04, -0.08],
        [0.01, -0.055],
        [-0.12, -0.055],
      ],
      0.054,
      M.olive,
      g
    );
    // janela de ejeção + tampa + defletor de latão + forward assist
    box(0.012, 0.026, 0.088, 0.034, 0.022, 0.02, M.chrome, g);
    box(0.018, 0.022, 0.022, 0.036, 0.02, -0.045, M.dark, g);
    cyl(0.008, 0.035, 0.032, 0.01, -0.095, M.steel, g, 10);
    // trilho Picatinny superior completo
    picatinny(0.6, 0, 0.055, 0.14, g);
    // guarda-mão M-LOK ventilado chanfrado + trilhos laterais
    box(0.058, 0.068, 0.32, 0, 0.014, 0.33, M.olive, g);
    for (let i = 0; i < 6; i++) {
      const zz = 0.2 + i * 0.05;
      box(0.065, 0.014, 0.028, 0, 0.016, zz, M.dark, g);
      box(0.02, 0.014, 0.024, 0, -0.022, zz, M.dark, g);
    }
    // bloco de gás + tubo de gás + cano pesado + quebra-chamas 3 pontas com furo interno escuro
    box(0.026, 0.048, 0.048, 0, 0.026, 0.51, M.dark, g);
    cyl(0.005, 0.34, 0, 0.038, 0.34, M.chrome, g, 8);
    cyl(0.0135, 0.39, 0, 0.016, 0.66, hm, g, 18);
    cyl(0.0195, 0.065, 0, 0.016, 0.86, M.dark, g, 16);
    cyl(0.009, 0.01, 0, 0.016, 0.925, M.bore, g, 12);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      box(0.007, 0.007, 0.058, Math.cos(a) * 0.014, 0.016 + Math.sin(a) * 0.014, 0.9, M.steel, g);
    }
    // ---- Mira Óptica LPVO 1-6x com lentes convexas + reflexo solar ao vivo! ----
    const oy = 0.118;
    box(0.042, 0.024, 0.16, 0, 0.076, 0.03, M.tan, g);
    for (const rz of [-0.03, 0.09]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0075, 10, 20), M.opticBody);
      ring.position.set(0, oy, rz);
      g.add(ring);
      box(0.02, 0.042, 0.022, 0, 0.092, rz, M.opticBody, g);
    }
    cyl(0.024, 0.24, 0, oy, 0.03, M.opticBody, g, 20);
    taperCyl(0.034, 0.025, 0.052, 0, oy, 0.17, M.opticBody, g, 20);
    cyl(0.035, 0.045, 0, oy, 0.215, M.opticBody, g, 20);
    cyl(0.032, 0.055, 0, oy, -0.1, M.opticBody, g, 20);
    // torres de calibração com textura de dial
    const upT = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.024, 16), M.turretDial);
    upT.position.set(0, oy + 0.032, 0.03);
    g.add(upT);
    const rtT = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.022, 16), M.turretDial);
    rtT.rotation.z = Math.PI / 2;
    rtT.position.set(0.031, oy, 0.03);
    g.add(rtT);
    const ltT = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.02, 16), M.polymer);
    ltT.rotation.z = Math.PI / 2;
    ltT.position.set(-0.03, oy, 0.03);
    g.add(ltT);
    // nível bolha verde tático
    box(0.018, 0.009, 0.012, -0.029, oy + 0.022, -0.03, M.bubbleGreen, g);
    // lentes ópticas curvas + reflexo solar dinâmico (frontal e traseira!)
    addConvexLens(0.031, 0, oy, 0.238, 1, M.lensHolo, g, lensGlints, 0xffd2a8);
    addConvexLens(0.027, 0, oy, -0.128, -1, M.glass, g, lensGlints, 0x9cffde);

    // laser PEQ-15 + lanterna lateral
    box(0.028, 0.03, 0.1, -0.044, 0.022, 0.37, M.tan, g);
    cyl(0.005, 0.01, -0.046, 0.026, 0.422, M.laserDot, g, 8);
    cyl(0.012, 0.085, 0.044, 0.012, 0.42, M.dark, g, 12);
    // foregrip ergonômico
    const fg = box(0.034, 0.08, 0.052, 0, -0.056, 0.35, M.polymer, g);
    fg.rotation.x = 0.38;
    // coronha tática crane esculpida + tubo buffer
    cyl(0.021, 0.24, 0, 0.012, -0.26, M.dark, g, 14);
    extrudeSide(
      [
        [-0.45, 0.04],
        [-0.24, 0.032],
        [-0.22, -0.035],
        [-0.35, -0.06],
        [-0.45, -0.095],
      ],
      0.044,
      M.polymer,
      g
    );
    box(0.05, 0.138, 0.022, 0, -0.026, -0.462, M.dark, g);
    // empunhadura ergonômica + guarda-mato + gatilho
    extrudeSide(
      [
        [-0.12, -0.05],
        [-0.06, -0.05],
        [-0.085, -0.17],
        [-0.145, -0.165],
      ],
      0.032,
      M.polymer,
      g
    );
    box(0.018, 0.008, 0.08, 0, -0.09, -0.02, M.dark, g);
    const trig = box(0.006, 0.026, 0.01, 0, -0.072, -0.035, M.chrome, g);
    trig.rotation.x = 0.3;
    // carregador curvo PMAG
    const magG = new THREE.Group();
    magG.position.set(0, -0.14, 0.095);
    g.add(magG);
    const m1 = box(0.04, 0.11, 0.068, 0, 0.032, 0, M.polymer, magG);
    m1.rotation.x = 0.08;
    const m2 = box(0.04, 0.092, 0.066, 0, -0.055, 0.018, M.polymer, magG);
    m2.rotation.x = 0.28;
    box(0.044, 0.016, 0.072, 0, -0.1, 0.032, M.dark, magG);
    w.mag = magG;
    w.magBase.copy(magG.position);
    w.bolt = box(0.056, 0.024, 0.11, 0, 0.036, 0.0, M.chrome, g);
    w.boltBase = 0;
    w.boltTravel = 0.07;
    muzzle.position.set(0, 0.016, 0.94);
    eject.position.set(0.045, 0.026, 0.02);
  } else if (type === "sniper") {
    // ---- Rifle de Precisão Tático (Chassi MRAD / Accuracy International + Luneta Realista de Referência!) ----
    box(0.066, 0.088, 0.44, 0, 0.01, 0.02, M.dark, g);
    // guarda-mão octogonal M-LOK ventilado
    box(0.06, 0.066, 0.38, 0, 0.005, 0.43, M.olive, g);
    for (let i = 0; i < 7; i++) {
      box(0.066, 0.014, 0.032, 0, 0.01, 0.27 + i * 0.052, M.dark, g);
    }
    picatinny(0.7, 0, 0.057, 0.16, g);
    // cano flutuante pesado estriado + freio de boca tático com câmaras + furo escuro
    cyl(0.017, 0.84, 0, 0.018, 0.8, hm, g, 20);
    cyl(0.022, 0.042, 0, 0.018, 0.61, M.dark, g, 16);
    box(0.046, 0.038, 0.13, 0, 0.018, 1.24, M.dark, g);
    cyl(0.011, 0.01, 0, 0.018, 1.306, M.bore, g, 12);
    for (let i = 0; i < 3; i++) {
      box(0.05, 0.016, 0.015, 0, 0.018, 1.195 + i * 0.034, M.chrome, g);
    }

    // ---- LUNETA DE SNIPER CNC DETALHADA COM LENTES CONVEXAS & REFLEXO SOLAR REALISTA ----
    const scY = 0.138;
    box(0.046, 0.028, 0.25, 0, 0.078, 0.06, M.tan, g);
    for (const rz of [-0.04, 0.14]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.0095, 10, 22), M.opticBody);
      ring.position.set(0, scY, rz);
      g.add(ring);
      box(0.024, 0.048, 0.028, 0, 0.096, rz, M.opticBody, g);
    }
    cyl(0.028, 0.35, 0, scY, 0.06, M.opticBody, g, 22);
    taperCyl(0.049, 0.029, 0.092, 0, scY, 0.26, M.opticBody, g, 22);
    cyl(0.051, 0.09, 0, scY, 0.34, M.opticBody, g, 22); // sunshade / capô frontal
    cyl(0.043, 0.08, 0, scY, -0.14, M.opticBody, g, 22);
    const oRing = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.0065, 10, 22), M.turretDial);
    oRing.position.set(0, scY, -0.105);
    g.add(oRing);

    // Lentes convexas revestidas (frontal e traseira) + brilho solar vivo passando na lente!
    addConvexLens(0.045, 0, scY, 0.382, 1, M.glass, g, lensGlints, 0xfff0be);
    addConvexLens(0.037, 0, scY, -0.18, -1, M.glass, g, lensGlints, 0xb8ffdf);

    // Torre superior de elevação CNC com marcações numéricas
    const topTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.038, 20), M.turretDial);
    topTurret.position.set(0, scY + 0.043, 0.05);
    topTurret.castShadow = true;
    g.add(topTurret);
    // Torre lateral esquerda + nível bolha verde luminoso
    const leftTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.034, 18), M.turretDial);
    leftTurret.rotation.z = Math.PI / 2;
    leftTurret.position.set(-0.044, scY, 0.05);
    g.add(leftTurret);
    box(0.026, 0.013, 0.018, -0.042, scY + 0.03, -0.02, M.dark, g);
    box(0.018, 0.009, 0.013, -0.042, scY + 0.032, -0.02, M.bubbleGreen, g);
    // Torre lateral direita (R2/R1/L1)
    const rightTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.034, 18), M.turretDial);
    rightTurret.rotation.z = Math.PI / 2;
    rightTurret.position.set(0.044, scY, 0.05);
    g.add(rightTurret);

    // Coronha esqueleto tática esculpida (estilo precision chassis) com apoio de bochecha + monopé
    extrudeSide(
      [
        [-0.52, 0.03],
        [-0.18, 0.032],
        [-0.18, -0.03],
        [-0.36, -0.055],
        [-0.52, -0.105],
      ],
      0.046,
      M.tan,
      g
    );
    box(0.048, 0.034, 0.18, 0, 0.052, -0.35, M.polymer, g); // cheek riser
    box(0.016, 0.05, 0.016, 0, 0.022, -0.31, M.chrome, g);
    box(0.016, 0.05, 0.016, 0, 0.022, -0.39, M.chrome, g);
    box(0.056, 0.145, 0.03, 0, -0.036, -0.535, M.polymer, g);
    // empunhadura vertical + guarda-mato + gatilho
    extrudeSide(
      [
        [-0.14, -0.04],
        [-0.085, -0.04],
        [-0.1, -0.17],
        [-0.16, -0.165],
      ],
      0.034,
      M.polymer,
      g
    );
    box(0.02, 0.008, 0.085, 0, -0.082, -0.03, M.dark, g);
    box(0.006, 0.026, 0.01, 0, -0.064, -0.045, M.chrome, g).rotation.x = 0.25;
    // bipé articulado
    box(0.046, 0.034, 0.058, 0, -0.05, 0.58, M.dark, g);
    for (const s of [-1, 1]) {
      const leg = cyl(0.0095, 0.25, s * 0.046, -0.095, 0.67, M.steel, g, 10);
      leg.rotation.x = 0.42;
      leg.rotation.y = s * 0.16;
      const foot = cyl(0.015, 0.028, s * 0.07, -0.148, 0.77, M.polymer, g, 10);
      foot.rotation.x = 0.42;
    }
    w.mag = box(0.042, 0.09, 0.125, 0, -0.088, 0.06, M.dark, g);
    w.magBase.copy(w.mag.position);
    w.bolt = new THREE.Group();
    g.add(w.bolt);
    w.bolt.position.set(0.046, 0.03, -0.04);
    cyl(0.012, 0.105, 0.0, 0, 0, M.chrome, w.bolt, 12);
    box(0.068, 0.011, 0.013, 0.034, -0.005, 0, M.steel, w.bolt);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 10), M.polymer);
    knob.position.set(0.074, -0.02, 0.0);
    w.bolt.add(knob);
    w.boltBase = -0.04;
    w.boltTravel = 0.1;
    muzzle.position.set(0, 0.018, 1.32);
    eject.position.set(0.048, 0.036, 0.05);
  } else if (type === "shotgun") {
    // ---- Shotgun Tática de Combate (Benelli M4 / Mossberg 590A1) ----
    box(0.07, 0.094, 0.34, 0, 0.005, 0.0, M.dark, g);
    picatinny(0.19, 0, 0.058, 0.0, g);
    cyl(0.021, 0.67, 0, 0.026, 0.51, hm, g, 18);
    cyl(0.015, 0.01, 0, 0.026, 0.88, M.bore, g, 14);
    cyl(0.026, 0.43, 0, 0.028, 0.4, M.dark, g, 14);
    for (let i = 0; i < 7; i++) {
      box(0.036, 0.011, 0.02, 0, 0.049, 0.22 + i * 0.054, M.steel, g);
    }
    cyl(0.018, 0.57, 0, -0.028, 0.47, M.steel, g, 14);
    box(0.044, 0.076, 0.028, 0, 0.0, 0.73, M.dark, g);
    cyl(0.0255, 0.056, 0, 0.026, 0.86, M.dark, g, 16);
    // micro red-dot reflexo com lente curva + reflexo solar!
    box(0.036, 0.034, 0.058, 0, 0.084, 0.02, M.opticBody, g);
    addConvexLens(0.014, 0, 0.086, 0.049, 1, M.lensHolo, g, lensGlints, 0xffcaa0);
    addConvexLens(0.013, 0, 0.086, -0.009, -1, M.lensHolo, g, lensGlints, 0xffb888);
    box(0.012, 0.034, 0.012, 0, 0.062, 0.81, M.steel, g);
    // side-saddle com 5 cartuchos vermelhos + latão
    box(0.014, 0.046, 0.168, -0.042, 0.005, 0.0, M.polymer, g);
    for (let i = 0; i < 5; i++) {
      const sz = -0.062 + i * 0.031;
      const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.0105, 0.0105, 0.052, 10), M.red);
      sh.position.set(-0.049, 0.004, sz);
      g.add(sh);
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.0112, 0.0112, 0.014, 10), M.brass);
      br.position.set(-0.049, 0.027, sz);
      g.add(br);
    }
    // coronha de nogueira esculpida com empunhadura
    extrudeSide(
      [
        [-0.47, 0.025],
        [-0.14, 0.03],
        [-0.14, -0.045],
        [-0.2, -0.14],
        [-0.25, -0.135],
        [-0.22, -0.05],
        [-0.47, -0.095],
      ],
      0.048,
      M.wood,
      g
    );
    box(0.056, 0.13, 0.028, 0, -0.035, -0.482, M.polymer, g);
    // telha / pump serrilhada
    const pumpG = new THREE.Group();
    pumpG.position.set(0, -0.028, 0.34);
    g.add(pumpG);
    box(0.068, 0.062, 0.23, 0, 0, 0, M.polymer, pumpG);
    for (let i = 0; i < 7; i++) {
      box(0.072, 0.052, 0.012, 0, 0, -0.09 + i * 0.03, M.dark, pumpG);
    }
    w.pump = pumpG;
    w.pumpBase = 0.34;
    box(0.012, 0.032, 0.095, 0.036, 0.018, 0.03, M.chrome, g);
    muzzle.position.set(0, 0.026, 0.9);
    eject.position.set(0.048, 0.03, 0.03);
  } else {
    // ---- Metralhadora Rotativa (Minigun 6 Canos) ----
    box(0.115, 0.135, 0.42, 0, 0.0, -0.02, M.dark, g);
    cyl(0.052, 0.24, 0, 0.06, -0.06, M.steel, g, 18);
    for (let i = 0; i < 6; i++) {
      cyl(0.059, 0.012, 0, 0.06, -0.14 + i * 0.032, M.dark, g, 18);
    }
    // alça superior + mira reflexo tática com reflexo solar
    box(0.028, 0.055, 0.028, 0, 0.12, 0.11, M.steel, g);
    box(0.028, 0.055, 0.028, 0, 0.12, -0.1, M.steel, g);
    box(0.036, 0.024, 0.25, 0, 0.15, 0.005, M.polymer, g);
    box(0.04, 0.038, 0.055, 0, 0.18, 0.06, M.opticBody, g);
    addConvexLens(0.015, 0, 0.182, 0.088, 1, M.lensHolo, g, lensGlints, 0xffcaa0);

    // caixa de munição + fita articulada de 12 cartuchos de latão
    box(0.105, 0.165, 0.23, -0.12, -0.025, -0.01, M.olive, g);
    box(0.109, 0.028, 0.21, -0.12, 0.01, -0.01, M.tan, g);
    for (let i = 0; i < 12; i++) {
      const tt = i / 11;
      const bx = -0.086 + tt * 0.056;
      const by = 0.058 + Math.sin(tt * Math.PI) * 0.038;
      const bz = -0.025 + tt * 0.04;
      const b = cyl(0.0085, 0.048, bx, by, bz, M.brass, g, 8);
      b.rotation.set(0, 0, Math.PI / 2 - tt * 0.65);
    }
    cyl(0.056, 0.26, 0, 0, 0.32, M.dark, g, 18);
    cyl(0.063, 0.035, 0, 0, 0.44, M.steel, g, 18);
    const bar = new THREE.Group();
    bar.position.set(0, 0, 0.48);
    g.add(bar);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const bx = Math.cos(a) * 0.031,
        by = Math.sin(a) * 0.031;
      cyl(0.0105, 0.47, bx, by, 0.22, i % 2 === 0 ? hm : M.steel, bar, 10);
      cyl(0.0125, 0.036, bx, by, 0.46, M.dark, bar, 10);
      cyl(0.006, 0.008, bx, by, 0.478, M.bore, bar, 8);
    }
    for (const cz of [0.04, 0.24, 0.4]) {
      cyl(0.048, 0.022, 0, 0, cz, M.dark, bar, 18);
    }
    w.barrels = bar;
    box(0.075, 0.11, 0.16, 0, -0.01, -0.3, M.olive, g);
    const grip = box(0.042, 0.11, 0.055, 0, -0.115, -0.14, M.polymer, g);
    grip.rotation.x = -0.25;
    w.bolt = box(0.062, 0.026, 0.11, 0, 0.088, 0.06, M.chrome, g);
    w.boltBase = 0.06;
    w.boltTravel = 0.05;
    muzzle.position.set(0, 0, 0.99);
    eject.position.set(0.065, 0.01, 0.02);
  }
  heatMats.forEach((m) => (m.emissiveIntensity = 0));
  muzzle.add(w.flash);

  // Mescla partes estáticas por material para cortar ~75% dos draw calls das armas!
  const dynSet = new Set<THREE.Object3D>([muzzle, eject, w.flash]);
  if (w.bolt) dynSet.add(w.bolt);
  if (w.pump) dynSet.add(w.pump);
  if (w.mag) dynSet.add(w.mag);
  if (w.barrels) dynSet.add(w.barrels);
  lensGlints.forEach((lg) => dynSet.add(lg.anchor));

  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const toRemove: THREE.Object3D[] = [];
  g.updateMatrixWorld(true);
  for (const ch of [...g.children]) {
    if (dynSet.has(ch) || !(ch as THREE.Mesh).isMesh) continue;
    const ms = ch as THREE.Mesh;
    if (Array.isArray(ms.material)) continue;
    let geo = ms.geometry.index ? ms.geometry.toNonIndexed() : ms.geometry.clone();
    for (const k of Object.keys(geo.attributes)) {
      if (k !== "position" && k !== "normal" && k !== "uv") geo.deleteAttribute(k);
    }
    if (!geo.attributes.uv) geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    if (!geo.attributes.normal) geo.computeVertexNormals();
    geo.applyMatrix4(ms.matrix);
    const list = batches.get(ms.material) ?? [];
    list.push(geo);
    batches.set(ms.material, list);
    toRemove.push(ms);
  }
  batches.forEach((geos, mat) => {
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = mat !== M.glass && mat !== M.lensHolo && mat !== M.bore;
    m.receiveShadow = true;
    g.add(m);
  });
  toRemove.forEach((m) => g.remove(m));

  return w;
}

export type Mount = {
  root: THREE.Group;
  lift: THREE.Group;
  yaw: THREE.Group;
  pitch: THREE.Group;
  lid: THREE.Mesh;
};

export function buildMount(): Mount {
  const root = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.215, 0.085, 22), M.olive);
  base.position.y = 0.0;
  base.castShadow = true;
  base.receiveShadow = true;
  root.add(base);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.158, 0.015, 10, 28), M.dark);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.045;
  root.add(ring);
  const gearRing = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.01, 8, 24), M.steel);
  gearRing.rotation.x = Math.PI / 2;
  gearRing.position.y = 0.052;
  root.add(gearRing);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.018, 6), M.dark);
    b.position.set(Math.cos(a) * 0.188, 0.042, Math.sin(a) * 0.188);
    root.add(b);
  }
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.034, 22), M.rust);
  lid.position.y = 0.052;
  lid.scale.set(0.001, 1, 0.001);
  root.add(lid);

  const lift = new THREE.Group();
  root.add(lift);
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.09, 0.105, 16), M.dark);
  col.position.y = 0.072;
  col.castShadow = true;
  lift.add(col);
  for (const s of [-1, 1]) {
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.11, 10), M.dark);
    sleeve.position.set(s * 0.115, 0.085, 0);
    sleeve.rotation.z = -s * 0.2;
    lift.add(sleeve);
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.19, 10), M.chrome);
    p.position.set(s * 0.106, 0.13, 0);
    p.rotation.z = -s * 0.2;
    lift.add(p);
  }
  const yaw = new THREE.Group();
  yaw.position.y = 0.125;
  lift.add(yaw);
  const turntable = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.112, 0.048, 20), M.dark);
  turntable.castShadow = true;
  yaw.add(turntable);
  for (const s of [-1, 1]) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.148, 0.17), M.olive);
    plate.position.set(s * 0.082, 0.062, 0);
    plate.castShadow = true;
    yaw.add(plate);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.032, 12), M.steel);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(s * 0.092, 0.11, 0);
    yaw.add(cap);
  }
  const pitch = new THREE.Group();
  pitch.position.y = 0.175;
  yaw.add(pitch);
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.205, 10), M.chrome);
  axle.rotation.z = Math.PI / 2;
  pitch.add(axle);
  return { root, lift, yaw, pitch, lid };
}
