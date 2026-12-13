import * as THREE from "three";
import { STREAM_GLSL } from "./terrain";
import type { PBRSet } from "./textures";

/** uniformes compartilhados por todos os shaders customizados */
export const SHARED = {
  uTime: { value: 0 },
  uSunView: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color(1, 0.9, 0.7) },
  uNoise: { value: null as THREE.Texture | null },
};

/** registro de materiais para o agente de auditoria */
export interface MaterialRecord {
  name: string;
  cls: "pedra" | "tijolo" | "telha" | "madeira" | "casca" | "terra" | "lama" | "grama" | "folha" | "rocha" | "argamassa" | "cascalho";
  material: THREE.Material;
  set?: PBRSet;
  metersPerTile: number;
  /** distância típica de observação (m) para estimar densidade de texels na tela */
  viewDist: number;
}
export const MATERIAL_REGISTRY: MaterialRecord[] = [];
export function resetMaterials() {
  MATERIAL_REGISTRY.length = 0;
}

const FIX_FACE = (src: string) =>
  src.replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;", "float faceDirection = 1.0;"));

const PERTURB = /* glsl */ `
vec3 gPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy){
  vec3 vSigmaX = normalize(dFdx(surf_pos)); vec3 vSigmaY = normalize(dFdy(surf_pos));
  vec3 R1 = cross(vSigmaY, surf_norm); vec3 R2 = cross(surf_norm, vSigmaX);
  float fDet = dot(vSigmaX, R1);
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surf_norm - vGrad);
}`;

export interface PatchOpts {
  boxUV?: { metersPerTile: number; along?: 0 | 1 | 2 };
  triplanar?: { tex: THREE.Texture; metersPerTile: number; bump: number };
  weather?: { mossH: number; mossUp: number; damp: number; stain: number; instanceBase?: boolean; baseY?: number; wet?: boolean; mossAmount?: number };
  flat?: boolean;
}

