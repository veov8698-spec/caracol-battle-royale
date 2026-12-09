import * as THREE from "three";

import wGunmetalUrl from "../assets/tex/w_gunmetal.jpg";
import wSteelUrl from "../assets/tex/w_steel.jpg";
import wOliveUrl from "../assets/tex/w_olive.jpg";
import wTanUrl from "../assets/tex/w_tan.jpg";
import wPolymerUrl from "../assets/tex/w_polymer.jpg";
import wWoodUrl from "../assets/tex/w_wood.jpg";

export const timeU = { value: 0 };
export const sunDirU = { value: new THREE.Vector3(-14, 20, 8).normalize() };

// Otimizado: fBm de 3 oitavas (mesma fidelidade visual com ~30% menos custo de fragment shader!)
export const GLSL_LIB = /* glsl */ `
float sc_h31(vec3 p){ p=fract(p*0.3183099+vec3(.1,.2,.3)); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float sc_vn(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
 return mix(mix(mix(sc_h31(i),sc_h31(i+vec3(1,0,0)),f.x), mix(sc_h31(i+vec3(0,1,0)),sc_h31(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(sc_h31(i+vec3(0,0,1)),sc_h31(i+vec3(1,0,1)),f.x), mix(sc_h31(i+vec3(0,1,1)),sc_h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float sc_fbm(vec3 p){ float a=.5,s=0.; for(int i=0;i<3;i++){s+=a*sc_vn(p);p=p*2.04+vec3(1.7,9.2,3.1);a*=.5;} return s*1.14; }
vec3 sc_h33(vec3 p){ p=vec3(dot(p,vec3(127.1,311.7,74.7)),dot(p,vec3(269.5,183.3,246.1)),dot(p,vec3(113.5,271.9,124.6))); return fract(sin(p)*43758.5453); }
vec2 sc_worley(vec3 p){ vec3 i=floor(p),f=fract(p); float d1=8.,d2=8.;
 for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)for(int z=-1;z<=1;z++){ vec3 g=vec3(float(x),float(y),float(z)); vec3 o=sc_h33(i+g); float d=length(g+o-f); if(d<d1){d2=d1;d1=d;}else if(d<d2){d2=d;} }
 return vec2(d1,d2); }
vec3 sc_bump(vec3 n, vec3 sp, float h, float scale){
  vec3 sX=dFdx(sp), sY=dFdy(sp);
  vec3 R1=cross(sY,n), R2=cross(n,sX);
  float det=dot(sX,R1);
  float dHx=dFdx(h), dHy=dFdy(h);
  vec3 grad=sign(det)*(dHx*R1+dHy*R2);
  return normalize(abs(det)*n - scale*grad);
}
`;

type Kind = "skin" | "shell" | "gear" | "underfoot";

