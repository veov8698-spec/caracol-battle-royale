import * as THREE from "three";
import { pfbm, pnoise, mulberry32 } from "./noise";

import stoneA from "../assets/env/stone_a.webp";
import stoneN from "../assets/env/stone_n.jpg";
import stoneR from "../assets/env/stone_r.jpg";

import brickA from "../assets/env/brick_a.webp";
import brickN from "../assets/env/brick_n.jpg";
import brickR from "../assets/env/brick_r.jpg";

import mortarA from "../assets/env/mortar_a.webp";
import mortarN from "../assets/env/mortar_n.jpg";
import mortarR from "../assets/env/mortar_r.jpg";

import roofA from "../assets/env/roof_a.webp";
import roofN from "../assets/env/roof_n.jpg";
import roofR from "../assets/env/roof_r.jpg";

import wood0A from "../assets/env/wood0_a.webp";
import wood0N from "../assets/env/wood0_n.jpg";
import wood0R from "../assets/env/wood0_r.jpg";

import wood1A from "../assets/env/wood1_a.webp";
import wood1N from "../assets/env/wood1_n.jpg";
import wood1R from "../assets/env/wood1_r.jpg";

import barkOakA from "../assets/env/barkOak_a.webp";
import barkOakN from "../assets/env/barkOak_n.jpg";
import barkOakR from "../assets/env/barkOak_r.jpg";

import barkPineA from "../assets/env/barkPine_a.webp";
import barkPineN from "../assets/env/barkPine_n.jpg";
import barkPineR from "../assets/env/barkPine_r.jpg";

import barkBirchA from "../assets/env/barkBirch_a.webp";
import barkBirchN from "../assets/env/barkBirch_n.jpg";
import barkBirchR from "../assets/env/barkBirch_r.jpg";

import barkAncientA from "../assets/env/barkAncient_a.webp";
import barkAncientN from "../assets/env/barkAncient_n.jpg";
import barkAncientR from "../assets/env/barkAncient_r.jpg";

import grassA from "../assets/env/grass_a.webp";
import grassN from "../assets/env/grass_n.jpg";
import grassR from "../assets/env/grass_r.jpg";

import dirtA from "../assets/env/dirt_a.webp";
import dirtN from "../assets/env/dirt_n.jpg";
import dirtR from "../assets/env/dirt_r.jpg";

import mudA from "../assets/env/mud_a.webp";
import mudN from "../assets/env/mud_n.jpg";
import mudR from "../assets/env/mud_r.jpg";

import pebbleA from "../assets/env/pebble_a.webp";
import pebbleN from "../assets/env/pebble_n.jpg";
import pebbleR from "../assets/env/pebble_r.jpg";

import forestA from "../assets/env/forest_a.webp";
import forestN from "../assets/env/forest_n.jpg";
import forestR from "../assets/env/forest_r.jpg";
import mossA from "../assets/env/moss_a.webp";
import mossN from "../assets/env/moss_n.jpg";
import mossR from "../assets/env/moss_r.jpg";
import rockA from "../assets/env/rock_a.webp";
import rockN from "../assets/env/rock_n.jpg";
import rockR from "../assets/env/rock_r.jpg";

import tilledA from "../assets/env/tilled_a.webp";
import tilledN from "../assets/env/tilled_n.jpg";
import tilledR from "../assets/env/tilled_r.jpg";

export interface PBRSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap: THREE.Texture | null;
  meta: { name: string; size: number; texelsPerMeter: number; normalStrength: number; baseRoughness: number; tileable: boolean; rebuild: (size: number) => PBRSet };
}

const texLoader = new THREE.TextureLoader();
const _cache = new Map<string, THREE.Texture>();

function loadTex(url: string, srgb: boolean): THREE.Texture {
  const key = `${url}|${srgb}`;
  const hit = _cache.get(key);
  if (hit) return hit;
  const t = texLoader.load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  _cache.set(key, t);
  return t;
}

function makeACGSet(
  name: string,
  aUrl: string,
  nUrl: string,
  rUrl: string,
  opts: { texelsPerMeter?: number; normalStrength?: number; baseRoughness?: number } = {}
): PBRSet {
  const mk = (): PBRSet => ({
    map: loadTex(aUrl, true),
    normalMap: loadTex(nUrl, false),
    roughnessMap: loadTex(rUrl, false),
    aoMap: null,
    meta: {
      name,
      size: 512,
      texelsPerMeter: opts.texelsPerMeter ?? 512,
      normalStrength: opts.normalStrength ?? 1.2,
      baseRoughness: opts.baseRoughness ?? 0.85,
      tileable: true,
      rebuild: () => mk(),
    },
  });
  return mk();
}

