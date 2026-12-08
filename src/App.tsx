import { useEffect, useRef, useState } from "react";
import { Game } from "./game/game";
import { api, hud, settings } from "./game/store";
import DevPanel from "./components/DevPanel";
import TacticalScope from "./components/TacticalScope";
import KillBanner from "./components/KillBanner";
import Minimap from "./components/Minimap";
import { KeyIcons, SnailIcon, WeaponIcon } from "./components/Icons";

function KeyTile({ k, label, icon, active, fill }: { k: string; label: string; icon: React.ReactNode; active?: boolean; fill?: number }) {
  return (
    <div className={`relative flex h-[62px] w-[62px] flex-col items-center justify-center overflow-hidden rounded-md border backdrop-blur-md transition ${active ? "border-lime-400/80 bg-lime-400/15 text-lime-100" : "border-white/15 bg-[#080d08]/65 text-white/80"}`}>
      {fill !== undefined && fill < 1 && <div className="absolute inset-x-0 bottom-0 bg-white/10" style={{ height: `${(1 - fill) * 100}%` }} />}
      <div className="relative">{icon}</div>
      <div className="relative mt-0.5 text-center text-[9px] font-semibold leading-[1.05] tracking-wide">
        <span className="text-lime-200">{k}</span>
        <br />
        {label}
      </div>
    </div>
  );
}

