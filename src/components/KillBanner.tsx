import { hud, KillCalloutId } from "../game/store";

function CalloutEmblem({ id, color }: { id: KillCalloutId; color: string }) {
  switch (id) {
    case "headshot":
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" fill="none">
          <circle cx="32" cy="32" r="24" stroke={color} strokeWidth="2.5" strokeDasharray="8 4" opacity="0.8" />
          <path d="M21 31c0-8 5-13 11-13s11 5 11 13c0 5-2 8-4 10v5H25v-5c-2-2-4-5-4-10z" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="2.4" />
          <circle cx="27" cy="30" r="3" fill={color} />
          <circle cx="37" cy="30" r="3" fill={color} />
          <path d="M32 6v14M32 44v14M6 32h14M44 32h14" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M27 21l10 22" stroke="#ffd84d" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    case "double_kill":
    case "triple_kill":
    case "quad_kill": {
      const n = id === "quad_kill" ? 4 : id === "triple_kill" ? 3 : 2;
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" fill="none">
          {Array.from({ length: n }, (_, i) => {
            const off = (i - (n - 1) / 2) * 11;
            return <path key={i} d={`M${24 + off} 12L${38 + off} 32L${24 + off} 52`} stroke={i === n - 1 ? "#fff" : color} strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />;
          })}
        </svg>
      );
    }
    case "one_shot":
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" fill="none">
          <path d="M8 32h34l14-6v12l-14-6" fill={color} stroke="#fff" strokeWidth="2" />
          <path d="M4 22l18 10-18 10" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="48" cy="32" r="12" stroke={color} strokeWidth="2" strokeDasharray="4 4" />
        </svg>
      );
    case "sniper_eliminated":
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" fill="none">
          <circle cx="32" cy="32" r="20" stroke={color} strokeWidth="2.8" />
          <path d="M32 8v48M8 32h48" stroke={color} strokeWidth="1.8" opacity="0.7" />
          <path d="M16 16l32 32M48 16L16 48" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
      );
    case "long_range":
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" fill="none">
          <path d="M10 32h44M32 10v44" stroke={color} strokeWidth="1.8" strokeDasharray="3 3" />
          <polygon points="32,12 52,32 32,52 12,32" stroke={color} strokeWidth="2.6" fill={color} fillOpacity="0.16" />
          <circle cx="32" cy="32" r="4" fill="#fff" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 64 64" className="h-12 w-12" fill="none">
          <path d="M12 52L52 12M16 14l34 34" stroke={color} strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="32" cy="32" r="22" stroke={color} strokeWidth="2.2" opacity="0.65" />
          <circle cx="32" cy="32" r="5" fill="#fff" />
        </svg>
      );
  }
}

export default function KillBanner() {
  const ev = hud.activeCallout;
  const feed = hud.killFeed;

  return (
    <>
      {/* ---- BANNER BRUTAL CENTRAL DE ABATE (SINCRONIZADO COM A FALA DE ÁUDIO) ---- */}
      {ev && (
        <div key={ev.id} className="kill-banner pointer-events-none absolute left-1/2 top-[15%] z-30 flex -translate-x-1/2 flex-col items-center">
          {/* Anel de onda de choque expansivo */}
          <div className="kill-ring absolute left-1/2 top-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2" style={{ borderColor: ev.accent }} />
          {/* Corte de luz diagonal brutal */}
          <div
            className="kill-slash absolute left-1/2 top-1/2 h-[3px] w-[360px] -translate-x-1/2 -translate-y-1/2"
            style={{ background: `linear-gradient(90deg, transparent, ${ev.accent}, #fff, ${ev.accent}, transparent)` }}
          />
          {/* Emblema + Título brutal */}
          <div
            className="relative flex items-center gap-3 rounded border px-5 py-2 backdrop-blur-md"
            style={{
              borderColor: `${ev.accent}99`,
              background: `linear-gradient(135deg, rgba(12,6,6,0.9), rgba(28,8,8,0.78))`,
              boxShadow: `0 0 36px ${ev.glow}, inset 0 0 18px ${ev.glow}`,
            }}
          >
            <div className="relative flex-shrink-0 drop-shadow-[0_0_12px_rgba(255,60,30,0.8)]">
              <CalloutEmblem id={ev.callout} color={ev.accent} />
            </div>
            <div className="text-left">
              <div
                className="font-mono text-[25px] font-black leading-none tracking-[0.16em] uppercase"
                style={{
                  color: "#fff",
                  textShadow: `0 0 14px ${ev.glow}, 0 2px 0 ${ev.accent}`,
                }}
              >
                {ev.title}
              </div>
              <div className="mt-1 flex items-center gap-2 font-mono text-[10.5px] font-bold tracking-[0.22em] uppercase" style={{ color: ev.accent }}>
                <span>{ev.subtitle}</span>
                <span className="text-white/45">·</span>
                <span className="text-white/85">{ev.victim}</span>
                {ev.dist > 0.5 && <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9.5px] text-white/80">{ev.dist.toFixed(1)}m</span>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---- KILL FEED TÁTICO (TOPO DIREITO ABAIXO DOS CONTROLES) ---- */}
      {feed.length > 0 && (
        <div className="pointer-events-none absolute right-4 top-[198px] z-20 flex w-[258px] flex-col items-end gap-1">
          {feed.map((k) => (
            <div
              key={k.id}
              className="kill-feed-item flex items-center gap-1.5 rounded border border-white/10 bg-[#0b0707]/75 px-2.5 py-1 font-mono text-[9.5px] backdrop-blur-md"
              style={{ borderRightWidth: 3, borderRightColor: k.accent }}
            >
              <span className="font-bold text-lime-300">{k.killer}</span>
              <span className="rounded px-1 py-px text-[8.5px] font-extrabold text-black" style={{ background: k.accent }}>
                {k.headshot ? "☠ HS" : k.weapon.slice(0, 6).toUpperCase()}
              </span>
              <span className="font-bold text-red-300">{k.victim}</span>
              {k.dist > 0.5 && <span className="text-[8.5px] text-white/45">{k.dist.toFixed(0)}m</span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