/* ==================== CONJUNTOS PBR DO AMBIENTCG ==================== */
export function stoneTexture(): PBRSet {
  return makeACGSet("pedra-antiga-acg", stoneA, stoneN, stoneR, { normalStrength: 1.25, baseRoughness: 0.86, texelsPerMeter: 512 });
}
export function brickTexture(): PBRSet {
  return makeACGSet("tijolo-envelhecido-acg", brickA, brickN, brickR, { normalStrength: 1.2, baseRoughness: 0.88, texelsPerMeter: 512 });
}
export function mortarTexture(): PBRSet {
  return makeACGSet("argamassa-acg", mortarA, mortarN, mortarR, { normalStrength: 1.2, baseRoughness: 0.92, texelsPerMeter: 512 });
}
export function roofTileTexture(): PBRSet {
  return makeACGSet("telha-ceramica-acg", roofA, roofN, roofR, { normalStrength: 1.15, baseRoughness: 0.78, texelsPerMeter: 512 });
}
export function woodTexture(tone = 0): PBRSet {
  return tone === 0
    ? makeACGSet("madeira-tabuas-acg", wood0A, wood0N, wood0R, { normalStrength: 1.2, baseRoughness: 0.84, texelsPerMeter: 512 })
    : makeACGSet("madeira-postes-acg", wood1A, wood1N, wood1R, { normalStrength: 1.25, baseRoughness: 0.86, texelsPerMeter: 512 });
}
export function barkTexture(kind: "oak" | "pine" | "birch" | "ancient"): PBRSet {
  switch (kind) {
    case "pine":
      return makeACGSet("casca-pine-acg", barkPineA, barkPineN, barkPineR, { normalStrength: 1.35, baseRoughness: 0.88 });
    case "birch":
      return makeACGSet("casca-birch-acg", barkBirchA, barkBirchN, barkBirchR, { normalStrength: 1.2, baseRoughness: 0.82 });
    case "ancient":
      return makeACGSet("casca-ancient-acg", barkAncientA, barkAncientN, barkAncientR, { normalStrength: 1.4, baseRoughness: 0.88 });
    default:
      return makeACGSet("casca-oak-acg", barkOakA, barkOakN, barkOakR, { normalStrength: 1.35, baseRoughness: 0.88 });
  }
}
export function grassGroundTexture(): PBRSet {
  return makeACGSet("grama-solo-acg", grassA, grassN, grassR, { normalStrength: 1.0, baseRoughness: 0.9, texelsPerMeter: 256 });
}
export function dirtGroundTexture(): PBRSet {
  return makeACGSet("terra-exposta-acg", dirtA, dirtN, dirtR, { normalStrength: 1.15, baseRoughness: 0.92, texelsPerMeter: 256 });
}
export function mudTexture(): PBRSet {
  return makeACGSet("lama-molhada-acg", mudA, mudN, mudR, { normalStrength: 1.3, baseRoughness: 0.24, texelsPerMeter: 256 });
}
export function pebbleTexture(): PBRSet {
  return makeACGSet("cascalho-molhado-acg", pebbleA, pebbleN, pebbleR, { normalStrength: 1.25, baseRoughness: 0.55, texelsPerMeter: 256 });
}
export function rockTexture(): PBRSet {
  return makeACGSet("rocha-molhada-acg", rockA, rockN, rockR, { normalStrength: 1.35, baseRoughness: 0.78, texelsPerMeter: 256 });
}
/** Chão de floresta (ambientCG Ground037): folhas secas, raízes e musgo */
export function forestFloorTexture(): PBRSet {
  return makeACGSet("chao-floresta-acg", forestA, forestN, forestR, { normalStrength: 1.3, baseRoughness: 0.92, texelsPerMeter: 256 });
}
/** Musgo (ambientCG Moss002) para bases de árvores e troncos caídos */
export function mossTexture(): PBRSet {
  return makeACGSet("musgo-acg", mossA, mossN, mossR, { normalStrength: 1.2, baseRoughness: 0.95, texelsPerMeter: 256 });
}
export function tilledSoilTexture(): PBRSet {
  return makeACGSet("terra-horta-acg", tilledA, tilledN, tilledR, { normalStrength: 1.25, baseRoughness: 0.86, texelsPerMeter: 256 });
}

