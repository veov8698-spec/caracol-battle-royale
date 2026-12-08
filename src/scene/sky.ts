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

export function farTerrainMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = SHARED.uTime;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP2;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWP2 = (modelMatrix*vec4(transformed,1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWP2; uniform float uTime;\n${NOISE_GLSL}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          vec2 q = vWP2.xz*0.0022 + vec2(uTime*0.004, uTime*0.0015);
          float cs = fbm5(q*1.4);
          float sh = smoothstep(0.45, 0.68, cs);
          diffuseColor.rgb *= mix(0.55, 1.08, sh);
          float can = fbm5(vWP2.xz*0.055) * 0.6 + fbm5(vWP2.xz*0.21)*0.4;
          diffuseColor.rgb *= 0.65 + 0.7*can;
        }`
      );
  };
  return m;
}