const FRAG: Record<Kind, { color: string; rough: string; bump: string; emis: string }> = {
  skin: {
    color: /* glsl */ `
      vec3 sp0 = vObjPos;
      float sk_n1 = sc_fbm(sp0*32.0);
      float sk_n2 = sc_vn(sp0*9.0+vec3(3.1));
      vec2 sk_w = sc_worley(sp0*44.0);
      float sk_muc = smoothstep(0.46,0.65,sc_vn(sp0*6.0+vec3(7.0)));
      float sk_dr = smoothstep(0.68,0.88,sc_vn(sp0*78.0+vec3(2.0))) * smoothstep(0.35,0.65,sk_n2);
      diffuseColor.rgb *= (0.80+0.36*sk_n1) * (0.88+0.22*sk_w.x);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(1.16,0.96,0.78), sk_muc*0.58);
      diffuseColor.rgb *= mix(0.36, 1.0, smoothstep(-0.01, 0.085, sp0.y));
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.56, smoothstep(0.18, 0.02, length(sp0 - uC)) * 0.65);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(0.55,0.42,0.3), uDirt*smoothstep(0.35,0.7,sk_n2)*(1.0-smoothstep(0.0,0.14,sp0.y)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.88, 0.25), uHurt * 0.28);
    `,
    rough: `roughnessFactor = clamp((mix(0.46,0.09,sk_muc) + (sk_n1-0.5)*0.22 - sk_dr*0.28 - uHurt*0.18) * mix(1.2,0.68,uWet), 0.03, 1.0);`,
    bump: `normal = sc_bump(normal, -vViewPosition, (1.0-sk_w.x)*0.92 + sk_n1*0.42 + sk_dr*0.4, 0.0072);`,
    emis: `
      float sk_fr = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 2.3);
      totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0,0.44,0.22) * sk_fr * uSSS * 1.12 + diffuseColor.rgb*vec3(0.5,0.25,0.12)*0.05*sk_muc;
      totalEmissiveRadiance += vec3(0.85,0.16,0.04) * uHurt * 0.45;
    `,
  },
  underfoot: {
    color: /* glsl */ `
      vec3 up = vObjPos;
      float r = length(up.xz);
      float folds = sin(r * 50.0 + sc_vn(up * 20.0) * 4.5) * 0.5 + 0.5;
      float stria = sin(up.z * 64.0 + sc_vn(up * 16.0) * 2.8) * 0.5 + 0.5;
      float un = sc_fbm(up * 24.0);
      vec3 baseSole = mix(vec3(0.52, 0.40, 0.26), vec3(0.78, 0.66, 0.46), folds * 0.55 + stria * 0.45);
      float rimDark = smoothstep(0.11, 0.19, r);
      baseSole *= mix(1.0, 0.35, rimDark);
      baseSole *= 0.85 + 0.28 * un;
      diffuseColor.rgb = baseSole;
    `,
    rough: `roughnessFactor = clamp(0.14 + un * 0.18 + rimDark * 0.25, 0.06, 0.85);`,
    bump: `normal = sc_bump(normal, -vViewPosition, folds * 0.9 + stria * 0.55 + un * 0.3, 0.0082);`,
    emis: `
      float u_fr = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 2.6);
      totalEmissiveRadiance += diffuseColor.rgb * vec3(0.95, 0.55, 0.28) * u_fr * 0.4;
    `,
  },
  shell: {
    color: /* glsl */ `
      vec3 sq = vObjPos - uC;
      float sh_r = length(sq.yz); float sh_a = atan(sq.y, sq.z);
      float sh_ph = sh_r*15.5 - sh_a*0.15915;
      float sh_band = smoothstep(0.0,0.22,fract(sh_ph))*(1.0-smoothstep(0.78,1.0,fract(sh_ph)));
      float sh_st = sin(sh_a*30.0 + sc_fbm(sq*11.0)*6.0)*0.5+0.5;
      float sh_n = sc_fbm(sq*34.0);
      float sh_ao = mix(0.38, 1.0, smoothstep(-0.16, 0.06, sq.y));
      diffuseColor.rgb *= (0.64+0.46*sh_band)*(0.84+0.30*sh_st)*(0.78+0.44*sh_n) * sh_ao;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(0.55,0.62,0.4), smoothstep(0.58,0.78,sc_vn(sq*8.0+vec3(5.0)))*0.45);
      float sh_cm = 0.0;
      if (uCrack > 0.001) {
        vec2 sh_cw = sc_worley(sq*12.0+vec3(uSeed));
        float sh_edge = sh_cw.y - sh_cw.x;
        float sh_thr = sc_fbm(sq*3.5+vec3(4.0+uSeed));
        float sh_reach = smoothstep(sh_thr, sh_thr+0.14, uCrack*1.15);
        sh_cm = (1.0 - smoothstep(0.0, 0.03+0.05*uCrack, sh_edge)) * sh_reach;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.025,0.015,0.01), sh_cm);
      }
      if(!gl_FrontFacing) diffuseColor.rgb = vec3(0.26,0.18,0.12)*(0.75+0.3*sh_n);
    `,
    rough: `roughnessFactor = clamp(0.34 + sh_n*0.36 + (1.0-sh_band)*0.08 + sh_cm*0.4, 0.14, 1.0) * mix(1.15,0.75,uWet);`,
    bump: `normal = sc_bump(normal, -vViewPosition, sh_st*0.4 + sh_band*0.7 + sh_n*0.5 - sh_cm*2.4, 0.0028);`,
    emis: `totalEmissiveRadiance += vec3(1.0,0.72,0.35) * sh_cm * uCrack * 0.55;`,
  },
  gear: {
    color: /* glsl */ `
      vec3 gq = vObjPos;
      float g_n = sc_fbm(gq*26.0);
      float g_w = sc_vn(gq*8.0+vec3(2.0));
      diffuseColor.rgb *= (0.62+0.62*g_n);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2,0.1,0.05), smoothstep(0.55,0.75,g_w)*0.4);
      float g_wet = smoothstep(0.55,0.85, sc_vn(gq*52.0));
    `,
    rough: `roughnessFactor = clamp(0.42 + g_n*0.4 - g_wet*0.24, 0.1, 1.0);`,
    bump: `normal = sc_bump(normal, -vViewPosition, g_n*0.8 + g_wet*0.35, 0.004);`,
    emis: ``,
  },
};