/** injeta UV por caixa (densidade de texels constante em metros), triplanar, musgo, umidade e manchas */
export function patchMaterial(mat: THREE.MeshStandardMaterial, o: PatchOpts) {
  mat.userData.patchOpts = o;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNoise = SHARED.uNoise;
    shader.uniforms.uBaseY = { value: o.weather?.baseY ?? 0 };
    if (o.triplanar) shader.uniforms.uTri = { value: o.triplanar.tex };
    let vs = shader.vertexShader;
    let fs = shader.fragmentShader;
    vs = vs.replace(
      "#include <common>",
      `#include <common>
      varying vec3 vWPos; varying vec3 vWN; varying float vBaseY; uniform float uBaseY;
      vec2 gBoxUv(vec3 sp, vec3 an, int ax){
        int n = (an.x>an.y && an.x>an.z)?0:((an.y>an.z)?1:2);
        vec2 pq; int pi;
        if(n==0){pq=sp.yz; pi=1;} else if(n==1){pq=sp.xz; pi=0;} else {pq=sp.xy; pi=0;}
        if(pi==ax) pq=pq.yx;
        return pq;
      }`
    );
    if (o.boxUV) {
      vs = vs.replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
            vec3 ip = instanceMatrix[3].xyz;
          #else
            vec3 sc = vec3(1.0); vec3 ip = vec3(0.0);
          #endif
          vec2 jit = vec2(fract(sin(dot(ip, vec3(12.9898,78.233,37.719)))*43758.5453), fract(sin(dot(ip, vec3(39.346,11.135,83.155)))*24634.6345));
          vec2 buv = gBoxUv(position*sc, abs(normal), ${o.boxUV.along ?? 1}) / ${o.boxUV.metersPerTile.toFixed(3)} + jit;
          #ifdef USE_MAP
            vMapUv = buv;
          #endif
          #ifdef USE_NORMALMAP
            vNormalMapUv = buv;
          #endif
          #ifdef USE_ROUGHNESSMAP
            vRoughnessMapUv = buv;
          #endif
          #ifdef USE_AOMAP
            vAoMapUv = buv;
          #endif
        }`
      );
    }
    vs = vs.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      {
        vec4 wp4 = vec4(transformed, 1.0); vec3 wn = objectNormal;
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4; wn = mat3(instanceMatrix) * wn;
          vBaseY = ${o.weather?.instanceBase ? "(modelMatrix * instanceMatrix * vec4(0.,0.,0.,1.)).y" : "uBaseY"};
        #else
          vBaseY = uBaseY;
        #endif
        wp4 = modelMatrix * wp4; vWN = normalize(mat3(modelMatrix) * wn); vWPos = wp4.xyz;
      }`
    );
    // fragment
    let fpars = `varying vec3 vWPos; varying vec3 vWN; varying float vBaseY; uniform sampler2D uNoise; ${STREAM_GLSL} ${PERTURB}`;
    if (o.triplanar) fpars += ` uniform sampler2D uTri; float gH = 0.5;`;
    fs = fs.replace("#include <common>", `#include <common>\n${fpars}`);
    if (o.triplanar) {
      const T = o.triplanar;
      fs = fs.replace(
        "#include <map_fragment>",
        `{
          vec3 w = pow(abs(vWN), vec3(4.0)); w /= max(w.x+w.y+w.z, 1e-5);
          float s = 1.0/${T.metersPerTile.toFixed(3)};
          vec4 tx = texture2D(uTri, vWPos.zy*s + 0.13); vec4 ty = texture2D(uTri, vWPos.xz*s*0.93 + 0.51); vec4 tz = texture2D(uTri, vWPos.xy*s*1.07 + 0.77);
          vec4 t = tx*w.x + ty*w.y + tz*w.z;
          diffuseColor.rgb *= pow(t.rgb, vec3(1.0)) ;
          gH = t.a;
          diffuseColor.rgb *= 0.65 + 0.55*gH;
        }`
      );
      fs = fs.replace(
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
        normal = gPerturb(-vViewPosition, normal, vec2(dFdx(gH), dFdy(gH)) * ${T.bump.toFixed(3)});`
      );
    }
    if (o.weather) {
      const W = o.weather;
      fs = fs.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float gMoss = 0.0; float gWet = 0.0;
        {
          vec3 an = abs(vWN);
          vec2 nuv = an.x > an.z ? vWPos.zy : vWPos.xy;
          if (an.y > an.x && an.y > an.z) nuv = vWPos.xz;
          float n1 = texture2D(uNoise, nuv*0.29).r; float n2 = texture2D(uNoise, nuv*1.7 + 0.37).g;
          float n3 = texture2D(uNoise, vec2(nuv.x*1.3, nuv.y*0.06)).b;
          float hRel = vWPos.y - vBaseY;
          float low = 1.0 - smoothstep(0.0, ${W.mossH.toFixed(3)}, hRel);
          float up = clamp(vWN.y, 0.0, 1.0);
          float m = smoothstep(0.5, 0.74, n1*0.62 + n2*0.38 + low*0.5 + up*${W.mossUp.toFixed(3)} - 0.28 + ${(W.mossAmount ?? 0).toFixed(3)});
          vec3 mossC = mix(vec3(0.05,0.10,0.025), vec3(0.17,0.27,0.06), n2);
          float damp = (1.0 - smoothstep(0.0, 1.2, hRel)) * ${W.damp.toFixed(3)} * (0.4 + n1);
          diffuseColor.rgb *= 1.0 - damp*0.5;
          diffuseColor.rgb *= 1.0 - ${W.stain.toFixed(3)} * smoothstep(0.55, 0.85, n3) * smoothstep(0.5, 3.0, hRel) * 0.55;
          ${
            !W.instanceBase
              ? `float roofAO = 1.0 - 0.46 * smoothstep(2.55, 3.45, hRel) * (1.0 - abs(vWN.y));
                 float baseAO = mix(0.68, 1.0, smoothstep(0.0, 0.42, hRel));
                 float porchAO = (vWPos.z > -5.6 && vWPos.z < -2.6 && hRel < 2.85) ? 0.68 : 1.0;
                 diffuseColor.rgb *= roofAO * baseAO * porchAO;`
              : `float instBaseAO = mix(0.56, 1.0, smoothstep(0.0, 0.55, hRel));
                 // Sombreamento filtrado (dappled) das folhas da copa projetado sobre a madeira embaixo
                 float leafPatch = texture2D(uNoise, vWPos.xz * 0.22 + vec2(hRel * 0.08, -hRel * 0.05)).r * 0.65
                                 + texture2D(uNoise, vWPos.xz * 0.62 + vec2(hRel * 0.14)).g * 0.35;
                 float canopyDapple = mix(1.0, mix(0.54, 1.0, smoothstep(0.32, 0.78, leafPatch)), smoothstep(0.35, 2.2, hRel));
                 diffuseColor.rgb *= instBaseAO * canopyDapple;`
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, mossC, m * 0.88);
          gMoss = m;
          ${
            W.wet
              ? `{ float ds = abs(vWPos.z - streamZ(vWPos.x)); float hw = streamHalfW(vWPos.x);
                 gWet = (1.0 - smoothstep(hw+0.6, hw+2.6, ds)) * (1.0 - smoothstep(0.0, 0.7, vWPos.y - waterY(vWPos.x)));
                 diffuseColor.rgb *= 1.0 - gWet*0.42; }`
              : ""
          }
        }`
      );
      fs = fs.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.96, gMoss);
        roughnessFactor = mix(roughnessFactor, 0.16, gWet*(1.0-gMoss));`
      );
    }
    if (o.flat === false) fs = FIX_FACE(fs);
    shader.vertexShader = vs;
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => JSON.stringify(o, (k, v) => (k === "tex" ? undefined : v));
  return mat;
}

/* ----------------------------- construtores ----------------------------- */
export function pbrMaterial(
  name: string,
  cls: MaterialRecord["cls"],
  set: PBRSet,
  metersPerTile: number,
  opts: { normalScale?: number; roughness?: number; side?: THREE.Side; viewDist?: number; color?: number; vertexColors?: boolean } = {}
) {
  const m = new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normalMap,
    roughnessMap: set.roughnessMap,
    aoMap: set.aoMap ?? undefined,
    roughness: opts.roughness ?? 1,
    metalness: 0,
    side: opts.side ?? THREE.FrontSide,
    color: opts.color ?? 0xffffff,
    vertexColors: opts.vertexColors ?? false,
  });
  m.normalMap = set.normalMap;
  m.normalScale.set(opts.normalScale ?? 1, opts.normalScale ?? 1);
  m.name = name;
  MATERIAL_REGISTRY.push({ name, cls, material: m, set, metersPerTile, viewDist: opts.viewDist ?? 6 });
  return m;
}

/* ------------------------------ terreno ------------------------------- */
export function terrainMaterial(
  tex: { grass: PBRSet; dirt: PBRSet; mud: PBRSet; pebble: PBRSet; rock: PBRSet; forest: PBRSet },
  stampTex?: THREE.DataTexture,
  stampOrigin: [number, number] = [-50, -50],
  stampSize = 100
) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  m.name = "terreno-splat";
  const fallbackStamp = stampTex ?? (() => {
    const d = new Uint8Array([0, 0, 0, 0]);
    const t = new THREE.DataTexture(d, 1, 1, THREE.RGBAFormat);
    t.needsUpdate = true;
    return t;
  })();
  m.onBeforeCompile = (shader) => {
    shader.uniforms.tGrass = { value: tex.grass.map };
    shader.uniforms.tDirt = { value: tex.dirt.map };
    shader.uniforms.tMud = { value: tex.mud.map };
    shader.uniforms.tPebble = { value: tex.pebble.map };
    shader.uniforms.tRock = { value: tex.rock.map };
    shader.uniforms.tForest = { value: tex.forest.map };
    shader.uniforms.tNoise = SHARED.uNoise;
    shader.uniforms.tStamp = { value: fallbackStamp };
    shader.uniforms.uStampOrigin = { value: new THREE.Vector2(stampOrigin[0], stampOrigin[1]) };
    shader.uniforms.uStampSize = { value: stampSize };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 aSplat; attribute float aTint; attribute float aForest; attribute float aAO;
        varying vec4 vSplat; varying float vTint; varying float vForest; varying float vAO; varying vec3 vWPos; varying vec3 vWN;`
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vSplat = aSplat; vTint = aTint; vForest = aForest; vAO = aAO; vWPos = (modelMatrix*vec4(transformed,1.0)).xyz; vWN = normalize(mat3(modelMatrix)*objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D tGrass,tDirt,tMud,tPebble,tRock,tForest,tNoise,tStamp;
        uniform vec2 uStampOrigin; uniform float uStampSize;
        varying vec4 vSplat; varying float vTint; varying float vForest; varying float vAO; varying vec3 vWPos; varying vec3 vWN;
        ${STREAM_GLSL} ${PERTURB}
        float gH = 0.5;
        vec4 aT(sampler2D t, vec2 p, float s){
          vec4 a = texture2D(t, p*s);
          vec4 b = texture2D(t, mat2(0.8,0.6,-0.6,0.8)*p*s*0.37 + 17.3);
          float w = texture2D(tNoise, p*0.017).r;
          return mix(a, b, smoothstep(0.32, 0.68, w));
        }`
      )
      .replace(
        "#include <map_fragment>",
        `
        vec2 p = vWPos.xz;
        float viewD = length(vViewPosition);
        float nearD = 1.0 - smoothstep(1.2, 9.5, viewD);
        vec4 g = vSplat.x > 0.015 ? aT(tGrass, p, 0.85) : vec4(0.0, 0.0, 0.0, 0.5);
        vec4 d = vSplat.y > 0.015 ? texture2D(tDirt, p * 0.95) : vec4(0.0, 0.0, 0.0, 0.5);
        vec4 mu = vSplat.z > 0.015 ? texture2D(tMud, p * 0.90) : vec4(0.0, 0.0, 0.0, 0.5);
        vec4 pb = vSplat.w > 0.015 ? texture2D(tPebble, p * 1.35) : vec4(0.0, 0.0, 0.0, 0.5);
        vec4 hh = vSplat*1.25 + vec4(g.a, d.a, mu.a, pb.a)*0.5;
        float mx = max(max(hh.x,hh.y), max(hh.z,hh.w));
        vec4 w = max(hh - (mx - 0.3), 0.0); w /= max(w.x+w.y+w.z+w.w, 1e-5);
        vec3 col = g.rgb*w.x + d.rgb*w.y + mu.rgb*w.z + pb.rgb*w.w;
        gH = dot(w, vec4(g.a, d.a, mu.a, pb.a));
        // chão de floresta (ambientCG): folhas, musgo e raízes — só amostra na mata!
        float fW = 0.0;
        if (vForest > 0.02) {
          vec4 fl = aT(tForest, p, 0.92);
          fW = clamp(vForest * 1.15 - w.z * 0.7 - w.w * 0.6 + (fl.a - 0.5) * 0.35, 0.0, 1.0);
          fW = smoothstep(0.12, 0.8, fW);
          col = mix(col, fl.rgb * 0.92, fW); gH = mix(gH, fl.a, fW);
        }
        // rocha por inclinação (triplanar só em trechos inclinados!)
        float rockW = smoothstep(0.80, 0.58, vWN.y);
        if (rockW > 0.01) {
          vec3 tw = pow(abs(vWN), vec3(4.0)); tw /= max(tw.x+tw.y+tw.z, 1e-5);
          vec4 rx = texture2D(tRock, vWPos.zy*0.72), ry = texture2D(tRock, vWPos.xz*0.68+0.3), rz = texture2D(tRock, vWPos.xy*0.76+0.6);
          vec4 rk = rx*tw.x + ry*tw.y + rz*tw.z;
          col = mix(col, rk.rgb, rockW); gH = mix(gH, rk.a, rockW);
        }
        // Micro-detalhe de alta frequência para escala de caracol (~14 cm) próximo à câmera
        if (nearD > 0.01) {
          vec2 mp = mat2(0.82, -0.57, 0.57, 0.82) * p;
          vec4 det = fW > 0.45 ? texture2D(tForest, mp * 3.6) : (w.w > 0.35 ? texture2D(tPebble, mp * 4.4) : texture2D(tDirt, mp * 4.2));
          float grain = texture2D(tNoise, p * 5.8).r * 0.6 + texture2D(tNoise, p * 19.5).g * 0.4 - 0.5;
          float detLum = dot(det.rgb, vec3(0.3, 0.59, 0.11));
          float relief = (det.a - 0.5) * 0.65 + (detLum - 0.45) * 0.35 + grain * 0.28;
          col *= clamp(1.0 + relief * nearD * 0.55, 0.68, 1.34);
          gH = clamp(gH + relief * nearD * 0.42, 0.0, 1.0);
        }
        // variação macro (evita repetição)
        float mac = texture2D(tNoise, p*0.0125).g;
        float mac2 = texture2D(tNoise, p*0.047 + 0.5).r;
        col *= 0.78 + 0.5*mac;
        col *= mix(vec3(1.0), vec3(1.22,1.1,0.72), smoothstep(0.45,0.75,mac2)*w.x*0.7);
        col *= 0.88 + 0.25*vTint;
        // umidade perto do riacho e na lama úmida
        float ds = abs(vWPos.z - streamZ(vWPos.x)); float hw = streamHalfW(vWPos.x);
        float wet = (1.0 - smoothstep(hw+0.4, hw+3.2, ds)) * (1.0 - smoothstep(0.0, 0.55, vWPos.y - waterY(vWPos.x)));
        float mudWet = w.z * (1.0 - fW) * (1.0 - smoothstep(0.30, 0.72, gH));
        // marcas dinâmicas dos caracóis (rastro de muco, poças e impactos)
        vec2 suv = (p - uStampOrigin) / uStampSize;
        float inS = step(0.0, suv.x)*step(suv.x, 1.0)*step(0.0, suv.y)*step(suv.y, 1.0);
        vec4 stmp = texture2D(tStamp, clamp(suv, 0.0, 1.0)) * inS;
        wet = clamp(wet + stmp.g * 0.9 + mudWet * 0.55, 0.0, 1.0);
        col = mix(col, vec3(0.09, 0.16, 0.05), clamp(stmp.b * 0.85, 0.0, 0.85));
        col *= 1.0 - 0.34*wet - stmp.r * 0.28;
        col *= mix(0.40, 1.0, vAO);
        diffuseColor.rgb *= col * vec3(1.06, 1.04, 0.98);
        float gWetMud = w.z; float gWetAll = wet;
        `
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `float roughnessFactor = roughness;
         roughnessFactor = dot(w, vec4(0.90, 0.88, mix(0.11, 0.34, smoothstep(0.32,0.65,gH)), 0.46));
         roughnessFactor = mix(roughnessFactor, 0.93, fW);
         roughnessFactor = mix(roughnessFactor, 0.86, rockW*0.5);
         roughnessFactor = mix(roughnessFactor, 0.14, gWetAll*0.88);`
      )
      .replace(
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
         normal = gPerturb(-vViewPosition, normal, vec2(dFdx(gH), dFdy(gH)) * mix(0.55, 1.35, nearD));`
      );
  };
  return m;
}

