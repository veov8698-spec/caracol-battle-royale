import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Env } from "./env";
import { REGISTRY } from "../scene/layout";
import { PUDDLES, forestness } from "../scene/terrain";
import { sfx } from "./audio";

/* Sapos da mata: modelo procedural (1 draw call por sapo), pulam, coaxam no escuro,
   fogem dos caracóis e podem ser abatidos (respawn após alguns segundos). */

function part(geo: THREE.BufferGeometry, p: [number, number, number], s: [number, number, number], c: [number, number, number]) {
  const g = geo.clone();
  g.scale(s[0], s[1], s[2]);
  g.translate(p[0], p[1], p[2]);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c[0];
    col[i * 3 + 1] = c[1];
    col[i * 3 + 2] = c[2];
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

function buildFrogGeo() {
  const sp = new THREE.SphereGeometry(1, 12, 9);
  const G: [number, number, number] = [0.1, 0.3, 0.07];
  const G2: [number, number, number] = [0.07, 0.2, 0.05];
  const parts: THREE.BufferGeometry[] = [
    part(sp, [0, 0.17, 0], [0.19, 0.14, 0.27], G),
    part(sp, [0, 0.1, 0.01], [0.15, 0.08, 0.21], [0.62, 0.66, 0.36]),
    part(sp, [0, 0.21, 0.2], [0.15, 0.1, 0.14], G),
    part(sp, [-0.09, 0.3, 0.2], [0.05, 0.05, 0.05], [0.92, 0.74, 0.16]),
    part(sp, [0.09, 0.3, 0.2], [0.05, 0.05, 0.05], [0.92, 0.74, 0.16]),
    part(sp, [-0.09, 0.305, 0.243], [0.02, 0.028, 0.012], [0.02, 0.02, 0.02]),
    part(sp, [0.09, 0.305, 0.243], [0.02, 0.028, 0.012], [0.02, 0.02, 0.02]),
    part(sp, [-0.2, 0.1, -0.1], [0.075, 0.11, 0.18], G2),
    part(sp, [0.2, 0.1, -0.1], [0.075, 0.11, 0.18], G2),
    part(sp, [-0.21, 0.025, 0.0], [0.06, 0.025, 0.13], G),
    part(sp, [0.21, 0.025, 0.0], [0.06, 0.025, 0.13], G),
    part(sp, [-0.12, 0.07, 0.2], [0.04, 0.08, 0.04], G),
    part(sp, [0.12, 0.07, 0.2], [0.04, 0.08, 0.04], G),
    part(sp, [-0.05, 0.3, -0.04], [0.05, 0.02, 0.06], [0.04, 0.12, 0.03]),
    part(sp, [0.07, 0.29, -0.12], [0.045, 0.02, 0.05], [0.04, 0.12, 0.03]),
    part(sp, [0.0, 0.28, 0.07], [0.04, 0.02, 0.05], [0.04, 0.12, 0.03]),
  ];
  const g = mergeGeometries(parts, false)!;
  g.computeVertexNormals();
  return g;
}

export type Frog = {
  group: THREE.Group;
  body: THREE.Mesh;
  hit: THREE.Mesh;
  home: THREE.Vector2;
  state: "idle" | "hop" | "dead";
  t: number;
  dur: number;
  from: THREE.Vector2;
  to: THREE.Vector2;
  yaw: number;
  size: number;
  croakT: number;
  throat: number;
  deadT: number;
  id: number;
};

export class Frogs {
  group = new THREE.Group();
  frogs: Frog[] = [];
  proxies: THREE.Object3D[] = [];
  killed = 0;
  private geo = buildFrogGeo();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.05, envMapIntensity: 1.2 });
  private hitGeo = new THREE.SphereGeometry(0.36, 8, 6);
  private hitMat = new THREE.MeshBasicMaterial({ visible: false });
  private blockers: { x: number; z: number; r: number }[];

  constructor(scene: THREE.Scene, private env: Env, count = 16) {
    this.group.name = "sapos";
    scene.add(this.group);
    this.blockers = env.blockers;
    // sapos preferem poças dentro da mata escura
    const spots: [number, number][] = [];
    for (const [px, pz, pr] of PUDDLES) if (forestness(px, pz) > 0.3 && Math.hypot(px, pz) < 58) spots.push([px + pr * 0.9, pz + pr * 0.4]);
    let seed = 91;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < count; i++) {
      let x = 0, z = 0, ok = false;
      for (let k = 0; k < 40 && !ok; k++) {
        if (i < spots.length && k < 12) {
          const s = spots[i];
          x = s[0] + (rnd() - 0.5) * 3;
          z = s[1] + (rnd() - 0.5) * 3;
        } else {
          x = (rnd() * 2 - 1) * 58;
          z = (rnd() * 2 - 1) * 58;
          if (forestness(x, z) < 0.45) continue;
        }
        ok = Math.hypot(x, z) < 60 && this.free(x, z);
      }
      if (!ok) continue;
      this.add(x, z, i);
    }
  }

  private add(x: number, z: number, id: number) {
    const group = new THREE.Group();
    const size = 0.85 + Math.random() * 0.7;
    const body = new THREE.Mesh(this.geo, this.mat);
    body.castShadow = true;
    body.scale.setScalar(size);
    group.add(body);
    const hit = new THREE.Mesh(this.hitGeo, this.hitMat);
    hit.position.y = 0.2 * size;
    hit.scale.setScalar(size);
    hit.layers.enable(1);
    group.add(hit);
    group.position.set(x, this.env.groundHeight(x, z), z);
    group.rotation.y = Math.random() * 6.28;
    this.group.add(group);
    const f: Frog = {
      group, body, hit, home: new THREE.Vector2(x, z), state: "idle", t: Math.random() * 2, dur: 1, from: new THREE.Vector2(x, z), to: new THREE.Vector2(x, z),
      yaw: group.rotation.y, size, croakT: 2 + Math.random() * 6, throat: 0, deadT: 0, id,
    };
    hit.userData.frog = f;
    this.frogs.push(f);
    this.proxies.push(hit);
  }

  private free(x: number, z: number) {
    for (const t of REGISTRY) {
      if (t.scale.x < 0.001 || (t.type !== "tree" && t.type !== "rock")) continue;
      const dx = t.x - x, dz = t.z - z;
      const r = t.r + 0.4;
      if (dx * dx + dz * dz < r * r) return false;
    }
    for (const b of this.blockers) if ((b.x - x) ** 2 + (b.z - z) ** 2 < (b.r + 0.3) ** 2) return false;
    return true;
  }

  get alive() {
    return this.frogs.filter((f) => f.state !== "dead").length;
  }

  hit_(f: Frog) {
    if (f.state === "dead") return false;
    f.state = "dead";
    f.deadT = 22;
    f.hit.layers.disable(1);
    sfx.croak(0.9);
    this.killed++;
    return true;
  }

  update(dt: number, t: number, threats: { x: number; z: number }[], listener: THREE.Vector3) {
    for (const f of this.frogs) {
      const g = f.group;
      const dxl = g.position.x - listener.x, dzl = g.position.z - listener.z;
      const dl2 = dxl * dxl + dzl * dzl;
      if (f.state === "dead") {
        f.deadT -= dt;
        const k = Math.min(1, (22 - f.deadT) * 3);
        f.body.scale.set(f.size * (1 + k * 0.35), f.size * (1 - k * 0.85), f.size * (1 + k * 0.3));
        g.position.y = this.env.groundHeight(g.position.x, g.position.z) - k * 0.02;
        if (f.deadT <= 0) {
          f.state = "idle";
          f.body.scale.setScalar(f.size);
          g.position.set(f.home.x, this.env.groundHeight(f.home.x, f.home.y), f.home.y);
          f.hit.layers.enable(1);
          f.t = 1;
        }
        continue;
      }
      if (dl2 > 95 * 95) continue; // fora de alcance: congelado (otimização)
      let tx = 0, tz = 0, td = 1e9;
      for (const th of threats) {
        const d = (th.x - g.position.x) ** 2 + (th.z - g.position.z) ** 2;
        if (d < td) {
          td = d;
          tx = th.x;
          tz = th.z;
        }
      }
      if (f.state === "idle") {
        f.t -= dt;
        f.croakT -= dt;
        f.throat += ((f.croakT < 0.35 && f.croakT > 0 ? 1 : 0) - f.throat) * (1 - Math.exp(-14 * dt));
        if (f.croakT <= 0) {
          f.croakT = 3 + Math.random() * 7;
          if (dl2 < 40 * 40) sfx.croak(Math.max(0.08, 0.9 - Math.sqrt(dl2) / 45));
        }
        const scare = td < 5.2 * 5.2;
        if (f.t <= 0 || scare) {
          let ok = false;
          for (let k = 0; k < 6 && !ok; k++) {
            let ang: number, dist: number;
            if (scare) {
              ang = Math.atan2(g.position.x - tx, g.position.z - tz) + (Math.random() - 0.5) * 1.2;
              dist = 1.4 + Math.random() * 1.2;
            } else {
              ang = Math.random() * 6.28;
              dist = 0.7 + Math.random() * 1.0;
            }
            const nx = g.position.x + Math.sin(ang) * dist, nz = g.position.z + Math.cos(ang) * dist;
            if (Math.hypot(nx, nz) > 61 || Math.hypot(nx - f.home.x, nz - f.home.y) > 9 || !this.free(nx, nz)) continue;
            f.from.set(g.position.x, g.position.z);
            f.to.set(nx, nz);
            f.yaw = ang;
            f.dur = scare ? 0.34 : 0.5;
            f.t = 0;
            f.state = "hop";
            ok = true;
          }
          if (!ok) f.t = 0.5;
        }
      } else {
        f.t += dt;
        const u = Math.min(1, f.t / f.dur);
        const x = f.from.x + (f.to.x - f.from.x) * u, z = f.from.y + (f.to.y - f.from.y) * u;
        g.position.set(x, this.env.groundHeight(x, z) + Math.sin(u * Math.PI) * 0.5 * f.size, z);
        g.rotation.x = -Math.cos(u * Math.PI) * 0.45;
        if (u >= 1) {
          f.state = "idle";
          g.rotation.x = 0;
          f.t = td < 7 * 7 ? 0.15 : 0.9 + Math.random() * 3.2;
        }
      }
      let dy = f.yaw - g.rotation.y;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      g.rotation.y += dy * Math.min(1, dt * 10);
      const br = 1 + Math.sin(t * 3 + f.id) * 0.025 + f.throat * 0.12;
      f.body.scale.set(f.size * (1 + f.throat * 0.08), f.size * br, f.size);
      if (f.state === "idle") g.position.y = this.env.groundHeight(g.position.x, g.position.z) - 0.01;
    }
  }
}
