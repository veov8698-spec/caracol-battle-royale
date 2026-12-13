import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import henGlbUrl from "../assets/models/galinhas.glb?url";
import { mulberry32, rr, fbm, smoothstep, type Rng } from "./noise";
import { H, GARDEN, HOUSE, houseToWorld, normalAt, PUDDLES } from "./terrain";
import { register, REGISTRY, type Placed } from "./layout";
import { GeoBuilder } from "./geo";
import { tuftGeometry, rockGeometry, srgb } from "./flora";
import { buildShrub, buildFern } from "./trees";
import { grassMaterial } from "./materials";
import { HOUSE_DIMS } from "./house";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/* ============================== CERCAS ============================== */
export interface Post { x: number; z: number; y: number; h: number; w: number; d: number; tiltX: number; tiltZ: number; yaw: number; v: number; line: number; idx: number; rec: Placed; color: number }
export interface Rail { a: number; b: number; hA: number; hB: number; side: number; th: number; wd: number; damaged: boolean; color: number; line: number; idx: number; dropB?: boolean }

function postGeometry(seed: number) {
  const rng = mulberry32(seed);
  const g = new THREE.BoxGeometry(1, 1, 1, 2, 8, 2);
  const pos = g.attributes.position;
  const jx = rng() - 0.5, jz = rng() - 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const t = y + 0.5;
    // fibra irregular + leve curvatura + topo lascado
    let nx = x + (Math.sin(y * 7 + seed) * 0.04 + jx * 0.1 * t) * (1 + Math.abs(x)) + (rng() - 0.5) * 0.04;
    let nz = z + (Math.cos(y * 6 + seed * 2) * 0.04 + jz * 0.1 * t) * (1 + Math.abs(z)) + (rng() - 0.5) * 0.04;
    let ny = y;
    if (y > 0.49) ny = 0.5 - 0.1 * (x + 0.5) - 0.05 * rng() + (seed % 2 ? 0.05 * z : 0);
    if (y < -0.49) { nx *= 0.8; nz *= 0.8; }
    pos.setXYZ(i, nx, ny, nz);
  }
  g.computeVertexNormals();
  return g;
}

export class FenceSystem {
  posts: Post[] = [];
  rails: Rail[] = [];
  palings: { x: number; z: number; y: number; h: number; tilt: number; yaw: number }[] = [];
  extras: { m: THREE.Matrix4; c: number }[] = [];
  postMeshes: THREE.InstancedMesh[] = [];
  railMesh!: THREE.InstancedMesh;
  palingMesh!: THREE.InstancedMesh;
  group = new THREE.Group();
  constructor(private mats: { woodY: THREE.Material; woodX: THREE.Material }, private rng: Rng) {
    this.group.name = "cercas";
  }