/* ------------------------------- folhagem ------------------------------ */
export function foliageMaterial(map: THREE.Texture, opts: { alphaTest?: number; trans?: number; sway?: number; roughness?: number; tintDark?: number } = {}) {
  // MeshLambertMaterial evita o blowout especular Fresnel GGX branco/bege em folhas DoubleSide contra o sol
  // e reduz drasticamente o custo por pixel na GPU (2x mais leve que PBR completo).
  const m = new THREE.MeshLambertMaterial({
    map,
    side: THREE.DoubleSide,
    alphaTest: opts.alphaTest ?? 0.3,
    vertexColors: true,
  });
  const sway = opts.sway ?? 1;
  const trans = opts.trans ?? 0.35;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uTime; varying float vHgt; varying vec3 vFolWP;`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 ip = instanceMatrix[3].xyz;
          #else
            vec3 ip = vec3(0.0);
          #endif
          float ph = ip.x*0.37 + ip.z*0.53;
          float k = clamp(position.y*0.05, 0.0, 1.0);
          float w1 = sin(uTime*1.3 + ph + position.x*0.9 + position.z*0.7);
          float w2 = sin(uTime*2.7 + ph*1.7 + position.y*1.3 + position.x*2.1);
          transformed.x += (w1*0.07 + w2*0.03) * ${sway.toFixed(2)} * (0.25 + k*1.2);
          transformed.z += (w1*0.04 + w2*0.04) * ${sway.toFixed(2)} * (0.25 + k*1.2);
          vHgt = position.y;
          vFolWP = ip + transformed;
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vHgt; varying vec3 vFolWP;`)
      .replace(
        "#include <alphatest_fragment>",
        `#include <alphatest_fragment>
        float canopyAO = clamp(0.40 + vHgt * 0.085, 0.36, 1.0);
        // Micro-variação orgânica de cor entre galhos e alturas (elimina verde chapado uniforme)
        float varHue = sin(vFolWP.x * 0.42 + vFolWP.z * 0.37) * cos(vFolWP.y * 0.55 - vFolWP.x * 0.21);
        vec3 leafShift = mix(vec3(0.86, 0.96, 1.06), vec3(1.14, 1.02, 0.78), varHue * 0.5 + 0.5);
        diffuseColor.rgb *= canopyAO * leafShift;`
      )
      .replace(
        "#include <lights_lambert_pars_fragment>",
        `varying vec3 vViewPosition;
        struct LambertMaterial {
          vec3 diffuseColor;
          float specularStrength;
        };
        void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
          float rawNL = dot( geometryNormal, directLight.direction );
          // Difusão cinematográfica: sol dourado quente nas faces iluminadas + translucidez clorofila
          float wrapNL = clamp( ( rawNL + 0.52 ) / 1.52, 0.0, 1.0 );
          float backNL = clamp( ( -rawNL + 0.25 ) / 1.25, 0.0, 1.0 );
          float viewSun = pow( clamp( dot( geometryViewDir, -directLight.direction ), 0.0, 1.0 ), 3.0 );
          vec3 frontIrr = wrapNL * 0.76 * directLight.color * vec3( 1.06, 0.97, 0.84 );
          vec3 sssIrr = ( backNL * 0.16 + viewSun * 0.30 * ${trans.toFixed(2)} ) * directLight.color * vec3( 0.72, 1.08, 0.30 );
          reflectedLight.directDiffuse += ( frontIrr + sssIrr ) * BRDF_Lambert( material.diffuseColor );
        }
        void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
          // Sombras indiretas ligeiramente frias/esmeralda para profundidade cinematográfica
          reflectedLight.indirectDiffuse += irradiance * vec3( 0.74, 0.90, 1.02 ) * BRDF_Lambert( material.diffuseColor );
        }
        #define RE_Direct RE_Direct_Lambert
        #define RE_IndirectDiffuse RE_IndirectDiffuse_Lambert`
      );
  };
  m.customProgramCacheKey = () => `fol_v5_cine_${sway}_${trans}`;
  MATERIAL_REGISTRY.push({ name: "folhagem", cls: "folha", material: m, metersPerTile: 1.2, viewDist: 8 });
  return m;
}

