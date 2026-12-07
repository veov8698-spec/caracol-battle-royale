import { useEffect, useReducer, useState, type ReactNode } from "react";
import { api, hud, KillCalloutId, settings, WEAPON_NAMES } from "../game/store";

const WEAPONS = ["sniper", "assault", "shotgun", "mg"] as const;
const CALLOUT_TESTS: { id: KillCalloutId; label: string }[] = [
  { id: "first_blood", label: "First Blood" },
  { id: "headshot", label: "Headshot" },
  { id: "one_shot", label: "One Shot" },
  { id: "double_kill", label: "Double Kill" },
  { id: "triple_kill", label: "Triple Kill" },
  { id: "quad_kill", label: "Quad Kill" },
  { id: "long_range", label: "Long Range" },
  { id: "sniper_eliminated", label: "Sniper Elim" },
  { id: "precision_kill", label: "Precision" },
  { id: "clean_shot", label: "Clean Shot" },
];

function Section({ title, open: o = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(o);
  return (
    <div className="border-t border-white/10">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-3 py-1.5 text-[10px] font-semibold tracking-[0.18em] text-lime-200/80 hover:text-lime-100">
        <span>{title}</span>
        <span className="text-white/40">{open ? "−" : "+"}</span>
      </button>
      {open && <div className="px-3 pb-2.5">{children}</div>}
    </div>
  );
}

function Slider({ label, k, min, max, step = 0.1, fmt }: { label: string; k: keyof typeof settings; min: number; max: number; step?: number; fmt?: (v: number) => string }) {
  const [, force] = useReducer((x) => x + 1, 0);
  const v = settings[k] as number;
  return (
    <label className="mb-1.5 grid grid-cols-[88px_1fr] items-center gap-2 text-[11px] text-white/80">
      <span className="truncate">
        {label}: <span className="font-mono text-lime-200">{fmt ? fmt(v) : v.toFixed(1)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={v}
        onChange={(e) => {
          (settings as any)[k] = parseFloat(e.target.value);
          force();
        }}
        className="h-1 w-full cursor-pointer accent-lime-400"
      />
    </label>
  );
}

function Toggle({ label, k }: { label: string; k: keyof typeof settings }) {
  const [, force] = useReducer((x) => x + 1, 0);
  const v = settings[k] as boolean;
  return (
    <button
      onClick={() => {
        (settings as any)[k] = !v;
        force();
      }}
      className={`flex items-center justify-between rounded border px-2 py-1 text-left text-[10px] tracking-wide transition ${v ? "border-lime-400/60 bg-lime-400/10 text-lime-100" : "border-white/15 bg-black/20 text-white/50"}`}
    >
      <span>{label}</span>
      <span className={`ml-1 h-1.5 w-1.5 rounded-full ${v ? "bg-lime-400" : "bg-white/25"}`} />
    </button>
  );
}

function Btn({ children, onClick, tone = "default" }: { children: ReactNode; onClick: () => void; tone?: "default" | "danger" | "accent" }) {
  const t = tone === "danger" ? "border-red-400/40 text-red-200 hover:bg-red-500/15" : tone === "accent" ? "border-lime-400/50 text-lime-100 hover:bg-lime-400/15" : "border-white/20 text-white/85 hover:bg-white/10";
  return (
    <button onClick={onClick} className={`rounded border bg-black/30 px-2 py-1 text-[10.5px] font-medium tracking-wide transition active:scale-[0.97] ${t}`}>
      {children}
    </button>
  );
}

export default function DevPanel({ tick }: { tick: number }) {
  void tick;
  const [, force] = useReducer((x) => x + 1, 0);
  // Começa recolhido para deixar a câmera limpa e imersiva (aperte P ou clique para abrir!)
  const [collapsed, setCollapsed] = useState(true);
  const [target, setTarget] = useState(1);
  const cur = hud.snails[hud.controlled];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "SELECT") return;
      if (e.code === "KeyP" && !e.repeat) setCollapsed((c) => !c);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="pointer-events-auto w-[272px] overflow-hidden rounded-md border border-white/10 bg-[#080d08]/75 text-white shadow-xl backdrop-blur-md">
      <button onClick={() => setCollapsed(!collapsed)} className="flex w-full items-center justify-between px-3 py-1.5 text-[10px] font-semibold tracking-[0.2em] text-white/70 hover:text-white">
        <span>PAINEL DE TESTES (P)</span>
        <span>{collapsed ? "▾" : "▴"}</span>
      </button>
      {!collapsed && (
        <div className="max-h-[calc(100vh-205px)] overflow-y-auto overscroll-contain text-[11px] [scrollbar-color:#4d6b2a_transparent] [scrollbar-width:thin]">
          <div className="space-y-1.5 px-3 pb-2.5 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-white/60">Caracol:</span>
              <span className="font-semibold">{cur ? `${cur.name} · ${cur.model}` : "—"}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-white/60">Arma:</span>
              <select
                value={hud.weapon}
                onChange={(e) => {
                  api.setWeapon(e.target.value);
                  force();
                }}
                className="flex-1 rounded border border-white/15 bg-black/50 px-1.5 py-1 text-[11px] text-white outline-none"
              >
                {WEAPONS.map((w, i) => (
                  <option key={w} value={w}>
                    {i + 1} · {WEAPON_NAMES[w]}
                  </option>
                ))}
              </select>
            </div>
            <Slider label="Velocidade" k="speed" min={0.3} max={3} />
            <Slider label="Impulso" k="impulse" min={0.3} max={3} />
            <Slider label="Gravidade" k="gravity" min={0.2} max={2.5} />
            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <Btn onClick={() => api.restart()}>Reiniciar Personagem</Btn>
              <Btn onClick={() => api.restartTargets()}>Reiniciar Alvos</Btn>
            </div>
          </div>

          <Section title="SELECIONAR CARACOL" open>
            <div className="space-y-1">
              {hud.snails.map((s, i) => (
                <button
                  key={s.name}
                  onClick={() => {
                    api.select(i);
                    force();
                  }}
                  className={`grid w-full grid-cols-[1fr_auto] items-center gap-x-2 rounded border px-2 py-1 text-left transition ${i === hud.controlled ? "border-lime-400/70 bg-lime-400/10" : "border-white/10 bg-black/20 hover:bg-white/5"}`}
                >
                  <span className="flex items-center gap-1.5 text-[10.5px] font-semibold">
                    <span className={`h-1.5 w-1.5 rounded-full ${s.alive ? "bg-lime-400" : "bg-red-500"}`} />
                    {s.name}
                    <span className="font-normal text-white/40">{s.model}</span>
                  </span>
                  <span className="font-mono text-[9px] text-white/50">{s.state}</span>
                  <span className="col-span-2 mt-0.5 h-[3px] overflow-hidden rounded bg-white/10">
                    <span className="block h-full bg-gradient-to-r from-red-500 to-lime-400 transition-all" style={{ width: `${s.hp}%` }} />
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <Btn onClick={() => api.next()}>Próximo (Q)</Btn>
              <Btn onClick={() => api.setWeaponAll(hud.weapon)}>Arma → todos</Btn>
            </div>
          </Section>

          <Section title="FÍSICA E CONTROLE">
            <Slider label="Atrito" k="friction" min={0.1} max={3} />
            <Slider label="Recuo" k="recoil" min={0} max={3} />
            <Slider label="Rolagem" k="roll" min={0.3} max={2.5} />
            <Slider label="Câmera" k="sens" min={0.2} max={3} />
            <Slider label="Tempo" k="timeScale" min={0.1} max={1.5} step={0.05} fmt={(v) => v.toFixed(2) + "x"} />
          </Section>

          <Section title="EFEITOS E IA">
            <div className="grid grid-cols-2 gap-1.5">
              <Toggle label="Escalada" k="climb" />
              <Toggle label="Narrador" k="announcer" />
              <Toggle label="Partículas" k="particles" />
              <Toggle label="Pós-proc." k="post" />
              <Toggle label="Oclusão (AO)" k="ao" />
              <Toggle label="Alvos andam" k="wander" />
              <Toggle label="Alvos atacam" k="aggressive" />
            </div>
          </Section>

          <Section title="ANIMAÇÕES E TESTES">
            <div className="grid grid-cols-2 gap-1.5">
              <Btn onClick={() => api.anim("hit")}>Impacto (corpo)</Btn>
              <Btn onClick={() => api.anim("shellhit")}>Impacto (casco)</Btn>
              <Btn onClick={() => api.anim("antennae")}>Antenas</Btn>
              <Btn onClick={() => api.anim("fire")}>Disparo</Btn>
              <Btn onClick={() => api.anim("reload")}>Recarregar</Btn>
              <Btn onClick={() => api.anim("jump")}>Salto</Btn>
              <Btn tone="accent" onClick={() => api.anim("retract")}>
                Recolher / Sair
              </Btn>
              <Btn tone="danger" onClick={() => api.anim("death")}>
                Morte (encolher)
              </Btn>
              <Btn tone="danger" onClick={() => api.anim("shatter")}>
                Estilhaçar casco
              </Btn>
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <select value={target} onChange={(e) => setTarget(parseInt(e.target.value))} className="flex-1 rounded border border-white/15 bg-black/50 px-1.5 py-1 text-[11px] outline-none">
                {hud.snails.map((s, i) => (
                  <option key={s.name} value={i}>
                    {s.name}
                  </option>
                ))}
              </select>
              <Btn onClick={() => api.anim("death", target)} tone="danger">
                Abater
              </Btn>
              <Btn onClick={() => api.restartTarget(target)}>Reiniciar</Btn>
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <Btn onClick={() => api.restartAll()}>Reiniciar tudo</Btn>
              <Btn onClick={() => api.anim("retract", target)}>Recolher alvo</Btn>
            </div>
          </Section>

          <Section title="TESTAR ABATES / ÁUDIOS">
            <div className="grid grid-cols-2 gap-1">
              {CALLOUT_TESTS.map((c) => (
                <Btn key={c.id} onClick={() => api.testCallout(c.id)}>
                  {c.label}
                </Btn>
              ))}
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
