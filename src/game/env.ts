import * as THREE from "three";
import * as CANNON from "cannon-es";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GLSL_LIB, timeU, vegMaterial } from "./materials";

export const SIZE = 46; // lado do chão (m)
export const ARENA_R = 17.4; // raio da vegetação interna
export const CLIMB_LIMIT_R = 20.5; // permite alcançar e escalar as árvores da borda!
export const SUN_DIR = new THREE.Vector3(-14, 20, 8).normalize();
const N = 512; // resolução da textura de deformação
const SN = 256; // resolução do mapa de terreno
const MAXD = 0.14; // profundidade máxima de deformação

function mulberry(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry(1337);
const rr = (a: number, b: number) => a + (b - a) * rng();

function h2(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vn(x: number, y: number) {
  const ix = Math.floor(x),
    iy = Math.floor(y);
  const fx = x - ix,
    fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx),
    uy = fy * fy * (3 - 2 * fy);
  return (h2(ix, iy) * (1 - ux) + h2(ix + 1, iy) * ux) * (1 - uy) + (h2(ix, iy + 1) * (1 - ux) + h2(ix + 1, iy + 1) * ux) * uy;
}
function fbm2(x: number, y: number) {
  return vn(x, y) * 0.5 + vn(x * 2.1, y * 2.1) * 0.25 + vn(x * 4.3, y * 4.3) * 0.125 + vn(x * 8.7, y * 8.7) * 0.0625;
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export type Phys = { world: CANNON.World; mObj: CANNON.Material; mGround: CANNON.Material };

const MUD: [number, number, number][] = [
  [-3.5, 2, 6.2],
  [-9, 7, 3.6],
  [3, -9, 3.2],
];
const SAND: [number, number, number][] = [
  [8.5, -3, 4.6],
  [-9.5, -9.5, 3.8],
  [5.5, 9.5, 3.2],
];
const PUDDLE: [number, number, number][] = [
  [-3.2, 3.6, 1.8],
  [-6.8, 0.2, 1.2],
  [0.8, 5.8, 1.25],
  [-1.2, -0.6, 0.95],
  [3.2, -9.2, 1.1],
  [-9.4, 7.4, 1.0],
];

export type Terrain = { mud: number; sand: number; water: number };

export class Env {
  group = new THREE.Group();
  solids: THREE.Object3D[] = [];
  dyn: { mesh: THREE.Object3D; body: CANNON.Body; p0: THREE.Vector3; q0: THREE.Quaternion }[] = [];
  deform = new Uint8Array(N * N * 4);
  deformTex: THREE.DataTexture;
  splat = new Uint8Array(SN * SN * 4);
  splatTex: THREE.DataTexture;
  dirty = false;
  tickT = 0;
  tick = 0;
  leaves!: THREE.InstancedMesh;
  nLeaf = 900;
  lx = new Float32Array(900);
  lz = new Float32Array(900);
  ly = new Float32Array(900);
  lyaw = new Float32Array(900);
  lvx = new Float32Array(900);
  lvz = new Float32Array(900);
  lvy = new Float32Array(900);
  ltx = new Float32Array(900);
  ltz = new Float32Array(900);
  lmove = new Uint8Array(900);
  dust!: THREE.Points;
  dustBase!: Float32Array;
  sunDir = SUN_DIR.clone();
  sun!: THREE.DirectionalLight;
  groundMat!: THREE.MeshStandardMaterial;
  obstacles: { x: number; z: number; r: number }[] = [];

  constructor(public scene: THREE.Scene, public phys: Phys) {
    scene.add(this.group);
    this.deformTex = new THREE.DataTexture(this.deform, N, N, THREE.RGBAFormat);
    this.deformTex.magFilter = THREE.LinearFilter;
    this.deformTex.minFilter = THREE.LinearFilter;
    this.deformTex.generateMipmaps = false;
    this.deformTex.needsUpdate = true;
    this.splatTex = new THREE.DataTexture(this.splat, SN, SN, THREE.RGBAFormat);
    this.splatTex.magFilter = THREE.LinearFilter;
    this.splatTex.minFilter = THREE.LinearFilter;
    this.buildSplat();
    this.buildSky();
    this.buildLights();
    this.buildGround();
    this.buildTrees();
    this.buildObstacles();
    this.buildDynamic();
    this.buildPlants();
    this.buildLeaves();
    this.buildShafts();
    this.buildDust();
  }

  // ---------- terreno ----------
  private buildSplat() {
    for (let j = 0; j < SN; j++)
      for (let i = 0; i < SN; i++) {
        const x = (i / SN - 0.5) * SIZE,
          z = (j / SN - 0.5) * SIZE;
        const warp = (fbm2(x * 0.35 + 5, z * 0.35) - 0.5) * 2.4;
        let m = 0,
          s = 0,
          w = 0;
        for (const [cx, cz, r] of MUD) m = Math.max(m, 1 - Math.hypot(x - cx + warp, z - cz - warp * 0.7) / r);
        for (const [cx, cz, r] of SAND) s = Math.max(s, 1 - Math.hypot(x - cx - warp * 0.6, z - cz + warp) / r);
        for (const [cx, cz, r] of PUDDLE) w = Math.max(w, 1 - Math.hypot(x - cx + warp * 0.3, z - cz - warp * 0.3) / r);
        const mud = smooth(0.05, 0.3, m + (fbm2(x * 1.2, z * 1.2) - 0.5) * 0.35);
        const sand = smooth(0.05, 0.3, s + (fbm2(x * 1.3 + 9, z * 1.3) - 0.5) * 0.3) * (1 - mud * 0.8);
        const water = smooth(0.12, 0.3, w + (fbm2(x * 1.6, z * 1.6 + 3) - 0.5) * 0.25) * Math.min(1, mud * 1.6 + sand * 0.3);
        const k = (j * SN + i) * 4;
        this.splat[k] = mud * 255;
        this.splat[k + 1] = sand * 255;
        this.splat[k + 2] = water * 255;
        this.splat[k + 3] = 255;
      }
    this.splatTex.needsUpdate = true;
  }

  terrain(x: number, z: number): Terrain {
    const i = Math.min(SN - 1, Math.max(0, Math.floor((x / SIZE + 0.5) * SN)));
    const j = Math.min(SN - 1, Math.max(0, Math.floor((z / SIZE + 0.5) * SN)));
    const k = (j * SN + i) * 4;
    return { mud: this.splat[k] / 255, sand: this.splat[k + 1] / 255, water: this.splat[k + 2] / 255 };
  }

  groundHeight = (x: number, z: number) => {
    const i = Math.floor((x / SIZE + 0.5) * N),
      j = Math.floor((z / SIZE + 0.5) * N);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    return -(this.deform[(j * N + i) * 4] / 255) * MAXD;
  };

  stamp(x: number, z: number, radius: number, depth: number, wet: number, stain = 0) {
    const cx = (x / SIZE + 0.5) * N,
      cz = (z / SIZE + 0.5) * N;
    const rad = (radius / SIZE) * N;
    const i0 = Math.max(0, Math.floor(cx - rad)),
      i1 = Math.min(N - 1, Math.ceil(cx + rad));
    const j0 = Math.max(0, Math.floor(cz - rad)),
      j1 = Math.min(N - 1, Math.ceil(cz + rad));
    const d = this.deform;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const dd = Math.hypot(i - cx, j - cz) / rad;
        if (dd >= 1) continue;
        const f = 1 - dd * dd;
        const k = (j * N + i) * 4;
        const tgt = depth * 255;
        if (tgt > d[k]) d[k] += (tgt - d[k]) * Math.min(1, f * 0.7);
        const wv = wet * 255 * f;
        if (wv > d[k + 1]) d[k + 1] = wv;
        if (stain > 0) d[k + 2] = Math.min(255, d[k + 2] + stain * 255 * f);
      }
    this.dirty = true;
  }

  private buildGround() {
    // Otimizado: 128x128 (32k tris vs 204k tris — 6x mais leve mantendo deformação 512x512 nítida!)
    const g = new THREE.PlaneGeometry(SIZE, SIZE, 128, 128);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0.85 });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uSplat = { value: this.splatTex };
      sh.uniforms.uDeform = { value: this.deformTex };
      sh.uniforms.uSize = { value: SIZE };
      sh.uniforms.uTime = timeU;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D uDeform; uniform float uSize; varying vec2 vGUv; varying vec3 vWPos;")
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          vGUv = transformed.xz/uSize + 0.5;
          vec4 dfv = texture2D(uDeform, vGUv);
          transformed.y -= dfv.r*${MAXD.toFixed(3)};
          vWPos = transformed;`
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform sampler2D uSplat; uniform sampler2D uDeform; uniform float uTime; varying vec2 vGUv; varying vec3 vWPos;
          ${GLSL_LIB}`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          vec4 spl = texture2D(uSplat, vGUv);
          vec4 dfm = texture2D(uDeform, vGUv);
          vec3 wp = vWPos;
          float gn1 = sc_fbm(wp*2.2), gn2 = sc_fbm(wp*12.0), gn3 = sc_fbm(wp*58.0);
          float mud = spl.r, sand = spl.g*(1.0-mud), water = spl.b;
          vec3 soil = mix(vec3(0.07,0.045,0.025), vec3(0.15,0.10,0.055), gn2) * (0.65+0.7*gn3);
          float moss = smoothstep(0.52,0.7,gn1)*(1.0-mud)*(1.0-sand);
          soil = mix(soil, vec3(0.035,0.09,0.02)*(0.6+0.8*gn3), moss*0.75);
          vec3 mudc = mix(vec3(0.028,0.017,0.011), vec3(0.07,0.045,0.027), gn2) * (0.65+0.6*gn3);
          vec3 sandc = mix(vec3(0.42,0.31,0.17), vec3(0.58,0.46,0.28), gn2) * (0.8+0.35*gn3);
          vec3 gcol = mix(soil, mudc, mud);
          gcol = mix(gcol, sandc, sand);
          gcol *= 1.0 - dfm.r*0.35;
          gcol = mix(gcol, gcol*vec3(0.5,0.42,0.3), clamp(dfm.b*1.4,0.0,1.0));
          gcol = mix(gcol, vec3(0.012,0.014,0.012), water*0.85);
          diffuseColor.rgb = gcol;`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          float grough = mix(0.92, 0.5, mud);
          grough = mix(grough, 0.9, sand);
          grough = grough + (gn2-0.5)*0.3*(1.0-water);
          grough -= dfm.r*0.22*(mud+0.2);
          grough -= dfm.g*0.55;
          grough -= dfm.b*0.35;
          grough = mix(grough, 0.035, water);
          roughnessFactor = clamp(grough, 0.025, 1.0);`
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          float gh = (gn3*0.55 + gn2*0.5)*(1.0-water*0.95) - dfm.r*6.0 + water*sc_fbm(vec3(wp.xz*7.0 + uTime*0.25, uTime*0.3))*0.25;
          normal = sc_bump(normal, -vViewPosition, gh, 0.0055);`
        );
    };
    this.groundMat = m;
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    // proxy de raycast plano
    const proxy = new THREE.Mesh(new THREE.PlaneGeometry(SIZE * 1.5, SIZE * 1.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
    proxy.visible = false;
    proxy.layers.set(1);
    proxy.userData.kind = "ground";
    this.group.add(proxy);
    this.solids.push(proxy);
    // chão físico
    const gb = new CANNON.Body({ mass: 0, material: this.phys.mGround });
    gb.addShape(new CANNON.Plane());
    gb.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.phys.world.addBody(gb);
  }

  // ---------- céu / luz ----------
  private buildSky() {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 512;
    const g = c.getContext("2d")!;
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0, "#6fa0a8");
    gr.addColorStop(0.35, "#9fc4a2");
    gr.addColorStop(0.5, "#e8dcae");
    gr.addColorStop(0.56, "#7d8f62");
    gr.addColorStop(1, "#2a2a18");
    g.fillStyle = gr;
    g.fillRect(0, 0, 1024, 512);
    // sol
    const sx = (Math.atan2(this.sunDir.x, -this.sunDir.z) / (Math.PI * 2) + 0.5) * 1024;
    const sy = (0.5 - Math.asin(this.sunDir.y) / Math.PI) * 512;
    const sg = g.createRadialGradient(sx, sy, 0, sx, sy, 120);
    sg.addColorStop(0, "rgba(255,250,220,1)");
    sg.addColorStop(0.15, "rgba(255,230,160,0.9)");
    sg.addColorStop(1, "rgba(255,200,120,0)");
    g.fillStyle = sg;
    g.fillRect(0, 0, 1024, 512);
    // folhagem nas bordas (silhuetas) para refletir tons verdes
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(${10 + Math.random() * 25},${40 + Math.random() * 40},${10 + Math.random() * 20},${0.35 + Math.random() * 0.4})`;
      const x = Math.random() * 1024,
        y = Math.random() * 190;
      g.beginPath();
      g.ellipse(x, y, 20 + Math.random() * 60, 8 + Math.random() * 28, Math.random() * 3, 0, 7);
      g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    (this as any).skyTex = tex;
    this.scene.background = tex;
    this.scene.backgroundBlurriness = 0.25;
    this.scene.backgroundIntensity = 0.8;
    this.scene.fog = new THREE.FogExp2(0x7e9672, 0.024);
  }

  setEnv(renderer: THREE.WebGLRenderer) {
    const pm = new THREE.PMREMGenerator(renderer);
    const rt = pm.fromEquirectangular((this as any).skyTex);
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.95;
    pm.dispose();
  }

  private buildLights() {
    const sun = new THREE.DirectionalLight(0xffe0aa, 3.4);
    sun.position.copy(this.sunDir).multiplyScalar(40);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -21;
    sc.right = 21;
    sc.top = 21;
    sc.bottom = -21;
    sc.near = 5;
    sc.far = 90;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.035;
    this.sun = sun;
    this.scene.add(sun, sun.target);
    const hemi = new THREE.HemisphereLight(0xa8d0b0, 0x40301a, 0.65);
    this.scene.add(hemi);
    // preenchimento frio
    const fill = new THREE.DirectionalLight(0x8fb8d0, 0.5);
    fill.position.set(15, 8, -12);
    this.scene.add(fill);
  }

  // ---------- materiais naturais ----------
  private natMat(stretch: THREE.Vector3, rough = 0.85) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: 0, envMapIntensity: 0.9 });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vObj;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vObj;\n${GLSL_LIB}`)
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          vec3 np = vObj*vec3(${stretch.x.toFixed(1)},${stretch.y.toFixed(1)},${stretch.z.toFixed(1)});
          float nn = sc_fbm(np); float nm = sc_vn(vObj*3.5);
          diffuseColor.rgb *= 0.55 + 0.9*nn;
          float wetp = smoothstep(0.45, 0.78, sc_vn(vObj*16.0));`
        )
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor*(0.75+0.4*nn) - wetp*0.25, 0.2, 1.0);")
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = sc_bump(normal, -vViewPosition, nn*1.0 + sc_fbm(np*2.3)*0.5, 0.007);");
    };
    m.customProgramCacheKey = () => `nat${stretch.x}${stretch.y}${stretch.z}`;
    return m;
  }

  private rockGeo(r: number, seed: number) {
    let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 3);
    g.deleteAttribute("uv");
    g.deleteAttribute("normal");
    g = mergeVertices(g, 1e-4);
    const p = g.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const n = fbm2(v.x * 1.7 + seed, v.y * 1.7 + v.z * 1.3) * 0.7 + fbm2(v.x * 5 + seed, v.z * 5 + v.y * 4) * 0.25;
      const ridge = Math.abs(fbm2(v.x * 2.5 + seed * 3, v.z * 2.5 - v.y * 2.5) - 0.5);
      v.multiplyScalar(r * (0.7 + n * 0.55 - ridge * 0.25));
      v.y *= 0.8;
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    const col = new Float32Array(p.count * 3);
    const nrm = g.attributes.normal as THREE.BufferAttribute;
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const up = nrm.getY(i) + (fbm2(p.getX(i) * 4 + seed, p.getZ(i) * 4) - 0.5) * 0.8;
      const base = 0.1 + h2(i * 0.01, seed) * 0.06;
      c.setRGB(base * 1.05, base * 1.0, base * 0.9);
      if (up > 0.45) c.lerp(new THREE.Color(0.03, 0.11, 0.02), smooth(0.45, 0.8, up));
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  }

  private logGeo(len: number, rad: number, seed: number) {
    const g = new THREE.CylinderGeometry(rad * 0.92, rad, len, 20, 16);
    const p = g.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(p.count * 3);
    const v = new THREE.Vector3();
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const isCap = Math.abs(Math.abs(v.y) - len / 2) < 1e-4 && Math.hypot(v.x, v.z) < rad * 0.98;
      const ang = Math.atan2(v.z, v.x);
      const bump = fbm2(ang * 2 + seed, v.y * 1.4) * 0.14 + Math.sin(ang * 9 + v.y * 0.6) * 0.03;
      const rl = Math.hypot(v.x, v.z);
      if (rl > 1e-3 && !isCap) {
        const k = 1 + bump - 0.06;
        v.x *= k;
        v.z *= k;
      }
      p.setXYZ(i, v.x, v.y, v.z);
      if (isCap) c.setRGB(0.3, 0.19, 0.1);
      else {
        c.setRGB(0.09, 0.055, 0.03);
        const upn = Math.sin(ang);
        if (upn > 0.2 + (fbm2(v.y * 2 + seed, ang) - 0.5) * 0.8) c.lerp(new THREE.Color(0.03, 0.11, 0.018), 0.85);
      }
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }

  private addSolid(mesh: THREE.Mesh, cast = true, kind = "rock") {
    mesh.userData.kind = kind;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.layers.enable(1);
    this.group.add(mesh);
    this.solids.push(mesh);
  }

  private buildObstacles() {
    const world = this.phys.world;
    const rockMat = this.natMat(new THREE.Vector3(22, 22, 22), 0.82);
    const barkMat = this.natMat(new THREE.Vector3(34, 5, 34), 0.78);
    const rocks: [number, number, number][] = [
      [-12, 3, 1.6],
      [10.5, 6, 1.25],
      [-6, -12.5, 1.8],
      [13, -9, 1.35],
      [-14, -4, 1.1],
      [4, -14.5, 1.5],
      [0.2, -4.6, 0.6],
      [-5, 8.5, 0.55],
      [7, 1.4, 0.5],
      [-9.5, 11.5, 1.0],
      [12, 12.5, 1.4],
      [-1.5, -9.8, 0.45],
      [10.4, -6.5, 0.4],
      [3.6, 3.3, 0.34],
      [15, 1, 1.5],
      [-3, 14.5, 1.2],
    ];
    rocks.forEach(([x, z, r], i) => {
      const mesh = new THREE.Mesh(this.rockGeo(r, i * 7.3), rockMat);
      const cy = r * 0.38;
      mesh.position.set(x, cy, z);
      mesh.rotation.y = rng() * 6;
      this.addSolid(mesh);
      const b = new CANNON.Body({ mass: 0, material: this.phys.mObj });
      b.addShape(new CANNON.Sphere(r * 0.88));
      b.position.set(x, cy - r * 0.02, z);
      world.addBody(b);
      this.obstacles.push({ x, z, r: r * 0.9 });
      // musgo em tufos sobre a rocha
      void i;
    });
    // troncos caídos
    const logs: [number, number, number, number, number][] = [
      [-4.2, -4, 6.4, 0.46, 20],
      [6.5, -6.2, 5.2, 0.4, -60],
      [-11, 9, 7, 0.62, 80],
      [2.2, 9.4, 3.6, 0.32, 10],
      [9.4, 10.5, 4.4, 0.36, -25],
      [-10.5, -9, 4.8, 0.42, 130],
    ];
    logs.forEach(([x, z, len, rad, yaw], i) => {
      const geo = this.logGeo(len, rad, i * 3.1);
      const mesh = new THREE.Mesh(geo, barkMat);
      const cy = rad * 0.82;
      mesh.position.set(x, cy, z);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (yaw * Math.PI) / 180, 0));
      const qa = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2); // eixo Y -> Z
      q.multiply(qa);
      mesh.quaternion.copy(q);
      this.addSolid(mesh, true, "wood");
      const b = new CANNON.Body({ mass: 0, material: this.phys.mObj });
      b.addShape(new CANNON.Cylinder(rad * 0.95, rad * 0.95, len, 12));
      b.position.set(x, cy, z);
      b.quaternion.set(q.x, q.y, q.z, q.w);
      world.addBody(b);
      // galho atravessado
      if (i % 2 === 0) {
        const gl = 2.2;
        const bg = new THREE.CylinderGeometry(0.05, 0.09, gl, 7);
        const cc = new Float32Array(bg.attributes.position.count * 3).fill(0.06);
        for (let k = 0; k < cc.length; k += 3) {
          cc[k + 1] = 0.04;
          cc[k + 2] = 0.025;
        }
        bg.setAttribute("color", new THREE.BufferAttribute(cc, 3));
        const br = new THREE.Mesh(bg, barkMat);
        const local = new THREE.Vector3(rad * 0.7, rad * 0.6, 0.6);
        local.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (yaw * Math.PI) / 180, 0)));
        br.position.set(x + local.x, cy + rad * 0.8 + 0.25, z + local.z);
        br.rotation.set(0.5, (yaw * Math.PI) / 180 + 0.9, 1.0);
        this.addSolid(br, true, "wood");
      }
      const ca = Math.cos((yaw * Math.PI) / 180),
        sa = Math.sin((yaw * Math.PI) / 180);
      for (let t = -len / 2; t <= len / 2; t += rad) this.obstacles.push({ x: x + sa * t, z: z + ca * t, r: rad });
    });
    // rampas naturais (lajes de terra e rocha)
    const ramps: [number, number, number, number, number, number, number][] = [
      // x, z, largura, comprimento, espessura, yaw, ângulo
      [6.2, -0.8, 3.2, 5.2, 0.5, 90, 0.3],
      [-7.2, -7.5, 3, 4.6, 0.5, 40, 0.34],
      [0.5, -13, 3.2, 4.2, 0.5, 180, 0.38],
      [-14.5, 8, 2.8, 4.2, 0.5, -90, 0.28],
    ];
    ramps.forEach(([x, z, w, d, t, yaw, a], i) => {
      let g: THREE.BufferGeometry = new THREE.BoxGeometry(w, t, d, 14, 1, 20);
      g.deleteAttribute("uv");
      g.deleteAttribute("normal");
      g = mergeVertices(g, 1e-4);
      const p = g.attributes.position as THREE.BufferAttribute;
      const col = new Float32Array(p.count * 3);
      const c = new THREE.Color();
      for (let k = 0; k < p.count; k++) {
        let px = p.getX(k),
          py = p.getY(k),
          pz = p.getZ(k);
        if (py > 0) py += (fbm2(px * 1.5 + i * 5, pz * 1.5) - 0.5) * 0.08;
        px += (fbm2(px + i, pz) - 0.5) * 0.15 * (Math.abs(px) > w / 2 - 0.01 ? 1 : 0);
        p.setXYZ(k, px, py, pz);
        const moss = py > 0 ? smooth(0.45, 0.75, fbm2(px * 2.2 + i * 3, pz * 2.2)) : 0;
        c.setRGB(0.09 + h2(k, i) * 0.03, 0.065 + h2(k, i) * 0.02, 0.04);
        c.lerp(new THREE.Color(0.04, 0.1, 0.02), moss * 0.8);
        col.set([c.r, c.g, c.b], k * 3);
      }
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, rockMat);
      const cy = (d / 2) * Math.sin(a) - (t / 2) * Math.cos(a);
      mesh.position.set(x, cy, z);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (yaw * Math.PI) / 180, 0));
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -a));
      mesh.quaternion.copy(q);
      this.addSolid(mesh);
      const b = new CANNON.Body({ mass: 0, material: this.phys.mObj });
      b.addShape(new CANNON.Box(new CANNON.Vec3(w / 2, t / 2, d / 2)));
      b.position.set(x, cy, z);
      b.quaternion.set(q.x, q.y, q.z, q.w);
      world.addBody(b);
    });
  }

  private buildTrees() {
    const barkMat = this.natMat(new THREE.Vector3(30, 3, 30), 0.8);
    const geoms: THREE.BufferGeometry[] = [];
    const rootGeoms: THREE.BufferGeometry[] = [];
    const nT = 26;
    const trunkMesh = (r: number, h: number, seed: number) => {
      const g = new THREE.CylinderGeometry(r * 0.78, r * 1.1, h, 16, 12, true);
      const p = g.attributes.position as THREE.BufferAttribute;
      const col = new Float32Array(p.count * 3);
      const c = new THREE.Color();
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          y = p.getY(i),
          z = p.getZ(i);
        const ang = Math.atan2(z, x);
        const k = 1 + (fbm2(ang * 2.5 + seed, y * 0.5) - 0.5) * 0.3 + Math.sin(ang * 11 + y * 0.3) * 0.025;
        p.setXYZ(i, x * k, y, z * k);
        c.setRGB(0.1, 0.065, 0.04);
        const mo = smooth(0.5, 0.75, fbm2(ang * 1.5 + seed * 2, y * 0.35)) * (1 - smooth(-h / 2, 1, y) * 0.3);
        c.lerp(new THREE.Color(0.03, 0.1, 0.02), mo * 0.7);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      return g;
    };
    for (let i = 0; i < nT; i++) {
      const a = (i / nT) * Math.PI * 2 + rr(-0.05, 0.05);
      const rad = ARENA_R + 1.7 + rr(0, 1.2);
      const r = rr(1.1, 1.7);
      const x = Math.cos(a) * rad,
        z = Math.sin(a) * rad;
      const g = trunkMesh(r, 22, i);
      g.translate(x, 11, z);
      geoms.push(g);
      const b = new CANNON.Body({ mass: 0, material: this.phys.mObj });
      b.addShape(new CANNON.Cylinder(r, r, 14, 12));
      b.position.set(x, 7, z);
      this.phys.world.addBody(b);
      this.obstacles.push({ x, z, r });
      // raízes expostas
      const nr = 5;
      for (let k = 0; k < nr; k++) {
        const ra = a + Math.PI + (k / nr) * Math.PI * 2 + rr(-0.3, 0.3);
        const pts: THREE.Vector3[] = [];
        const len = rr(1.6, 3.2);
        for (let s = 0; s <= 6; s++) {
          const t = s / 6;
          pts.push(new THREE.Vector3(x + Math.cos(ra) * (r * 0.9 + t * len), 0.9 * (1 - t) * (1 - t) * r - 0.1 + Math.sin(t * 9 + k) * 0.05, z + Math.sin(ra) * (r * 0.9 + t * len)));
        }
        pts[0].y = 0.7 * r;
        const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, rr(0.1, 0.22), 7, false);
        const cc = new Float32Array(tg.attributes.position.count * 3);
        for (let q = 0; q < cc.length; q += 3) {
          cc[q] = 0.1;
          cc[q + 1] = 0.06;
          cc[q + 2] = 0.035;
        }
        tg.setAttribute("color", new THREE.BufferAttribute(cc, 3));
        rootGeoms.push(tg);
      }
    }
    // 3 árvores grandes escaláveis DENTRO da clareira (para subir troncos verticais facilmente!)
    const innerTrees: [number, number, number][] = [
      [-7.4, 7.8, 0.92],
      [9.4, 4.6, 0.88],
      [-3.5, -12.4, 0.98],
    ];
    innerTrees.forEach(([x, z, r], idx) => {
      const g = trunkMesh(r, 20, 90 + idx);
      g.translate(x, 10, z);
      geoms.push(g);
      const b = new CANNON.Body({ mass: 0, material: this.phys.mObj });
      b.addShape(new CANNON.Cylinder(r * 0.96, r * 1.02, 14, 12));
      b.position.set(x, 7, z);
      this.phys.world.addBody(b);
      this.obstacles.push({ x, z, r: r * 1.15 });
    });
    // segunda fileira (apenas visual)
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + 0.1;
      const rad = ARENA_R + 7 + rr(0, 5);
      const g = trunkMesh(rr(1.6, 2.6), 26, i + 40);
      g.translate(Math.cos(a) * rad, 13, Math.sin(a) * rad);
      geoms.push(g);
    }
    const trunks = new THREE.Mesh(mergeGeometries(geoms)!, barkMat);
    trunks.castShadow = true;
    trunks.receiveShadow = true;
    trunks.layers.enable(1);
    trunks.userData.kind = "wood";
    this.group.add(trunks);
    this.solids.push(trunks);
    // raízes (algumas no interior)
    for (let i = 0; i < 9; i++) {
      const a = rr(0, 6.28),
        rad = rr(7, 14);
      const x = Math.cos(a) * rad,
        z = Math.sin(a) * rad;
      const pts: THREE.Vector3[] = [];
      const dir = rr(0, 6.28);
      for (let s = 0; s <= 8; s++) pts.push(new THREE.Vector3(x + Math.cos(dir) * s * 0.45 + Math.sin(s * 1.3) * 0.2, 0.05 + Math.sin((s / 8) * Math.PI) * 0.16, z + Math.sin(dir) * s * 0.45 + Math.cos(s * 1.1) * 0.2));
      const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, rr(0.05, 0.1), 6, false);
      const cc = new Float32Array(tg.attributes.position.count * 3).fill(0.08);
      tg.setAttribute("color", new THREE.BufferAttribute(cc, 3));
      rootGeoms.push(tg);
    }
    const roots = new THREE.Mesh(mergeGeometries(rootGeoms)!, barkMat);
    roots.castShadow = true;
    roots.receiveShadow = true;
    this.group.add(roots);
    // copas das árvores (massas de folhagem)
    const leafGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 46; i++) {
      const a = rr(0, 6.28);
      const rad = i < 30 ? rr(10, 26) : rr(0, 12);
      const g = new THREE.IcosahedronGeometry(rr(3, 5.5), 2);
      g.deleteAttribute("uv");
      g.deleteAttribute("normal");
      const mg = mergeVertices(g, 1e-4);
      const p = mg.attributes.position as THREE.BufferAttribute;
      const col = new Float32Array(p.count * 3);
      for (let k = 0; k < p.count; k++) {
        const n = fbm2(p.getX(k) * 1.4 + i, p.getZ(k) * 1.4 + p.getY(k));
        p.setXYZ(k, p.getX(k) * (0.8 + n * 0.5), p.getY(k) * (0.55 + n * 0.3), p.getZ(k) * (0.8 + n * 0.5));
        const gv = 0.5 + n;
        col.set([0.03 * gv, 0.13 * gv, 0.025 * gv], k * 3);
      }
      mg.setAttribute("color", new THREE.BufferAttribute(col, 3));
      mg.computeVertexNormals();
      mg.translate(Math.cos(a) * rad, rr(11.5, 15) + (i >= 30 ? 3.5 : 0), Math.sin(a) * rad);
      leafGeos.push(mg);
    }
    const canopy = new THREE.Mesh(mergeGeometries(leafGeos)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }));
    this.group.add(canopy);
  }

  // ---------- objetos dinâmicos ----------
  private buildDynamic() {
    const world = this.phys.world;
    const add = (mesh: THREE.Mesh, body: CANNON.Body) => {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.layers.enable(1);
      mesh.userData.dyn = body;
      mesh.userData.kind = mesh.geometry.type === "BoxGeometry" || mesh.geometry.type === "CylinderGeometry" ? "wood" : "rock";
      this.group.add(mesh);
      this.solids.push(mesh);
      body.allowSleep = true;
      body.sleepSpeedLimit = 0.15;
      body.sleepTimeLimit = 0.8;
      world.addBody(body);
      this.dyn.push({ mesh, body, p0: new THREE.Vector3().copy(body.position as any), q0: new THREE.Quaternion(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w) });
    };
    const pebMat = this.natMat(new THREE.Vector3(40, 40, 40), 0.7);
    for (let i = 0; i < 18; i++) {
      const r = rr(0.07, 0.16);
      const g = this.rockGeo(r * 1.3, i * 1.7 + 50);
      const mesh = new THREE.Mesh(g, pebMat);
      const a = rr(0, 6.28),
        rad = rr(2, 14);
      const x = Math.cos(a) * rad,
        z = Math.sin(a) * rad;
      const b = new CANNON.Body({ mass: r * 6, material: this.phys.mObj, linearDamping: 0.3, angularDamping: 0.4 });
      b.addShape(new CANNON.Sphere(r));
      b.position.set(x, r + 0.01, z);
      mesh.position.set(x, r, z);
      add(mesh, b);
    }
    const twigMat = this.natMat(new THREE.Vector3(60, 8, 60), 0.8);
    for (let i = 0; i < 12; i++) {
      const len = rr(0.5, 1.1);
      const g = new THREE.CylinderGeometry(0.02, 0.032, len, 6);
      g.rotateZ(Math.PI / 2);
      const cc = new Float32Array(g.attributes.position.count * 3);
      for (let k = 0; k < cc.length; k += 3) {
        cc[k] = 0.08;
        cc[k + 1] = 0.05;
        cc[k + 2] = 0.03;
      }
      g.setAttribute("color", new THREE.BufferAttribute(cc, 3));
      const mesh = new THREE.Mesh(g, twigMat);
      const a = rr(0, 6.28),
        rad = rr(2, 15);
      const x = Math.cos(a) * rad,
        z = Math.sin(a) * rad;
      const b = new CANNON.Body({ mass: 0.15, material: this.phys.mObj, linearDamping: 0.5, angularDamping: 0.5 });
      b.addShape(new CANNON.Box(new CANNON.Vec3(len / 2, 0.03, 0.03)));
      b.position.set(x, 0.05, z);
      b.quaternion.setFromEuler(0, rr(0, 6.28), 0);
      mesh.position.set(x, 0.05, z);
      add(mesh, b);
    }
    // caixotes de madeira
    const cv = document.createElement("canvas");
    cv.width = cv.height = 128;
    const cg = cv.getContext("2d")!;
    cg.fillStyle = "#6a4a2c";
    cg.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 4; i++) {
      cg.fillStyle = `rgb(${90 + i * 8},${60 + i * 6},${34})`;
      cg.fillRect(0, i * 32 + 2, 128, 28);
      for (let k = 0; k < 40; k++) {
        cg.fillStyle = `rgba(30,18,8,${Math.random() * 0.25})`;
        cg.fillRect(Math.random() * 128, i * 32 + Math.random() * 30, 20 + Math.random() * 50, 1);
      }
    }
    cg.strokeStyle = "#2a1a0c";
    cg.lineWidth = 6;
    cg.strokeRect(3, 3, 122, 122);
    const ct = new THREE.CanvasTexture(cv);
    ct.colorSpace = THREE.SRGBColorSpace;
    const crateMat = new THREE.MeshStandardMaterial({ map: ct, bumpMap: ct, bumpScale: 1.5, roughness: 0.8 });
    const crates: [number, number, number][] = [
      [3.5, 6, 0.7],
      [-2, 11, 0.6],
      [11, -1, 0.65],
      [-7, -3, 0.55],
      [9.5, -11, 0.7],
    ];
    crates.forEach(([x, z, s], i) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), crateMat);
      const b = new CANNON.Body({ mass: 3.5, material: this.phys.mObj, linearDamping: 0.2, angularDamping: 0.3 });
      b.addShape(new CANNON.Box(new CANNON.Vec3(s / 2, s / 2, s / 2)));
      b.position.set(x, s / 2 + 0.02, z);
      b.quaternion.setFromEuler(0, i * 1.3, 0);
      mesh.position.copy(b.position as any);
      add(mesh, b);
    });
  }

  // ---------- vegetação ----------
  private leafBlade(len: number, wid: number, pitch: number, bend: number, yaw: number, c0: THREE.Color, c1: THREE.Color, segs = 5, fold = 0.25) {
    const g = new THREE.BufferGeometry();
    const pos: number[] = [],
      col: number[] = [],
      idx: number[] = [];
    const c = new THREE.Color();
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = (wid / 2) * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.7)), 0.8) + (s === 0 ? 0.004 : 0);
      for (const side of [-1, 0, 1]) {
        const x = side * w;
        const y = -Math.pow(t, 2) * bend * len + Math.abs(side) * w * fold * 0.5;
        pos.push(x, y, t * len);
        c.copy(c0).lerp(c1, t);
        c.multiplyScalar(side === 0 ? 0.75 : 1);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let s = 0; s < segs; s++)
      for (let k = 0; k < 2; k++) {
        const a = s * 3 + k,
          b = s * 3 + k + 1,
          c2 = (s + 1) * 3 + k,
          d = (s + 1) * 3 + k + 1;
        idx.push(a, c2, b, b, c2, d);
      }
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.rotateX(-pitch);
    g.rotateY(yaw);
    g.computeVertexNormals();
    return g;
  }

  private placeAvoiding(n: number, minR: number, maxR: number, avoidWet: boolean, clear = 0.4) {
    const out: THREE.Vector3[] = [];
    let tries = 0;
    while (out.length < n && tries++ < n * 40) {
      const a = rng() * 6.283,
        r = minR + Math.sqrt(rng()) * (maxR - minR);
      const x = Math.cos(a) * r,
        z = Math.sin(a) * r;
      if (Math.hypot(x - 2, z - 11) < 2.2) continue;
      const t = this.terrain(x, z);
      if (avoidWet && t.mud + t.sand > 0.35) continue;
      if (t.water > 0.05) continue;
      if (this.obstacles.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + clear)) continue;
      out.push(new THREE.Vector3(x, 0, z));
    }
    return out;
  }

  private instance(geo: THREE.BufferGeometry, mat: THREE.Material, pts: THREE.Vector3[], s0: number, s1: number, tilt = 0.1) {
    const im = new THREE.InstancedMesh(geo, mat, pts.length);
    const m = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      e = new THREE.Euler(),
      s = new THREE.Vector3();
    pts.forEach((p, i) => {
      e.set(rr(-tilt, tilt), rr(0, 6.28), rr(-tilt, tilt));
      q.setFromEuler(e);
      s.setScalar(rr(s0, s1));
      m.compose(p, q, s);
      im.setMatrixAt(i, m);
    });
    im.castShadow = true;
    im.receiveShadow = true;
    this.group.add(im);
    return im;
  }

  private buildPlants() {
    const mat = vegMaterial({ rough: 0.42 });
    const g = (r: number, gg: number, b: number) => new THREE.Color(r, gg, b);
    // samambaias
    const fern: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      const pitch = 0.25 + (i % 4) * 0.2 + rr(0, 0.15);
      fern.push(this.leafBlade(rr(0.7, 1.0), 0.15, pitch, 0.5, (i / 12) * 6.283 + rr(-0.2, 0.2), g(0.015, 0.07, 0.012), g(0.12, 0.34, 0.05), 6, 0.6).translate(0, 0.04, 0));
    }
    this.instance(mergeGeometries(fern)!, mat, this.placeAvoiding(70, 3, ARENA_R + 0.5, true, 0.6), 0.7, 1.4, 0.06);
    // plantas de folha larga
    const broad: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) broad.push(this.leafBlade(rr(0.5, 0.7), 0.42, 0.7 + rr(0, 0.5), 0.35, (i / 6) * 6.283 + rr(-0.3, 0.3), g(0.012, 0.07, 0.014), g(0.1, 0.36, 0.06), 6, 0.35).translate(0, 0.05, 0));
    this.instance(mergeGeometries(broad)!, mat, this.placeAvoiding(24, 4, ARENA_R + 0.3, true, 0.7), 0.8, 1.7, 0.05);
    // gramíneas / vegetação rasteira
    const grass: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 16; i++) grass.push(this.leafBlade(rr(0.3, 0.6), 0.045, 1.15 + rr(0, 0.35), rr(0.2, 0.6), rr(0, 6.283), g(0.012, 0.05, 0.008), g(0.12, 0.28, 0.04), 4, 0).translate(rr(-0.06, 0.06), 0, rr(-0.06, 0.06)));
    this.instance(mergeGeometries(grass)!, mat, this.placeAvoiding(300, 1, ARENA_R + 1, true, 0.3), 0.8, 1.6, 0.12);
    // cogumelos
    const mush: THREE.BufferGeometry[] = [];
    const stem = new THREE.CylinderGeometry(0.018, 0.025, 0.12, 8);
    stem.translate(0, 0.06, 0);
    stem.setAttribute("color", new THREE.BufferAttribute(new Float32Array(stem.attributes.position.count * 3).fill(0.6), 3));
    mush.push(stem);
    const cap = new THREE.SphereGeometry(0.07, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    cap.scale(1, 0.55, 1);
    cap.translate(0, 0.12, 0);
    const cc = new Float32Array(cap.attributes.position.count * 3);
    for (let i = 0; i < cc.length; i += 3) {
      cc[i] = 0.35;
      cc[i + 1] = 0.07;
      cc[i + 2] = 0.03;
    }
    cap.setAttribute("color", new THREE.BufferAttribute(cc, 3));
    mush.push(cap);
    const mg = mergeGeometries(mush.map((m) => (m.index ? m.toNonIndexed() : m)))!;
    this.instance(mg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35 }), this.placeAvoiding(16, 4, 15, true, 0.5), 0.9, 1.8, 0.1);
    // musgo em tufos sobre rochas e troncos
    const mossG = new THREE.SphereGeometry(0.2, 8, 6);
    mossG.scale(1, 0.3, 1);
    mossG.setAttribute("color", new THREE.BufferAttribute(new Float32Array(mossG.attributes.position.count * 3).map((_, i) => (i % 3 === 1 ? 0.2 : 0.04)), 3));
    const mpts: THREE.Vector3[] = [];
    for (const o of this.obstacles) {
      if (o.r < 0.9 && o.r > 0.25) continue;
      const n = Math.ceil(o.r * 3);
      for (let k = 0; k < n; k++) {
        const a = rr(0, 6.28);
        mpts.push(new THREE.Vector3(o.x + Math.cos(a) * o.r * 0.7, o.r * 0.68 + (o.r < 0.6 ? 0.1 : 0.15), o.z + Math.sin(a) * o.r * 0.7));
      }
    }
    if (mpts.length) this.instance(mossG, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), mpts.slice(0, 120), 0.6, 1.5, 0.25).castShadow = false;
  }

  // ---------- folhas soltas ----------
  private buildLeaves() {
    let g: THREE.BufferGeometry = this.leafBlade(0.36, 0.24, 0, 0, 0, new THREE.Color(0.55, 0.55, 0.55), new THREE.Color(1, 1, 1), 4, 0.5);
    // deita no chão: pontas no plano XZ
    g.translate(0, 0, -0.18);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, side: THREE.DoubleSide, envMapIntensity: 1.2 });
    this.leaves = new THREE.InstancedMesh(g, m, this.nLeaf);
    this.leaves.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.nLeaf * 3), 3);
    const pal = [
      [0.42, 0.2, 0.04],
      [0.5, 0.3, 0.06],
      [0.3, 0.13, 0.03],
      [0.22, 0.14, 0.04],
      [0.55, 0.4, 0.1],
      [0.12, 0.22, 0.04],
      [0.35, 0.09, 0.03],
    ];
    const c = new THREE.Color();
    for (let i = 0; i < this.nLeaf; i++) {
      let x = 0,
        z = 0;
      for (let t = 0; t < 12; t++) {
        const a = rng() * 6.283,
          r = Math.sqrt(rng()) * (ARENA_R + 1.5);
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
        const tr = this.terrain(x, z);
        if (tr.sand < 0.5 && tr.water < 0.3 && (tr.mud < 0.6 || rng() < 0.35)) break;
      }
      this.lx[i] = x;
      this.lz[i] = z;
      this.ly[i] = this.groundHeight(x, z) + 0.012 + rng() * 0.012;
      this.lyaw[i] = rng() * 6.283;
      this.ltx[i] = rr(-0.15, 0.15);
      this.ltz[i] = rr(-0.15, 0.15);
      const p = pal[Math.floor(rng() * pal.length)];
      const k = 0.7 + rng() * 0.6;
      c.setRGB(p[0] * k, p[1] * k, p[2] * k);
      this.leaves.setColorAt(i, c);
      this.writeLeaf(i);
    }
    this.leaves.castShadow = true;
    this.leaves.receiveShadow = true;
    this.group.add(this.leaves);
  }
  private _lm = new THREE.Matrix4();
  private _lq = new THREE.Quaternion();
  private _le = new THREE.Euler();
  private _lp = new THREE.Vector3();
  private _ls = new THREE.Vector3(1, 1, 1);
  private writeLeaf(i: number) {
    this._le.set(this.ltx[i], this.lyaw[i], this.ltz[i], "YXZ");
    this._lq.setFromEuler(this._le);
    this._lp.set(this.lx[i], this.ly[i], this.lz[i]);
    this._lm.compose(this._lp, this._lq, this._ls);
    this.leaves.setMatrixAt(i, this._lm);
  }

  private buildShafts() {
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 256;
    const g = c.getContext("2d")!;
    const gr = g.createLinearGradient(0, 0, 64, 0);
    gr.addColorStop(0, "rgba(255,230,170,0)");
    gr.addColorStop(0.5, "rgba(255,230,170,1)");
    gr.addColorStop(1, "rgba(255,230,170,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 256);
    g.globalCompositeOperation = "destination-in";
    const gv = g.createLinearGradient(0, 0, 0, 256);
    gv.addColorStop(0, "rgba(0,0,0,0.0)");
    gv.addColorStop(0.2, "rgba(0,0,0,1)");
    gv.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gv;
    g.fillRect(0, 0, 64, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.17, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), this.sunDir.clone().negate());
    for (let i = 0; i < 9; i++) {
      for (const ry of [0, Math.PI / 2]) {
        const w = rr(1.5, 3.6);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 26), mat);
        const a = rr(0, 6.28),
          r = rr(1, 14);
        m.position.set(Math.cos(a) * r, 11, Math.sin(a) * r);
        m.quaternion.copy(q);
        m.rotateY(ry + i);
        m.renderOrder = 5;
        this.group.add(m);
      }
    }
  }

  private buildDust() {
    const n = 220;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = rng() * 6.28,
        r = Math.sqrt(rng()) * 16;
      pos.set([Math.cos(a) * r, 0.3 + rng() * 5, Math.sin(a) * r], i * 3);
    }
    this.dustBase = pos.slice();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: 0xffe9b0, size: 0.045, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    this.dust = new THREE.Points(g, m);
    this.dust.frustumCulled = false;
    this.group.add(this.dust);
  }

  // ---------- atualização ----------
  update(dt: number, t: number, movers: { x: number; z: number; r: number; speed: number; vx: number; vz: number }[]) {
    timeU.value = t;
    // sincroniza objetos dinâmicos
    for (const d of this.dyn) {
      d.mesh.position.set(d.body.position.x, d.body.position.y, d.body.position.z);
      d.mesh.quaternion.set(d.body.quaternion.x, d.body.quaternion.y, d.body.quaternion.z, d.body.quaternion.w);
    }
    // folhas empurradas
    let any = false;
    for (let i = 0; i < this.nLeaf; i++) {
      let moved = this.lmove[i] === 1;
      for (const m of movers) {
        const dx = this.lx[i] - m.x,
          dz = this.lz[i] - m.z;
        const rr2 = m.r + 0.18;
        if (dx * dx + dz * dz < rr2 * rr2 && m.speed > 0.15) {
          const d = Math.hypot(dx, dz) || 0.01;
          const push = (0.6 + m.speed) * 0.9;
          this.lvx[i] += (dx / d) * push * 0.6 + m.vx * 0.25;
          this.lvz[i] += (dz / d) * push * 0.6 + m.vz * 0.25;
          this.lvy[i] = Math.max(this.lvy[i], 0.4 + m.speed * 0.15);
          this.ltx[i] += (Math.random() - 0.5) * 0.5;
          this.ltz[i] += (Math.random() - 0.5) * 0.5;
          this.lmove[i] = 1;
          moved = true;
        }
      }
      if (moved) {
        any = true;
        const dr = Math.exp(-5 * dt);
        this.lvx[i] *= dr;
        this.lvz[i] *= dr;
        this.lx[i] += this.lvx[i] * dt;
        this.lz[i] += this.lvz[i] * dt;
        this.lyaw[i] += (this.lvx[i] - this.lvz[i]) * dt * 2;
        const gy = this.groundHeight(this.lx[i], this.lz[i]) + 0.014;
        this.lvy[i] -= 9 * dt;
        this.ly[i] = Math.max(gy, this.ly[i] + this.lvy[i] * dt);
        if (this.ly[i] <= gy) {
          this.lvy[i] = 0;
          this.ltx[i] *= 0.9;
          this.ltz[i] *= 0.9;
        }
        if (Math.abs(this.lvx[i]) + Math.abs(this.lvz[i]) < 0.02 && this.ly[i] <= gy + 0.001) this.lmove[i] = 0;
        this.writeLeaf(i);
      }
    }
    if (any) this.leaves.instanceMatrix.needsUpdate = true;
    // decaimento das marcas (otimizado: a cada 0.45s)
    this.tickT += dt;
    if (this.tickT > 0.45) {
      this.tickT = 0;
      this.tick++;
      const d = this.deform;
      let changed = false;
      for (let k = 0; k < d.length; k += 4) {
        const r = d[k];
        if (r > 0) {
          if (this.tick % 3 === 0) {
            d[k] = r - 1;
            changed = true;
          }
        }
        if (d[k + 1] > 0) {
          d[k + 1] -= Math.min(d[k + 1], 3);
          changed = true;
        }
        if (d[k + 2] > 0 && this.tick % 12 === 0) {
          d[k + 2] -= 1;
          changed = true;
        }
      }
      if (changed) this.dirty = true;
    }
    if (this.dirty) {
      this.deformTex.needsUpdate = true;
      this.dirty = false;
    }
    // poeira flutuante
    const p = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      p.setXYZ(i, this.dustBase[i * 3] + Math.sin(t * 0.2 + i) * 0.6, this.dustBase[i * 3 + 1] + Math.sin(t * 0.3 + i * 1.7) * 0.35, this.dustBase[i * 3 + 2] + Math.cos(t * 0.17 + i * 0.7) * 0.6);
    }
    p.needsUpdate = true;
  }

  resetDynamic() {
    for (const d of this.dyn) {
      d.body.position.set(d.p0.x, d.p0.y, d.p0.z);
      d.body.quaternion.set(d.q0.x, d.q0.y, d.q0.z, d.q0.w);
      d.body.velocity.setZero();
      d.body.angularVelocity.setZero();
      d.body.wakeUp();
    }
    this.deform.fill(0);
    this.dirty = true;
  }
}