  addLine(pts: [number, number][], opts: { spacing?: number; heightRange?: [number, number]; rails?: number; palings?: boolean; thick?: number; skip?: [number, number][] } = {}) {
    const rng = this.rng;
    const line = this.posts.length ? this.posts[this.posts.length - 1].line + 1 : 0;
    const spacing = opts.spacing ?? 2.3;
    const hr = opts.heightRange ?? [1.05, 1.4];
    const nr = opts.rails ?? 3;
    const thick = opts.thick ?? 1;
    for (let s = 0; s < pts.length - 1; s++) {
      const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(len / spacing));
      const idxs: number[] = [];
      for (let i = 0; i <= n; i++) {
        if (i === 0 && s > 0) { idxs.push(this.posts.length - 1); continue; }
        const t = i / n + (i > 0 && i < n ? (rng() - 0.5) * 0.18 / n * 2 : 0);
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const w = rr(rng, 0.13, 0.19) * thick, d = rr(rng, 0.12, 0.18) * thick;
        const h = rr(rng, hr[0], hr[1]) * (i === 0 || i === n ? 1.05 : 1);
        const p: Post = { x, z, y: H(x, z), h, w, d, tiltX: rr(rng, -0.045, 0.045), tiltZ: rr(rng, -0.045, 0.045), yaw: Math.atan2(bz - az, bx - ax) + rr(rng, -0.12, 0.12), v: Math.floor(rng() * 3), line, idx: this.posts.length, rec: null as any, color: rr(rng, 0.65, 1.05) };
        this.posts.push(p);
        idxs.push(p.idx);
      }
      for (let i = 0; i < idxs.length - 1; i++) {
        const ia = idxs[i], ib = idxs[i + 1];
        // vão aberto (porteira/abertura)
        const mx = (this.posts[ia].x + this.posts[ib].x) / 2, mz = (this.posts[ia].z + this.posts[ib].z) / 2;
        if (opts.skip?.some(([sx, sz]) => Math.hypot(mx - sx, mz - sz) < 1.6)) continue;
        const side = rng() < 0.7 ? 1 : -1;
        for (let r = 0; r < nr; r++) {
          const hh = nr === 3 ? [0.3, 0.68, 1.02][r] : [0.4, 0.85][r];
          const damaged = rng() < 0.05;
          this.rails.push({
            a: ia, b: ib, hA: hh + rr(rng, -0.05, 0.05), hB: hh + rr(rng, -0.05, 0.05) - (damaged ? rr(rng, 0.15, 0.35) : 0),
            side, th: rr(rng, 0.04, 0.062) * thick, wd: rr(rng, 0.075, 0.115) * thick, damaged, color: rr(rng, 0.6, 1.05), line, idx: this.rails.length,
          });
        }
        if (opts.palings) {
          const pa = this.posts[ia], pb = this.posts[ib];
          const L = Math.hypot(pb.x - pa.x, pb.z - pa.z);
          for (let u = 0.12; u < L; u += rr(rng, 0.17, 0.24)) {
            const t = u / L;
            const x = pa.x + (pb.x - pa.x) * t, z = pa.z + (pb.z - pa.z) * t;
            this.palings.push({ x, z, y: H(x, z), h: rr(rng, 0.7, 1.05), tilt: rr(rng, -0.04, 0.04), yaw: pa.yaw });
          }
        }
      }
    }
  }

  addGate(hingeX: number, hingeZ: number, dirAngle: number, len = 2.5) {
    const rng = this.rng;
    const dir = V(Math.cos(dirAngle), 0, Math.sin(dirAngle));
    const gy = H(hingeX, hingeZ);
    const nrm = V(-dir.z, 0, dir.x);
    const mk = (a: THREE.Vector3, b: THREE.Vector3, wd: number, th: number) => {
      const d = b.clone().sub(a);
      const L = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), d.clone().normalize());
      this.extras.push({ m: new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, V(L, wd, th)), c: rr(rng, 0.7, 1.0) });
    };
    const base = V(hingeX, gy, hingeZ).addScaledVector(nrm, 0.14);
    for (const hh of [0.3, 0.62, 0.95]) mk(base.clone().add(V(0, hh, 0)), base.clone().addScaledVector(dir, len).add(V(0, hh - 0.04, 0)), 0.1, 0.05);
    mk(base.clone().add(V(0, 0.3, 0)), base.clone().addScaledVector(dir, len).add(V(0, 0.93, 0)), 0.09, 0.05); // diagonal
    for (const u of [0.05, len - 0.05]) {
      const b0 = base.clone().addScaledVector(dir, u);
      const q = new THREE.Quaternion();
      this.extras.push({ m: new THREE.Matrix4().compose(b0.clone().add(V(0, 0.55, 0)), q.setFromEuler(new THREE.Euler(0, -dirAngle, 0)), V(0.09, 1.15, 0.07)), c: 0.85 });
    }
  }

  /** (re)gera as matrizes a partir do estado de postes/travessas — usado também pelo agente de auditoria */
  update() {
    const dummyQ = new THREE.Quaternion();
    const e = new THREE.Euler();
    const color = new THREE.Color();
    const m = new THREE.Matrix4();
    const counts = [0, 0, 0];
    for (const p of this.posts) {
      const mesh = this.postMeshes[p.v];
      const Lp = p.h + 0.35;
      e.set(p.tiltX, p.yaw, p.tiltZ, "YXZ");
      dummyQ.setFromEuler(e);
      m.compose(V(p.x, p.y - 0.35 + Lp / 2, p.z), dummyQ, V(p.w, Lp, p.d));
      const i = p.idx;
      void i;
      p.rec.x = p.x; p.rec.z = p.z; p.rec.y = p.y;
      const ci = counts[p.v]++;
      mesh.setMatrixAt(ci, m);
      mesh.setColorAt(ci, color.setScalar(p.color));
      p.rec.inst = [{ mesh, index: ci }];
    }
    this.postMeshes.forEach((mm, k) => {
      mm.count = counts[k];
      mm.instanceMatrix.needsUpdate = true;
      if (mm.instanceColor) mm.instanceColor.needsUpdate = true;
    });
    let n = 0;
    for (const r of this.rails) {
      const pa = this.posts[r.a], pb = this.posts[r.b];
      const A = V(pa.x, pa.y + r.hA, pa.z), B = V(pb.x, pb.y + r.hB, pb.z);
      const d = B.clone().sub(A);
      const L = d.length();
      const dir = d.clone().normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), dir);
      const nrm = V(-dir.z, 0, dir.x).normalize().multiplyScalar(r.side);
      const off = (pa.d + pb.d) / 4 + r.th / 2 - 0.02;
      const mid = A.clone().add(B).multiplyScalar(0.5).addScaledVector(nrm, off);
      m.compose(mid, q, V(L + 0.0, r.wd, r.th));
      this.railMesh.setMatrixAt(n, m);
      this.railMesh.setColorAt(n, color.setScalar(r.color));
      n++;
    }
    for (const ex of this.extras) {
      this.railMesh.setMatrixAt(n, ex.m);
      this.railMesh.setColorAt(n, color.setScalar(ex.c));
      n++;
    }
    this.railMesh.count = n;
    this.railMesh.instanceMatrix.needsUpdate = true;
    if (this.railMesh.instanceColor) this.railMesh.instanceColor.needsUpdate = true;
    let k = 0;
    for (const p of this.palings) {
      m.compose(V(p.x, p.y + p.h / 2 - 0.05, p.z), dummyQ.setFromEuler(e.set(0, p.yaw, p.tilt)), V(0.045, p.h, 0.025));
      this.palingMesh.setMatrixAt(k, m);
      this.palingMesh.setColorAt(k, color.setScalar(rr(this.rng, 0.6, 1)));
      k++;
    }
    this.palingMesh.count = k;
    this.palingMesh.instanceMatrix.needsUpdate = true;
    if (this.palingMesh.instanceColor) this.palingMesh.instanceColor.needsUpdate = true;
  }

  finalize() {
    const geos = [postGeometry(3), postGeometry(8), postGeometry(15)];
    this.postMeshes = geos.map((g, i) => {
      const im = new THREE.InstancedMesh(g, this.mats.woodY, Math.max(1, this.posts.filter((p) => p.v === i).length));
      im.castShadow = im.receiveShadow = true;
      im.frustumCulled = false;
      im.name = "postes-" + i;
      return im;
    });
    const unit = new THREE.BoxGeometry(1, 1, 1, 6, 1, 1);
    unit.attributes.position;
    const rg = unit;
    this.railMesh = new THREE.InstancedMesh(rg, this.mats.woodX, this.rails.length + this.extras.length + 4);
    this.railMesh.castShadow = this.railMesh.receiveShadow = true;
    this.railMesh.frustumCulled = false;
    this.railMesh.name = "travessas";
    const pg = new THREE.BoxGeometry(1, 1, 1, 1, 4, 1);
    const pp = pg.attributes.position;
    for (let i = 0; i < pp.count; i++) if (pp.getY(i) > 0.49) pp.setX(i, pp.getX(i) * 0.1); // ponta
    pg.computeVertexNormals();
    this.palingMesh = new THREE.InstancedMesh(pg, this.mats.woodY, this.palings.length + 4);
    this.palingMesh.castShadow = this.palingMesh.receiveShadow = true;
    this.palingMesh.frustumCulled = false;
    this.palingMesh.name = "estacas";
    this.posts.forEach((p) => {
      p.rec = register({ type: "post", kind: "poste", x: p.x, z: p.z, y: p.y, r: p.w, scale: V(1, 1, 1), yaw: p.yaw, tilt: new THREE.Vector2(0, 0), meta: { post: p }, inst: [] });
    });
    this.update();
    this.group.add(...this.postMeshes, this.railMesh, this.palingMesh);
  }
}

export function createFences(mats: { woodY: THREE.Material; woodX: THREE.Material }) {
  const rng = mulberry32(555);
  const f = new FenceSystem(mats, rng);
  const { x0, x1, z0, z1 } = GARDEN;
  const gx0 = x0 - 1.2, gx1 = x1 + 1.2, gz0 = z0 - 1.2, gz1 = z1 + 1.2;
  // horta: lados e fundo com estacas, frente com travessas rústicas
  f.addLine([[gx0, gz1], [gx0, gz0], [gx1, gz0], [gx1, gz1]], { spacing: 2.4, heightRange: [1.0, 1.25], rails: 2, palings: true, thick: 0.85 });
  const gate = (gx0 + gx1) / 2 + 2.3;
  f.addLine([[gx1, gz1], [gate + 1.3, gz1]], { spacing: 2.6, rails: 3, heightRange: [1.05, 1.3] });
  f.addLine([[gate - 1.3, gz1], [gx0, gz1]], { spacing: 2.6, rails: 3, heightRange: [1.05, 1.3] });
  f.addGate(gate + 1.3, gz1, Math.PI - 1.15, 2.4);
  // cerca de pasto junto ao riacho
  f.addLine([[-36, -12.5], [-25, -14.2], [-13, -15.0]], { spacing: 2.4, rails: 3 });
  f.addLine([[-7.5, -15.2], [-1, -14.8], [3.2, -14.0]], { spacing: 2.4, rails: 3 });
  // limite do pasto à direita e à esquerda
  f.addLine([[gx1 + 1.4, gz1], [42, 15], [45.5, 28], [41, 43]], { spacing: 2.8, rails: 3 });
  f.addLine([[-36, 39], [-34.5, 22], [-32.5, 6], [-34, -9.5]], { spacing: 2.8, rails: 3 });
  f.finalize();
  return f;
}

