// Áudio procedural (WebAudio) + falas reais do narrador tático embutidas.
import { KillCalloutId, settings } from "./store";

import cleanShotUrl from "../assets/sfx/clean_shot.mp3";
import doubleKillUrl from "../assets/sfx/double_kill.mp3";
import firstBloodUrl from "../assets/sfx/first_blood.mp3";
import headshotUrl from "../assets/sfx/headshot.mp3";
import hostileDownUrl from "../assets/sfx/hostile_down.mp3";
import longRangeUrl from "../assets/sfx/long_range.mp3";
import oneShotUrl from "../assets/sfx/one_shot.mp3";
import precisionKillUrl from "../assets/sfx/precision_kill.mp3";
import quadKillUrl from "../assets/sfx/quad_kill.mp3";
import sniperEliminatedUrl from "../assets/sfx/sniper_eliminated.mp3";
import targetEliminatedUrl from "../assets/sfx/target_eliminated.mp3";
import tripleKillUrl from "../assets/sfx/triple_kill.mp3";

export type VoiceCueId = KillCalloutId;

const VOICE_URLS: Record<VoiceCueId, string> = {
  first_blood: firstBloodUrl,
  headshot: headshotUrl,
  double_kill: doubleKillUrl,
  triple_kill: tripleKillUrl,
  quad_kill: quadKillUrl,
  one_shot: oneShotUrl,
  long_range: longRangeUrl,
  sniper_eliminated: sniperEliminatedUrl,
  precision_kill: precisionKillUrl,
  clean_shot: cleanShotUrl,
  hostile_down: hostileDownUrl,
  target_eliminated: targetEliminatedUrl,
};

let ctx: AudioContext | null = null;
let master: GainNode;
let voiceBus: GainNode;
let noiseBuf: AudioBuffer;
let rollGain: GainNode;
let rollFilter: BiquadFilterNode;

const voiceBuffers = new Map<VoiceCueId, AudioBuffer>();
const voiceLoading = new Map<VoiceCueId, Promise<AudioBuffer | null>>();
const cueCooldown = new Map<VoiceCueId, number>();
let activeVoiceSrc: AudioBufferSourceNode | null = null;
let voiceQueue: VoiceCueId[] = [];
let voicePlaying = false;

async function decodeVoice(id: VoiceCueId): Promise<AudioBuffer | null> {
  if (voiceBuffers.has(id)) return voiceBuffers.get(id)!;
  if (voiceLoading.has(id)) return voiceLoading.get(id)!;
  if (!ctx) return null;
  const p = fetch(VOICE_URLS[id])
    .then((r) => r.arrayBuffer())
    .then((ab) => ctx!.decodeAudioData(ab))
    .then((buf) => {
      voiceBuffers.set(id, buf);
      return buf;
    })
    .catch(() => null);
  voiceLoading.set(id, p);
  return p;
}

function preloadVoices() {
  (Object.keys(VOICE_URLS) as VoiceCueId[]).forEach((id) => {
    void decodeVoice(id);
  });
}