/* ---------- textura auxiliar de ruído e água ---------- */
export function noiseTexture(size = 256) {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const i = (y * size + x) * 4;
      d[i] = pfbm(u * 4, v * 4, 4, 4, 1) * 255;
      d[i + 1] = pfbm(u * 12, v * 12, 12, 3, 2) * 255;
      d[i + 2] = pfbm(u * 2, v * 10, 10, 3, 3) * 255;
      d[i + 3] = pnoise(u * 8, v * 8, 8, 4) * 255;
    }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export function waterNormalTexture(size = 256) {
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      H[y * size + x] =
        0.5 * Math.sin((u * 3 + v * 2) * Math.PI * 2) * 0.25 +
        pfbm(u * 6, v * 6, 6, 4, 51) * 0.65 +
        pfbm(u * 18, v * 18, 18, 3, 52) * 0.2;
    }
  const d = new Uint8Array(size * size * 4);
  const m = (v: number) => (v + size) % size;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (H[y * size + m(x + 1)] - H[y * size + m(x - 1)]) * 6;
      const dy = (H[m(y + 1) * size + x] - H[m(y - 1) * size + x]) * 6;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      d[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      d[i + 1] = ((-dy / l) * 0.5 + 0.5) * 255;
      d[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      d[i + 3] = H[y * size + x] * 255;
    }
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  t.needsUpdate = true;
  return t;
}

/* ---------- texturas de folhas (canvas com alfa + sangramento RGB) ---------- */
function canvasTex(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
const hsl = (h: number, s: number, l: number) => `hsl(${h},${s}%,${l}%)`;

function drawLeaf(ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, len: number, wid: number, col: [number, number, number], lobes = 0, rng: () => number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  const g = ctx.createLinearGradient(-wid, 0, wid, 0);
  g.addColorStop(0, hsl(col[0], col[1], col[2] - 7));
  g.addColorStop(0.5, hsl(col[0] + 4, col[1], col[2] + 5));
  g.addColorStop(1, hsl(col[0] - 2, col[1], col[2] - 4));
  ctx.fillStyle = g;
  ctx.beginPath();
  if (lobes > 0) {
    const steps = 28;
    const pts: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const w = Math.sin(Math.PI * Math.pow(t, 0.8)) * wid * (1 + 0.28 * Math.sin(t * Math.PI * 2 * lobes));
      pts.push([w, -t * len]);
    }
    ctx.moveTo(0, 0);
    pts.forEach((p) => ctx.lineTo(p[0], p[1]));
    for (let i = steps; i >= 0; i--) ctx.lineTo(-pts[i][0], pts[i][1]);
  } else {
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(wid * 1.1, -len * 0.2, wid * 0.9, -len * 0.75, 0, -len);
    ctx.bezierCurveTo(-wid * 0.9, -len * 0.75, -wid * 1.1, -len * 0.2, 0, 0);
  }
  ctx.fill();
  ctx.strokeStyle = hsl(col[0] + 10, col[1] - 10, col[2] + 14);
  ctx.lineWidth = Math.max(1, len * 0.025);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * 0.95); ctx.stroke();
  ctx.lineWidth = Math.max(0.6, len * 0.01);
  ctx.strokeStyle = hsl(col[0] + 8, col[1] - 8, col[2] + 8);
  for (let i = 1; i < 6; i++) {
    const t = i / 6.5;
    ctx.beginPath(); ctx.moveTo(0, -t * len); ctx.lineTo(wid * 0.8 * Math.sin(Math.PI * t), -t * len - len * 0.12);
    ctx.moveTo(0, -t * len); ctx.lineTo(-wid * 0.8 * Math.sin(Math.PI * t), -t * len - len * 0.12);
    ctx.stroke();
  }
  if (rng() < 0.4) {
    ctx.fillStyle = hsl(45, 50, 30);
    ctx.globalAlpha = 0.25;
    ctx.beginPath(); ctx.arc((rng() - 0.5) * wid, -len * (0.3 + rng() * 0.5), wid * 0.18, 0, 7); ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function bleedAlpha(ctx: CanvasRenderingContext2D, S: number) {
  const img = ctx.getImageData(0, 0, S, S);
  const d = img.data;
  const cur = new Uint8ClampedArray(d);
  for (let pass = 0; pass < 3; pass++) {
    const next = new Uint8ClampedArray(cur);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        if (cur[i + 3] > 20) continue;
        let sr = 0, sg = 0, sb = 0, cnt = 0;
        for (let oy = -1; oy <= 1; oy++) {
          const ny = y + oy;
          if (ny < 0 || ny >= S) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = x + ox;
            if (nx < 0 || nx >= S) continue;
            const j = (ny * S + nx) * 4;
            if (cur[j + 3] > 32) { sr += cur[j]; sg += cur[j + 1]; sb += cur[j + 2]; cnt++; }
          }
        }
        if (cnt > 0) {
          next[i] = sr / cnt;
          next[i + 1] = sg / cnt;
          next[i + 2] = sb / cnt;
        }
      }
    }
    cur.set(next);
  }
  img.data.set(cur);
  ctx.putImageData(img, 0, 0);
}

