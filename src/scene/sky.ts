import * as THREE from "three";
import { SHARED } from "./materials";
import skyCloudsUrl from "../assets/env/sky_clouds.jpg";

export const SUN_DIR = new THREE.Vector3(-0.7, 0.45, 0.45).normalize();
export const HORIZON = new THREE.Color().setRGB(0.52, 0.62, 0.72);
export const ZENITH = new THREE.Color().setRGB(0.11, 0.29, 0.64);

const NOISE_GLSL = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm5(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*vn(p); p=p*2.03+vec2(7.1,3.7); a*=.5; } return s; }
`;

export function createSky(onEquirectReady?: (tex: THREE.Texture) => void) {
  const loader = new THREE.TextureLoader();
  const skyTex = loader.load(skyCloudsUrl, (tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    onEquirectReady?.(tex);
  });
  skyTex.mapping = THREE.EquirectangularReflectionMapping;
  skyTex.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: {
      uSun: { value: SUN_DIR },
      uTime: SHARED.uTime,
      uHorizon: { value: HORIZON },
      uZenith: { value: ZENITH },
      uSkyTex: { value: skyTex },
      uDisc: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir; uniform vec3 uSun; uniform float uTime; uniform vec3 uHorizon; uniform vec3 uZenith; uniform sampler2D uSkyTex; uniform float uDisc;
      void main(){
        vec3 d = normalize(vDir);
        float mu = max(dot(d, uSun), 0.0);
        // Alinhamento equiretangular 2K ambientCG com sol alinhado ao SUN_DIR (sun_u=0.496, az0=0.409 -> +0.087)
        float az = atan(d.z, d.x) / 6.2831853 + 0.087 + uTime * 0.00035;
        float el = 0.5 + asin(clamp(d.y, -1.0, 1.0)) / 3.14159265;
        vec3 photo = texture2D(uSkyTex, vec2(fract(az), clamp(el, 0.002, 0.998))).rgb;
        // Fallback gradiente enquanto decodifica + blend natural na linha do horizonte
        vec3 grad = mix(uHorizon, uZenith, pow(clamp(d.y, 0.0, 1.0), 0.52));
        float hasPhoto = step(0.001, dot(photo, vec3(1.0)));
        vec3 col = mix(grad, photo * 1.08, hasPhoto);
        float horiz = 1.0 - smoothstep(-0.04, 0.09, d.y);
        col = mix(col, uHorizon * 1.04, horiz * 0.72);
        // Disco solar HDR discreto para refletir nas lentes e água
        float disc = smoothstep(0.99945, 0.99985, mu) * uDisc;
        col += vec3(1.0, 0.9, 0.72) * disc * 38.0;
        col += vec3(1.0, 0.82, 0.56) * pow(mu, 18.0) * 0.35;
        if (d.y < -0.04) col = mix(col, vec3(0.08, 0.11, 0.06), smoothstep(-0.04, -0.3, d.y));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(500, 40, 20), mat);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.name = "ceu";
  return { mesh, mat, skyTex };
}

export function bakeEnvironment(renderer: THREE.WebGLRenderer, sky: ReturnType<typeof createSky>) {
  const s = new THREE.Scene();
  const m = sky.mesh.clone();
  s.add(m);
  const prevDisc = sky.mat.uniforms.uDisc.value;
  sky.mat.uniforms.uDisc.value = 0;
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0, 1, 4000);
  sky.mat.uniforms.uDisc.value = prevDisc;
  pm.dispose();
  return rt.texture;
}

export function bakeEnvironmentFromEquirect(renderer: THREE.WebGLRenderer, tex: THREE.Texture) {
  const pm = new THREE.PMREMGenerator(renderer);
  pm.compileEquirectangularShader();
  const rt = pm.fromEquirectangular(tex);
  pm.dispose();
  return rt.texture;
}

export function farTerrainMaterial(rockMap?: THREE.Texture, grassMap?: THREE.Texture) {
  // fog:false evita dupla névoa lavada nas montanhas — aplicamos perspectiva aérea alpina cinematográfica única!
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED.uTime;
    shader.uniforms.uHorizon = { value: HORIZON };
    shader.uniforms.uHasTex = { value: rockMap && grassMap ? 1 : 0 };
    if (rockMap) shader.uniforms.tFarRock = { value: rockMap };
    if (grassMap) shader.uniforms.tFarGrass = { value: grassMap };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP2; varying vec3 vWN2;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWP2 = (modelMatrix*vec4(transformed,1.0)).xyz; vWN2 = normalize(mat3(modelMatrix)*objectNormal);");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vWP2; varying vec3 vWN2; uniform float uTime; uniform vec3 uHorizon; uniform float uHasTex;
        ${rockMap ? "uniform sampler2D tFarRock;" : ""}
        ${grassMap ? "uniform sampler2D tFarGrass;" : ""}
        ${NOISE_GLSL}`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          vec3 wn = normalize(vWN2);
          float h = vWP2.y;
          float slope = 1.0 - clamp(wn.y, 0.0, 1.0);
          float nMacro = fbm5(vWP2.xz * 0.012);
          float nMid   = fbm5(vWP2.xz * 0.048);
          float nFine  = fbm5(vWP2.xz * 0.16);
          float strata = 0.5 + 0.5 * sin(h * 0.52 + nMacro * 6.5 + nMid * 2.2);

          // Textura real de rocha e mata alpina projetada no espaço do mundo
          vec3 rockTex = vec3(0.55);
          vec3 forestTex = vec3(0.55);
          ${
            rockMap
              ? `vec3 rx = texture2D(tFarRock, vec2(vWP2.z * 0.032, vWP2.y * 0.042)).rgb;
                 vec3 rz = texture2D(tFarRock, vec2(vWP2.x * 0.032, vWP2.y * 0.042)).rgb;
                 vec3 ry = texture2D(tFarRock, vWP2.xz * 0.028).rgb;
                 vec3 bw = abs(wn); bw /= (bw.x + bw.y + bw.z + 1e-4);
                 rockTex = rx * bw.x + ry * bw.y + rz * bw.z;`
              : ""
          }
          ${grassMap ? `forestTex = texture2D(tFarGrass, vWP2.xz * 0.035).rgb;` : ""}

          // Biomas alpinos cinematográficos: floresta profunda -> penhascos de granito -> cristas nevadas
          vec3 deepPine = mix(vec3(0.045, 0.105, 0.055), vec3(0.11, 0.18, 0.075), nMid) * mix(vec3(0.65), forestTex * 1.65, uHasTex * 0.72);
          vec3 granite  = mix(vec3(0.14, 0.15, 0.17), vec3(0.32, 0.29, 0.25), strata * 0.65 + nMid * 0.35) * mix(vec3(0.7), rockTex * 1.75, uHasTex * 0.85);
          granite *= 0.68 + 0.55 * nFine;

          float rockMask = clamp(smoothstep(0.16, 0.44, slope) + smoothstep(32.0, 74.0, h + (nMacro - 0.5) * 26.0) * 0.78, 0.0, 1.0);
          vec3 col = mix(deepPine, granite, rockMask);

          // Bolsões naturais de neve apenas nas cristas e patamares mais altos (nunca parede branca chapada)
          float snowAlt = smoothstep(66.0, 108.0, h + (nMacro - 0.5) * 28.0);
          float snowLedge = smoothstep(0.46, 0.18, slope) * (0.55 + 0.45 * nMid);
          float snowMask = clamp(snowAlt * snowLedge * 1.35, 0.0, 0.92);
          vec3 snowCol = mix(vec3(0.62, 0.72, 0.86), vec3(0.96, 0.92, 0.85), clamp(dot(wn, normalize(vec3(-0.75, 0.45, 0.48))) * 0.5 + 0.5, 0.0, 1.0));
          col = mix(col, snowCol, snowMask);

          // Relevo topográfico cinematográfico: encostas ao sol douradas vs sombras azul-ardósia frias
          vec3 sunD = normalize(vec3(-0.76, 0.38, 0.52));
          float sunFace = clamp(dot(wn, sunD), 0.0, 1.0);
          vec3 sunTint = mix(vec3(0.50, 0.62, 0.82), vec3(1.18, 1.02, 0.84), smoothstep(0.0, 0.75, sunFace));
          // Sombras de nuvens passando suavemente pelas montanhas
          float cloudSh = mix(0.62, 1.08, smoothstep(0.38, 0.68, fbm5(vWP2.xz * 0.0024 + vec2(uTime * 0.002, uTime * 0.0008))));
          col *= sunTint * cloudSh;

          // Perspectiva aérea alpina azul-dourada controlada (preserva textura e contraste das cristas!)
          float dCam = length(vWP2.xz - cameraPosition.xz);
          float aerial = smoothstep(130.0, 560.0, dCam) * (1.0 - smoothstep(45.0, 170.0, h) * 0.35);
          vec3 hazeCol = mix(vec3(0.36, 0.47, 0.62), uHorizon * vec3(0.84, 0.88, 0.94), 0.45);
          diffuseColor.rgb = mix(col, hazeCol, clamp(aerial * 0.54, 0.0, 0.54));
        }`
      );
  };
  m.customProgramCacheKey = () => "far_terrain_cine_v2";
  return m;
}

/** Material cinematográfico texturizado para árvores distantes nas montanhas (substitui esferas/cones lisos) */
export function farFoliageMaterial() {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uHorizon = { value: HORIZON };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFWP; varying vec3 vFWN;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        {
          #ifdef USE_INSTANCING
            mat4 mw = modelMatrix * instanceMatrix;
          #else
            mat4 mw = modelMatrix;
          #endif
          vFWP = (mw * vec4(transformed, 1.0)).xyz;
          vFWN = normalize(mat3(mw) * objectNormal);
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vFWP; varying vec3 vFWN; uniform vec3 uHorizon;\n${NOISE_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          // Textura procedural de aglomerados de folhagem para quebrar silhuetas lisas
          float cl1 = fbm5(vFWP.xz * 0.45 + vec2(vFWP.y * 0.35));
          float cl2 = fbm5(vFWP.xz * 1.35 - vec2(vFWP.y * 0.85));
          float leafTex = mix(0.54, 1.24, cl1 * 0.6 + cl2 * 0.4);
          vec3 wn = normalize(vFWN);
          float sunFace = clamp(dot(wn, normalize(vec3(-0.76, 0.42, 0.50))) * 0.5 + 0.5, 0.0, 1.0);
          vec3 grade = mix(vec3(0.56, 0.68, 0.80), vec3(1.12, 1.00, 0.82), sunFace);
          vec3 col = diffuseColor.rgb * leafTex * grade;
          float dCam = length(vFWP.xz - cameraPosition.xz);
          float aerial = smoothstep(130.0, 560.0, dCam);
          vec3 hazeCol = mix(vec3(0.34, 0.45, 0.60), uHorizon * vec3(0.84, 0.88, 0.94), 0.42);
          diffuseColor.rgb = mix(col, hazeCol, clamp(aerial * 0.56, 0.0, 0.56));
        }`
      );
  };
  m.customProgramCacheKey = () => "far_foliage_cine_v2";
  return m;
}