function playNextVoice() {
  if (!ctx || !settings.announcer) {
    voiceQueue.length = 0;
    voicePlaying = false;
    return;
  }
  const next = voiceQueue.shift();
  if (!next) {
    voicePlaying = false;
    return;
  }
  voicePlaying = true;
  void decodeVoice(next).then((buf) => {
    if (!ctx || !buf) {
      // fallback HTMLAudioElement se WebAudio falhar
      try {
        const el = new Audio(VOICE_URLS[next]);
        el.volume = 0.9;
        el.onended = () => playNextVoice();
        void el.play().catch(() => playNextVoice());
      } catch {
        playNextVoice();
      }
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(voiceBus);
    activeVoiceSrc = src;
    src.onended = () => {
      if (activeVoiceSrc === src) activeVoiceSrc = null;
      setTimeout(playNextVoice, 70);
    };
    try {
      src.start();
    } catch {
      playNextVoice();
    }
  });
}

export function initAudio() {
  if (ctx) {
    if (ctx.state === "suspended") void ctx.resume();
    return;
  }
  try {
    ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
  } catch {
    return;
  }
  master = ctx.createGain();
  master.gain.value = 0.56;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 18;
  comp.ratio.value = 5;
  master.connect(comp);
  comp.connect(ctx.destination);

  // Canal dedicado ao narrador (presença forte + corte limpo acima dos tiros)
  voiceBus = ctx.createGain();
  voiceBus.gain.value = 1.05;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 95;
  const pres = ctx.createBiquadFilter();
  pres.type = "peaking";
  pres.frequency.value = 2700;
  pres.Q.value = 1.1;
  pres.gain.value = 3.2;
  const vComp = ctx.createDynamicsCompressor();
  vComp.threshold.value = -18;
  vComp.ratio.value = 4;
  voiceBus.connect(hp);
  hp.connect(pres);
  pres.connect(vComp);
  vComp.connect(ctx.destination);

  // Buffer de ruído filtrado (só usado pontualmente com limite de polifonia para zero chiado contínuo)
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

  rollFilter = ctx.createBiquadFilter();
  rollFilter.type = "lowpass";
  rollFilter.frequency.value = 180;
  rollGain = ctx.createGain();
  rollGain.gain.value = 0;
  rollFilter.connect(rollGain);
  rollGain.connect(master);

  preloadVoices();
}

let activeNoiseVoices = 0;
let rollSrc: AudioBufferSourceNode | null = null;

function noise(dur: number, type: BiquadFilterType, f0: number, f1: number, vol: number, q = 1, delay = 0) {
  if (!ctx || activeNoiseVoices >= 8 || vol < 0.01) return;
  activeNoiseVoices++;
  const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.playbackRate.value = 0.85 + Math.random() * 0.3;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(Math.max(20, f0), t);
  f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(Math.max(0.0006, vol), t);
  g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  s.connect(f);
  f.connect(g);
  g.connect(master);
  s.onended = () => {
    activeNoiseVoices = Math.max(0, activeNoiseVoices - 1);
  };
  s.start(t, Math.random());
  s.stop(t + dur + 0.06);
}

function tone(f0: number, f1: number, dur: number, vol: number, type: OscillatorType = "sine", delay = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(Math.max(20, f0), t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(Math.max(0.0006, vol), t);
  g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + dur + 0.06);
}

export const sfx = {
  announce(id: VoiceCueId, interrupt = false) {
    if (!settings.announcer) return;
    initAudio();
    if (interrupt && activeVoiceSrc) {
      try {
        activeVoiceSrc.onended = null;
        activeVoiceSrc.stop();
      } catch {
        /* ignore */
      }
      activeVoiceSrc = null;
      voiceQueue.length = 0;
      voicePlaying = false;
    }
    if (voiceQueue.length >= 2) voiceQueue.shift();
    voiceQueue.push(id);
    if (!voicePlaying) playNextVoice();
  },

  cue(id: VoiceCueId, cooldownMs = 4000) {
    if (!settings.announcer) return;
    const now = performance.now();
    if (now - (cueCooldown.get(id) ?? 0) < cooldownMs) return;
    cueCooldown.set(id, now);
    this.announce(id, false);
  },

  shot(type: string, vol = 1) {
    switch (type) {
      case "sniper":
        // Estalo supersônico + grave pesado no peito + ferrolho + eco na floresta
        noise(0.04, "highpass", 4200, 1800, 0.95 * vol);
        noise(0.42, "lowpass", 6500, 140, 1.15 * vol);
        tone(175, 32, 0.38, 1.05 * vol, "triangle");
        tone(95, 28, 0.45, 0.7 * vol, "sine");
        noise(1.15, "bandpass", 780, 180, 0.28 * vol, 0.8, 0.07);
        noise(0.08, "bandpass", 2400, 1100, 0.25 * vol, 2.5, 0.28);
        tone(420, 260, 0.06, 0.16 * vol, "square", 0.34);
        break;
      case "shotgun":
        // Explosão de boca encorpada + estalo seco + pump metálico
        noise(0.05, "highpass", 3400, 1400, 0.85 * vol);
        noise(0.46, "lowpass", 4200, 95, 1.2 * vol);
        tone(135, 28, 0.34, 1.05 * vol, "triangle");
        noise(0.85, "bandpass", 650, 160, 0.22 * vol, 0.7, 0.06);
        noise(0.06, "bandpass", 2200, 1300, 0.25 * vol, 3, 0.3);
        noise(0.06, "bandpass", 2600, 1600, 0.22 * vol, 3, 0.44);
        break;
      case "mg":
        // Cadência rotativa agressiva com mordida metálica
        noise(0.03, "highpass", 3800, 2000, 0.55 * vol);
        noise(0.14, "lowpass", 5200, 260, 0.85 * vol);
        tone(220, 58, 0.095, 0.6 * vol, "sawtooth");
        tone(110, 42, 0.1, 0.45 * vol, "triangle");
        break;
      default:
        // Rifle tático nítido com snap de câmara + cauda curta de floresta
        noise(0.035, "highpass", 4000, 1800, 0.65 * vol);
        noise(0.22, "lowpass", 5800, 220, 0.92 * vol);
        tone(185, 48, 0.14, 0.72 * vol, "sawtooth");
        tone(105, 36, 0.16, 0.45 * vol, "sine");
        noise(0.45, "bandpass", 920, 260, 0.14 * vol, 0.9, 0.05);
    }
  },

  casing() {
    const f = 3400 + Math.random() * 2400;
    tone(f, f * 0.92, 0.08, 0.055, "triangle", 0.18 + Math.random() * 0.12);
    tone(f * 1.45, f * 1.38, 0.05, 0.03, "sine", 0.25 + Math.random() * 0.14);
  },

  impact(kind: "flesh" | "rock" | "mud" | "shell" | "wood" = "mud") {
    if (kind === "shell") {
      // Ricochete blindado/calcificado satisfatório
      noise(0.08, "bandpass", 3800, 1600, 0.55, 2.5);
      tone(1550 + Math.random() * 500, 620, 0.11, 0.26, "triangle");
      tone(2900 + Math.random() * 700, 1100, 0.09, 0.14, "sine", 0.015);
    } else if (kind === "flesh") {
      // Impacto gelatinoso/úmido bem satisfatório (corpo mole + espirro de líquido)
      noise(0.16, "bandpass", 950, 240, 0.85, 2.2);
      noise(0.24, "bandpass", 1600, 520, 0.42, 3.6, 0.02);
      tone(165, 46, 0.14, 0.58, "sine");
      tone(420, 140, 0.07, 0.22, "triangle", 0.01);
    } else if (kind === "wood") {
      noise(0.11, "bandpass", 1400, 420, 0.5, 1.8);
      tone(260, 110, 0.07, 0.3, "triangle");
    } else if (kind === "rock") {
      noise(0.1, "bandpass", 3100, 1400, 0.45, 2.2);
      tone(980, 420, 0.06, 0.14, "triangle");
    } else {
      noise(0.15, "lowpass", 950, 180, 0.45);
    }
  },

  hitTick(zone: "body" | "head" | "shell", kill: boolean) {
    if (zone === "shell") {
      // Som abafado de armadura/casco resistente
      tone(680, 460, 0.055, 0.22, "triangle");
      noise(0.03, "highpass", 3200, 2200, 0.16);
    } else if (zone === "head") {
      // Estalo crítico satisfatório na cabeça
      tone(1480, 2200, 0.055, 0.32, "triangle");
      tone(340, 110, 0.12, 0.42, "sine");
      noise(0.07, "bandpass", 2600, 900, 0.38, 2.4);
    } else {
      // Confirmação tática úmida no corpo mole
      tone(920, 620, 0.045, 0.24, "triangle");
      noise(0.05, "bandpass", 1500, 650, 0.22, 2.6);
    }
    if (kill) {
      // Impacto sub-grave brutal de confirmação de abate
      tone(120, 28, 0.36, 0.72, "sine");
      tone(780, 1180, 0.09, 0.22, "triangle", 0.015);
      noise(0.18, "lowpass", 1800, 140, 0.42);
    }
  },

  curlDeath() {
    // Som úmido visceral do caracol se encolhendo e espirrando líquido ao morrer
    noise(0.38, "bandpass", 650, 1800, 0.48, 3.4);
    noise(0.55, "bandpass", 1200, 280, 0.42, 2.5, 0.08);
    tone(220, 65, 0.35, 0.35, "sine");
  },

  ads(enter: boolean) {
    if (enter) {
      noise(0.045, "bandpass", 2800, 1600, 0.16, 3);
      tone(520, 740, 0.04, 0.08, "sine");
    } else {
      noise(0.04, "bandpass", 1800, 1100, 0.12, 3);
      tone(640, 440, 0.04, 0.06, "sine");
    }
  },

  squelch() {
    noise(0.22, "bandpass", 420, 1300, 0.28, 4);
  },

  crack() {
    noise(0.5, "highpass", 4200, 800, 0.85);
    noise(0.75, "lowpass", 1200, 90, 0.85);
    tone(95, 28, 0.52, 0.78);
  },

  thud(power = 1) {
    noise(0.25, "lowpass", 600, 80, 0.6 * power);
    tone(90, 35, 0.2, 0.5 * power);
  },

  croak(vol = 0.5) {
    tone(150, 95, 0.13, 0.22 * vol, "sawtooth");
    tone(175, 105, 0.12, 0.2 * vol, "sawtooth", 0.16);
    noise(0.2, "bandpass", 420, 260, 0.1 * vol, 4);
  },

  click() {
    tone(1800, 900, 0.03, 0.15, "square");
    noise(0.03, "highpass", 5000, 4000, 0.15);
  },

  reload(step: number) {
    noise(0.05, "bandpass", 2500, 1500, 0.3, 3, step);
    tone(300, 150, 0.06, 0.2, "square", step);
  },

  retract() {
    noise(0.5, "bandpass", 300, 1400, 0.4, 3);
    tone(160, 380, 0.35, 0.12, "sine");
  },

  rollLevel(speed01: number, grounded: boolean) {
    if (!ctx) return;
    const v = grounded && speed01 > 0.08 ? Math.min(1, speed01) : 0;
    if (v > 0 && !rollSrc) {
      rollSrc = ctx.createBufferSource();
      rollSrc.buffer = noiseBuf;
      rollSrc.loop = true;
      rollSrc.connect(rollFilter);
      rollSrc.start();
    } else if (v <= 0 && rollSrc) {
      rollGain.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
      try { rollSrc.stop(ctx.currentTime + 0.08); } catch { /* ignore */ }
      rollSrc = null;
      return;
    }
    if (rollSrc) {
      rollGain.gain.setTargetAtTime(v * 0.08, ctx.currentTime, 0.1);
      rollFilter.frequency.setTargetAtTime(110 + speed01 * 480, ctx.currentTime, 0.1);
    }
  },
};
