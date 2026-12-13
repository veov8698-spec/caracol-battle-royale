import * as THREE from "three";
import * as CANNON from "cannon-es";
import * as TX from "../scene/textures";
import { SHARED, resetMaterials, pbrMaterial, patchMaterial, terrainMaterial, foliageMaterial } from "../scene/materials";
import { H, HOUSE, HOUSE_GROUND, streamZ, streamHalfW, waterY, pathDist, buildNearTerrain, buildFarTerrain, PUDDLES, forestness, NEAR_SIZE } from "../scene/terrain";
import { createSky, bakeEnvironment, bakeEnvironmentFromEquirect, farTerrainMaterial, SUN_DIR as FARM_SUN_DIR, HORIZON } from "../scene/sky";
import { buildHouse } from "../scene/house";
import { createForest } from "../scene/forest";
import { createGrass, createFlowers, createLitter, createRocks } from "../scene/flora";
import { createFences, createGarden, createProps, createHens, createPuddles, createContactShadows } from "../scene/farm";
import { createWater, PlanarReflection } from "../scene/water";
import { AuditAgent } from "../scene/audit";
import { mulberry32 } from "../scene/noise";
import { REGISTRY, resetRegistry, inGarden, inHouse } from "../scene/layout";

export const SIZE = 140;
const FOREST_FOG = new THREE.Color(0.03, 0.06, 0.045);
export const ARENA_R = 62;
export const CLIMB_LIMIT_R = 64;
export const SUN_DIR = FARM_SUN_DIR.clone();

export type Phys = { world: CANNON.World; mObj: CANNON.Material; mGround: CANNON.Material };
export type Terrain = { mud: number; sand: number; water: number };

const HC_RES = 0.7;
const HC_N = Math.round(NEAR_SIZE / HC_RES);
const STAMP_RES = 256;
const STAMP_SIZE = 144;
const STAMP_ORIGIN: [number, number] = [-72, -72];


type DynProp = {
  mesh: THREE.Mesh;
  body: CANNON.Body;
  initP: CANNON.Vec3;
  initQ: CANNON.Quaternion;
};

export class Env {
  solids: THREE.Object3D[] = [];
  dyn: DynProp[] = [];
  sun!: THREE.DirectionalLight;
  /** Altura do terreno via grade em cache (bilinear) — muito mais rápida que H() */
  groundHeight = (x: number, z: number): number => {
    const half = NEAR_SIZE / 2;
    if (x <= -half + 0.01 || x >= half - 0.01 || z <= -half + 0.01 || z >= half - 0.01) return H(x, z);
    const u = (x + half) / HC_RES, v = (z + half) / HC_RES;
    const i = Math.floor(u), j = Math.floor(v);
    const fu = u - i, fv = v - j;
    const g = this.hcache, n = HC_N + 1;
    const a = g[j * n + i], b = g[j * n + i + 1], c = g[(j + 1) * n + i], d = g[(j + 1) * n + i + 1];
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
  };
  private hcache = new Float32Array((HC_N + 1) * (HC_N + 1));
  /** objetos sólidos SEM o terreno (apenas proxies leves, caixas dinâmicas e obstáculos escaláveis) */
  props: THREE.Object3D[] = [];
  groundMesh!: THREE.Mesh;
  private obsGrid = new Map<number, { type: "cyl" | "sph"; x: number; y0: number; y1: number; z: number; r: number; kind: "wood" | "rock"; stamp: number }[]>();
  private obsStamp = 0;
  private obsCell = 8;