export type WetUniforms = {
  uWet: { value: number };
  uSSS: { value: number };
  uHurt: { value: number };
  uDirt: { value: number };
  uCrack: { value: number };
  uSeed: { value: number };
  uC: { value: THREE.Vector3 };
};

export function makeUniforms(center: THREE.Vector3, seed = 0): WetUniforms {
  return {
    uWet: { value: 1 },
    uSSS: { value: 1 },
    uHurt: { value: 0 },
    uDirt: { value: 0 },
    uCrack: { value: 0 },
    uSeed: { value: seed },
    uC: { value: center.clone() },
  };
}

export function patchWet(mat: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial, kind: Kind, u: WetUniforms) {
  const f = FRAG[kind];
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObjPos; varying float vObjScale;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObjPos = position; vObjScale = max(0.05, length(vec3(modelMatrix[0].xyz)));");
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vObjPos; varying float vObjScale; uniform float uWet; uniform float uSSS; uniform float uHurt; uniform float uDirt; uniform float uCrack; uniform float uSeed; uniform vec3 uC;
${GLSL_LIB}`
      )
      .replace("#include <color_fragment>", "#include <color_fragment>\n" + f.color)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + f.rough)
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + f.bump.replace(/sc_bump\(([^)]+),\s*([^,]+)\)/g, "sc_bump($1, ($2) * vObjScale)"))
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n" + f.emis);
  };
  mat.customProgramCacheKey = () => "wet_" + kind;
}

export function skinMaterial(u: WetUniforms, tint: THREE.Color) {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    color: tint,
    roughness: 0.36,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    sheen: 0.72,
    sheenColor: new THREE.Color(1.0, 0.65, 0.44),
    sheenRoughness: 0.45,
    envMapIntensity: 1.35,
    specularIntensity: 1,
    ior: 1.42,
    // DoubleSide evita qualquer área invisível ao olhar por baixo quando o caracol pula!
    side: THREE.DoubleSide,
  });
  patchWet(m, "skin", u);
  return m;
}

export function retractedFootMaterial(u: WetUniforms, tint: THREE.Color) {
  const m = new THREE.MeshPhysicalMaterial({
    color: tint.clone().multiplyScalar(0.92),
    roughness: 0.24,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    sheen: 0.55,
    sheenColor: new THREE.Color(1.0, 0.76, 0.55),
    sheenRoughness: 0.4,
    envMapIntensity: 1.3,
    side: THREE.DoubleSide,
  });
  patchWet(m, "underfoot", u);
  return m;
}

export function shellMaterial(u: WetUniforms, doubleSided = false) {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.08,
    clearcoat: 0.75,
    clearcoatRoughness: 0.2,
    envMapIntensity: 1.15,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  patchWet(m, "shell", u);
  return m;
}

export function gearMaterial(u: WetUniforms) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.5, envMapIntensity: 1.05 });
  patchWet(m, "gear", u);
  return m;
}

// ---------- Shader Óptico Realista & Suave para Lentes das Armas (SEM brilho neon cartoon!) ----------
export function makeScopeLensMaterial(coatA: THREE.Color, coatB: THREE.Color) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: sunDirU,
      uCoatA: { value: coatA },
      uCoatB: { value: coatB },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uCoatA;
      uniform vec3 uCoatB;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        if (dot(N, V) < 0.0) N = -N;
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        vec3 R = reflect(-V, N);

        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 3.2);

        // Vidro óptico escuro e profundo (parece lente real montada em tubo preto, sem parecer LED!)
        vec3 deepGlass = vec3(0.012, 0.016, 0.018);
        vec3 arCoat = mix(uCoatA, uCoatB, smoothstep(0.15, 0.9, fresnel));

        // Reflexo natural contido do céu e folhagem no vidro convexo
        float skyMix = smoothstep(-0.1, 0.65, R.y);
        vec3 envRefl = mix(vec3(0.03, 0.05, 0.03), vec3(0.28, 0.36, 0.33), skyMix);

        // Reflexo solar fino e realista deslizando suavemente na curvatura do vidro
        float sunSpec = pow(max(dot(N, H), 0.0), 140.0);
        float sunSoft = pow(max(dot(N, H), 0.0), 22.0);
        float sunRefl = pow(max(dot(R, L), 0.0), 42.0);

        vec2 lc = vUv - 0.5;
        float rim = smoothstep(0.34, 0.5, length(lc));

        vec3 col = deepGlass;
        col += arCoat * (0.04 + fresnel * 0.38 + rim * 0.14);
        col += envRefl * (0.06 + fresnel * 0.42);
        // Brilho quente solar contido (sem saturar nem virar ciano neon!)
        col += vec3(1.55, 1.42, 1.15) * sunSpec * 0.95;
        col += vec3(0.95, 0.85, 0.62) * sunRefl * 0.45;
        col += mix(arCoat, vec3(0.85, 0.82, 0.7), 0.5) * sunSoft * 0.18;

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

// Reflexo solar suave e cinematográfico na lente (SEM pontas de estrela cartoon!)
let _lensGlintTex: THREE.CanvasTexture | null = null;
export function makeLensGlintSprite(color = 0xfff2d2) {
  if (!_lensGlintTex) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, 128, 128);
    // Halo óptico suave circular + micro-faixa horizontal quase imperceptível
    const rad = g.createRadialGradient(64, 64, 0, 64, 64, 58);
    rad.addColorStop(0, "rgba(255,252,240,0.92)");
    rad.addColorStop(0.16, "rgba(255,238,195,0.42)");
    rad.addColorStop(0.45, "rgba(200,235,215,0.09)");
    rad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = rad;
    g.fillRect(0, 0, 128, 128);

    g.globalCompositeOperation = "lighter";
    const hGrad = g.createLinearGradient(16, 64, 112, 64);
    hGrad.addColorStop(0, "rgba(255,240,200,0)");
    hGrad.addColorStop(0.5, "rgba(255,248,225,0.28)");
    hGrad.addColorStop(1, "rgba(255,240,200,0)");
    g.fillStyle = hGrad;
    g.fillRect(16, 62, 96, 4);

    _lensGlintTex = new THREE.CanvasTexture(c);
    _lensGlintTex.colorSpace = THREE.SRGBColorSpace;
  }
  const mat = new THREE.SpriteMaterial({
    map: _lensGlintTex,
    color,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: true,
  });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.12, 0.12, 1);
  return sp;
}

// ---------- Carregador de Texturas PBR Fotorrealistas do Nano Banana + Micro-Desgaste GLSL ----------
const loader = new THREE.TextureLoader();
function loadPbrTex(url: string, repX = 2, repY = 2, srgb = true) {
  const t = loader.load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repX, repY);
  t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Adiciona micro-rugosidade orgânica, sujeira de combate e brilho metálico nas quinas sobre os mapas Nano Banana!
function patchWeaponRealism(mat: THREE.MeshStandardMaterial, grimeAmt = 0.25, microScale = 42.0) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWObj; varying float vWObjScale;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWObj = position; vWObjScale = max(0.05, length(vec3(modelMatrix[0].xyz)));");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWObj; varying float vWObjScale;\n${GLSL_LIB}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float w_gr = sc_vn(vWObj * ${(microScale * 0.55).toFixed(1)});
        float w_pat = sc_vn(vWObj * 10.0 + vec3(2.3));
        float w_wear = smoothstep(0.62, 0.88, sc_vn(vWObj * 18.0 + vec3(5.1)));
        diffuseColor.rgb *= (0.86 + 0.26 * w_gr);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.62, 0.54), w_pat * ${grimeAmt.toFixed(2)});
        diffuseColor.rgb += vec3(0.05, 0.055, 0.06) * w_wear * ${(grimeAmt * 0.65).toFixed(2)};`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (w_pat - 0.5) * 0.2 - w_wear * 0.14, 0.16, 0.96);`
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        normal = sc_bump(normal, -vViewPosition, w_gr * 0.65 + w_pat * 0.35, 0.0024 * vWObjScale);`
      );
  };
  mat.customProgramCacheKey = () => `wreal_v2_${grimeAmt.toFixed(2)}_${microScale.toFixed(0)}`;
  return mat;
}

