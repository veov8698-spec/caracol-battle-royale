import * as THREE from "three";
import { settings } from "./store";

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const ZAX = new THREE.Vector3(0, 0, 1);

class SpriteSystem {
  points: THREE.Points;
  n: number;
  pos: Float32Array;
  vel: Float32Array;
  col: Float32Array;
  life: Float32Array;
  maxLife: Float32Array;
  s0: Float32Array;
  s1: Float32Array;
  a0: Float32Array;
  drag: Float32Array;
  grav: Float32Array;
  aSize: Float32Array;
  aAlpha: Float32Array;
  cursor = 0;
  uScale = { value: 800 };

  constructor(n: number, additive: boolean) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n).fill(1);
    this.s0 = new Float32Array(n);
    this.s1 = new Float32Array(n);
    this.a0 = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.aSize = new Float32Array(n);
    this.aAlpha = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aColor", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aSize", new THREE.BufferAttribute(this.aSize, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aAlpha", new THREE.BufferAttribute(this.aAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: this.uScale },
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
        uniform float uScale; varying vec3 vC; varying float vA; varying float vSeed;
        void main(){
          vec4 mv = modelViewMatrix*vec4(position,1.0);
          gl_Position = projectionMatrix*mv;
          gl_PointSize = clamp(aSize*uScale/max(0.2,-mv.z), 0.0, 380.0);
          vC = aColor; vA = aAlpha; vSeed = fract(position.x*17.3+position.z*9.1);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vC; varying float vA; varying float vSeed;
        void main(){
          vec2 uv = gl_PointCoord-0.5; float d = length(uv)*2.0;
          float a = 1.0 - smoothstep(0.15,1.0,d); if(d>1.0) discard;
          float n = 0.78+0.22*sin(atan(uv.y,uv.x)*3.0+vSeed*40.0)*smoothstep(0.1,0.7,d);
          gl_FragColor = vec4(vC, a*a*vA*n);
          if(gl_FragColor.a<0.004) discard;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 11 : 10;
  }

  spawn(p: THREE.Vector3, v: THREE.Vector3, size: number, grow: number, color: THREE.ColorRepresentation, alpha: number, life: number, drag = 1.5, grav = 0) {
    const i = this.cursor++ % this.n;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = p.y;
    this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x;
    this.vel[i * 3 + 1] = v.y;
    this.vel[i * 3 + 2] = v.z;
    const c = _col.set(color);
    this.col[i * 3] = c.r;
    this.col[i * 3 + 1] = c.g;
    this.col[i * 3 + 2] = c.b;
    this.life[i] = this.maxLife[i] = life;
    this.s0[i] = size;
    this.s1[i] = size * grow;
    this.a0[i] = alpha;
    this.drag[i] = drag;
    this.grav[i] = grav;
  }

  update(dt: number) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) {
        this.aAlpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = 1 - Math.max(0, this.life[i]) / this.maxLife[i];
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= dr;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * dr - this.grav[i] * dt;
      this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.aSize[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(k);
      this.aAlpha[i] = this.a0[i] * Math.min(1, k * 8) * (1 - k) * (1 - k * 0.2);
    }
    const g = this.points.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }
}
const _col = new THREE.Color();

