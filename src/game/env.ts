import * as THREE from "three";
import * as CANNON from "cannon-es";
import * as TX from "../scene/textures";
import { SHARED, resetMaterials, pbrMaterial, patchMaterial, terrainMaterial, foliageMaterial } from "../scene/materials";
import { H, HOUSE, HOUSE_GROUND, streamZ, streamHalfW, waterY, pathDist, buildNearTerrain, buildFarTerrain } from "../scene/terrain";
import { createSky, bakeEnvironment, bakeEnvironmentFromEquirect, farTerrainMaterial, SUN_DIR as FARM_SUN_DIR, HORIZON } from "../scene/sky";
import { buildHouse } from "../scene/house";
import { createForest } from "../scene/forest";
import { createGrass, createFlowers, createLitter, createRocks } from "../scene/flora";
import { createFences, createGarden, createProps, createHens, createPuddles, createContactShadows } from "../scene/farm";
import { createWater, PlanarReflection } from "../scene/water";
import { AuditAgent } from "../scene/audit";
import { REGISTRY, resetRegistry, inGarden } from "../scene/layout";

export const SIZE = 140;
export const ARENA_R = 32;
export const CLIMB_LIMIT_R = 38;
export const SUN_DIR = FARM_SUN_DIR.clone();

export type Phys = { world: CANNON.World; mObj: CANNON.Material; mGround: CANNON.Material };
export type Terrain = { mud: number; sand: number; water: number };

const STAMP_RES = 128;
const STAMP_SIZE = 96;
const STAMP_ORIGIN: [number, number] = [-48, -48];