export function grassMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uTime; varying float vTip; varying vec2 vGrassUv;`)
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec3 ip = instanceMatrix[3].xyz;
          #else
            vec3 ip = vec3(0.0);
          #endif
          float distFade = smoothstep(54.0, 32.0, length(ip - cameraPosition));
          float hk = position.y * position.y;
          float ph = ip.x*0.31 + ip.z*0.47;
          transformed.x += (sin(uTime*1.7 + ph) * 0.06 + sin(uTime*3.1 + ph*2.3)*0.02) * hk * 1.8 * distFade;
          transformed.z += (sin(uTime*1.3 + ph*1.3) * 0.04) * hk * 1.8 * distFade;
          transformed *= distFade;
          vTip = clamp(position.y, 0.0, 1.0);
          vGrassUv = uv;
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vTip; varying vec2 vGrassUv;`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float rootAO = mix(0.24, 1.0, smoothstep(0.0, 0.58, vTip));
        float rib = 1.0 - 0.18 * exp(-abs(vGrassUv.x - 0.5) * 14.0);
        float stria = 0.86 + 0.16 * sin(vGrassUv.x * 26.0) + 0.06 * cos(vGrassUv.y * 42.0);
        diffuseColor.rgb *= rootAO * rib * stria;`
      )
      .replace(
        "#include <lights_lambert_pars_fragment>",
        `varying vec3 vViewPosition;
        struct LambertMaterial {
          vec3 diffuseColor;
          float specularStrength;
        };
        void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
          float rawNL = dot( geometryNormal, directLight.direction );
          float wrapNL = clamp( ( rawNL + 0.55 ) / 1.55, 0.0, 1.0 );
          float backNL = clamp( ( -rawNL + 0.30 ) / 1.30, 0.0, 1.0 );
          float viewSun = pow( clamp( dot( geometryViewDir, -directLight.direction ), 0.0, 1.0 ), 3.0 );
          vec3 frontIrr = wrapNL * 0.72 * directLight.color;
          vec3 sssIrr = ( backNL * 0.18 + viewSun * 0.24 ) * directLight.color * vec3( 0.66, 1.08, 0.34 );
          reflectedLight.directDiffuse += ( frontIrr + sssIrr ) * BRDF_Lambert( material.diffuseColor );
        }
        void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
          reflectedLight.indirectDiffuse += irradiance * 0.92 * BRDF_Lambert( material.diffuseColor );
        }
        #define RE_Direct RE_Direct_Lambert
        #define RE_IndirectDiffuse RE_IndirectDiffuse_Lambert`
      );
  };
  m.customProgramCacheKey = () => "grass_v4_lambert";
  return m;
}