export default function App() {
  const mount = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const worldOverlay = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  const [started, setStarted] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let game: Game | null = null;
    try {
      game = new Game(mount.current!, worldOverlay.current!, overlay.current!);
    } catch (e: any) {
      console.error(e);
      setErr(String(e?.message ?? e));
    }
    const iv = setInterval(() => setTick((t) => t + 1), 50);
    return () => {
      clearInterval(iv);
      game?.dispose();
    };
  }, []);

  useEffect(() => {
    const f = () => setStarted(true);
    window.addEventListener("mousedown", f, { once: true });
    window.addEventListener("keydown", f, { once: true });
    return () => {
      window.removeEventListener("mousedown", f);
      window.removeEventListener("keydown", f);
    };
  }, []);

  void tick;
  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const hpColor = hpPct > 60 ? "from-lime-500 to-lime-300" : hpPct > 30 ? "from-amber-500 to-yellow-300" : "from-red-600 to-red-400";
  const cur = hud.snails[hud.controlled];
  const dead = cur && !cur.alive;
  const isRifleOptic = (hud.weapon === "sniper" || hud.weapon === "assault") && hud.adsProgress > 0.35;
  const isCombatFocus = (hud.weapon === "shotgun" || hud.weapon === "mg") && hud.adsProgress > 0.25;
  const lockedEnemy = Boolean(hud.aimTarget);

  const hitColor = hud.hitKill ? "#ff3326" : hud.hitZone === "head" ? "#ffd83b" : hud.hitZone === "shell" ? "#7cc4fa" : "#d9f94e";

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-black font-sans text-white select-none">
      <div ref={mount} className="absolute inset-0" />
      <div ref={worldOverlay} className="pointer-events-none absolute inset-0 z-10 overflow-hidden" />
      <div ref={overlay} className="pointer-events-none absolute inset-0 z-20" style={{ ["--spread" as any]: "8px" }}>
        {/* ---- Luneta Óptica Realista (Sniper FFP & Assault LPVO) + Anteninhas desfocadas ---- */}
        {!dead && <TacticalScope />}

        {/* ---- Sistema Brutal de Abates + Kill Feed ---- */}
        <KillBanner />

        {/* ---- topo esquerdo ---- */}
        <div className="absolute left-4 top-4 z-20 flex flex-col gap-2">
          <div className="w-[272px] rounded-md border border-white/10 bg-[#080d08]/70 px-3 py-2 backdrop-blur-md">
            <div className="text-[15px] font-extrabold tracking-[0.08em]">CARACOL BATTLE ROYALE</div>
            <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-white/60">
              <span>
                FPS: <span className="text-lime-300">{hud.fps}</span> <span className="text-white/35">Q{hud.quality}</span>
              </span>
              <span className={hud.climbing ? "font-bold text-amber-300" : ""}>{hud.terrain.toUpperCase()}</span>
              <span>{hud.speed.toFixed(1)} m/s</span>
            </div>
          </div>
          <DevPanel tick={tick} />
        </div>

        {/* ---- topo centro: partida ---- */}
        <div className="absolute left-1/2 top-4 z-20 flex -translate-x-1/2 flex-col items-center gap-1.5">
          <div className="flex items-stretch overflow-hidden rounded-md border border-white/10 bg-[#080d08]/75 font-mono backdrop-blur-md">
            <div className="px-3 py-1 text-center">
              <div className="text-[8.5px] tracking-[0.2em] text-white/45">VIVOS</div>
              <div className="text-[18px] font-bold leading-none text-lime-300">{hud.alive}</div>
            </div>
            <div className="border-l border-white/10 px-3 py-1 text-center">
              <div className="text-[8.5px] tracking-[0.2em] text-white/45">ABATES</div>
              <div className="text-[18px] font-bold leading-none text-white">{hud.kills}</div>
            </div>
            <div className="border-l border-white/10 px-3 py-1 text-center">
              <div className="text-[8.5px] tracking-[0.2em] text-white/45">SAPOS</div>
              <div className="text-[18px] font-bold leading-none text-emerald-300">{hud.frogsKilled}<span className="text-[10px] font-normal text-white/40">/{hud.frogsAlive + hud.frogsKilled}</span></div>
            </div>
          </div>
          {hud.zoneTxt && (
            <div className={`rounded px-2.5 py-0.5 font-mono text-[10px] font-bold tracking-[0.18em] backdrop-blur ${hud.zoneShrinking ? "bg-red-600/70 text-white" : "bg-black/55 text-amber-300"}`}>{hud.zoneTxt}</div>
          )}
        </div>

        {/* ---- topo direito: minimapa ---- */}
        <div className="absolute right-4 top-4 z-20 flex flex-col items-end gap-2">
          <Minimap tick={tick} />
          <div className="rounded-md border border-white/10 bg-[#080d08]/55 px-2.5 py-1.5 font-mono text-[9.5px] leading-[1.55] text-white/55 backdrop-blur-md">
            <div><b className="text-white/80">WASD</b> mover/escalar · <b className="text-white/80">ESPAÇO</b> saltar</div>
            <div><b className="text-white/80">BE</b> atirar · <b className="text-white/80">BD</b> mirar · <b className="text-white/80">R</b> recarregar</div>
            <div><b className="text-white/80">1-4</b> armas · <b className="text-white/80">C</b> casco · <b className="text-white/80">SHIFT</b> impulso</div>
          </div>
        </div>

        {/* ---- MIRA TÁTICA CENTRAL ---- */}
        {!dead && (
          <div className="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2">
            {/* Retículo hipfire / combate (oculta apenas quando dentro da luneta dos rifles) */}
            {!isRifleOptic && (
              <div
                className={`relative transition-opacity duration-100 ${hud.state === "CASCO · ROLAGEM" ? "opacity-25" : "opacity-95"}`}
                style={{ width: 0, height: 0 }}
              >
                {/* Aro tático holográfico para Shotgun / MG ao mirar */}
                {isCombatFocus && (
                  <div
                    className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border transition-all"
                    style={{
                      width: hud.weapon === "shotgun" ? 64 : 44,
                      height: hud.weapon === "shotgun" ? 64 : 44,
                      borderColor: lockedEnemy ? "rgba(255,70,55,0.85)" : "rgba(185,255,110,0.65)",
                      boxShadow: lockedEnemy ? "0 0 12px rgba(255,60,40,0.45)" : "0 0 8px rgba(163,230,53,0.28)",
                    }}
                  />
                )}
                {/* 4 barras táticas responsivas ao spread */}
                {[
                  ["-translate-x-1/2", { top: "calc(var(--spread) * -1 - 11px)", left: 0, width: 2, height: 10 }],
                  ["-translate-x-1/2", { top: "var(--spread)", left: 0, width: 2, height: 10 }],
                  ["-translate-y-1/2", { left: "calc(var(--spread) * -1 - 11px)", top: 0, width: 10, height: 2 }],
                  ["-translate-y-1/2", { left: "var(--spread)", top: 0, width: 10, height: 2 }],
                ].map(([c, st], i) => (
                  <div
                    key={i}
                    className={`absolute shadow-[0_0_3px_#000] transition-colors ${c}`}
                    style={{ ...(st as any), backgroundColor: lockedEnemy ? "#ff4e3a" : "#f4ffe6" }}
                  />
                ))}
                {/* Colchetes táticos externos sutis quando trava em um caracol */}
                {lockedEnemy && (
                  <>
                    <div className="absolute -left-[22px] -top-[10px] h-[20px] w-[4px] border-y-2 border-l-2 border-red-400/90" />
                    <div className="absolute -right-[22px] -top-[10px] h-[20px] w-[4px] border-y-2 border-r-2 border-red-400/90" />
                  </>
                )}
                {/* Ponto central preciso */}
                <div
                  className="absolute h-[3.5px] w-[3.5px] -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_0_4px_#000]"
                  style={{ backgroundColor: lockedEnemy ? "#ff3b2f" : "#bef264" }}
                />
                {/* Leitura tática discreta de distância / alvo abaixo da mira */}
                {(lockedEnemy || hud.aimDist < 45) && hud.state !== "CASCO · ROLAGEM" && (
                  <div className="absolute left-0 top-[20px] -translate-x-1/2 whitespace-nowrap font-mono text-[8.5px] font-bold tracking-[0.16em] text-white/75 drop-shadow-[0_1px_2px_#000]">
                    {lockedEnemy ? <span className="text-red-300">{hud.aimTarget} · </span> : null}
                    <span>{hud.aimDist.toFixed(1)}M</span>
                  </div>
                )}
              </div>
            )}

            {/* Hitmarker tático central (funciona tanto no hipfire quanto dentro da luneta!) */}
            <div key={hud.hit} className="hitmark absolute left-0 top-0 -translate-x-1/2 -translate-y-1/2" style={{ opacity: hud.hit ? undefined : 0 }}>
              <svg width="42" height="42" viewBox="-21 -21 42 42" stroke={hitColor} strokeWidth={hud.hitKill || hud.hitZone === "head" ? "2.8" : "2.1"} strokeLinecap="round">
                <path d="M-12 -12L-5 -5M12 -12L5 -5M-12 12L-5 5M12 12L5 5" />
                {(hud.hitKill || hud.hitZone === "head") && <path d="M-16 -16L-11 -11M16 -16L11 -11M-16 16L-11 11M16 16L11 11" stroke="#fff" strokeWidth="1.7" />}
                {hud.hitZone === "shell" && <circle cx="0" cy="0" r="11" fill="none" stroke="#7cc4fa" strokeWidth="1.4" strokeDasharray="4 4" />}
              </svg>
            </div>
          </div>
        )}

        {hud.message && !hud.activeCallout && (
          <div className="absolute left-1/2 top-[38%] z-20 -translate-x-1/2 rounded border border-white/15 bg-black/50 px-3 py-1 font-mono text-[11px] font-bold tracking-[0.22em] text-amber-300 backdrop-blur">
            {hud.message}
          </div>
        )}

        {/* ---- inferior esquerdo: caracol e vida ---- */}
        <div className="absolute bottom-4 left-4 z-20 flex items-center gap-3 rounded-md border border-white/10 bg-[#080d08]/70 py-1.5 pl-2 pr-4 backdrop-blur-md">
          <div className="grid h-[58px] w-[58px] place-items-center rounded border border-white/10 bg-black/30">
            <SnailIcon size={50} />
          </div>
          <div className="w-[230px]">
            <div className="mb-1 flex items-center justify-between font-mono text-[10px] tracking-widest text-white/60">
              <span>{cur?.name ?? "SOLDADO-01"}</span>
              <span className={`rounded px-1.5 py-px text-[9px] ${hud.climbing ? "bg-amber-400/20 text-amber-200" : "bg-white/10 text-lime-200"}`}>{hud.state}</span>
            </div>
            <div className="relative h-[14px] overflow-hidden rounded-sm border border-white/20 bg-black/60">
              <div className={`h-full bg-gradient-to-r ${hpColor} transition-[width] duration-200`} style={{ width: `${hpPct}%` }} />
              <div className="absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_19px,rgba(0,0,0,.35)_19px_20px)]" />
            </div>
            <div className="mt-0.5 text-right font-mono text-[15px] font-bold leading-none">
              {hud.hp} <span className="text-[11px] font-normal text-white/50">/ {hud.maxHp}</span>
            </div>
          </div>
        </div>

        {/* ---- inferior direito: arma e munição ---- */}
        <div className="absolute bottom-4 right-4 z-20 flex flex-col items-end gap-2">
          <div className="w-[270px] rounded-md border border-white/10 bg-[#080d08]/70 px-3 py-2 backdrop-blur-md">
            <div className="flex items-center justify-between">
              <WeaponIcon type={hud.weapon} className="h-9 w-[104px] text-white/90" />
              <div className="text-right font-mono leading-none">
                <span className={`text-[30px] font-bold ${hud.ammo === 0 ? "text-red-400" : hud.ammo < hud.mag * 0.25 ? "text-amber-300" : "text-white"}`}>{hud.ammo}</span>
                <span className="text-[14px] text-white/50"> / {hud.reserve}</span>
              </div>
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-white/60">
              <span className="font-semibold tracking-wide text-white/80">{hud.weaponName}</span>
              <span className="flex items-center gap-1.5">
                {hud.reloading ? (
                  <span className="animate-pulse font-mono text-amber-300">RECARREGANDO…</span>
                ) : (
                  <>
                    <span className="grid h-4 w-4 place-items-center rounded-sm border border-white/30 bg-white/10 font-mono text-[9px] font-bold text-white">R</span>
                    Recarregar
                  </>
                )}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="font-mono text-[8.5px] tracking-widest text-white/40">CALOR</span>
              <div className="h-[3px] flex-1 overflow-hidden rounded bg-white/10">
                <div className="h-full bg-gradient-to-r from-amber-400 to-red-500" style={{ width: `${hud.heat * 100}%` }} />
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <KeyTile k="C" label={hud.retracted ? "Sair" : "Recolher"} icon={KeyIcons.retract} active={hud.retracted} />
            <KeyTile k="Shift" label="Impulso" icon={KeyIcons.dash} fill={hud.dash} active={hud.dash < 1} />
            <KeyTile k="Espaço" label="Saltar" icon={KeyIcons.jump} active={!hud.jumpReady} />
          </div>
        </div>

        {/* ---- overlays de estado ---- */}
        {hud.zoneOut && hud.phase === "playing" && (
          <div className="absolute left-1/2 top-[22%] z-30 -translate-x-1/2 animate-pulse rounded border border-red-500/60 bg-red-950/70 px-4 py-1.5 font-mono text-[12px] font-bold tracking-[0.25em] text-red-300">VOCÊ ESTÁ FORA DA ZONA — VÁ PARA O CENTRO</div>
        )}
        {hud.phase !== "playing" && (
          <div className="pointer-events-auto absolute inset-0 z-40 grid place-items-center bg-black/55 backdrop-blur-[3px]">
            <div className="rounded-xl border border-white/15 bg-[#080d08]/92 px-10 py-7 text-center shadow-2xl">
              <div className={`text-[11px] tracking-[0.4em] ${hud.phase === "won" ? "text-lime-300" : "text-red-400"}`}>{hud.phase === "won" ? "ÚLTIMO CARACOL DE PÉ" : "VOCÊ FOI ELIMINADO"}</div>
              <div className="mt-1 text-3xl font-extrabold tracking-wide">{hud.phase === "won" ? "VITÓRIA!" : "DERROTA"}</div>
              <div className="mt-3 flex justify-center gap-6 font-mono text-[11px] text-white/70">
                <span>ABATES <b className="text-white">{hud.kills}</b></span>
                <span>SAPOS <b className="text-emerald-300">{hud.frogsKilled}</b></span>
                <span>TEMPO <b className="text-white">{Math.floor(hud.matchTime / 60)}:{String(Math.floor(hud.matchTime % 60)).padStart(2, "0")}</b></span>
              </div>
              <button onClick={() => api.restartAll?.()} className="mt-5 rounded-md bg-lime-400 px-6 py-2 text-[12px] font-extrabold tracking-[0.2em] text-black transition hover:bg-lime-300">NOVA PARTIDA · ENTER</button>
            </div>
          </div>
        )}

        {dead && hud.phase === "playing" && (
          <div className="absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 text-center">
            <div className="text-[26px] font-extrabold tracking-[0.3em] text-red-400 drop-shadow-lg">CASCO DESTRUÍDO</div>
            <div className="mt-1 font-mono text-[11px] text-white/70">Pressione ENTER para reiniciar o personagem ou use o painel</div>
          </div>
        )}
        {!started && !err && (
          <div className="absolute inset-0 z-40 grid place-items-center bg-black/35 backdrop-blur-[2px]">
            <div className="rounded-lg border border-white/15 bg-[#080d08]/88 px-8 py-6 text-center shadow-2xl">
              <div className="text-[11px] tracking-[0.35em] text-lime-300">20 CARACÓIS · 1 SOBREVIVENTE</div>
              <div className="mt-1 text-2xl font-extrabold tracking-wide">CARACOL BATTLE ROYALE</div>
              <div className="mt-3 text-[12px] text-white/75">Explore o campo, a mata escura, lamas e poças. Escale árvores, pedras e cercas. Seja o último de pé!</div>
              <div className="mt-1 font-mono text-[10px] text-white/45">WASD escalar/andar · BD luneta · BE atirar · C recolher · 1-4 armas · P painel</div>
            </div>
          </div>
        )}
        {err && <div className="absolute inset-0 z-50 grid place-items-center bg-black/80 p-8 text-center text-red-300">Erro ao iniciar o WebGL: {err}</div>}
        {settings.timeScale < 0.99 && <div className="absolute left-1/2 top-4 z-20 -translate-x-1/2 rounded bg-black/50 px-2 py-0.5 font-mono text-[10px] text-amber-300">TEMPO {settings.timeScale.toFixed(2)}x</div>}
      </div>
    </div>
  );
}