/* ============================== HORTA ============================== */
function leafGeom(rng: Rng, L: number, W: number, el: number, cup: number, ruffle: number, droop: number, color0: [number, number, number], color1: [number, number, number]) {
  const nu = 6, nv = 8;
  const pos: number[] = [], col: number[] = [], idx: number[] = [], uv: number[] = [];
  const ph = rng() * 6;
  for (let j = 0; j <= nv; j++) {
    const s = j / nv;
    const hw = W * Math.sin(Math.PI * Math.pow(s, 0.65)) * 0.5 * (0.7 + 0.3 * s);
    const fwd = L * s * Math.cos(el * (1 - s * 0.4));
    const up = L * s * Math.sin(el) - droop * L * s * s;
    for (let i = 0; i <= nu; i++) {
      const t = (i / nu) * 2 - 1;
      const x = t * hw;
      const y = up + cup * t * t * hw * (0.4 + s) + ruffle * Math.sin(s * 15 + t * 9 + ph) * Math.abs(t) * hw * 0.6;
      pos.push(x, y, fwd);
      const k = Math.abs(t) * 0.6 + s * 0.4;
      col.push(color0[0] + (color1[0] - color0[0]) * k, color0[1] + (color1[1] - color0[1]) * k, color0[2] + (color1[2] - color0[2]) * k);
      uv.push(i / nu, s);
    }
  }
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
    }
  return { pos, col, idx, uv };
}
function headGeometry(seed: number, kind: "lettuce" | "cabbage") {
  const rng = mulberry32(seed);
  const all = { pos: [] as number[], col: [] as number[], idx: [] as number[], uv: [] as number[] };
  const layers = kind === "lettuce" ? [[7, 0.2, 0.15, 0.55], [6, 0.17, 0.12, 0.85], [4, 0.12, 0.08, 1.2]] : [[6, 0.34, 0.26, 0.35], [5, 0.26, 0.22, 0.9], [4, 0.18, 0.17, 1.35]];
  for (const [n, L, W, el] of layers) {
    for (let i = 0; i < n; i++) {
      const g = leafGeom(
        rng, L * rr(rng, 0.85, 1.15), W * rr(rng, 0.9, 1.2) * (kind === "lettuce" ? 1.5 : 1.35), el * rr(rng, 0.8, 1.15), kind === "lettuce" ? 0.7 : 1.1,
        kind === "lettuce" ? 0.55 : 0.1, kind === "lettuce" ? 0.35 : 0.1,
        kind === "lettuce" ? [0.75, 0.85, 0.38] : [0.7, 0.85, 0.65], kind === "lettuce" ? [0.45, 0.75, 0.25] : [0.5, 0.75, 0.55]
      );
      const a = (i / n) * Math.PI * 2 + rng() * 0.5;
      const ca = Math.cos(a), sa = Math.sin(a);
      const base = all.pos.length / 3;
      for (let k = 0; k < g.pos.length; k += 3) {
        const x = g.pos[k], y = g.pos[k + 1], z = g.pos[k + 2];
        all.pos.push(x * ca + z * sa, y + 0.015, -x * sa + z * ca);
      }
      all.col.push(...g.col);
      all.uv.push(...g.uv);
      g.idx.forEach((v) => all.idx.push(v + base));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(all.pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(all.col, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(all.uv, 2));
  geo.setIndex(all.idx);
  geo.computeVertexNormals();
  return geo;
}

export function createGarden(mats: { soil: THREE.Material; woodX: THREE.Material; woodZ: THREE.Material; foliageFern: THREE.Material; foliageShrub: THREE.Material; rock: THREE.Material }) {
  const rng = mulberry32(8080);
  const group = new THREE.Group();
  group.name = "horta";
  const BX = [16.4, 23.4], BL = 5.2, BW = 1.25;
  const BZ = [-3.6, -1.35, 0.9, 3.15, 5.4, 7.65];
  const types = [["alface", "alface", "repolho", "cenoura", "alho-poro", "ervas"], ["tomate", "tomate", "feijao", "alface-roxa", "cenoura", "pousio"]];
  const soilY = (bx: number, bz: number, x: number, z: number) => {
    const zn = (z - bz) / (BW / 2), xn = (x - bx - BL / 2) / (BL / 2);
    const edge = 1 - smoothstep(0.78, 1.0, Math.abs(zn)) * 0.9;
    const endE = 1 - smoothstep(0.9, 1.0, Math.abs(xn)) * 0.8;
    const ridge = Math.sin(((z - bz) / 0.4) * Math.PI * 2) * 0.045;
    return H(x, z) + 0.12 * edge * endE + ridge * edge + (fbm(x * 3, z * 3, 2, 3) - 0.5) * 0.04;
  };
  // geometrias de cultivo
  const lettuce = [headGeometry(1, "lettuce"), headGeometry(2, "lettuce"), headGeometry(3, "lettuce")];
  const cabbage = [headGeometry(4, "cabbage"), headGeometry(5, "cabbage")];
  const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, side: THREE.DoubleSide });
  const fruitGeo = new THREE.SphereGeometry(0.037, 10, 8);
  const fruitMat = new THREE.MeshStandardMaterial({ color: srgb(0.75, 0.08, 0.05), roughness: 0.32 });
  const fruitMesh = new THREE.InstancedMesh(fruitGeo, fruitMat, 400);
  fruitMesh.count = 0;
  fruitMesh.castShadow = true;
  const lettuceI = lettuce.map((g) => ({ g, items: [] as [THREE.Matrix4, THREE.Color][] }));
  const cabbageI = cabbage.map((g) => ({ g, items: [] as [THREE.Matrix4, THREE.Color][] }));
  const fernG = buildFern(21);
  const carrotItems: [THREE.Matrix4, THREE.Color][] = [];
  const tuft = tuftGeometry(9, 8);
  const leekItems: [THREE.Matrix4, THREE.Color][] = [];
  const sh = buildShrub(31);
  const tomatoFol: [THREE.Matrix4, THREE.Color][] = [];
  const herbItems: [THREE.Matrix4, THREE.Color][] = [];
  const poles: THREE.Matrix4[] = [];
  const weeds: [THREE.Matrix4, THREE.Color][] = [];
  const tmp = new THREE.Object3D();
  const mk = (x: number, y: number, z: number, sx: number, sy: number, yaw = rng() * 6.28, tilt = 0) => {
    tmp.position.set(x, y, z);
    tmp.rotation.set((rng() - 0.5) * tilt, yaw, (rng() - 0.5) * tilt);
    tmp.scale.set(sx, sy, sx);
    tmp.updateMatrix();
    return tmp.matrix.clone();
  };
  const bedMeshes: THREE.Mesh[] = [];
  const planks: THREE.Matrix4[] = [];
  const plankZ: THREE.Matrix4[] = [];
  BX.forEach((bx, ci) =>
    BZ.forEach((bz, ri) => {
      const type = types[ci][ri];
      // solo arado (malha com sulcos)
      const g = new THREE.PlaneGeometry(BL, BW, 78, 18);
      g.rotateX(-Math.PI / 2);
      const p = g.attributes.position;
      const cols: number[] = [];
      const uv = g.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        const x = bx + BL / 2 + p.getX(i), z = bz + p.getZ(i);
        p.setXYZ(i, p.getX(i), soilY(bx, bz, x, z), p.getZ(i));
        uv.setXY(i, x / 1.6, z / 1.6);
        const wet = fbm(x * 1.3, z * 1.3, 3, 17);
        const k = 0.65 + wet * 0.7;
        cols.push(k, k * 0.98, k * 0.96);
      }
      g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mats.soil);
      mesh.position.set(bx + BL / 2, 0, bz);
      mesh.receiveShadow = true;
      mesh.name = "canteiro-" + type;
      group.add(mesh);
      bedMeshes.push(mesh);
      register({ type: "bed", kind: type, x: bx + BL / 2, z: bz, y: H(bx + BL / 2, bz), r: BL / 2, scale: V(1, 1, 1), yaw: 0, tilt: new THREE.Vector2(), inst: [] });
      // bordas de tábua
      for (const s of [-1, 1]) {
        const x = bx + BL / 2, z = bz + s * (BW / 2 + 0.02);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rr(rng, -0.01, 0.01), rr(rng, -0.01, 0.01)));
        planks.push(new THREE.Matrix4().compose(V(x, H(x, z) + 0.06, z), q, V(BL + 0.08, 0.2, 0.04)));
      }
      for (const s of [-1, 1]) {
        const x = bx + BL / 2 + s * (BL / 2 + 0.02), z = bz;
        plankZ.push(new THREE.Matrix4().compose(V(x, H(x, z) + 0.06, z), new THREE.Quaternion(), V(0.04, 0.2, BW + 0.08)));
      }
      // plantio
      const rowsZ = type === "cenoura" ? [-0.42, -0.14, 0.14, 0.42] : type === "repolho" || type === "tomate" || type === "feijao" ? [0] : [-0.36, 0, 0.36];
      const step = type === "cenoura" ? 0.15 : type === "repolho" ? 0.58 : type === "tomate" ? 0.72 : type === "feijao" ? 1.0 : type === "ervas" ? 0.3 : 0.31;
      for (let xr = 0.3; xr < BL - 0.2; xr += step) {
        for (const rz of rowsZ) {
          const x = bx + xr + rr(rng, -0.025, 0.025), z = bz + rz + rr(rng, -0.025, 0.025);
          const y = soilY(bx, bz, x, z) - 0.015;
          const grown = 0.7 + 0.5 * fbm(x * 0.6, z * 0.6, 2, 5);
          if (type === "alface" || type === "alface-roxa") {
            const col = type === "alface" ? srgb(rr(rng, 0.55, 0.8), rr(rng, 0.8, 1), rr(rng, 0.3, 0.5)) : srgb(rr(rng, 0.65, 0.8), rr(rng, 0.25, 0.4), rr(rng, 0.3, 0.45));
            const l = lettuceI[Math.floor(rng() * 3)];
            l.items.push([mk(x, y, z, grown * rr(rng, 0.85, 1.2), grown * rr(rng, 0.8, 1.1)), col]);
          } else if (type === "repolho") {
            const c = cabbageI[Math.floor(rng() * 2)];
            c.items.push([mk(x, y, z, grown * rr(rng, 0.9, 1.3), grown * rr(rng, 0.9, 1.2)), srgb(rr(rng, 0.5, 0.65), rr(rng, 0.7, 0.85), rr(rng, 0.55, 0.7))]);
          } else if (type === "cenoura") {
            carrotItems.push([mk(x, y, z, rr(rng, 0.45, 0.7), rr(rng, 0.45, 0.7)), srgb(rr(rng, 0.45, 0.7), rr(rng, 0.8, 1), rr(rng, 0.4, 0.6))]);
          } else if (type === "alho-poro") {
            leekItems.push([mk(x, y, z, rr(rng, 1.0, 1.5), rr(rng, 0.7, 1.0)), srgb(rr(rng, 0.3, 0.45), rr(rng, 0.5, 0.65), rr(rng, 0.3, 0.45))]);
          } else if (type === "ervas") {
            herbItems.push([mk(x, y, z, rr(rng, 0.25, 0.4), rr(rng, 0.25, 0.4)), srgb(rr(rng, 0.3, 0.5), rr(rng, 0.6, 0.85), rr(rng, 0.25, 0.4))]);
          } else if (type === "tomate") {
            poles.push(new THREE.Matrix4().compose(V(x + 0.03, y + 0.75, z + 0.08), new THREE.Quaternion().setFromEuler(new THREE.Euler(rr(rng, -0.04, 0.04), rng() * 6, rr(rng, -0.05, 0.05))), V(0.03, 1.6, 0.03)));
            tomatoFol.push([mk(x, y, z, rr(rng, 0.8, 1.1), rr(rng, 0.9, 1.2)), srgb(rr(rng, 0.3, 0.45), rr(rng, 0.55, 0.7), rr(rng, 0.2, 0.3))]);
            for (let f = 0; f < 6 && fruitMesh.count < 400; f++) {
              const a = rng() * 6.28, r = rr(rng, 0.08, 0.28), fy = y + rr(rng, 0.25, 1.05);
              const s = rr(rng, 0.8, 1.4);
              fruitMesh.setMatrixAt(fruitMesh.count, new THREE.Matrix4().compose(V(x + Math.cos(a) * r, fy, z + Math.sin(a) * r), new THREE.Quaternion(), V(s, s * 0.92, s)));
              fruitMesh.setColorAt(fruitMesh.count, new THREE.Color().setRGB(rr(rng, 0.8, 1.1), rr(rng, 0.5, 1.2) * (rng() < 0.3 ? 2.5 : 0.6), rr(rng, 0.6, 1)));
              fruitMesh.count++;
            }
          } else if (type === "feijao") {
            for (const s of [-0.28, 0, 0.28]) {
              const px = x + s * 1.2;
              poles.push(new THREE.Matrix4().compose(V(px, y + 1.0, z + 0.12), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0, s * 0.5)), V(0.03, 2.1, 0.03)));
              poles.push(new THREE.Matrix4().compose(V(px, y + 1.0, z - 0.12), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1, 0, s * 0.5)), V(0.03, 2.1, 0.03)));
              tomatoFol.push([mk(px, y, z, rr(rng, 0.9, 1.2), rr(rng, 1.3, 1.7)), srgb(rr(rng, 0.25, 0.35), rr(rng, 0.55, 0.7), rr(rng, 0.2, 0.3))]);
            }
          } else {
            // pousio: mato
            for (let k = 0; k < 3; k++) weeds.push([mk(x + rr(rng, -0.1, 0.1), y, z + rr(rng, -0.1, 0.1), rr(rng, 2, 3.2), rr(rng, 0.4, 0.9)), srgb(rr(rng, 0.2, 0.35), rr(rng, 0.38, 0.5), rr(rng, 0.1, 0.18))]);
          }
        }
      }
      // ervas daninhas nas extremidades (vegetação rasteira)
      for (let k = 0; k < 14; k++) {
        const s = rng() < 0.5 ? -1 : 1;
        const x = bx + (rng() < 0.5 ? rr(rng, -0.25, 0.1) : BL + rr(rng, -0.1, 0.25)) + (rng() < 0.4 ? rr(rng, 0, BL) : 0), z = bz + s * (BW / 2 + rr(rng, 0.0, 0.3));
        weeds.push([mk(x, H(x, z) - 0.02, z, rr(rng, 2, 3.4), rr(rng, 0.4, 0.8)), srgb(rr(rng, 0.2, 0.35), rr(rng, 0.38, 0.52), rr(rng, 0.08, 0.16))]);
      }
    })
  );
  const addInst = (geo: THREE.BufferGeometry, mat: THREE.Material, items: [THREE.Matrix4, THREE.Color][], name: string, shadow = true) => {
    if (!items.length) return;
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach(([m, c], i) => {
      im.setMatrixAt(i, m);
      im.setColorAt(i, c);
    });
    im.castShadow = shadow;
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.name = name;
    group.add(im);
  };
  lettuceI.forEach((l, i) => addInst(l.g, leafMat, l.items, "alface-" + i));
  cabbageI.forEach((l, i) => addInst(l.g, leafMat, l.items, "repolho-" + i));
  addInst(fernG, mats.foliageFern, carrotItems, "cenoura");
  addInst(tuft, grassMaterial(), leekItems, "alho-poro");
  addInst(sh.foliage, mats.foliageShrub, tomatoFol, "tomate-feijao");
  addInst(sh.foliage, mats.foliageShrub, herbItems, "ervas");
  addInst(tuft, grassMaterial(), weeds, "mato-horta", false);
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const pm = new THREE.InstancedMesh(unit, mats.woodX, Math.max(1, poles.length));
  poles.forEach((m, i) => pm.setMatrixAt(i, m));
  pm.count = poles.length;
  pm.castShadow = true;
  group.add(pm);
  const bm = new THREE.InstancedMesh(unit, mats.woodX, planks.length);
  planks.forEach((m, i) => bm.setMatrixAt(i, m));
  bm.castShadow = bm.receiveShadow = true;
  group.add(bm);
  const bz2 = new THREE.InstancedMesh(unit, mats.woodZ, plankZ.length);
  plankZ.forEach((m, i) => bz2.setMatrixAt(i, m));
  bz2.castShadow = bz2.receiveShadow = true;
  group.add(bz2);
  fruitMesh.instanceMatrix.needsUpdate = true;
  if (fruitMesh.instanceColor) fruitMesh.instanceColor.needsUpdate = true;
  group.add(fruitMesh);
  // pedrinhas e raízes na terra
  const stoneG = rockGeometry(9, 2, 1, 0.7, 1);
  const st = new THREE.InstancedMesh(stoneG, mats.rock, 90);
  for (let i = 0; i < 90; i++) {
    const x = rr(rng, GARDEN.x0 - 0.5, GARDEN.x1 + 0.5), z = rr(rng, GARDEN.z0 - 0.5, GARDEN.z1 + 0.5);
    const s = rr(rng, 0.025, 0.09);
    st.setMatrixAt(i, new THREE.Matrix4().compose(V(x, H(x, z) + 0.05, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 3, rng() * 3, rng() * 3)), V(s * 1.3, s, s)));
    st.setColorAt(i, new THREE.Color().setScalar(rr(rng, 0.7, 1.1)));
  }
  st.castShadow = true;
  st.name = "pedrinhas-horta";
  group.add(st);
  const roots = new GeoBuilder();
  for (let i = 0; i < 26; i++) {
    const x = rr(rng, GARDEN.x0, GARDEN.x1), z = rr(rng, GARDEN.z0, GARDEN.z1);
    const a = rng() * 6.28, L = rr(rng, 0.2, 0.6);
    const pts = [0, 1, 2, 3].map((k) => V(x + Math.cos(a + k * 0.3) * L * (k / 3), H(x, z) + 0.03 + Math.sin(k * 1.4) * 0.025, z + Math.sin(a + k * 0.3) * L * (k / 3)));
    roots.addTube(pts, [0.02, 0.016, 0.01, 0.005], 5, 0.3, [0.5, 0.38, 0.28]);
  }
  const rm = new THREE.Mesh(roots.build(), new THREE.MeshStandardMaterial({ vertexColors: true, color: srgb(0.35, 0.25, 0.17), roughness: 0.95 }));
  rm.castShadow = true;
  rm.name = "raizes-horta";
  group.add(rm);
  return { group };
}