const PUDDLE_SPOTS: [number, number, number][] = [
  [12.5, 13.6, 1.3],
  [20.5, 14.0, 1.0],
  [1.8, 5.2, 0.8],
  [-6.5, 16.2, 1.1],
  [-9.0, -7.2, 0.7],
  [25.0, 16.5, 0.9],
  [8.2, 4.6, 0.6],
];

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
  groundHeight: (x: number, z: number) => number = (x, z) => H(x, z);

  private stampData = new Uint8Array(STAMP_RES * STAMP_RES * 4);
  private stampTex: THREE.DataTexture;
  private stampDirty = false;
  private sky!: ReturnType<typeof createSky>;
  private envTex: THREE.Texture | null = null;
  private hens!: ReturnType<typeof createHens>;
  private puddleBoxes: [number, number, number][] = PUDDLE_SPOTS;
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
      const m = pbrMaterial(name, "madeira", set, 0.9, { normalScale: 1.2, viewDist: 3 });
      patchMaterial(m, { boxUV: { metersPerTile: 0.9, along }, weather: { mossH: 0.25, mossUp: 0.0, damp: 0.5, stain: 0.0, instanceBase: true, mossAmount: -0.2 } });
      return m;
    };
    const fenceY = fenceWood(wood1, "cerca-poste", 1);
    const fenceX = fenceWood(wood1, "cerca-travessa", 0);

    const barkMat = (set: TX.PBRSet, name: string, mpt: number, moss = 0.12) => {
      const m = pbrMaterial(name, "casca", set, mpt, { normalScale: 1.3, vertexColors: true, viewDist: 3 });
      patchMaterial(m, { weather: { mossH: 1.4, mossUp: 0.05, damp: 0.5, stain: 0, instanceBase: true, mossAmount: moss } });
      return m;
    };
    const bark = {
      oak: barkMat(barkOak, "casca-carvalho", 1.4),
      pine: barkMat(barkPine, "casca-pinheiro", 1.6, 0.05),
      birch: barkMat(barkBirch, "casca-betula", 1.4, 0.0),
      ancient: barkMat(barkAncient, "casca-ancestral", 1.8, 0.25),
    };

    const foliage = {
      spruce: foliageMaterial(leaf.fir, { trans: 0.28, sway: 0.7, alphaTest: 0.18 }),
      pine: foliageMaterial(leaf.pine, { trans: 0.32, sway: 0.8, alphaTest: 0.18 }),
      oak: foliageMaterial(leaf.oak, { trans: 0.45, sway: 1.0, alphaTest: 0.22 }),
      beech: foliageMaterial(leaf.broad, { trans: 0.45, sway: 1.0, alphaTest: 0.22 }),
      birch: foliageMaterial(leaf.birch, { trans: 0.5, sway: 1.3, alphaTest: 0.22 }),
      ancient: foliageMaterial(leaf.oak, { trans: 0.45, sway: 0.8, alphaTest: 0.22 }),
      shrub: foliageMaterial(leaf.shrub, { trans: 0.3, sway: 0.9, alphaTest: 0.22 }),
      fern: foliageMaterial(leaf.fern, { trans: 0.35, sway: 0.7, alphaTest: 0.22 }),
    };

    const farMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
    const rockMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0 });
    patchMaterial(rockMat, { triplanar: { tex: rockT.map, metersPerTile: 2.2, bump: 0.8 }, weather: { mossH: 0.5, mossUp: 0.75, damp: 0.5, stain: 0, instanceBase: true, wet: true, mossAmount: 0.0 } });

    const soilMat = pbrMaterial("terra-arada", "terra", tilledT, 1.6, { normalScale: 1.4, vertexColors: true, viewDist: 2.5 });
    const terrMat = terrainMaterial({ grass: grassT, dirt: dirtT, mud: mudT, pebble: pebbleT, rock: rockT }, this.stampTex, STAMP_ORIGIN, STAMP_SIZE);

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

    const hemi = new THREE.HemisphereLight(0xa8c8e8, 0x3b4826, 0.52);
    scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xffdcae, 3.8);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -36;
    sc.right = 36;
    sc.top = 36;
    sc.bottom = -36;
    sc.near = 1;
    sc.far = 260;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.position.copy(SUN_DIR).multiplyScalar(120);
    this.sun.target.position.set(0, 0, 0);
    scene.add(this.sun, this.sun.target);

    // ---- terreno ----
    const nearT = new THREE.Mesh(buildNearTerrain(192), terrMat);
    nearT.receiveShadow = true;
    nearT.name = "terreno-proximo";
    nearT.userData.kind = "ground";
    nearT.layers.enable(1);

    const farT = new THREE.Mesh(buildFarTerrain(160), farTerrainMaterial());
    farT.name = "montanhas";
    scene.add(nearT, farT);
    this.solids.push(nearT);

    // ---- casa rural ----
    const house = buildHouse({ stone: stoneMat, brick: brickMat, mortar: mortarMat, tile: tileMat, woodX, woodY, woodZ, woodDark, iron, glass, interior, leaf: foliage.shrub, stoneBase: stoneBaseMat });
    house.group.position.set(HOUSE.x, GY, HOUSE.z);
    house.group.rotation.y = HOUSE.rotY;
    scene.add(house.group);
    house.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material;
      if (mat === glass || mat === interior || mat === foliage.shrub) return;
      mesh.layers.enable(1);
      mesh.userData.kind = mat === woodX || mat === woodY || mat === woodZ || mat === woodDark ? "wood" : "rock";
      this.solids.push(mesh);
    });

    // ---- floresta (troncos + copas + arbustos + samambaias) ----
    const forest = createForest({ bark, foliage, stem: bark.oak, far: farMat });
    forest.meshes.forEach((m) => {
      scene.add(m);
      if (m.name.startsWith("tronco-")) {
        m.userData.kind = "wood";
        m.layers.enable(1);
        this.solids.push(m);
      }
    });

    // ---- vegetação e pedras ----
    const grass = createGrass(8500);
    grass.meshes.forEach((m) => scene.add(m));
    const flowers = createFlowers(900);
    flowers.meshes.forEach((m) => scene.add(m));
    const litter = createLitter(leaf.fallen, 1500);
    litter.meshes.forEach((m) => scene.add(m));
    const rocks = createRocks(rockMat);
    rocks.meshes.forEach((m) => {
      scene.add(m);
      m.userData.kind = "rock";
      m.layers.enable(1);
      this.solids.push(m);
    });

    // ---- cercas, horta, galinhas, poças ----
    const fences = createFences({ woodY: fenceY, woodX: fenceX });
    scene.add(fences.group);
    fences.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.userData.kind = "wood";
      m.layers.enable(1);
      this.solids.push(m);
    });

    const garden = createGarden({ soil: soilMat, woodX: fenceX, woodZ: woodZ, foliageFern: foliage.fern, foliageShrub: foliage.shrub, rock: rockMat });
    scene.add(garden.group);
    garden.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (m.name.startsWith("canteiro-")) {
        m.userData.kind = "ground";
        m.layers.enable(1);
        this.solids.push(m);
      } else if (m.material === fenceX || m.material === woodZ) {
        m.userData.kind = "wood";
        m.layers.enable(1);
        this.solids.push(m);
      }
    });

    const props = createProps({ woodX, woodY, iron, bark: bark.pine });
    scene.add(props.group);
    props.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.userData.kind = "wood";
      m.layers.enable(1);
      this.solids.push(m);
    });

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
  }

  private buildTerrainHeightfield() {
    const hfSpan = 92;
    const hfSeg = 92;
    const elementSize = hfSpan / hfSeg; // 1.0 m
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

    // 2. Árvores e grandes rochas dentro da arena estendida
    for (const r of REGISTRY) {
      if (r.scale.x < 0.001) continue;
      if (Math.hypot(r.x, r.z) > 46) continue;
      if (r.type === "tree") {
        const tr = Math.max(0.18, r.r);
        const h = 7.0;
        const b = new CANNON.Body({ mass: 0, material: mObj });
        b.addShape(new CANNON.Cylinder(tr * 0.72, tr * 1.15, h, 8));
        b.position.set(r.x, r.y + h * 0.45, r.z);
        world.addBody(b);
      } else if (r.type === "rock" && r.r > 0.32) {
        const sr = r.r * 0.78;
        const b = new CANNON.Body({ mass: 0, material: mObj });
        b.addShape(new CANNON.Sphere(sr));
        b.position.set(r.x, r.y + sr * 0.15, r.z);
        world.addBody(b);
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
      SHARED.uSunView.value.copy(SUN_DIR).transformDirection(cam.matrixWorldInverse).normalize();
    } else {
      SHARED.uSunView.value.copy(SUN_DIR).normalize();
    }
    if (movers.length > 0) {
      const m = movers[0];
      const snap = 2.0;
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