  private addObsToGrid(rec: { type: "cyl" | "sph"; x: number; y0: number; y1: number; z: number; r: number; kind: "wood" | "rock"; stamp: number }) {
    const cs = this.obsCell;
    const minX = Math.floor((rec.x - rec.r) / cs), maxX = Math.floor((rec.x + rec.r) / cs);
    const minZ = Math.floor((rec.z - rec.r) / cs), maxZ = Math.floor((rec.z + rec.r) / cs);
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const key = ((cx + 128) << 9) | (cz + 128);
        let arr = this.obsGrid.get(key);
        if (!arr) { arr = []; this.obsGrid.set(key, arr); }
        arr.push(rec);
      }
    }
  }

  /** Raycast analítico O(1) via grade 2D contra todos os troncos (cilindros) e pedras (esferas) — ~100x mais rápido que Raycaster em InstancedMesh */
  rayObstacles(o: THREE.Vector3, d: THREE.Vector3, max: number): { point: THREE.Vector3; normal: THREE.Vector3; dist: number; kind: "wood" | "rock" } | null {
    const cs = this.obsCell;
    const ox = o.x, oy = o.y, oz = o.z;
    const dx = d.x, dy = d.y, dz = d.z;
    const stamp = ++this.obsStamp;
    let bestT = max;
    let bestKind: "wood" | "rock" = "rock";
    let nx = 0, ny = 1, nz = 0;
    let hit = false;

    // DDA 2D simples pela grade espacial XZ
    let cx = Math.floor(ox / cs), cz = Math.floor(oz / cs);
    const stepX = dx > 1e-6 ? 1 : dx < -1e-6 ? -1 : 0;
    const stepZ = dz > 1e-6 ? 1 : dz < -1e-6 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(cs / dx) : 1e9;
    const tDeltaZ = stepZ !== 0 ? Math.abs(cs / dz) : 1e9;
    let tMaxX = stepX > 0 ? ((cx + 1) * cs - ox) / dx : stepX < 0 ? (cx * cs - ox) / dx : 1e9;
    let tMaxZ = stepZ > 0 ? ((cz + 1) * cs - oz) / dz : stepZ < 0 ? (cz * cs - oz) / dz : 1e9;
    let tCell = 0;

    for (let iter = 0; iter < 32 && tCell <= bestT; iter++) {
      const key = ((cx + 128) << 9) | (cz + 128);
      const list = this.obsGrid.get(key);
      if (list) {
        for (let i = 0; i < list.length; i++) {
          const r = list[i];
          if (r.stamp === stamp) continue;
          r.stamp = stamp;
          if (r.type === "cyl") {
            const rx = ox - r.x, rz = oz - r.z;
            const a = dx * dx + dz * dz;
            if (a < 1e-8) continue;
            const b = 2 * (rx * dx + rz * dz);
            const c = rx * rx + rz * rz - r.r * r.r;
            const disc = b * b - 4 * a * c;
            if (disc < 0) continue;
            const t = (-b - Math.sqrt(disc)) / (2 * a);
            if (t > 0.02 && t < bestT) {
              const py = oy + dy * t;
              if (py >= r.y0 && py <= r.y1) {
                bestT = t;
                const px = ox + dx * t - r.x, pz = oz + dz * t - r.z;
                const il = 1 / Math.max(1e-5, Math.hypot(px, pz));
                nx = px * il; ny = 0; nz = pz * il;
                bestKind = r.kind;
                hit = true;
              }
            }
          } else {
            const rx = ox - r.x, ry = oy - r.y0, rz = oz - r.z;
            const b = rx * dx + ry * dy + rz * dz;
            const c = rx * rx + ry * ry + rz * rz - r.r * r.r;
            const disc = b * b - c;
            if (disc < 0) continue;
            const t = -b - Math.sqrt(disc);
            if (t > 0.02 && t < bestT) {
              bestT = t;
              const px = ox + dx * t - r.x, py = oy + dy * t - r.y0, pz = oz + dz * t - r.z;
              const il = 1 / Math.max(1e-5, Math.hypot(px, py, pz));
              nx = px * il; ny = py * il; nz = pz * il;
              bestKind = r.kind;
              hit = true;
            }
          }
        }
      }
      if (tMaxX < tMaxZ) { tCell = tMaxX; tMaxX += tDeltaX; cx += stepX; }
      else { tCell = tMaxZ; tMaxZ += tDeltaZ; cz += stepZ; }
    }
    if (!hit) return null;
    return {
      point: new THREE.Vector3(ox + dx * bestT, oy + dy * bestT, oz + dz * bestT),
      normal: new THREE.Vector3(nx, ny, nz),
      dist: bestT,
      kind: bestKind,
    };
  }
  private hemi!: THREE.HemisphereLight;
  private fireflies!: THREE.Points;
  private fo = 0;
  /** 0 = campo aberto, 1 = mata fechada (suavizado) */
  get forestAmt() { return this.fo; }

  /** Raio contra o relevo (marcha + bisseção) — substitui 74 mil testes de triângulo por ~100 amostras */
  rayGround(o: THREE.Vector3, d: THREE.Vector3, max: number): { point: THREE.Vector3; normal: THREE.Vector3; dist: number } | null {
    const gh = this.groundHeight;
    let t0 = 0;
    const f00 = o.y - gh(o.x, o.z);
    if (f00 < -0.12) return null;
    let t = 0;
    while (t < max) {
      const t1 = Math.min(max, t + 0.1 + t * 0.03);
      const f1 = o.y + d.y * t1 - gh(o.x + d.x * t1, o.z + d.z * t1);
      if (f1 <= 0) {
        let a = t0, b = t1;
        for (let k = 0; k < 7; k++) {
          const m = (a + b) * 0.5;
          if (o.y + d.y * m - gh(o.x + d.x * m, o.z + d.z * m) > 0) a = m;
          else b = m;
        }
        const px = o.x + d.x * b, pz = o.z + d.z * b;
        const e = 0.35;
        const normal = new THREE.Vector3(gh(px - e, pz) - gh(px + e, pz), 2 * e, gh(px, pz - e) - gh(px, pz + e)).normalize();
        return { point: new THREE.Vector3(px, gh(px, pz), pz), normal, dist: b };
      }
      t0 = t1;
      t = t1;
    }
    return null;
  }

  private stampData = new Uint8Array(STAMP_RES * STAMP_RES * 4);
  private stampTex: THREE.DataTexture;
  private stampDirty = false;
  private sky!: ReturnType<typeof createSky>;
  private envTex: THREE.Texture | null = null;
  private hens!: ReturnType<typeof createHens>;
  private puddleBoxes: [number, number, number][] = PUDDLES;
  private skyRenderer: THREE.WebGLRenderer | null = null;

  constructor(private scene: THREE.Scene, public phys: Phys) {
    resetRegistry();
    resetMaterials();

    scene.fog = new THREE.FogExp2(HORIZON.getHex(), 0.0025);
    (scene.fog as THREE.FogExp2).color.copy(HORIZON);

    this.stampTex = new THREE.DataTexture(this.stampData, STAMP_RES, STAMP_RES, THREE.RGBAFormat);
    this.stampTex.magFilter = THREE.LinearFilter;
    this.stampTex.minFilter = THREE.LinearFilter;
    this.stampTex.needsUpdate = true;

    SHARED.uNoise.value = TX.noiseTexture(256);
    SHARED.uSunColor.value.set(0xffd9a8).multiplyScalar(1.1);

    // ---- texturas PBR (256px otimizado para jogo em 60fps) ----
    const stoneT = TX.stoneTexture();
    const brickT = TX.brickTexture();
    const mortarT = TX.mortarTexture();
    const tileT = TX.roofTileTexture();
    const wood0 = TX.woodTexture(0);
    const wood1 = TX.woodTexture(1);
    const barkOak = TX.barkTexture("oak");
    const barkPine = TX.barkTexture("pine");
    const barkBirch = TX.barkTexture("birch");
    const barkAncient = TX.barkTexture("ancient");
    const grassT = TX.grassGroundTexture();
    const dirtT = TX.dirtGroundTexture();
    const mudT = TX.mudTexture();
    const pebbleT = TX.pebbleTexture();
    const rockT = TX.rockTexture();
    const tilledT = TX.tilledSoilTexture();

    const leaf = {
      oak: TX.leafTexture("oak"),
      broad: TX.leafTexture("broad"),
      birch: TX.leafTexture("birch"),
      pine: TX.leafTexture("pine"),
      fir: TX.leafTexture("fir"),
      fern: TX.leafTexture("fern"),
      fallen: TX.leafTexture("fallen"),
      shrub: TX.leafTexture("shrub"),
    };

    // ---- materiais ----
    const GY = HOUSE_GROUND;
    const wx = (set: TX.PBRSet, name: string, along: 0 | 1 | 2, extra: Record<string, unknown> = {}) => {
      const m = pbrMaterial(name, "madeira", set, 0.9, { normalScale: 1.1, viewDist: 3.5 });
      patchMaterial(m, { boxUV: { metersPerTile: 0.9, along }, weather: { mossH: 0.6, mossUp: 0.0, damp: 0.7, stain: 0.35, baseY: GY, ...extra } });
      return m;
    };
    const stoneMat = pbrMaterial("pedra-parede", "pedra", stoneT, 0.9, { normalScale: 1.15, viewDist: 4 });
    patchMaterial(stoneMat, { boxUV: { metersPerTile: 0.9 }, weather: { mossH: 1.2, mossUp: 0.12, damp: 0.9, stain: 0.7, baseY: GY } });
    const stoneBaseMat = pbrMaterial("pedra-base", "pedra", stoneT, 0.9, { normalScale: 1.2, viewDist: 4 });
    patchMaterial(stoneBaseMat, { boxUV: { metersPerTile: 1.1 }, weather: { mossH: 1.8, mossUp: 0.2, damp: 1.0, stain: 0.2, baseY: GY, mossAmount: 0.1 } });
    const brickMat = pbrMaterial("tijolo-parede", "tijolo", brickT, 0.7, { normalScale: 1.1, viewDist: 4 });
    patchMaterial(brickMat, { boxUV: { metersPerTile: 0.7 }, weather: { mossH: 1.0, mossUp: 0.1, damp: 0.9, stain: 0.6, baseY: GY } });
    const mortarMat = pbrMaterial("argamassa-parede", "argamassa", mortarT, 0.6, { normalScale: 1.3, viewDist: 4 });
    patchMaterial(mortarMat, { boxUV: { metersPerTile: 0.6 }, weather: { mossH: 1.2, mossUp: 0.1, damp: 1.0, stain: 0.8, baseY: GY } });
    [stoneMat, stoneBaseMat, brickMat].forEach((m) => m.color.setScalar(1.12));
    mortarMat.color.setScalar(1.06);

    const tileMat = pbrMaterial("telha", "telha", tileT, 0.8, { normalScale: 1.0, viewDist: 8 });
    patchMaterial(tileMat, { boxUV: { metersPerTile: 0.8, along: 2 } });

    const woodX = wx(wood0, "madeira-x", 0);
    const woodY = wx(wood0, "madeira-y", 1);
    const woodZ = wx(wood0, "madeira-z", 2);
    const woodDark = wx(wood1, "madeira-escura", 0);
    const iron = new THREE.MeshStandardMaterial({ color: 0x2a2826, metalness: 0.85, roughness: 0.55 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x9db4bc, roughness: 0.03, metalness: 0.0, transparent: true, opacity: 0.32, envMapIntensity: 2.0 });
    const interior = new THREE.MeshStandardMaterial({ color: 0x241a12, roughness: 1, side: THREE.BackSide, emissive: 0x3a2008, emissiveIntensity: 0.5 });

    const fenceWood = (set: TX.PBRSet, name: string, along: 0 | 1 | 2) => {
      const m = pbrMaterial(name, "madeira", set, 0.65, { normalScale: 1.3, viewDist: 2.5, roughness: 0.9 });
      m.envMapIntensity = 0.4;
      patchMaterial(m, { boxUV: { metersPerTile: 0.65, along }, weather: { mossH: 0.25, mossUp: 0.0, damp: 0.5, stain: 0.0, instanceBase: true, mossAmount: -0.2 } });
      return m;
    };
    const fenceY = fenceWood(wood1, "cerca-poste", 1);
    const fenceX = fenceWood(wood1, "cerca-travessa", 0);

    const barkMat = (set: TX.PBRSet, name: string, mpt: number, moss = 0.12) => {
      const m = pbrMaterial(name, "casca", set, mpt, { normalScale: 1.4, vertexColors: true, viewDist: 2.5, roughness: 0.94 });
      m.envMapIntensity = 0.34;
      patchMaterial(m, { weather: { mossH: 1.4, mossUp: 0.05, damp: 0.5, stain: 0, instanceBase: true, mossAmount: moss } });
      return m;
    };
    const bark = {
      oak: barkMat(barkOak, "casca-carvalho", 0.85),
      pine: barkMat(barkPine, "casca-pinheiro", 0.95, 0.05),
      birch: barkMat(barkBirch, "casca-betula", 0.85, 0.0),
      ancient: barkMat(barkAncient, "casca-ancestral", 1.05, 0.25),
    };

    const foliage = {
      spruce: foliageMaterial(leaf.fir, { trans: 0.28, sway: 0.7, alphaTest: 0.26 }),
      pine: foliageMaterial(leaf.pine, { trans: 0.32, sway: 0.8, alphaTest: 0.26 }),
      oak: foliageMaterial(leaf.oak, { trans: 0.42, sway: 1.0, alphaTest: 0.32 }),
      beech: foliageMaterial(leaf.broad, { trans: 0.42, sway: 1.0, alphaTest: 0.32 }),
      birch: foliageMaterial(leaf.birch, { trans: 0.45, sway: 1.3, alphaTest: 0.32 }),
      ancient: foliageMaterial(leaf.oak, { trans: 0.42, sway: 0.8, alphaTest: 0.32 }),
      shrub: foliageMaterial(leaf.shrub, { trans: 0.3, sway: 0.9, alphaTest: 0.30 }),
      fern: foliageMaterial(leaf.fern, { trans: 0.32, sway: 0.7, alphaTest: 0.30 }),
    };

    const farMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
    const rockMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0 });
    patchMaterial(rockMat, { triplanar: { tex: rockT.map, metersPerTile: 1.15, bump: 1.15 }, weather: { mossH: 0.5, mossUp: 0.75, damp: 0.5, stain: 0, instanceBase: true, wet: true, mossAmount: 0.0 } });

    const soilMat = pbrMaterial("terra-arada", "terra", tilledT, 0.85, { normalScale: 1.5, vertexColors: true, viewDist: 2.0 });
    const forestT = TX.forestFloorTexture();
    const mossT = TX.mossTexture();
    const terrMat = terrainMaterial({ grass: grassT, dirt: dirtT, mud: mudT, pebble: pebbleT, rock: rockT, forest: forestT }, this.stampTex, STAMP_ORIGIN, STAMP_SIZE);

    // ---- céu e iluminação (céu equiretangular real com nuvens volumosas) ----
    this.sky = createSky((tex) => {
      if (this.skyRenderer) {
        if (this.envTex) this.envTex.dispose();
        this.envTex = bakeEnvironmentFromEquirect(this.skyRenderer, tex);
        this.scene.environment = this.envTex;
        this.scene.environmentIntensity = 0.95;
      }
    });
    scene.add(this.sky.mesh);

    const hemi = new THREE.HemisphereLight(0xa8c8e8, 0x2f3b1e, 0.45);
    this.hemi = hemi;
    scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xffdcb0, 3.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -18;
    sc.right = 18;
    sc.top = 18;
    sc.bottom = -18;
    sc.near = 1;
    sc.far = 220;
    this.sun.shadow.bias = -0.00012;
    this.sun.shadow.normalBias = 0.008;
    this.sun.position.copy(SUN_DIR).multiplyScalar(120);
    this.sun.target.position.set(0, 0, 0);
    scene.add(this.sun, this.sun.target);

    // ---- terreno ----
    const nearT = new THREE.Mesh(buildNearTerrain(144), terrMat);
    nearT.receiveShadow = true;
    nearT.name = "terreno-proximo";
    nearT.userData.kind = "ground";
    nearT.layers.enable(1);

    const farT = new THREE.Mesh(buildFarTerrain(128), farTerrainMaterial());
    farT.name = "montanhas";
    scene.add(nearT, farT);
    this.solids.push(nearT);
    this.groundMesh = nearT;
    for (let j = 0; j <= HC_N; j++) for (let i = 0; i <= HC_N; i++) this.hcache[j * (HC_N + 1) + i] = H(-NEAR_SIZE / 2 + i * HC_RES, -NEAR_SIZE / 2 + j * HC_RES);

    // ---- casa rural (malha visual só na camada 0 + proxies leves invisíveis na camada 1 para 60fps) ----
    const house = buildHouse({ stone: stoneMat, brick: brickMat, mortar: mortarMat, tile: tileMat, woodX, woodY, woodZ, woodDark, iron, glass, interior, leaf: foliage.shrub, stoneBase: stoneBaseMat });
    house.group.position.set(HOUSE.x, GY, HOUSE.z);
    house.group.rotation.y = HOUSE.rotY;
    scene.add(house.group);
    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
    const houseProxies = new THREE.Group();
    houseProxies.position.set(HOUSE.x, GY, HOUSE.z);
    houseProxies.rotation.y = HOUSE.rotY;
    const addHouseBox = (sx: number, sy: number, sz: number, x: number, y: number, z: number, kind: "rock" | "wood") => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), proxyMat);
      m.position.set(x, y, z);
      m.layers.enable(1);
      m.userData.kind = kind;
      houseProxies.add(m);
      this.solids.push(m);
    };
    addHouseBox(9.1, 3.6, 6.1, 0, 1.8, 0, "rock");       // paredes principais
    addHouseBox(9.6, 2.35, 6.5, 0, 4.7, 0, "rock");      // telhado
    addHouseBox(9.0, 0.5, 2.1, 0, 0.02, 4.05, "wood");   // deck da varanda escalável
    addHouseBox(9.3, 0.32, 2.25, 0, 2.75, 4.05, "wood"); // cobertura da varanda
    scene.add(houseProxies);

    // ---- floresta (troncos + copas + arbustos + samambaias — colisão via grade analítica O(1)) ----
    const forest = createForest({ bark, foliage, stem: bark.oak, far: farMat });
    forest.meshes.forEach((m) => scene.add(m));

    // ---- vegetação e pedras ----
    const grass = createGrass(5600);
    grass.meshes.forEach((m) => scene.add(m));
    const flowers = createFlowers(650);
    flowers.meshes.forEach((m) => scene.add(m));
    const litter = createLitter(leaf.fallen, 1000);
    litter.meshes.forEach((m) => scene.add(m));
    const rocks = createRocks(rockMat);
    rocks.meshes.forEach((m) => scene.add(m));

    // ---- cercas, horta, galinhas, poças ----
    const fences = createFences({ woodY: fenceY, woodX: fenceX });
    scene.add(fences.group);

    const garden = createGarden({ soil: soilMat, woodX: fenceX, woodZ: woodZ, foliageFern: foliage.fern, foliageShrub: foliage.shrub, rock: rockMat });
    scene.add(garden.group);
    // Proxies leves dos 2 blocos de canteiros da horta (substitui dezenas de submalhas na lista de raycast)
    for (const bx of [16.4, 23.4]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.34, 12.6), proxyMat);
      m.position.set(bx + 2.6, H(bx + 2.6, 2.0) + 0.05, 2.0);
      m.layers.enable(1);
      m.userData.kind = "ground";
      scene.add(m);
      this.solids.push(m);
    }

    const props = createProps({ woodX, woodY, iron, bark: bark.pine });
    scene.add(props.group);

    this.hens = createHens();
    scene.add(this.hens.group);
    scene.add(createPuddles().group);

    // ---- riacho (reflexo Fresnel do céu para 60fps suave) ----
    const dummyRefl = new PlanarReflection(8, 8, -0.5);
    const water = createWater(dummyRefl, HORIZON, 0.0025);
    water.mat.uniforms.uReflOn.value = 0;
    scene.add(water.mesh);

    // ---- auditoria geométrica única para corrigir raízes/pedras/cercas ----
    const dummyCam = new THREE.PerspectiveCamera(58, 1, 0.1, 1000);
    const audit = new AuditAgent({
      renderer: null as unknown as THREE.WebGLRenderer,
      camera: dummyCam,
      materials: [],
      fences,
      blocks: house.info.blocks,
      openings: house.info.openings.map((o) => ({ u0: o.u0, u1: o.u1, y0: o.y0, y1: o.y1, id: o.id })),
      scene,
    });
    audit.auditTrees(true);
    audit.auditCollisions();
    audit.auditTrees(true);
    audit.auditFences();

    scene.add(createContactShadows());

    // ---- física Cannon-ES (Heightfield + colisores da fazenda) ----
    this.buildTerrainHeightfield();
    this.buildStaticColliders();
    this.buildDynamicCover(wood0, rockT);
    this.buildForestProps(barkOak, rockT, mossT);
    this.buildFireflies();
    this.props = this.solids.filter((o) => o !== nearT);
  }

  private buildTerrainHeightfield() {
    const hfSpan = 138;
    const hfSeg = 92;
    const elementSize = hfSpan / hfSeg; // 1.5 m
    const matrix: number[][] = [];
    const ox = -hfSpan / 2;
    const oz = hfSpan / 2;
    for (let i = 0; i <= hfSeg; i++) {
      const row: number[] = [];
      const x = ox + i * elementSize;
      for (let j = 0; j <= hfSeg; j++) {
        // Mapeamento exato do Cannon Heightfield rotacionado -PI/2 em X: +i -> +X, +j -> -Z
        const z = oz - j * elementSize;
        row.push(H(x, z));
      }
      matrix.push(row);
    }
    const hf = new CANNON.Heightfield(matrix, { elementSize });
    const body = new CANNON.Body({ mass: 0, material: this.phys.mGround });
    body.addShape(hf);
    body.position.set(ox, 0, oz);
    body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.phys.world.addBody(body);
  }

  private buildStaticColliders() {
    const { world, mObj } = this.phys;

    // 1. Casa e varanda frontal
    const houseBody = new CANNON.Body({ mass: 0, material: mObj });
    houseBody.position.set(HOUSE.x, HOUSE_GROUND, HOUSE.z);
    houseBody.quaternion.setFromEuler(0, HOUSE.rotY, 0);
    houseBody.addShape(new CANNON.Box(new CANNON.Vec3(4.55, 2.8, 3.05)), new CANNON.Vec3(0, 2.7, 0));
    // Piso da varanda frontal escalável (z = +3.0..+5.1)
    houseBody.addShape(new CANNON.Box(new CANNON.Vec3(4.5, 0.25, 1.05)), new CANNON.Vec3(0, 0.02, 4.05));
    world.addBody(houseBody);

    // 2. Árvores e grandes rochas dentro da arena estendida (física Cannon + grade espacial O(1) para raycast)
    for (const r of REGISTRY) {
      if (r.scale.x < 0.001) continue;
      if (Math.hypot(r.x, r.z) > 68) continue;
      if (r.type === "tree") {
        const tr = Math.max(0.18, r.r);
        const h = 7.0;
        this.addObsToGrid({ type: "cyl", x: r.x, y0: r.y - 0.5, y1: r.y + h + 2.0, z: r.z, r: tr * 1.05, kind: "wood", stamp: 0 });
        const b = new CANNON.Body({ mass: 0, material: mObj });
        b.addShape(new CANNON.Cylinder(tr * 0.72, tr * 1.15, h, 8));
        b.position.set(r.x, r.y + h * 0.45, r.z);
        world.addBody(b);
      } else if (r.type === "rock" && r.r > 0.24) {
        const sr = r.r * 0.82;
        this.addObsToGrid({ type: "sph", x: r.x, y0: r.y + sr * 0.14, y1: r.y + sr * 1.2, z: r.z, r: sr, kind: "rock", stamp: 0 });
        if (r.r > 0.32) {
          const b = new CANNON.Body({ mass: 0, material: mObj });
          b.addShape(new CANNON.Sphere(r.r * 0.78));
          b.position.set(r.x, r.y + r.r * 0.78 * 0.15, r.z);
          world.addBody(b);
        }
      }
    }

    // 3. Canteiros elevados da horta
    const BX = [16.4, 23.4], BL = 5.2, BW = 1.25;
    const BZ = [-3.6, -1.35, 0.9, 3.15, 5.4, 7.65];
    for (const bx of BX) {
      for (const bz of BZ) {
        const cx = bx + BL / 2;
        const b = new CANNON.Body({ mass: 0, material: mObj });
        b.addShape(new CANNON.Box(new CANNON.Vec3(BL * 0.5, 0.16, BW * 0.5)));
        b.position.set(cx, H(cx, bz) + 0.05, bz);
        world.addBody(b);
      }
    }
  }

  private buildDynamicCover(wood: TX.PBRSet, rock: TX.PBRSet) {
    const crateMat = new THREE.MeshStandardMaterial({ map: wood.map, normalMap: wood.normalMap, roughnessMap: wood.roughnessMap, roughness: 0.88 });
    const stoneMat = new THREE.MeshStandardMaterial({ map: rock.map, normalMap: rock.normalMap, roughness: 0.82 });
    const spots: [number, number, "crate" | "log" | "stone"][] = [
      [-3.4, 8.2, "crate"],
      [2.8, 7.5, "log"],
      [-6.5, 1.2, "crate"],
      [6.2, 2.4, "stone"],
      [-1.8, -3.5, "log"],
      [11.0, 6.2, "crate"],
      [-11.2, 11.4, "log"],
      [0.8, 15.2, "crate"],
    ];

    for (let i = 0; i < spots.length; i++) {
      const [x, z, kind] = spots[i];
      const gy = H(x, z);
      let geo: THREE.BufferGeometry;
      let shape: CANNON.Shape;
      let yOff = 0.25;
      let mass = 4.5;
      let mat = crateMat;
      if (kind === "crate") {
        geo = new THREE.BoxGeometry(0.62, 0.52, 0.62);
        shape = new CANNON.Box(new CANNON.Vec3(0.31, 0.26, 0.31));
        yOff = 0.27;
      } else if (kind === "log") {
        geo = new THREE.CylinderGeometry(0.18, 0.21, 1.25, 10);
        geo.rotateZ(Math.PI / 2);
        const qcyl = new CANNON.Quaternion();
        qcyl.setFromEuler(0, 0, Math.PI / 2);
        shape = new CANNON.Cylinder(0.18, 0.21, 1.25, 10);
        const mesh = new THREE.Mesh(geo, crateMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.kind = "wood";
        mesh.layers.enable(1);
        const body = new CANNON.Body({ mass: 5.5, material: this.phys.mObj, linearDamping: 0.22, angularDamping: 0.4 });
        body.addShape(shape, new CANNON.Vec3(), qcyl);
        const yaw = (i * 0.9) % Math.PI;
        body.position.set(x, gy + 0.22, z);
        body.quaternion.setFromEuler(0, yaw, 0);
        this.phys.world.addBody(body);
        mesh.userData.dyn = body;
        this.scene.add(mesh);
        this.solids.push(mesh);
        this.dyn.push({ mesh, body, initP: body.position.clone(), initQ: body.quaternion.clone() });
        continue;
      } else {
        geo = new THREE.DodecahedronGeometry(0.34, 1);
        shape = new CANNON.Sphere(0.32);
        yOff = 0.32;
        mass = 8;
        mat = stoneMat;
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.kind = kind === "stone" ? "rock" : "wood";
      mesh.layers.enable(1);
      const body = new CANNON.Body({ mass, material: this.phys.mObj, linearDamping: 0.24, angularDamping: 0.45 });
      body.addShape(shape);
      body.position.set(x, gy + yOff, z);
      body.quaternion.setFromEuler(0, i * 0.7, 0);
      this.phys.world.addBody(body);
      mesh.userData.dyn = body;
      this.scene.add(mesh);
      this.solids.push(mesh);
      this.dyn.push({ mesh, body, initP: body.position.clone(), initQ: body.quaternion.clone() });
    }
  }

  /** obstáculos escaláveis da mata: troncos caídos, tocos e pedras cobertas de musgo */
  blockers: { x: number; z: number; r: number }[] = [];
  private buildForestProps(barkSet: TX.PBRSet, rockSet: TX.PBRSet, mossSet: TX.PBRSet) {
    const { world, mObj } = this.phys;
    const rng = mulberry32(777);
    const mk = (set: TX.PBRSet, rough: number, tint = 0xffffff) => new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap, roughness: rough, color: tint });
    const logMat = mk(barkSet, 0.92, 0xb8a894);
    const rockMat = mk(rockSet, 0.85, 0xc9d2c2);
    const mossRock = mk(mossSet, 0.95, 0xd6e6c4);
    const treeNear = (x: number, z: number, r: number) => REGISTRY.some((t) => t.scale.x > 0.001 && (t.type === "tree" || t.type === "rock") && (t.x - x) ** 2 + (t.z - z) ** 2 < (t.r + r) ** 2);
    const free = (x: number, z: number, r: number) => {
      if (Math.hypot(x, z) > 60 || inHouse(x, z, 2) || inGarden(x, z, 2)) return false;
      if (pathDist(x, z) < 1.4) return false;
      const t = this.terrain(x, z);
      if (t.water > 0.12 || Math.abs(z - streamZ(x)) < streamHalfW(x) + 2.2) return false;
      if (treeNear(x, z, r)) return false;
      return !this.blockers.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < (b.r + r) ** 2);
    };
    const place = (want: number, inForest: number, fn: (x: number, z: number, i: number) => void) => {
      let n = 0;
      for (let tries = 0; tries < want * 60 && n < want; tries++) {
        const x = (rng() * 2 - 1) * 60, z = (rng() * 2 - 1) * 60;
        const f = forestness(x, z);
        if (inForest > 0 ? f < 0.28 : f > 0.55) continue;
        if (!free(x, z, 1.4)) continue;
        fn(x, z, n++);
      }
    };
    const finishInst = (im: THREE.InstancedMesh, kind: string) => {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      if (im.boundingSphere) im.boundingSphere.radius += 4;
      im.castShadow = true;
      im.receiveShadow = true;
      im.frustumCulled = true;
      im.userData.kind = kind;
      im.layers.enable(1);
      this.scene.add(im);
      this.solids.push(im);
    };
    const logMats: THREE.Matrix4[][] = [[], [], []];
    const stumpLogMats: THREE.Matrix4[] = [], stumpMossMats: THREE.Matrix4[] = [];
    const rockMats: THREE.Matrix4[] = [], mossRockMats: THREE.Matrix4[] = [];
    const mq = new THREE.Quaternion(), mp = new THREE.Vector3(), ms = new THREE.Vector3();

    // ---- troncos caídos ----
    const logGeos = [0, 1, 2].map((v) => {
      const len = 2.8 + v * 1.1, r = 0.26 + v * 0.07;
      const g = new THREE.CylinderGeometry(r * 0.88, r, len, 10, 1);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * len * 0.8);
      g.rotateZ(Math.PI / 2);
      return { g, len, r };
    });
    place(26, 1, (x, z, i) => {
      const vi = i % 3;
      const L = logGeos[vi];
      const yaw = rng() * Math.PI;
      const y = H(x, z) + L.r * 0.8;
      logMats[vi].push(new THREE.Matrix4().compose(mp.set(x, y, z), mq.setFromEuler(new THREE.Euler(0, yaw, 0)), ms.set(1, 1, 1)));
      const b = new CANNON.Body({ mass: 0, material: mObj });
      b.addShape(new CANNON.Cylinder(L.r * 0.9, L.r * 0.95, L.len, 8), new CANNON.Vec3(), new CANNON.Quaternion().setFromEuler(0, 0, Math.PI / 2));
      b.position.set(x, y, z);
      b.quaternion.setFromEuler(0, yaw, 0);
      world.addBody(b);
      this.blockers.push({ x, z, r: L.len * 0.5 });
    });
    logGeos.forEach((L, vi) => {
      if (!logMats[vi].length) return;
      const im = new THREE.InstancedMesh(L.g, logMat, logMats[vi].length);
      logMats[vi].forEach((m, idx) => im.setMatrixAt(idx, m));
      finishInst(im, "wood");
    });

    // ---- tocos ----
    const stumpGeo = new THREE.CylinderGeometry(0.85, 1.12, 1, 10);
    const suv = stumpGeo.attributes.uv as THREE.BufferAttribute;
    for (let k = 0; k < suv.count; k++) suv.setXY(k, suv.getX(k) * 2, suv.getY(k));
    place(22, 1, (x, z, i) => {
      const r = 0.34 + rng() * 0.28, h = 0.45 + rng() * 0.55;
      const y = H(x, z) + h * 0.5 - 0.08;
      const m = new THREE.Matrix4().compose(mp.set(x, y, z), mq.setFromEuler(new THREE.Euler(0, rng() * 6.28, 0)), ms.set(r, h, r));
      if (i % 3 === 0) stumpMossMats.push(m);
      else stumpLogMats.push(m);
      const b = new CANNON.Body({ mass: 0, material: mObj });
      b.addShape(new CANNON.Cylinder(r * 0.85, r * 1.1, h, 8));
      b.position.set(x, y, z);
      world.addBody(b);
      this.blockers.push({ x, z, r: r + 0.3 });
    });
    if (stumpLogMats.length) {
      const im = new THREE.InstancedMesh(stumpGeo, logMat, stumpLogMats.length);
      stumpLogMats.forEach((m, idx) => im.setMatrixAt(idx, m));
      finishInst(im, "wood");
    }
    if (stumpMossMats.length) {
      const im = new THREE.InstancedMesh(stumpGeo, mossRock, stumpMossMats.length);
      stumpMossMats.forEach((m, idx) => im.setMatrixAt(idx, m));
      finishInst(im, "wood");
    }

    // ---- pedras e rochas cobertas de musgo (escaláveis) ----
    const boulderGeo = new THREE.IcosahedronGeometry(1, 2);
    const bp = boulderGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bp.count; i++) {
      const x = bp.getX(i), y = bp.getY(i), z = bp.getZ(i);
      const n = 1 + 0.16 * Math.sin(x * 3.1 + z * 2.3) + 0.1 * Math.sin(y * 4.7 + x * 1.9) + 0.06 * Math.sin(z * 7.3);
      bp.setXYZ(i, x * n, y * n * 0.78, z * n);
    }
    boulderGeo.computeVertexNormals();
    const bUv = boulderGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < bUv.count; i++) bUv.setXY(i, bUv.getX(i) * 2.2, bUv.getY(i) * 1.6);
    const placeBoulder = (x: number, z: number, i: number) => {
      const r = 0.55 + rng() * rng() * 1.5;
      const sc = ms.set(r * (0.9 + rng() * 0.4), r * (0.8 + rng() * 0.5), r * (0.9 + rng() * 0.4));
      const y = H(x, z) + sc.y * 0.42;
      const m = new THREE.Matrix4().compose(mp.set(x, y, z), mq.setFromEuler(new THREE.Euler(0, rng() * 6.28, 0)), sc);
      if (i % 2 === 0) mossRockMats.push(m);
      else rockMats.push(m);
      const b = new CANNON.Body({ mass: 0, material: mObj });
      b.addShape(new CANNON.Sphere(r * 0.82));
      b.position.set(x, H(x, z) + r * 0.36, z);
      world.addBody(b);
      this.blockers.push({ x, z, r: r * 1.1 });
    };
    place(26, 1, placeBoulder);
    place(10, 0, placeBoulder);
    if (rockMats.length) {
      const im = new THREE.InstancedMesh(boulderGeo, rockMat, rockMats.length);
      rockMats.forEach((m, idx) => im.setMatrixAt(idx, m));
      finishInst(im, "rock");
    }
    if (mossRockMats.length) {
      const im = new THREE.InstancedMesh(boulderGeo, mossRock, mossRockMats.length);
      mossRockMats.forEach((m, idx) => im.setMatrixAt(idx, m));
      finishInst(im, "rock");
    }
  }

  private buildFireflies() {
    const rng = mulberry32(4242);
    const pts: number[] = [], ph: number[] = [];
    for (let tries = 0; tries < 4000 && pts.length < 3 * 220; tries++) {
      const x = (rng() * 2 - 1) * 66, z = (rng() * 2 - 1) * 66;
      if (forestness(x, z) < 0.35) continue;
      pts.push(x, H(x, z) + 0.35 + rng() * 2.4, z);
      ph.push(rng() * 6.28);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute("aPh", new THREE.Float32BufferAttribute(ph, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uDark: { value: 0 } },
      vertexShader: `uniform float uTime; attribute float aPh; varying float vA;
        void main(){ vec3 p = position; p.x += sin(uTime*0.6+aPh*3.0)*0.6; p.y += sin(uTime*0.9+aPh)*0.35; p.z += cos(uTime*0.5+aPh*2.0)*0.6;
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv;
          vA = 0.5+0.5*sin(uTime*2.2+aPh*5.0); gl_PointSize = clamp(55.0/max(0.5,-mv.z), 2.0, 9.0); }`,
      fragmentShader: `uniform float uDark; varying float vA;
        void main(){ float d = length(gl_PointCoord-0.5)*2.0; float a = smoothstep(1.0,0.0,d); a*=a; gl_FragColor = vec4(vec3(0.75,1.0,0.35)*a*vA*uDark*1.6, 1.0); }`,
    });
    this.fireflies = new THREE.Points(g, m);
    this.fireflies.frustumCulled = false;
    this.fireflies.name = "vaga-lumes";
    this.scene.add(this.fireflies);
  }

  /** luz e névoa adaptativas: dentro da mata fica escuro, úmido e enevoado */
  atmosphere(dt: number, x: number, z: number, t: number) {
    const target = forestness(x, z);
    this.fo += (target - this.fo) * (1 - Math.exp(-1.6 * dt));
    const d = this.fo;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.density = 0.0025 + d * 0.0125;
    fog.color.copy(HORIZON).lerp(FOREST_FOG, d * 0.88);
    this.sun.intensity = 3.2 * (1 - 0.66 * d);
    this.hemi.intensity = 0.45 * (1 - 0.5 * d);
    this.scene.environmentIntensity = 0.78 * (1 - 0.55 * d);
    const fm = this.fireflies.material as THREE.ShaderMaterial;
    fm.uniforms.uTime.value = t;
    fm.uniforms.uDark.value = THREE.MathUtils.smoothstep(d, 0.25, 0.9);
  }

  setEnv(renderer: THREE.WebGLRenderer) {
    this.skyRenderer = renderer;
    if (this.envTex) this.envTex.dispose();
    const img = this.sky.skyTex.image as { width?: number } | undefined;
    this.envTex = img?.width ? bakeEnvironmentFromEquirect(renderer, this.sky.skyTex) : bakeEnvironment(renderer, this.sky);
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.95;
  }

  terrain(x: number, z: number): Terrain {
    const h = H(x, z);
    const wy = waterY(x);
    const ds = Math.abs(z - streamZ(x));
    const hw = streamHalfW(x);
    let water = 0;
    if (ds < hw + 0.5 && h < wy - 0.01) water = Math.min(1, (wy - h) * 2.2);
    for (const [px, pz, pr] of this.puddleBoxes) {
      const d = Math.hypot(x - px, z - pz);
      if (d < pr) water = Math.max(water, 0.55 * (1 - d / pr));
    }
    const mud = ds < hw + 3.2 && water < 0.25 ? Math.max(0.25, 1 - (ds - hw) / 3.2) : water > 0 ? 0.35 : 0;
    const pd = pathDist(x, z);
    const sand = pd < 1.35 || inGarden(x, z, 0) ? 0.65 : 0;
    return { mud, sand, water };
  }

  stamp(x: number, z: number, radius: number, depth: number, wet: number, stain = 0) {
    const u = (x - STAMP_ORIGIN[0]) / STAMP_SIZE;
    const v = (z - STAMP_ORIGIN[1]) / STAMP_SIZE;
    if (u < 0 || u > 1 || v < 0 || v > 1) return;
    const cx = u * STAMP_RES;
    const cy = v * STAMP_RES;
    const pr = Math.max(1.2, (radius / STAMP_SIZE) * STAMP_RES);
    const x0 = Math.max(0, Math.floor(cx - pr)),
      x1 = Math.min(STAMP_RES - 1, Math.ceil(cx + pr));
    const y0 = Math.max(0, Math.floor(cy - pr)),
      y1 = Math.min(STAMP_RES - 1, Math.ceil(cy + pr));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const d = Math.hypot(px - cx, py - cy) / pr;
        if (d > 1) continue;
        const k = Math.pow(1 - d, 1.5);
        const i = (py * STAMP_RES + px) * 4;
        this.stampData[i] = Math.min(255, Math.max(this.stampData[i], Math.round(depth * k * 255)));
        this.stampData[i + 1] = Math.min(255, Math.max(this.stampData[i + 1], Math.round(wet * k * 255)));
        if (stain > 0) {
          this.stampData[i + 2] = Math.min(255, Math.max(this.stampData[i + 2], Math.round(stain * k * 255)));
        }
        this.stampData[i + 3] = 255;
      }
    }
    this.stampDirty = true;
  }

  update(dt: number, t: number, movers: { x: number; z: number; r: number; speed: number; vx: number; vz: number }[], cam?: THREE.Camera) {
    SHARED.uTime.value = t;
    this.hens.update(dt, t, movers);
    if (cam) {
      this.sky.mesh.position.copy(cam.position);
      SHARED.uSunView.value.copy(SUN_DIR).transformDirection(cam.matrixWorldInverse).normalize();
    } else {
      SHARED.uSunView.value.copy(SUN_DIR).normalize();
    }
    if (movers.length > 0) {
      const m = movers[0];
      const snap = 1.0;
      const sx = Math.round(m.x / snap) * snap;
      const sz = Math.round(m.z / snap) * snap;
      this.sun.target.position.set(sx, H(sx, sz), sz);
      this.sun.position.set(sx + SUN_DIR.x * 110, SUN_DIR.y * 110, sz + SUN_DIR.z * 110);
      this.sun.target.updateMatrixWorld();
    }
    for (const o of this.dyn) {
      o.mesh.position.set(o.body.position.x, o.body.position.y, o.body.position.z);
      o.mesh.quaternion.set(o.body.quaternion.x, o.body.quaternion.y, o.body.quaternion.z, o.body.quaternion.w);
    }
    if (this.stampDirty) {
      this.stampTex.needsUpdate = true;
      this.stampDirty = false;
    }
  }

  resetDynamic() {
    this.stampData.fill(0);
    this.stampTex.needsUpdate = true;
    for (const o of this.dyn) {
      o.body.position.copy(o.initP);
      o.body.quaternion.copy(o.initQ);
      o.body.velocity.setZero();
      o.body.angularVelocity.setZero();
      o.body.wakeUp();
      o.mesh.position.set(o.initP.x, o.initP.y, o.initP.z);
      o.mesh.quaternion.set(o.initQ.x, o.initQ.y, o.initQ.z, o.initQ.w);
    }
  }
}