/* ============================== PROPS ============================== */
export function createProps(mats: { woodX: THREE.Material; woodY: THREE.Material; iron: THREE.Material; bark: THREE.Material }) {
  const rng = mulberry32(606);
  const group = new THREE.Group();
  group.name = "adereços";
  const holder = new THREE.Group();
  holder.position.set(HOUSE.x, 0, HOUSE.z);
  holder.rotation.y = HOUSE.rotY;
  const hy = H(HOUSE.x, HOUSE.z + 2);
  holder.position.y = hy;
  // lenha empilhada na varanda
  const logGeo = new THREE.CylinderGeometry(1, 1, 1, 9, 1);
  logGeo.rotateZ(Math.PI / 2);
  const logs: [THREE.Matrix4, THREE.Color][] = [];
  const z0 = HOUSE_DIMS.hz + 0.55;
  for (let row = 0; row < 6; row++) {
    for (let k = 0; k < 9 - row; k++) {
      const r = rr(rng, 0.055, 0.085);
      const x = -HOUSE_DIMS.hx + 0.4 + k * 0.17 + row * 0.085;
      logs.push([
        new THREE.Matrix4().compose(V(x, 0.32 + r + row * 0.145, z0 + rr(rng, -0.04, 0.04)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2 + rr(rng, -0.05, 0.05), 0)), V(r, 0.6 + rr(rng, -0.05, 0.05), r)),
        new THREE.Color().setScalar(rr(rng, 0.7, 1.1)),
      ]);
    }
  }
  const lm = new THREE.InstancedMesh(logGeo, mats.bark, logs.length);
  logs.forEach(([m, c], i) => { lm.setMatrixAt(i, m); lm.setColorAt(i, c); });
  lm.castShadow = lm.receiveShadow = true;
  lm.name = "lenha";
  holder.add(lm);
  // barril
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.85, 14, 3), mats.woodY);
  const bp = barrel.geometry.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const y = bp.getY(i);
    const bulge = 1 + 0.08 * (1 - Math.abs(y / 0.425) ** 2);
    bp.setX(i, bp.getX(i) * bulge);
    bp.setZ(i, bp.getZ(i) * bulge);
  }
  barrel.geometry.computeVertexNormals();
  barrel.position.set(1.15, 0.32 + 0.43, HOUSE_DIMS.hz + 0.7);
  barrel.castShadow = true;
  holder.add(barrel);
  for (const yy of [-0.25, 0.0, 0.28]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.3 + (1 - Math.abs(yy / 0.425) ** 2) * 0.024, 0.012, 6, 24), mats.iron);
    band.rotation.x = Math.PI / 2;
    band.position.copy(barrel.position).add(V(0, yy, 0));
    holder.add(band);
  }
  // cepo e machado
  const block = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.42, 12), mats.bark);
  const bx = -HOUSE_DIMS.hx - 1.5, bz = HOUSE_DIMS.hz + 0.3;
  const w = houseToWorld(bx, bz);
  block.position.set(bx, H(w.x, w.z) - hy + 0.21, bz);
  block.castShadow = true;
  holder.add(block);
  const axeH = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.75, 0.035), mats.woodY);
  axeH.position.set(bx + 0.05, block.position.y + 0.55, bz);
  axeH.rotation.z = -0.35;
  axeH.castShadow = true;
  holder.add(axeH);
  const axeHead = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.03), mats.iron);
  axeHead.position.set(bx - 0.05, block.position.y + 0.85, bz);
  axeHead.rotation.z = -0.35;
  axeHead.castShadow = true;
  holder.add(axeHead);
  group.add(holder);
  return { group };
}

