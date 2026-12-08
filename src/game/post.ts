import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";

const SpeedShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSpeed: { value: 0 },
    uHurt: { value: 0 },
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uAim: { value: 0 },
    uScopeStyle: { value: 0 }, // 0=nenhum, 1=assault optic, 2=sniper optic, 3=tactical focus
    uScopeRadius: { value: 0.236 },
    uScopeOffset: { value: new THREE.Vector2(0, 0) },
    uSunGlare: { value: 0 },
    uKillFlash: { value: 0 },
    uKillColor: { value: new THREE.Color(1, 0.16, 0.08) },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSpeed;
    uniform float uHurt;
    uniform float uTime;
    uniform float uAspect;
    uniform float uAim;
    uniform float uScopeStyle;
    uniform float uScopeRadius;
    uniform vec2 uScopeOffset;
    uniform float uSunGlare;
    uniform float uKillFlash;
    uniform vec3 uKillColor;
    varying vec2 vUv;

    float hash(float n){ return fract(sin(n)*43758.5453); }

    vec3 sampleBokeh(vec2 uv, float radius) {
      vec3 acc = vec3(0.0);
      vec2 asp = vec2(1.0 / uAspect, 1.0);
      const float GOLDEN = 2.3999632;
      for (int i = 0; i < 8; i++) {
        float fi = float(i) + 0.5;
        float r = sqrt(fi / 8.0) * radius;
        float a = fi * GOLDEN;
        vec2 off = vec2(cos(a), sin(a)) * r * asp;
        acc += texture2D(tDiffuse, clamp(uv + off, 0.002, 0.998)).rgb;
      }
      return acc / 8.0;
    }

    void main(){
      vec2 c = vUv - 0.5;
      float d = length(c * vec2(uAspect, 1.0));
      float edge = smoothstep(0.12, 0.8, d);
      vec3 col;

      // ---- 1) Desfoque radial de velocidade (só executa quando há velocidade) ----
      if (uSpeed > 0.003) {
        float amt = uSpeed * 0.075 * (0.15 + edge);
        col = vec3(0.0);
        for (int i = 0; i < 10; i++) {
          float k = float(i) / 9.0;
          col += texture2D(tDiffuse, vUv - c * amt * k).rgb;
        }
        col /= 10.0;
        float ca = uSpeed * 0.006 * edge;
        col.r = mix(col.r, texture2D(tDiffuse, vUv - c * ca * 2.0).r, 0.5);
        col.b = mix(col.b, texture2D(tDiffuse, vUv + c * ca * 2.0).b, 0.5);
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // ---- 2) Profundidade de Campo (DoF) e Física de Lente Óptica Real ao Mirar ----
      if (uAim > 0.01) {
        vec2 sc = (vUv - 0.5 - uScopeOffset) * vec2(uAspect, 1.0);
        float sd = length(sc);
        if (uScopeStyle > 0.5 && uScopeStyle < 2.5) {
          float R = uScopeRadius;
          float outside = smoothstep(R - 0.004, R + 0.025, sd);
          if (outside > 0.005) {
            float blurR = uAim * (uScopeStyle > 1.5 ? 0.032 : 0.024) * (0.65 + 0.35 * smoothstep(R, R + 0.35, sd));
            vec3 blurred = sampleBokeh(vUv, blurR);
            blurred *= mix(1.0, uScopeStyle > 1.5 ? 0.75 : 0.82, uAim);
            col = mix(col, blurred, outside * uAim);
          } else {
            // Física real de lente de vidro curvo dentro da luneta!
            float normR = clamp(sd / max(R, 0.001), 0.0, 1.0);
            float rim = smoothstep(0.55, 1.0, normR);
            // Distorção de curvatura de vidro + leve dispersão cromática nas bordas da lente
            vec2 radDir = sc / max(sd, 0.0001);
            vec2 refrUv = vUv - radDir * (rim * rim * 0.011 * uAim) / vec2(uAspect, 1.0);
            vec2 disp = radDir * (rim * rim * 0.0032 * uAim) / vec2(uAspect, 1.0);
            vec3 lensCol;
            lensCol.r = texture2D(tDiffuse, clamp(refrUv - disp, 0.002, 0.998)).r;
            lensCol.g = texture2D(tDiffuse, clamp(refrUv, 0.002, 0.998)).g;
            lensCol.b = texture2D(tDiffuse, clamp(refrUv + disp, 0.002, 0.998)).b;
            // Contraste óptico cristalino + tonalidade sutil de revestimento multi-layer + sombra de eye-box
            lensCol = mix(lensCol, pow(max(lensCol, vec3(0.0)), vec3(0.97)) * vec3(1.02, 1.045, 1.02), 0.55 * uAim);
            // Sombra de paralaxe da borda interna do tubo da luneta (eye-relief shadow!)
            vec2 eyeOff = sc - uScopeOffset * 2.2;
            float eyeDist = length(eyeOff) / max(R, 0.001);
            float eyeShadow = smoothstep(0.76, 1.05, eyeDist);
            lensCol *= 1.0 - eyeShadow * 0.52 * uAim;
            // Reflexo solar entrando na lente (veiling glare quente + arco verde antirreflexo)
            float glareMask = (0.28 + 0.72 * rim) * uSunGlare * uAim;
            lensCol += vec3(0.28, 0.24, 0.14) * glareMask * 0.55;
            lensCol += vec3(0.05, 0.22, 0.16) * pow(rim, 2.2) * (0.18 + uSunGlare * 0.55) * uAim;
            col = mix(col, lensCol, uAim);
          }
        } else {
          float periph = smoothstep(0.18, 0.58, sd);
          if (periph > 0.01) {
            vec3 blurred = sampleBokeh(vUv, uAim * periph * 0.016);
            col = mix(col, blurred * 0.88, periph * uAim);
          }
        }
      }

      // ---- 3) Linhas de velocidade + vinheta sutil ----
      if (uSpeed > 0.01) {
        float ang = atan(c.y, c.x);
        float seg = floor(ang * 28.0 + uTime * 8.0);
        float ln = step(0.82, hash(seg * 1.37 + floor(uTime * 14.0))) * smoothstep(0.42, 0.75, d);
        col += vec3(0.85, 0.9, 0.8) * ln * uSpeed * 0.09;
      }
      col *= 1.0 - (0.42 * uSpeed + 0.16) * pow(edge, 1.7);

      // ---- 4) Flash de dano no jogador ----
      if (uHurt > 0.005) {
        col = mix(col, col * vec3(1.6, 0.35, 0.3) + vec3(0.12, 0.0, 0.0), uHurt * pow(edge, 1.2) * 0.85);
      }

      // ---- 5) Flash brutal de abate ----
      if (uKillFlash > 0.005) {
        float kca = uKillFlash * 0.009 * edge;
        col.r = mix(col.r, texture2D(tDiffuse, vUv - c * kca * 2.0).r, 0.65);
        col.b = mix(col.b, texture2D(tDiffuse, vUv + c * kca * 2.0).b, 0.65);
        float kEdge = pow(edge, 1.35) * uKillFlash;
        col += uKillColor * kEdge * 0.52;
      }

      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class Post {
  composer: EffectComposer;
  speed: ShaderPass;
  bloom: UnrealBloomPass;
  gtao: GTAOPass | null = null;
  constructor(public renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, w: number, h: number) {
    // Otimizado: HalfFloat sem resolve MSAA pesado + Bloom em meia resolução (75% menos pixels no blur)
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    try {
      this.gtao = new GTAOPass(scene, camera, Math.max(1, w >> 1), Math.max(1, h >> 1));
      this.gtao.output = GTAOPass.OUTPUT.Default;
      this.gtao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.2, thickness: 1.0, scale: 1.1, samples: 10, distanceFallOff: 1, screenSpaceRadius: false });
      this.gtao.enabled = false;
      this.composer.addPass(this.gtao);
    } catch {
      this.gtao = null;
    }
    this.bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(1, w >> 1), Math.max(1, h >> 1)), 0.22, 0.45, 0.92);
    this.composer.addPass(this.bloom);
    this.speed = new ShaderPass(SpeedShader);
    this.composer.addPass(this.speed);
    this.composer.addPass(new OutputPass());
  }
  setSize(w: number, h: number) {
    this.composer.setSize(w, h);
    this.bloom.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.speed.uniforms.uAspect.value = w / h;
  }
  render(dt: number) {
    this.speed.uniforms.uTime.value += dt;
    this.composer.render(dt);
  }
  dispose() {
    this.composer.dispose();
  }
}