export type LeafKind = "oak" | "broad" | "birch" | "pine" | "fir" | "fern" | "fallen" | "shrub";
export function leafTexture(kind: LeafKind): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d")!;
  const rng = mulberry32({ oak: 1, broad: 2, birch: 3, pine: 4, fir: 5, fern: 6, fallen: 7, shrub: 8 }[kind]);
  ctx.clearRect(0, 0, S, S);
  if (kind === "pine" || kind === "fir") {
    // Ramo orgânico ramificado de pinheiro/abeto com múltiplos sub-galhos plumosos (elimina efeito de barras retangulares)
    const isPine = kind === "pine";
    const mainStem = (t: number) => ({ x: S * 0.5 + Math.sin(t * 2.6) * 18, y: S - 14 - t * (S - 36) });
    const subBranches: { sx: number; sy: number; ex: number; ey: number; rad: number }[] = [];
    for (let k = 0; k < 9; k++) {
      const t = 0.08 + (k / 8) * 0.78;
      const p = mainStem(t);
      const side = k % 2 === 0 ? -1 : 1;
      const reach = (1 - t * 0.62) * (isPine ? 185 : 165) * (0.78 + rng() * 0.35);
      const ang = -Math.PI / 2 + side * (0.68 + rng() * 0.38);
      subBranches.push({ sx: p.x, sy: p.y, ex: p.x + Math.cos(ang) * reach, ey: p.y + Math.sin(ang) * reach, rad: (1 - t * 0.5) * 44 });
    }
    // Núcleo escuro profundo nos sub-ramos para dar volume tridimensional
    for (const sb of subBranches) {
      for (let u = 0.15; u <= 0.9; u += 0.22) {
        const bx = sb.sx + (sb.ex - sb.sx) * u, by = sb.sy + (sb.ey - sb.sy) * u;
        const r = sb.rad * (1 - u * 0.55) * (0.65 + rng() * 0.4);
        ctx.fillStyle = hsl(isPine ? 102 + rng() * 14 : 132 + rng() * 14, 34, isPine ? 13 : 10);
        ctx.beginPath(); ctx.ellipse(bx, by, r, r * 0.65, rng() * 3.14, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Ramo central e sub-galhos lenhosos
    ctx.strokeStyle = hsl(24, 32, 18);
    ctx.lineCap = "round";
    ctx.lineWidth = 7;
    ctx.beginPath();
    for (let t = 0; t <= 1.01; t += 0.05) { const p = mainStem(t); t === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y); }
    ctx.stroke();
    ctx.lineWidth = 4;
    for (const sb of subBranches) {
      ctx.beginPath(); ctx.moveTo(sb.sx, sb.sy); ctx.lineTo(sb.ex, sb.ey); ctx.stroke();
    }
    // Agulhas naturais irradiando do eixo principal e de todos os sub-ramos
    const drawNeedles = (sx: number, sy: number, ex: number, ey: number, count: number, nLen: number) => {
      const bAng = Math.atan2(ey - sy, ex - sx);
      for (let i = 0; i < count; i++) {
        const u = Math.pow(rng(), 0.82);
        const px = sx + (ex - sx) * u, py = sy + (ey - sy) * u;
        const side = rng() < 0.5 ? -1 : 1;
        const ang = bAng + side * (0.55 + rng() * 0.72) * (1 - u * 0.35);
        const len = nLen * (1 - u * 0.45) * (0.6 + rng() * 0.65);
        const hue = isPine ? 92 + rng() * 30 : 124 + rng() * 24;
        const sat = 34 + rng() * 18;
        const lig = (isPine ? 19 : 15) + rng() * 16 + (u > 0.72 ? 8 : 0);
        ctx.strokeStyle = hsl(hue, sat, lig);
        ctx.lineWidth = isPine ? 4.4 : 4.8;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len); ctx.stroke();
      }
    };
    drawNeedles(S * 0.5, S - 14, S * 0.5, 22, 320, isPine ? 68 : 54);
    for (const sb of subBranches) drawNeedles(sb.sx, sb.sy, sb.ex, sb.ey, 68, isPine ? 54 : 44);
  } else if (kind === "fern") {
    ctx.strokeStyle = hsl(95, 40, 22);
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(S / 2, S); ctx.quadraticCurveTo(S / 2 + 20, S / 2, S / 2 + 10, 20); ctx.stroke();
    for (let i = 0; i < 36; i++) {
      const t = i / 36;
      const y = S - 8 - t * (S - 40);
      const x = S / 2 + Math.sin(t * 3) * 14;
      const l = (1 - t * 0.82) * 158;
      for (const sd of [-1, 1]) {
        ctx.strokeStyle = hsl(95 + rng() * 15, 45, 26 + rng() * 10);
        ctx.lineWidth = 9 * (1 - t * 0.55);
        ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + sd * l * 0.6, y - l * 0.25, x + sd * l, y - l * 0.1 + 14); ctx.stroke();
      }
    }
  } else if (kind === "fallen") {
    const cols: [number, number, number][] = [[28, 62, 30], [18, 55, 26], [38, 55, 34], [10, 40, 22]];
    for (let i = 0; i < 4; i++) {
      const cx = (i % 2) * 256 + 128, cy = Math.floor(i / 2) * 256 + 150;
      drawLeaf(ctx, cx, cy + 90, (rng() - 0.5) * 1.2, 190, 70, cols[i], i % 2 ? 4 : 0, rng);
    }
  } else {
    const base: Record<string, [number, number, number]> = { oak: [98, 44, 26], broad: [105, 46, 28], birch: [88, 54, 34], shrub: [110, 42, 24] };
    const lobes = kind === "oak" ? 3 : 0;
    const lenBase = kind === "birch" ? 86 : kind === "oak" ? 124 : 114;
    const widBase = kind === "birch" ? 42 : kind === "oak" ? 46 : 48;
    const twigs = 6;
    for (let k = 0; k < twigs; k++) {
      const sx = S * (0.14 + 0.72 * (k / (twigs - 1)));
      const ex = S / 2 + (sx - S / 2) * 0.48 + (rng() - 0.5) * 54;
      const ey = 36 + rng() * 82;
      ctx.strokeStyle = hsl(28, 30, 22);
      ctx.lineWidth = 4.5;
      ctx.beginPath(); ctx.moveTo(S / 2, S + 5); ctx.quadraticCurveTo(sx, S * 0.55, ex, ey); ctx.stroke();
      const nl = 11;
      for (let i = 0; i < nl; i++) {
        const t = (i + 0.8) / (nl + 0.4);
        const a = 1 - t;
        const px = a * a * S / 2 + 2 * a * t * sx + t * t * ex;
        const py = a * a * (S + 5) + 2 * a * t * S * 0.55 + t * t * ey;
        const side = i % 2 ? 1 : -1;
        const ang = side * (0.62 + rng() * 0.58) + (ex - S / 2) * 0.0012;
        const col: [number, number, number] = [base[kind][0] + (rng() - 0.5) * 18, base[kind][1] + (rng() - 0.5) * 12, base[kind][2] + (rng() - 0.5) * 8];
        drawLeaf(ctx, px, py, ang, lenBase * (0.72 + rng() * 0.5) * (1 - t * 0.18), widBase * (0.82 + rng() * 0.4), col, lobes, rng);
      }
      drawLeaf(ctx, ex, ey, (rng() - 0.5) * 0.45, lenBase * 0.85, widBase * 0.85, [base[kind][0], base[kind][1], base[kind][2] + 4], lobes, rng);
    }
  }
  bleedAlpha(ctx, S);
  return canvasTex(c);
}