/* ============================== GALINHAS 3D (galinhas.glb otimizado) ============================== */
interface ChickenPalette {
  body: [number, number, number];
  wing: [number, number, number];
  breast: [number, number, number];
  tail: [number, number, number];
  speckle: number;
  isRooster?: boolean;
}

const CHICKEN_PALETTES: ChickenPalette[] = [
  // 0: Galinha caipira marrom-avermelhada (Rhode Island)
  { body: [0.46, 0.20, 0.08], wing: [0.26, 0.10, 0.04], breast: [0.60, 0.32, 0.14], tail: [0.14, 0.08, 0.05], speckle: 0.18 },
  // 1: Galinha branca carijó cremosa
  { body: [0.84, 0.80, 0.72], wing: [0.66, 0.61, 0.52], breast: [0.90, 0.88, 0.82], tail: [0.52, 0.47, 0.40], speckle: 0.25 },
  // 2: Galinha dourada / amarela-mel
  { body: [0.68, 0.44, 0.16], wing: [0.46, 0.26, 0.09], breast: [0.78, 0.56, 0.24], tail: [0.24, 0.14, 0.07], speckle: 0.22 },
  // 3: Galinha pedrês cinza-chumbo salpicada
  { body: [0.22, 0.21, 0.20], wing: [0.14, 0.14, 0.15], breast: [0.34, 0.33, 0.31], tail: [0.10, 0.11, 0.12], speckle: 0.42 },
  // 4: Galo caipira castanho-dourado com cauda esverdeada escura
  { body: [0.52, 0.22, 0.07], wing: [0.74, 0.42, 0.10], breast: [0.20, 0.12, 0.08], tail: [0.06, 0.14, 0.11], speckle: 0.15, isRooster: true },
];