// textura de estrela realista para o flash da boca do cano
function flashTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,250,1)");
  gr.addColorStop(0.22, "rgba(255,220,115,0.95)");
  gr.addColorStop(0.5, "rgba(255,140,30,0.45)");
  gr.addColorStop(1, "rgba(255,90,10,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  g.globalCompositeOperation = "lighter";
  g.strokeStyle = "rgba(255,235,175,0.95)";
  g.lineWidth = 3.5;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    g.beginPath();
    g.moveTo(64 - Math.cos(a) * 62, 64 - Math.sin(a) * 62);
    g.lineTo(64 + Math.cos(a) * 62, 64 + Math.sin(a) * 62);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let _flashTex: THREE.Texture | null = null;
export function makeFlashMesh(size: number) {
  _flashTex ??= flashTexture();
  const mat = new THREE.MeshBasicMaterial({ map: _flashTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, color: new THREE.Color(2.6, 1.9, 1.05) });
  const g = new THREE.Group();
  const geo = new THREE.PlaneGeometry(size, size);
  const a = new THREE.Mesh(geo, mat);
  const b = new THREE.Mesh(geo, mat);
  b.rotation.z = Math.PI / 2;
  const c = new THREE.Mesh(geo, mat);
  c.rotation.y = Math.PI / 2;
  c.position.z = size * 0.36;
  c.scale.set(2.1, 0.9, 1);
  const d = new THREE.Mesh(geo, mat);
  d.rotation.x = Math.PI / 2;
  d.position.z = size * 0.36;
  d.scale.set(0.9, 2.1, 1);
  g.add(a, b, c, d);
  g.visible = false;
  return g;
}

type CasingKind = "rifle" | "shell" | "small";

export class FX {
  group = new THREE.Group();
  smoke = new SpriteSystem(1000, false);
  glow = new SpriteSystem(260, true);
  // pedaços sólidos (lama, areia, lascas, fragmentos de casco)
  nChunk = 750;
  chunks: THREE.InstancedMesh;
  cPos = new Float32Array(750 * 3);
  cVel = new Float32Array(750 * 3);
  cLife = new Float32Array(750);
  cMax = new Float32Array(750).fill(1);
  cSize = new Float32Array(750);
  cGrav = new Float32Array(750);
  cRes = new Float32Array(750);
  cSpin = new Float32Array(750 * 3);
  cRot = new Float32Array(750 * 3);
  cRest = new Uint8Array(750);
  cursor = 0;

  // líquido viscoso brilhante do caracol (gotas alongadas pela velocidade!)
  nDrop = 600;
  drops: THREE.InstancedMesh;
  dPos = new Float32Array(600 * 3);
  dVel = new Float32Array(600 * 3);
  dLife = new Float32Array(600);
  dMax = new Float32Array(600).fill(1);
  dSize = new Float32Array(600);
  dRest = new Uint8Array(600);
  dCur = 0;

  // anéis de choque (disparo sniper / headshot / abate)
  rings: { mesh: THREE.Mesh; life: number; max: number; r1: number }[] = [];

  // cápsulas
  nCas = 180;
  casings: THREE.InstancedMesh;
  kPos = new Float32Array(180 * 3);
  kVel = new Float32Array(180 * 3);
  kRot = new Float32Array(180 * 3);
  kSpin = new Float32Array(180 * 3);
  kLife = new Float32Array(180);
  kScale = new Float32Array(180);
  kRest = new Uint8Array(180);
  kCur = 0;
  // projéteis traçantes
  nTr = 110;
  tracers: THREE.InstancedMesh;
  tFrom = new Float32Array(110 * 3);
  tDir = new Float32Array(110 * 3);
  tDist = new Float32Array(110);
  tT = new Float32Array(110);
  tSpeed = new Float32Array(110);
  tLen = new Float32Array(110);
  tW = new Float32Array(110);
  tCur = 0;
  // Rastro balístico contínuo (segmentos luminosos que acompanham o arco físico da bala)
  nSeg = 420;
  trailSegs: THREE.InstancedMesh;
  sA = new Float32Array(420 * 3);
  sB = new Float32Array(420 * 3);
  sW = new Float32Array(420);
  sLife = new Float32Array(420);
  sMax = new Float32Array(420);
  sCur = 0;
  // Núcleo incandescente na ponta dos projéteis físicos ativos
  nHead = 128;
  bulletHeads: THREE.InstancedMesh;
  bulletDirty = false;
  lights: THREE.PointLight[] = [];
  lightI: number[] = [];
  lCur = 0;
  groundH: (x: number, z: number) => number = () => 0;
  onCasingLand: () => void = () => {};

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    this.group.add(this.smoke.points, this.glow.points);
    const cg = new THREE.IcosahedronGeometry(1, 0);
    const cm = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.0, flatShading: true });
    this.chunks = new THREE.InstancedMesh(cg, cm, this.nChunk);
    this.chunks.castShadow = false;
    this.chunks.frustumCulled = false;
    this.chunks.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.nChunk * 3), 3);
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < this.nChunk; i++) this.chunks.setMatrixAt(i, _m);
    this.group.add(this.chunks);

    // gotas viscosas/brilhantes de líquido orgânico de caracol
    const dg = new THREE.SphereGeometry(1, 8, 6);
    const dm = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.06,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 2.0,
    });
    this.drops = new THREE.InstancedMesh(dg, dm, this.nDrop);
    this.drops.castShadow = false;
    this.drops.frustumCulled = false;
    this.drops.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.nDrop * 3), 3);
    for (let i = 0; i < this.nDrop; i++) this.drops.setMatrixAt(i, _m);
    this.group.add(this.drops);

    const kg = new THREE.CylinderGeometry(0.0045, 0.0045, 0.024, 7);
    const km = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.94 });
    this.casings = new THREE.InstancedMesh(kg, km, this.nCas);
    this.casings.frustumCulled = false;
    this.casings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.nCas * 3), 3);
    for (let i = 0; i < this.nCas; i++) this.casings.setMatrixAt(i, _m);
    this.casings.castShadow = false;
    this.group.add(this.casings);

    const tg = new THREE.BoxGeometry(1, 1, 1);
    tg.translate(0, 0, -0.5);
    const tm = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 2.3, 1.05), transparent: true, opacity: 0.94, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.tracers = new THREE.InstancedMesh(tg, tm, this.nTr);
    this.tracers.frustumCulled = false;
    for (let i = 0; i < this.nTr; i++) this.tracers.setMatrixAt(i, _m);
    this.group.add(this.tracers);

    // Segmentos luminosos do arco de trajetória (cilindro fino 5 lados, sem profundidade para brilho fluido)
    const sg = new THREE.CylinderGeometry(0.45, 0.72, 1, 5, 1, true);
    sg.rotateX(Math.PI / 2);
    sg.translate(0, 0, 0.5);
    const smat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.trailSegs = new THREE.InstancedMesh(sg, smat, this.nSeg);
    this.trailSegs.frustumCulled = false;
    this.trailSegs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.nSeg * 3), 3);
    for (let i = 0; i < this.nSeg; i++) this.trailSegs.setMatrixAt(i, _m);
    this.group.add(this.trailSegs);

    // Ponta incandescente real do projétil em voo
    const hg = new THREE.ConeGeometry(0.65, 1, 6);
    hg.rotateX(Math.PI / 2);
    const hmat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 3.1, 1.5), transparent: true, opacity: 0.98, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.bulletHeads = new THREE.InstancedMesh(hg, hmat, this.nHead);
    this.bulletHeads.frustumCulled = false;
    for (let i = 0; i < this.nHead; i++) this.bulletHeads.setMatrixAt(i, _m);
    this.group.add(this.bulletHeads);

    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffb462, 0, 11, 2);
      this.lights.push(l);
      this.lightI.push(0);
      scene.add(l);
    }
  }

  setCamera(cam: THREE.PerspectiveCamera, h: number) {
    const s = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
    this.smoke.uScale.value = s;
    this.glow.uScale.value = s;
  }

  puff(p: THREE.Vector3, v: THREE.Vector3, size: number, grow: number, color: THREE.ColorRepresentation, alpha: number, life: number, drag = 1.5, grav = 0) {
    if (!settings.particles) return;
    this.smoke.spawn(p, v, size, grow, color, alpha, life, drag, grav);
  }
  spark(p: THREE.Vector3, v: THREE.Vector3, size: number, color: THREE.ColorRepresentation, life: number) {
    if (!settings.particles) return;
    this.glow.spawn(p, v, size, 0.2, color, 1, life, 0.5, 7);
  }
  flashGlow(p: THREE.Vector3, size: number) {
    this.glow.spawn(p, _v.set(0, 0, 0), size, 1.6, 0xffb858, 0.95, 0.075, 0);
  }

  impactRing(p: THREE.Vector3, normal: THREE.Vector3, color = 0xffd070, radius = 0.55, dur = 0.22) {
    if (!settings.particles) return;
    const g = new THREE.RingGeometry(0.68, 1.0, 20);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.copy(p).addScaledVector(normal, 0.03);
    mesh.quaternion.setFromUnitVectors(ZAX, normal.clone().normalize());
    mesh.scale.setScalar(0.05);
    this.group.add(mesh);
    this.rings.push({ mesh, life: dur, max: dur, r1: radius });
  }

  drop(p: THREE.Vector3, v: THREE.Vector3, size: number, color: THREE.ColorRepresentation, life = 3.2) {
    if (!settings.particles) return;
    const i = this.dCur++ % this.nDrop;
    this.dPos[i * 3] = p.x;
    this.dPos[i * 3 + 1] = p.y;
    this.dPos[i * 3 + 2] = p.z;
    this.dVel[i * 3] = v.x;
    this.dVel[i * 3 + 1] = v.y;
    this.dVel[i * 3 + 2] = v.z;
    this.dLife[i] = this.dMax[i] = life * (0.7 + Math.random() * 0.6);
    this.dSize[i] = size;
    this.dRest[i] = 0;
    this.drops.setColorAt(i, _col.set(color));
    this.drops.instanceColor!.needsUpdate = true;
  }

  // Esguicho viscoso abundante de fluido de caracol (corpo mole atingido!)
  liquidSpray(p: THREE.Vector3, dir: THREE.Vector3, intensity = 1, headshot = false) {
    if (!settings.particles) return;
    const pal = headshot
      ? [0xdfee42, 0xb8d92c, 0xf2c94c, 0x89b82a, 0xe87d38]
      : [0xc8d93f, 0x9ec234, 0xdfd268, 0x7ea32c, 0xb6c949];
    const count = Math.round((headshot ? 30 : 18) * intensity);
    for (let i = 0; i < count; i++) {
      // metade voa na direção de saída (exit spray), metade espirra de volta (impact splash)
      const side = i < count * 0.65 ? 1 : -0.6;
      _v
        .set((Math.random() - 0.5) * 3.0, 0.7 + Math.random() * 2.2, (Math.random() - 0.5) * 3.0)
        .addScaledVector(dir, side * (2.2 + Math.random() * 4.2))
        .multiplyScalar(0.7 + intensity * 0.35);
      const sz = (0.014 + Math.random() * 0.028) * (headshot ? 1.15 : 1);
      this.drop(p, _v, sz, pal[i % pal.length], 2.8 + Math.random() * 2.2);
    }
    // névoa úmida de impacto
    const mistN = Math.max(2, Math.round((headshot ? 6 : 3) * intensity));
    for (let i = 0; i < mistN; i++) {
      _v.set((Math.random() - 0.5) * 1.4, 0.3 + Math.random() * 0.8, (Math.random() - 0.5) * 1.4).addScaledVector(dir, 0.8);
      this.puff(p, _v, 0.14 * intensity, 2.8, headshot ? 0xdfe26b : 0xc6cf76, 0.52, 0.55 + Math.random() * 0.35, 2.4, 0.3);
    }
    if (headshot) {
      this.impactRing(p, dir.clone().negate(), 0xdff24b, 0.45, 0.2);
      for (let i = 0; i < 8; i++) {
        this.spark(p, _v.set(Math.random() - 0.5, Math.random() * 1.2, Math.random() - 0.5).multiplyScalar(4), 0.045, 0xf2f078, 0.28);
      }
    }
  }

  // Impacto em casco blindado (faíscas ricocheteando + lascas de casco)
  shellHit(p: THREE.Vector3, dir: THREE.Vector3, normal?: THREE.Vector3) {
    if (!settings.particles) return;
    const refl = normal ? dir.clone().reflect(normal).normalize() : dir.clone().negate();
    for (let i = 0; i < 12; i++) {
      _v.copy(refl).multiplyScalar(2.5 + Math.random() * 4.5).add(_v2.set((Math.random() - 0.5) * 3, Math.random() * 2.2, (Math.random() - 0.5) * 3));
      this.spark(p, _v, 0.045 + Math.random() * 0.025, i % 3 === 0 ? 0xffffff : 0xffbe55, 0.22 + Math.random() * 0.24);
    }
    for (let i = 0; i < 5; i++) {
      _v.copy(refl).multiplyScalar(1.8 + Math.random() * 2.2).add(_v2.set((Math.random() - 0.5) * 2.2, 0.5 + Math.random() * 1.4, (Math.random() - 0.5) * 2.2));
      this.chunk(p, _v, 0.015 + Math.random() * 0.02, i % 2 ? 0x6f3e1e : 0x4b2a14, 2.2);
    }
    this.puff(p, refl.clone().multiplyScalar(0.8), 0.1, 2.6, 0xcabca0, 0.32, 0.42, 2.5);
    this.impactRing(p, normal ?? refl, 0xffd280, 0.28, 0.14);
  }

  chunk(p: THREE.Vector3, v: THREE.Vector3, size: number, color: THREE.ColorRepresentation, life = 4, grav = 14, restitution = 0.3) {
    if (!settings.particles) return;
    const i = this.cursor++ % this.nChunk;
    this.cPos[i * 3] = p.x;
    this.cPos[i * 3 + 1] = p.y;
    this.cPos[i * 3 + 2] = p.z;
    this.cVel[i * 3] = v.x;
    this.cVel[i * 3 + 1] = v.y;
    this.cVel[i * 3 + 2] = v.z;
    this.cLife[i] = this.cMax[i] = life * (0.7 + Math.random() * 0.6);
    this.cSize[i] = size;
    this.cGrav[i] = grav;
    this.cRes[i] = restitution;
    this.cSpin[i * 3] = (Math.random() - 0.5) * 18;
    this.cSpin[i * 3 + 1] = (Math.random() - 0.5) * 18;
    this.cSpin[i * 3 + 2] = (Math.random() - 0.5) * 18;
    this.cRot[i * 3] = Math.random() * 6;
    this.cRot[i * 3 + 1] = Math.random() * 6;
    this.cRot[i * 3 + 2] = Math.random() * 6;
    this.cRest[i] = 0;
    this.chunks.setColorAt(i, _col.set(color));
    this.chunks.instanceColor!.needsUpdate = true;
  }

  // lama / areia / poeira fina de impactos (sem blocos grandes)
  dirt(p: THREE.Vector3, kind: "mud" | "sand" | "leaf", power: number, count = 6, dir?: THREE.Vector3) {
    if (!settings.particles) return;
    const colors = kind === "mud" ? [0x2a1a10, 0x3a2616, 0x1d120b] : kind === "sand" ? [0x8c734b, 0x9c8258, 0x735c3a] : [0x543c1e, 0x624724, 0x3c2e16];
    const nTiny = Math.min(4, Math.ceil(count * 0.5));
    for (let i = 0; i < nTiny; i++) {
      _v.set((Math.random() - 0.5) * 1.8, 0.5 + Math.random() * 1.0, (Math.random() - 0.5) * 1.8).multiplyScalar(power * 0.75);
      if (dir) _v.addScaledVector(dir, power * 0.6);
      this.chunk(p, _v, 0.003 + Math.random() * 0.004, colors[i % 3], 0.55, 14, 0.15);
    }
    const pc = kind === "sand" ? 0xc8b282 : kind === "mud" ? 0x523c2a : 0x7a6a44;
    for (let i = 0; i < Math.ceil(count / 3); i++) {
      _v.set((Math.random() - 0.5) * 1.0, 0.18 + Math.random() * 0.45, (Math.random() - 0.5) * 1.0).multiplyScalar(power * 0.45);
      this.puff(p, _v, 0.08, 2.8, pc, kind === "sand" ? 0.34 : 0.26, 0.65 + Math.random() * 0.45, 2.0);
    }
  }

  casing(p: THREE.Vector3, v: THREE.Vector3, kind: CasingKind) {
    const i = this.kCur++ % this.nCas;
    this.kPos[i * 3] = p.x;
    this.kPos[i * 3 + 1] = p.y;
    this.kPos[i * 3 + 2] = p.z;
    this.kVel[i * 3] = v.x;
    this.kVel[i * 3 + 1] = v.y;
    this.kVel[i * 3 + 2] = v.z;
    this.kRot[i * 3] = Math.random() * 6;
    this.kRot[i * 3 + 1] = Math.random() * 6;
    this.kRot[i * 3 + 2] = Math.random() * 6;
    this.kSpin[i * 3] = (Math.random() - 0.5) * 40;
    this.kSpin[i * 3 + 1] = (Math.random() - 0.5) * 40;
    this.kSpin[i * 3 + 2] = (Math.random() - 0.5) * 40;
    this.kLife[i] = 7;
    this.kScale[i] = kind === "shell" ? 0.72 : kind === "small" ? 0.42 : 0.55;
    this.kRest[i] = 0;
    this.casings.setColorAt(i, kind === "shell" ? _col.setRGB(0.62, 0.08, 0.05) : _col.setRGB(0.88, 0.65, 0.26));
    this.casings.instanceColor!.needsUpdate = true;
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, speed = 280, len = 2.4, width = 0.013) {
    const i = this.tCur++ % this.nTr;
    _v.copy(to).sub(from);
    const d = _v.length();
    if (d < 0.01) return;
    _v.normalize();
    this.tFrom[i * 3] = from.x;
    this.tFrom[i * 3 + 1] = from.y;
    this.tFrom[i * 3 + 2] = from.z;
    this.tDir[i * 3] = _v.x;
    this.tDir[i * 3 + 1] = _v.y;
    this.tDir[i * 3 + 2] = _v.z;
    this.tDist[i] = d;
    this.tT[i] = 0;
    this.tSpeed[i] = speed;
    this.tLen[i] = len;
    this.tW[i] = width;
  }

  /** Registra um trecho do arco balístico curvo (desvanece suavemente deixando rastro contínuo visível) */
  trailSeg(a: THREE.Vector3, b: THREE.Vector3, width = 0.0032, life = 0.22, color: THREE.ColorRepresentation = 0xffc466) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    if (dx * dx + dy * dy + dz * dz < 1e-6) return;
    const i = this.sCur++ % this.nSeg;
    this.sA[i * 3] = a.x; this.sA[i * 3 + 1] = a.y; this.sA[i * 3 + 2] = a.z;
    this.sB[i * 3] = b.x; this.sB[i * 3 + 1] = b.y; this.sB[i * 3 + 2] = b.z;
    this.sW[i] = width;
    this.sLife[i] = this.sMax[i] = life;
    this.trailSegs.setColorAt(i, _col.set(color).multiplyScalar(2.4));
    this.trailSegs.instanceColor!.needsUpdate = true;
  }

  /** Atualiza a cabeça incandescente do projétil #idx (passar len=0 para ocultar) */
  setBulletHead(idx: number, pos: THREE.Vector3, dir: THREE.Vector3, width: number, len: number) {
    if (idx < 0 || idx >= this.nHead) return;
    if (len <= 0) {
      _m.makeScale(0, 0, 0);
    } else {
      _q.setFromUnitVectors(ZAX, _v2.copy(dir).normalize());
      _s.set(width * 2.1, width * 2.1, len);
      _m.compose(pos, _q, _s);
    }
    this.bulletHeads.setMatrixAt(idx, _m);
    this.bulletDirty = true;
  }

  flash(p: THREE.Vector3, intensity: number) {
    const l = this.lights[this.lCur++ % this.lights.length];
    l.position.copy(p);
    const idx = this.lights.indexOf(l);
    this.lightI[idx] = intensity;
  }

  update(dt: number) {
    this.smoke.update(dt);
    this.glow.update(dt);
    // luzes dinâmicas de disparo
    for (let i = 0; i < this.lights.length; i++) {
      this.lightI[i] = Math.max(0, this.lightI[i] - dt * 65);
      this.lights[i].intensity = this.lightI[i];
    }
    // anéis de choque
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.group.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const k = 1 - r.life / r.max;
      r.mesh.scale.setScalar(0.05 + k * r.r1);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.85;
    }
    // pedaços sólidos
    let dirty = false;
    for (let i = 0; i < this.nChunk; i++) {
      if (this.cLife[i] <= 0) continue;
      dirty = true;
      this.cLife[i] -= dt;
      const sz = this.cSize[i];
      if (this.cLife[i] <= 0) {
        _m.makeScale(0, 0, 0);
        this.chunks.setMatrixAt(i, _m);
        continue;
      }
      if (!this.cRest[i]) {
        this.cVel[i * 3 + 1] -= this.cGrav[i] * dt;
        this.cPos[i * 3] += this.cVel[i * 3] * dt;
        this.cPos[i * 3 + 1] += this.cVel[i * 3 + 1] * dt;
        this.cPos[i * 3 + 2] += this.cVel[i * 3 + 2] * dt;
        this.cRot[i * 3] += this.cSpin[i * 3] * dt;
        this.cRot[i * 3 + 1] += this.cSpin[i * 3 + 1] * dt;
        this.cRot[i * 3 + 2] += this.cSpin[i * 3 + 2] * dt;
        const gy = this.groundH(this.cPos[i * 3], this.cPos[i * 3 + 2]) + sz * 0.6;
        if (this.cPos[i * 3 + 1] < gy) {
          this.cPos[i * 3 + 1] = gy;
          if (this.cVel[i * 3 + 1] < 0) this.cVel[i * 3 + 1] *= -this.cRes[i];
          this.cVel[i * 3] *= 0.6;
          this.cVel[i * 3 + 2] *= 0.6;
          this.cSpin[i * 3] *= 0.5;
          this.cSpin[i * 3 + 1] *= 0.5;
          this.cSpin[i * 3 + 2] *= 0.5;
          if (Math.abs(this.cVel[i * 3 + 1]) < 0.5 && Math.hypot(this.cVel[i * 3], this.cVel[i * 3 + 2]) < 0.4) this.cRest[i] = 1;
        }
      }
      const fade = Math.min(1, (this.cLife[i] / this.cMax[i]) * 5);
      _e.set(this.cRot[i * 3], this.cRot[i * 3 + 1], this.cRot[i * 3 + 2]);
      _q.setFromEuler(_e);
      _s.set(sz * 1.2, sz * 0.8, sz).multiplyScalar(fade);
      _p.set(this.cPos[i * 3], this.cPos[i * 3 + 1], this.cPos[i * 3 + 2]);
      _m.compose(_p, _q, _s);
      this.chunks.setMatrixAt(i, _m);
    }
    if (dirty) this.chunks.instanceMatrix.needsUpdate = true;

    // gotas viscosas alongadas no ar -> achatam como poça ao bater no solo!
    let dd = false;
    for (let i = 0; i < this.nDrop; i++) {
      if (this.dLife[i] <= 0) continue;
      dd = true;
      this.dLife[i] -= dt;
      const sz = this.dSize[i];
      if (this.dLife[i] <= 0) {
        _m.makeScale(0, 0, 0);
        this.drops.setMatrixAt(i, _m);
        continue;
      }
      const fade = Math.min(1, (this.dLife[i] / this.dMax[i]) * 4.5);
      if (!this.dRest[i]) {
        this.dVel[i * 3 + 1] -= 12.5 * dt;
        const dr = Math.exp(-1.1 * dt);
        this.dVel[i * 3] *= dr;
        this.dVel[i * 3 + 2] *= dr;
        this.dPos[i * 3] += this.dVel[i * 3] * dt;
        this.dPos[i * 3 + 1] += this.dVel[i * 3 + 1] * dt;
        this.dPos[i * 3 + 2] += this.dVel[i * 3 + 2] * dt;
        const gy = this.groundH(this.dPos[i * 3], this.dPos[i * 3 + 2]) + 0.008;
        if (this.dPos[i * 3 + 1] < gy) {
          this.dPos[i * 3 + 1] = gy;
          this.dRest[i] = 1;
          this.dVel[i * 3] = this.dVel[i * 3 + 1] = this.dVel[i * 3 + 2] = 0;
        }
        _v.set(this.dVel[i * 3], this.dVel[i * 3 + 1], this.dVel[i * 3 + 2]);
        const spd = _v.length();
        if (spd > 0.25 && !this.dRest[i]) {
          _q.setFromUnitVectors(UP, _v.divideScalar(spd));
          const stretch = Math.min(3.6, 1 + spd * 0.45);
          _s.set(sz * 0.72, sz * stretch, sz * 0.72).multiplyScalar(fade);
        } else {
          _q.identity();
          _s.set(sz * 2.1, sz * 0.22, sz * 2.1).multiplyScalar(fade);
        }
      } else {
        _q.identity();
        _s.set(sz * 2.2, sz * 0.2, sz * 2.2).multiplyScalar(fade);
      }
      _p.set(this.dPos[i * 3], this.dPos[i * 3 + 1], this.dPos[i * 3 + 2]);
      _m.compose(_p, _q, _s);
      this.drops.setMatrixAt(i, _m);
    }
    if (dd) this.drops.instanceMatrix.needsUpdate = true;

    // cápsulas
    let cd = false;
    for (let i = 0; i < this.nCas; i++) {
      if (this.kLife[i] <= 0) continue;
      cd = true;
      this.kLife[i] -= dt;
      if (this.kLife[i] <= 0) {
        _m.makeScale(0, 0, 0);
        this.casings.setMatrixAt(i, _m);
        continue;
      }
      if (!this.kRest[i]) {
        this.kVel[i * 3 + 1] -= 13 * dt;
        this.kPos[i * 3] += this.kVel[i * 3] * dt;
        this.kPos[i * 3 + 1] += this.kVel[i * 3 + 1] * dt;
        this.kPos[i * 3 + 2] += this.kVel[i * 3 + 2] * dt;
        this.kRot[i * 3] += this.kSpin[i * 3] * dt;
        this.kRot[i * 3 + 1] += this.kSpin[i * 3 + 1] * dt;
        this.kRot[i * 3 + 2] += this.kSpin[i * 3 + 2] * dt;
        const gy = this.groundH(this.kPos[i * 3], this.kPos[i * 3 + 2]) + 0.004 * this.kScale[i];
        if (this.kPos[i * 3 + 1] < gy) {
          this.kPos[i * 3 + 1] = gy;
          if (this.kVel[i * 3 + 1] < -1.2 && Math.random() < 0.5) this.onCasingLand();
          this.kVel[i * 3 + 1] *= -0.35;
          this.kVel[i * 3] *= 0.5;
          this.kVel[i * 3 + 2] *= 0.5;
          for (let k = 0; k < 3; k++) this.kSpin[i * 3 + k] *= 0.4;
          if (Math.abs(this.kVel[i * 3 + 1]) < 0.4) {
            this.kRest[i] = 1;
            this.kRot[i * 3] = Math.PI / 2;
            this.kRot[i * 3 + 2] = Math.random() * 6;
            this.kPos[i * 3 + 1] = gy - 0.001;
          }
        }
      }
      const fade = Math.min(1, this.kLife[i] * 2);
      _e.set(this.kRot[i * 3], this.kRot[i * 3 + 1], this.kRot[i * 3 + 2]);
      _q.setFromEuler(_e);
      _s.setScalar(this.kScale[i] * fade);
      _p.set(this.kPos[i * 3], this.kPos[i * 3 + 1], this.kPos[i * 3 + 2]);
      _m.compose(_p, _q, _s);
      this.casings.setMatrixAt(i, _m);
    }
    if (cd) this.casings.instanceMatrix.needsUpdate = true;
    // projéteis
    let td = false;
    for (let i = 0; i < this.nTr; i++) {
      if (this.tSpeed[i] <= 0) continue;
      td = true;
      this.tT[i] += dt;
      const head = this.tT[i] * this.tSpeed[i];
      if (head - this.tLen[i] > this.tDist[i]) {
        this.tSpeed[i] = 0;
        _m.makeScale(0, 0, 0);
        this.tracers.setMatrixAt(i, _m);
        continue;
      }
      const h = Math.min(head, this.tDist[i]);
      const t0 = Math.max(0, head - this.tLen[i]);
      const len = Math.max(0.015, h - t0);
      _v.set(this.tDir[i * 3], this.tDir[i * 3 + 1], this.tDir[i * 3 + 2]);
      _p.set(this.tFrom[i * 3], this.tFrom[i * 3 + 1], this.tFrom[i * 3 + 2]).addScaledVector(_v, h);
      _q.setFromUnitVectors(ZAX, _v2.copy(_v));
      _s.set(this.tW[i], this.tW[i], len);
      _m.compose(_p, _q, _s);
      this.tracers.setMatrixAt(i, _m);
    }
    if (td) this.tracers.instanceMatrix.needsUpdate = true;
    // segmentos curvos da trajetória balística
    let sd = false;
    for (let i = 0; i < this.nSeg; i++) {
      if (this.sLife[i] <= 0) continue;
      sd = true;
      this.sLife[i] -= dt;
      if (this.sLife[i] <= 0) {
        _m.makeScale(0, 0, 0);
        this.trailSegs.setMatrixAt(i, _m);
        continue;
      }
      const k = this.sLife[i] / this.sMax[i];
      _p.set(this.sA[i * 3], this.sA[i * 3 + 1], this.sA[i * 3 + 2]);
      _v.set(this.sB[i * 3] - _p.x, this.sB[i * 3 + 1] - _p.y, this.sB[i * 3 + 2] - _p.z);
      const len = _v.length();
      if (len < 1e-5) {
        _m.makeScale(0, 0, 0);
      } else {
        _v.divideScalar(len);
        _q.setFromUnitVectors(ZAX, _v);
        const w = this.sW[i] * (0.25 + 0.75 * k);
        _s.set(w, w, len * 1.04);
        _m.compose(_p, _q, _s);
      }
      this.trailSegs.setMatrixAt(i, _m);
    }
    if (sd) this.trailSegs.instanceMatrix.needsUpdate = true;
    if (this.bulletDirty) {
      this.bulletHeads.instanceMatrix.needsUpdate = true;
      this.bulletDirty = false;
    }
  }

  clearAll() {
    this.cLife.fill(0);
    this.dLife.fill(0);
    this.kLife.fill(0);
    this.tSpeed.fill(0);
    this.sLife.fill(0);
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < this.nSeg; i++) this.trailSegs.setMatrixAt(i, _m);
    for (let i = 0; i < this.nHead; i++) this.bulletHeads.setMatrixAt(i, _m);
    this.trailSegs.instanceMatrix.needsUpdate = true;
    this.bulletHeads.instanceMatrix.needsUpdate = true;
    this.smoke.life.fill(0);
    this.glow.life.fill(0);
  }
}

export { UP };