function makeTurretDialTex() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#121418";
  g.fillRect(0, 0, 512, 128);
  for (let x = 0; x < 512; x += 12) {
    g.fillStyle = "#262b33";
    g.fillRect(x, 6, 6, 70);
    g.fillStyle = "#07080a";
    g.fillRect(x + 6, 6, 6, 70);
  }
  g.fillStyle = "#dde5ee";
  g.font = "bold 20px monospace";
  for (let i = 0; i < 16; i++) {
    const x = i * 32;
    g.fillRect(x + 2, 82, 2, i % 2 === 0 ? 16 : 9);
    if (i % 2 === 0) g.fillText(String((i / 2) % 8), x - 2, 118);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const tGun = loadPbrTex(wGunmetalUrl, 2.2, 2.2, true);
const tGunData = loadPbrTex(wGunmetalUrl, 2.2, 2.2, false);
const tSteel = loadPbrTex(wSteelUrl, 2.0, 2.0, true);
const tSteelData = loadPbrTex(wSteelUrl, 2.0, 2.0, false);
const tOlive = loadPbrTex(wOliveUrl, 2.2, 2.2, true);
const tOliveData = loadPbrTex(wOliveUrl, 2.2, 2.2, false);
const tTan = loadPbrTex(wTanUrl, 2.2, 2.2, true);
const tTanData = loadPbrTex(wTanUrl, 2.2, 2.2, false);
const tPoly = loadPbrTex(wPolymerUrl, 3.0, 3.0, true);
const tPolyData = loadPbrTex(wPolymerUrl, 3.0, 3.0, false);
const tWood = loadPbrTex(wWoodUrl, 1.8, 1.8, true);
const tWoodData = loadPbrTex(wWoodUrl, 1.8, 1.8, false);
const texTurret = makeTurretDialTex();

export const weaponMats = {
  dark: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tGun,
      roughnessMap: tGunData,
      bumpMap: tGunData,
      bumpScale: 0.005,
      color: 0xbac0c8,
      roughness: 0.56,
      metalness: 0.84,
      envMapIntensity: 1.15,
    }),
    0.28,
    54
  ),
  steel: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tSteel,
      roughnessMap: tSteelData,
      bumpMap: tSteelData,
      bumpScale: 0.004,
      color: 0xaab2bc,
      roughness: 0.42,
      metalness: 0.92,
      envMapIntensity: 1.35,
    }),
    0.24,
    60
  ),
  bore: new THREE.MeshBasicMaterial({ color: 0x030405 }),
  // Aço usinado escurecido (menos brilhante/plástico que cromo espelhado!)
  chrome: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tSteel,
      bumpMap: tSteelData,
      bumpScale: 0.008,
      color: 0x8e96a0,
      roughness: 0.34,
      metalness: 0.94,
      envMapIntensity: 1.3,
    }),
    0.2,
    68
  ),
  polymer: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tPoly,
      roughnessMap: tPolyData,
      bumpMap: tPolyData,
      bumpScale: 0.009,
      color: 0xb8bdc2,
      roughness: 0.84,
      metalness: 0.08,
      envMapIntensity: 0.65,
    }),
    0.22,
    80
  ),
  olive: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tOlive,
      roughnessMap: tOliveData,
      bumpMap: tOliveData,
      bumpScale: 0.006,
      color: 0xc2c8bc,
      roughness: 0.68,
      metalness: 0.36,
      envMapIntensity: 0.85,
    }),
    0.3,
    48
  ),
  tan: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tTan,
      roughnessMap: tTanData,
      bumpMap: tTanData,
      bumpScale: 0.006,
      color: 0xc8c0b2,
      roughness: 0.68,
      metalness: 0.28,
      envMapIntensity: 0.85,
    }),
    0.28,
    48
  ),
  rust: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tGun,
      bumpMap: tGunData,
      bumpScale: 0.015,
      color: 0x70513b,
      roughness: 0.72,
      metalness: 0.58,
    }),
    0.35,
    46
  ),
  brass: new THREE.MeshStandardMaterial({ map: tSteel, color: 0xb88b35, roughness: 0.32, metalness: 0.96, envMapIntensity: 1.3 }),
  red: new THREE.MeshStandardMaterial({ map: tPoly, bumpMap: tPolyData, bumpScale: 0.008, color: 0x9c2019, roughness: 0.44, metalness: 0.14 }),
  wood: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tWood,
      roughnessMap: tWoodData,
      bumpMap: tWoodData,
      bumpScale: 0.016,
      color: 0xd0c2b4,
      roughness: 0.62,
      metalness: 0.04,
    }),
    0.18,
    36
  ),
  opticBody: patchWeaponRealism(
    new THREE.MeshStandardMaterial({
      map: tGun,
      roughnessMap: tGunData,
      bumpMap: tGunData,
      bumpScale: 0.004,
      color: 0x767c84,
      roughness: 0.44,
      metalness: 0.86,
      envMapIntensity: 1.15,
    }),
    0.22,
    58
  ),
  turretDial: new THREE.MeshStandardMaterial({ map: texTurret, bumpMap: texTurret, bumpScale: 0.012, roughness: 0.46, metalness: 0.82, envMapIntensity: 1.1 }),
  glass: makeScopeLensMaterial(new THREE.Color(0.08, 0.52, 0.36), new THREE.Color(0.16, 0.28, 0.62)),
  lensHolo: makeScopeLensMaterial(new THREE.Color(0.65, 0.22, 0.12), new THREE.Color(0.55, 0.42, 0.15)),
  // Bolha verde realista (sem neon estourado!)
  bubbleGreen: new THREE.MeshStandardMaterial({ color: 0x74b828, emissive: 0x3a6e0c, emissiveIntensity: 0.28, roughness: 0.2, metalness: 0.08 }),
  laserDot: new THREE.MeshBasicMaterial({ color: 0xaa241d }),
};

// Vegetação com balanço do vento
export function vegMaterial(opts: { rough?: number; side?: THREE.Side; sway?: number } = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: opts.rough ?? 0.5,
    metalness: 0,
    side: opts.side ?? THREE.DoubleSide,
    envMapIntensity: 0.9,
  });
  const sway = opts.sway ?? 1;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = timeU;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x*0.8 + instanceMatrix[3].z*0.6;
        #else
          float ph = 0.0;
        #endif
        float hh = max(position.y,0.0);
        transformed.x += sin(uTime*1.6 + ph + hh*2.5)*0.025*hh*${sway.toFixed(2)};
        transformed.z += cos(uTime*1.3 + ph*1.3 + hh*2.0)*0.02*hh*${sway.toFixed(2)};`
      );
  };
  m.customProgramCacheKey = () => "veg" + (opts.sway ?? 1);
  return m;
}