interface ChickenUniforms {
  uTime: { value: number };
  uAnim: { value: THREE.Vector4 }; // x=walkPhase, y=walkAmp, z=peckAmt, w=headYaw
  uFlutter: { value: number };
}

function makeChickenMaterial(normalMap: THREE.Texture | null, pal: ChickenPalette, idx: number): { mat: THREE.MeshStandardMaterial; uni: ChickenUniforms } {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    normalMap: normalMap ?? undefined,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.84,
    metalness: 0.02,
    envMapIntensity: 0.42,
  });
  const uni: ChickenUniforms = {
    uTime: { value: 0 },
    uAnim: { value: new THREE.Vector4(idx * 1.7, 0, 0, 0) },
    uFlutter: { value: 0 },
  };
  const bCol = `vec3(${pal.body[0].toFixed(3)},${pal.body[1].toFixed(3)},${pal.body[2].toFixed(3)})`;
  const wCol = `vec3(${pal.wing[0].toFixed(3)},${pal.wing[1].toFixed(3)},${pal.wing[2].toFixed(3)})`;
  const brCol = `vec3(${pal.breast[0].toFixed(3)},${pal.breast[1].toFixed(3)},${pal.breast[2].toFixed(3)})`;
  const tCol = `vec3(${pal.tail[0].toFixed(3)},${pal.tail[1].toFixed(3)},${pal.tail[2].toFixed(3)})`;
  const spk = pal.speckle.toFixed(3);
  const combY = pal.isRooster ? "0.84" : "0.87";

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uni.uTime;
    shader.uniforms.uAnim = uni.uAnim;
    shader.uniforms.uFlutter = uni.uFlutter;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uTime; uniform vec4 uAnim; uniform float uFlutter; varying vec3 vChkPos;`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vChkPos = position;
        {
          float phase = uAnim.x;
          float walk = uAnim.y;
          float peck = uAnim.z;
          float headYaw = uAnim.w;

          // 1. Passada alternada das pernas e pés (y < 0.30)
          float legMask = smoothstep(0.32, 0.12, position.y);
          float side = position.x >= 0.0 ? 1.0 : -1.0;
          float stepP = phase + (side < 0.0 ? 3.14159 : 0.0);
          float strideZ = sin(stepP) * 0.13 * walk * legMask;
          float liftY = max(0.0, cos(stepP)) * 0.065 * walk * legMask * smoothstep(0.24, 0.04, position.y);
          transformed.z += strideZ;
          transformed.y += liftY;

          // 2. Oscilação natural do tronco ao andar e respirar (y > 0.25)
          float bodyMask = smoothstep(0.20, 0.38, position.y);
          float breath = sin(uTime * 2.9 + ${idx.toFixed(1)}) * 0.008;
          transformed.y += (abs(sin(phase)) * 0.024 * walk + breath) * bodyMask;
          transformed.x += sin(phase) * 0.016 * walk * bodyMask;

          // 3. Movimento das asas ao correr / assustar-se com caracóis
          float wingMask = smoothstep(0.11, 0.20, abs(position.x)) * smoothstep(0.24, 0.42, position.y) * smoothstep(0.76, 0.56, position.y);
          float flap = (sin(uTime * 24.0 + ${idx.toFixed(1)}) * 0.5 + 0.5) * uFlutter;
          transformed.x += sign(position.x) * (flap * 0.13 + sin(phase * 2.0) * 0.012 * walk) * wingMask;
          transformed.y += flap * 0.11 * wingMask;

          // 4. Balanço suave da cauda (z < -0.14)
          float tailMask = smoothstep(-0.10, -0.34, position.z) * bodyMask;
          transformed.y += (sin(phase * 2.0) * 0.028 * walk + sin(uTime * 2.2 + ${idx.toFixed(1)}) * 0.014 + peck * 0.08) * tailMask;

          // 5. "Head-bob" característico de galinha ao andar + olhares rápidos para os lados
          float neckMask = smoothstep(0.50, 0.72, position.y) * smoothstep(-0.02, 0.14, position.z);
          vec3 neckPivot = vec3(0.0, 0.64, 0.16);
          vec3 relH = transformed - neckPivot;
          float cy = cos(headYaw * neckMask), sy = sin(headYaw * neckMask);
          relH.xz = mat2(cy, -sy, sy, cy) * relH.xz;
          transformed = neckPivot + relH;
          transformed.z += sin(phase * 2.0) * 0.055 * walk * neckMask;

          // 6. Inclinação realista de bicar o chão (gira corpo superior e pescoço para baixo)
          if (peck > 0.001) {
            float upperMask = smoothstep(0.24, 0.44, position.y);
            float ang = peck * (0.78 + 0.28 * neckMask) * upperMask;
            vec3 piv = vec3(0.0, 0.34, 0.04);
            vec3 rel = transformed - piv;
            float cp = cos(ang), sp = sin(ang);
            transformed = piv + vec3(rel.x, rel.y * cp - rel.z * sp, rel.y * sp + rel.z * cp);
          }
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vChkPos;`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          vec3 p = vChkPos;
          // Padrão orgânico de penas sobrepostas
          float barb = sin(p.y * 54.0 + sin(p.x * 36.0 + p.z * 28.0) * 2.2) * 0.5 + 0.5;
          float fleck = fract(sin(dot(floor(p * 34.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float wingM = smoothstep(0.10, 0.20, abs(p.x)) * smoothstep(0.26, 0.42, p.y) * smoothstep(0.76, 0.55, p.y);
          float tailM = smoothstep(-0.14, -0.34, p.z);
          float breastM = smoothstep(0.04, 0.24, p.z) * smoothstep(0.26, 0.55, p.y) * smoothstep(0.82, 0.62, p.y);

          vec3 col = ${bCol};
          col = mix(col, ${brCol}, breastM * 0.72);
          col = mix(col, ${wCol}, wingM * 0.85);
          col = mix(col, ${tCol}, tailM * 0.90);
          col *= mix(0.84, 1.12, barb);
          col = mix(col, col * (fleck > 0.62 ? 1.38 : 0.70), ${spk});

          // Pernas e pés amarelo-ocre com escamas sutis
          float legM = smoothstep(0.27, 0.20, p.y);
          vec3 legCol = vec3(0.76, 0.55, 0.16) * (0.85 + 0.20 * sin(p.y * 140.0));
          col = mix(col, legCol, legM);

          // Crista e barbela vermelho-carne vivo
          float combM = smoothstep(${combY}, 0.92, p.y) * smoothstep(0.04, 0.14, p.z) * smoothstep(0.09, 0.03, abs(p.x));
          float wattleM = smoothstep(0.62, 0.70, p.y) * smoothstep(0.80, 0.73, p.y) * smoothstep(0.22, 0.30, p.z) * smoothstep(0.07, 0.02, abs(p.x));
          col = mix(col, vec3(0.64, 0.05, 0.04), clamp(combM + wattleM, 0.0, 1.0));

          // Bico córneo dourado na ponta frontal da cabeça
          float beakM = smoothstep(0.72, 0.78, p.y) * smoothstep(0.88, 0.82, p.y) * smoothstep(0.28, 0.36, p.z) * smoothstep(0.06, 0.02, abs(p.x));
          col = mix(col, vec3(0.84, 0.62, 0.22), beakM);

          // Olhos escuros sutis nas laterais da cabeça
          float eyeD = length(vec3((abs(p.x) - 0.048) * 1.4, (p.y - 0.82) * 1.2, (p.z - 0.27) * 1.2));
          col = mix(col, vec3(0.02, 0.02, 0.02), smoothstep(0.028, 0.014, eyeD));

          // Oclusão natural sob o ventre e junto ao solo
          float underAO = mix(0.56, 1.0, smoothstep(0.14, 0.56, p.y));
          float footAO = mix(0.68, 1.0, smoothstep(0.0, 0.08, p.y));
          diffuseColor.rgb = col * underAO * footAO;
        }`
      );
  };
  mat.customProgramCacheKey = () => `chicken_v1_${idx}`;
  return { mat, uni };
}

export function createHens() {
  const rng = mulberry32(31);
  const group = new THREE.Group();
  group.name = "galinhas";

  // Sombra de contato macia no chão para aterrar cada galinha
  const shCanvas = document.createElement("canvas");
  shCanvas.width = 64;
  shCanvas.height = 64;
  const sctx = shCanvas.getContext("2d")!;
  const gr = sctx.createRadialGradient(32, 32, 3, 32, 32, 30);
  gr.addColorStop(0, "rgba(10,12,8,0.52)");
  gr.addColorStop(0.55, "rgba(10,12,8,0.22)");
  gr.addColorStop(1, "rgba(10,12,8,0)");
  sctx.fillStyle = gr;
  sctx.fillRect(0, 0, 64, 64);
  const shTex = new THREE.CanvasTexture(shCanvas);
  const shGeo = new THREE.PlaneGeometry(0.55, 0.62);
  shGeo.rotateX(-Math.PI / 2);
  const shMat = new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });

  interface ChickenRec {
    holder: THREE.Group;
    uni: ChickenUniforms | null;
    tx: number;
    tz: number;
    state: "walk" | "peck" | "look" | "flee";
    timer: number;
    speed: number;
    walkPhase: number;
    walkAmp: number;
    peckAmt: number;
    peckCycle: number;
    headYaw: number;
    targetHeadYaw: number;
    flutter: number;
    scale: number;
    modelKey: "hen_0" | "hen_1" | "hen_2" | "rooster";
    palIdx: number;
  }

  const hens: ChickenRec[] = [];
  const spots: [number, number, "hen_0" | "hen_1" | "hen_2" | "rooster", number, number][] = [
    [-5.0, 8.0, "hen_0", 0, 0.44],
    [-3.0, 9.5, "hen_1", 1, 0.42],
    [-1.5, 7.2, "hen_2", 2, 0.45],
    [-7.2, 11.2, "hen_1", 3, 0.43],
    [-2.4, 11.8, "rooster", 4, 0.56],
    [-9.5, 7.0, "hen_0", 0, 0.43],
  ];

  for (const [x, z, modelKey, palIdx, sc] of spots) {
    const holder = new THREE.Group();
    holder.name = "galinha";
    holder.position.set(x, H(x, z), z);
    holder.rotation.y = rng() * 6.28;
    const sh = new THREE.Mesh(shGeo, shMat);
    sh.position.y = 0.015;
    sh.scale.setScalar(sc / 0.44);
    holder.add(sh);
    group.add(holder);
    hens.push({
      holder,
      uni: null,
      tx: x,
      tz: z,
      state: rng() > 0.5 ? "peck" : "look",
      timer: rr(rng, 1.5, 4.5),
      speed: rr(rng, 0.34, 0.52),
      walkPhase: rng() * 6.28,
      walkAmp: 0,
      peckAmt: 0,
      peckCycle: 0,
      headYaw: 0,
      targetHeadYaw: 0,
      flutter: 0,
      scale: sc,
      modelKey,
      palIdx,
    });
  }

  // Carrega galinhas.glb (malhas decimadas do FBX original, 98.4% mais leve!)
  const loader = new GLTFLoader();
  loader.load(henGlbUrl, (gltf) => {
    const geos = new Map<string, THREE.BufferGeometry>();
    let sharedNormal: THREE.Texture | null = null;
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      geos.set(m.name, m.geometry);
      const mat = m.material as THREE.MeshStandardMaterial;
      if (!sharedNormal && mat?.normalMap) sharedNormal = mat.normalMap;
    });
    const fallbackGeo = geos.values().next().value as THREE.BufferGeometry | undefined;
    if (!fallbackGeo) return;

    hens.forEach((h, i) => {
      const geo = geos.get(h.modelKey) ?? fallbackGeo;
      const { mat, uni } = makeChickenMaterial(sharedNormal, CHICKEN_PALETTES[h.palIdx], i);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.scale.setScalar(h.scale);
      mesh.name = h.modelKey;
      h.holder.add(mesh);
      h.uni = uni;
    });
  });

  const update = (dt: number, t: number, avoid?: { x: number; z: number; r: number }[]) => {
    for (const h of hens) {
      let startled = false;
      if (avoid) {
        for (const a of avoid) {
          const ox = h.holder.position.x - a.x, oz = h.holder.position.z - a.z;
          const od = Math.hypot(ox, oz);
          const minD = a.r + 0.55;
          if (od < minD) {
            const nx = od > 1e-4 ? ox / od : 1;
            const nz = od > 1e-4 ? oz / od : 0;
            if (od < a.r + 0.34) {
              h.holder.position.x = a.x + nx * (a.r + 0.34);
              h.holder.position.z = a.z + nz * (a.r + 0.34);
            }
            h.tx = Math.max(-12, Math.min(2, a.x + nx * 2.8));
            h.tz = Math.max(4, Math.min(14, a.z + nz * 2.8));
            h.state = "flee";
            h.timer = rr(rng, 1.4, 2.4);
            h.flutter = Math.min(1, h.flutter + dt * 5.5);
            startled = true;
          }
        }
      }

      const dx = h.tx - h.holder.position.x, dz = h.tz - h.holder.position.z;
      const d = Math.hypot(dx, dz);
      let targetWalk = 0;
      let targetPeck = 0;

      if ((h.state === "walk" || h.state === "flee") && d > 0.14) {
        const spd = h.state === "flee" ? h.speed * 2.4 : h.speed;
        const want = Math.atan2(dx, dz);
        let da = want - h.holder.rotation.y;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        h.holder.rotation.y += da * Math.min(1, dt * (h.state === "flee" ? 8.5 : 4.5));
        h.holder.position.x += (dx / d) * spd * dt;
        h.holder.position.z += (dz / d) * spd * dt;
        h.walkPhase += dt * (h.state === "flee" ? 16.5 : 9.2);
        targetWalk = h.state === "flee" ? 1.25 : 0.92;
        h.targetHeadYaw = Math.max(-0.35, Math.min(0.35, da * 0.5));
        if (h.state === "flee") {
          h.timer -= dt;
          if (h.timer <= 0) h.state = "walk";
        }
      } else {
        if (h.state === "walk" || h.state === "flee") {
          h.state = rng() > 0.32 ? "peck" : "look";
          h.timer = rr(rng, 1.8, 4.4);
          h.peckCycle = 0;
          h.targetHeadYaw = (rng() - 0.5) * 0.95;
        }
        h.timer -= dt;
        if (h.state === "peck") {
          // 2 a 3 bicadas ágeis com pausa curta entre elas
          h.peckCycle += dt * 4.6;
          const cyc = h.peckCycle % 5.2;
          if (cyc < 2.2) {
            const tap = Math.sin(cyc * Math.PI * 1.35);
            targetPeck = Math.max(0, tap) * 0.95;
            h.targetHeadYaw = 0;
          } else {
            targetPeck = 0.08;
            if (Math.abs(cyc - 2.3) < dt * 5) h.targetHeadYaw = (rng() - 0.5) * 0.7;
          }
        } else {
          // Olhar alerta com viradas secas de cabeça típicas de aves
          if (rng() < dt * 1.4) h.targetHeadYaw = (rng() - 0.5) * 1.15;
        }
        if (h.timer <= 0) {
          h.state = "walk";
          h.tx = Math.max(-12, Math.min(2, h.holder.position.x + rr(rng, -2.6, 2.6)));
          h.tz = Math.max(4, Math.min(14, h.holder.position.z + rr(rng, -2.6, 2.6)));
        }
      }

      if (!startled) h.flutter = Math.max(0, h.flutter - dt * 2.2);
      const k = 1 - Math.exp(-10 * dt);
      h.walkAmp += (targetWalk - h.walkAmp) * k;
      h.peckAmt += (targetPeck - h.peckAmt) * (1 - Math.exp(-14 * dt));
      h.headYaw += (h.targetHeadYaw - h.headYaw) * (1 - Math.exp(-16 * dt));

      h.holder.position.y = H(h.holder.position.x, h.holder.position.z) - 0.004;
      if (h.uni) {
        h.uni.uTime.value = t;
        h.uni.uAnim.value.set(h.walkPhase, h.walkAmp, h.peckAmt, h.headYaw);
        h.uni.uFlutter.value = h.flutter;
      }
    }
  };
  return { group, update };
}

/* ============================== POÇAS DE LAMA ============================== */
export function createPuddles() {
  const rng = mulberry32(1717);
  const group = new THREE.Group();
  group.name = "pocas";
  const mat = new THREE.MeshStandardMaterial({ color: srgb(0.16, 0.12, 0.09), roughness: 0.05, metalness: 0, transparent: true, opacity: 0.6, envMapIntensity: 0.35, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
  const spots = PUDDLES;
  const geos: THREE.BufferGeometry[] = [];
  for (const [x, z, r] of spots) {
    const shape = new THREE.Shape();
    const n = 20;
    const ph = rng() * 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rad = r * (0.7 + 0.3 * Math.sin(a * 3 + ph) + 0.15 * Math.sin(a * 5 + ph * 2)) * rr(rng, 0.9, 1.05);
      const px = Math.cos(a) * rad * 1.3, py = Math.sin(a) * rad;
      i === 0 ? shape.moveTo(px, py) : shape.lineTo(px, py);
    }
    const g = new THREE.ShapeGeometry(shape, 2);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    let miny = 1e9;
    for (let i = 0; i < p.count; i++) miny = Math.min(miny, H(x + p.getX(i), z + p.getZ(i)));
    for (let i = 0; i < p.count; i++) p.setY(i, Math.max(miny + 0.025, H(x + p.getX(i), z + p.getZ(i)) + 0.008));
    g.translate(x, 0, z);
    g.computeVertexNormals();
    geos.push(g);
  }
  const merged = mergeGeometries(geos, false);
  if (merged) {
    const m = new THREE.Mesh(merged, mat);
    m.receiveShadow = true;
    m.renderOrder = 2;
    m.name = "pocas";
    group.add(m);
  }
  void normalAt;
  return { group };
}

/* ============================== SOMBRAS DE CONTATO ============================== */
export function createContactShadows() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  g.addColorStop(0, "rgba(0,0,0,0.75)");
  g.addColorStop(0.5, "rgba(0,0,0,0.35)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, opacity: 0.9, fog: true });
  const items = REGISTRY.filter((r) => r.type === "tree" || r.type === "rock" || r.type === "post" || r.type === "shrub").filter((r) => !(r.type === "tree" && r.meta?.lod === 1 && Math.hypot(r.x - HOUSE.x, r.z - HOUSE.z) > 70));
  const im = new THREE.InstancedMesh(geo, mat, items.length);
  const m = new THREE.Matrix4();
  items.forEach((r, i) => {
    const rad = r.type === "tree" ? Math.max(2.4, r.r * 5.2, (r.meta?.crownR ?? 2.8) * 1.1) : r.type === "rock" ? r.r * 2.1 : r.type === "post" ? 0.65 : 1.15;
    m.compose(V(r.x, H(r.x, r.z) + 0.03, r.z), new THREE.Quaternion(), V(rad, 1, rad));
    im.setMatrixAt(i, m);
  });
  im.instanceMatrix.needsUpdate = true;
  im.computeBoundingSphere();
  if (im.boundingSphere) im.boundingSphere.radius += 6;
  im.renderOrder = 1;
  im.frustumCulled = true;
  im.name = "sombras-de-contato";
  return im;
}
