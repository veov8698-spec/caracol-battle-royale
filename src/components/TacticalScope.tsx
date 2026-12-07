import { hud } from "../game/store";
import sniperScopeImg from "../assets/scope_sniper.png";
import assaultScopeImg from "../assets/scope_assault.png";
import lensGlareImg from "../assets/scope_lens_glare.jpg";

export default function TacticalScope() {
  const p = hud.adsProgress;
  if (p < 0.08) return null;
  const isSniper = hud.weapon === "sniper";
  const isAssault = hud.weapon === "assault";
  if (!isSniper && !isAssault) return null;

  // Parallax suave do olho na luneta + reflexo solar dinâmico passando pela lente!
  const sx = hud.scopeSwayX * 260;
  const sy = hud.scopeSwayY * 260;
  const antX = hud.antennaX * 230 - sx * 0.55;
  const antY = hud.antennaY * 190 - sy * 0.45;
  const locked = Boolean(hud.aimTarget);

  // Alinhamento pixel-perfeito com as aberturas recortadas dos PNGs gerados no Nano Banana:
  // scope_sniper.png -> box 116vh, furo r_norm = 0.2007 => lente = 46.57vh (uScopeRadius = 0.236)
  // scope_assault.png -> box 96vh, furo r_norm = 0.2251 => lente = 43.22vh (uScopeRadius = 0.219)
  const boxVh = isSniper ? 116 : 96;
  const lensVh = isSniper ? 47.2 : 43.8;
  const opacity = Math.min(1, Math.max(0, (p - 0.1) / 0.65));
  const scale = 1.15 - opacity * 0.15;

  // Reflexo real do vidro (gira suavemente conforme a direção do sol + brilho adaptativo!)
  const sunDeg = (hud.sunAngle * 180) / Math.PI;
  const glareOp = 0.34 + hud.sunGlare * 0.54;
  // Sombra de eye-box (paralaxe óptica do olho dentro do tubo da luneta)
  const eyeX = 50 - hud.scopeSwayX * 220;
  const eyeY = 50 - hud.scopeSwayY * 220;

  const milTicks = [-10, -8, -6, -4, -2, 2, 4, 6, 8, 10];
  const treeRows = [
    { y: 2, spread: 4 },
    { y: 4, spread: 6 },
    { y: 6, spread: 8 },
    { y: 8, spread: 10 },
  ];

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ opacity }}>
      {/* 1) Anteninhas do caracol desfocadas na parte inferior frontal olhando através da mira */}
      <div
        className="absolute inset-x-0 bottom-[-4vh] flex justify-center"
        style={{
          transform: `translate3d(${antX.toFixed(1)}px, ${(antY + (1 - opacity) * 35).toFixed(1)}px, 0)`,
          filter: "blur(6.5px)",
          opacity: opacity * 0.8,
        }}
      >
        <svg viewBox="0 0 640 240" className="h-[31vh] w-[82vh] max-w-none overflow-visible">
          <defs>
            <linearGradient id="antSkinL" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#6f4f2f" />
              <stop offset="55%" stopColor="#b98f5c" />
              <stop offset="100%" stopColor="#dfc08b" />
            </linearGradient>
            <linearGradient id="antSkinR" x1="1" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#6a4b2c" />
              <stop offset="55%" stopColor="#b58b58" />
              <stop offset="100%" stopColor="#dcc08c" />
            </linearGradient>
          </defs>
          <path d="M 248 250 C 236 185, 198 118, 162 66" stroke="url(#antSkinL)" strokeWidth="18" strokeLinecap="round" fill="none" />
          <path d="M 245 245 C 234 182, 199 120, 165 70" stroke="rgba(255,244,215,0.45)" strokeWidth="4" strokeLinecap="round" fill="none" />
          <ellipse cx="158" cy="60" rx="14" ry="12" fill="#cfa972" />
          <circle cx="156" cy="57" r="6" fill="#17120c" />
          <path d="M 392 250 C 404 185, 442 118, 478 66" stroke="url(#antSkinR)" strokeWidth="18" strokeLinecap="round" fill="none" />
          <path d="M 395 245 C 406 182, 441 120, 475 70" stroke="rgba(255,244,215,0.45)" strokeWidth="4" strokeLinecap="round" fill="none" />
          <ellipse cx="482" cy="60" rx="14" ry="12" fill="#cfa972" />
          <circle cx="484" cy="57" r="6" fill="#17120c" />
        </svg>
      </div>

      {/* 2) CONJUNTO ÓPTICO REALISTA (Retículo gravado no vidro + Lente Nano Banana + Carcaça CNC Nano Banana) */}
      <div
        className="absolute left-1/2 top-1/2"
        style={{
          width: `${boxVh}vh`,
          height: `${boxVh}vh`,
          transform: `translate(-50%, -50%) translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`,
        }}
      >
        {/* Camada interna da LENTE DE VIDRO (recortada exatamente no círculo interno da luneta!) */}
        <div
          className="absolute left-1/2 top-1/2 overflow-hidden rounded-full"
          style={{
            width: `${lensVh}vh`,
            height: `${lensVh}vh`,
            transform: "translate(-50%, -50%)",
          }}
        >
          {/* 2A) Retículo balístico FFP gravado na lente óptica */}
          <svg viewBox="0 0 320 320" className="absolute inset-0 h-full w-full">
            {isSniper ? (
              <g stroke="rgba(10,12,12,0.88)" fill="rgba(10,12,12,0.92)">
                <line x1="0" y1="160" x2="320" y2="160" strokeWidth="0.9" />
                <line x1="160" y1="0" x2="160" y2="320" strokeWidth="0.9" />
                <line x1="0" y1="160" x2="32" y2="160" strokeWidth="3.2" />
                <line x1="288" y1="160" x2="320" y2="160" strokeWidth="3.2" />
                <line x1="160" y1="288" x2="160" y2="320" strokeWidth="3.2" />
                {Array.from({ length: 41 }, (_, i) => {
                  const m = (i - 20) * 0.5;
                  if (m === 0) return null;
                  const x = 160 + m * 13.5;
                  const major = Number.isInteger(m) && Math.abs(m) % 2 === 0;
                  const h = major ? 5.2 : Number.isInteger(m) ? 3.2 : 1.7;
                  return <line key={`hx-${i}`} x1={x} y1={160 - h} x2={x} y2={160 + h} strokeWidth={major ? 1.1 : 0.72} />;
                })}
                {milTicks.map((m) => (
                  <text key={`ht-${m}`} x={160 + m * 13.5} y={153} textAnchor="middle" fontSize="6.5" fontFamily="monospace" fontWeight="700" stroke="none">
                    {Math.abs(m)}
                  </text>
                ))}
                {Array.from({ length: 41 }, (_, i) => {
                  const m = (i - 20) * 0.5;
                  if (m === 0) return null;
                  const y = 160 + m * 13.5;
                  const major = Number.isInteger(m) && Math.abs(m) % 2 === 0;
                  const w = major ? 5.2 : Number.isInteger(m) ? 3.2 : 1.7;
                  return <line key={`vy-${i}`} x1={160 - w} y1={y} x2={160 + w} y2={y} strokeWidth={major ? 1.1 : 0.72} />;
                })}
                {/* Árvore balística "Christmas Tree" FFP idêntica à referência */}
                {treeRows.map((row) => {
                  const y = 160 + row.y * 13.5;
                  const dots: number[] = [];
                  for (let k = -row.spread; k <= row.spread; k++) {
                    if (k !== 0) dots.push(k);
                  }
                  return (
                    <g key={`row-${row.y}`}>
                      <line x1={160 - (row.spread - 1) * 10.5} y1={y - 13.5} x2={160 + (row.spread - 1) * 10.5} y2={y - 13.5} strokeWidth="0.45" strokeDasharray="1.8 4.2" />
                      {dots.map((k) => (
                        <circle key={`d-${row.y}-${k}`} cx={160 + k * 10.8} cy={y} r={Math.abs(k) % 2 === 0 ? 1.35 : 0.85} stroke="none" />
                      ))}
                      <text x={160 - (row.spread + 1.2) * 10.8} y={y + 2.5} textAnchor="end" fontSize="8" fontFamily="monospace" fontWeight="800" stroke="none">
                        {row.y}
                      </text>
                      <text x={160 + (row.spread + 1.2) * 10.8} y={y + 2.5} textAnchor="start" fontSize="8" fontFamily="monospace" fontWeight="800" stroke="none">
                        {row.y}
                      </text>
                    </g>
                  );
                })}
                {/* Ponto central iluminado de fibra óptica */}
                <circle cx="160" cy="160" r="2.2" fill={locked ? "#ff1f1f" : "#ff4b32"} stroke="rgba(255,140,80,0.75)" strokeWidth="1.2" />
              </g>
            ) : (
              /* Retículo LPVO 1-6x iluminado do Rifle de Assalto */
              <g>
                <line x1="0" y1="160" x2="132" y2="160" stroke="rgba(12,14,14,0.85)" strokeWidth="1.5" />
                <line x1="188" y1="160" x2="320" y2="160" stroke="rgba(12,14,14,0.85)" strokeWidth="1.5" />
                <line x1="160" y1="174" x2="160" y2="320" stroke="rgba(12,14,14,0.85)" strokeWidth="1.3" />
                <path
                  d="M 138 160 A 22 22 0 1 1 182 160"
                  fill="none"
                  stroke={locked ? "#ff2222" : "#ff5a2b"}
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  opacity="0.94"
                />
                <path
                  d="M 153 166 L 160 158.5 L 167 166"
                  fill="none"
                  stroke={locked ? "#ff2222" : "#ff6a38"}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="160" cy="160" r="1.5" fill="#fff3d1" />
                {[1, 2, 3, 4].map((n) => (
                  <g key={n} stroke="rgba(14,16,16,0.88)">
                    <line x1={160 - (15 - n * 2)} y1={160 + n * 17} x2={160 + (15 - n * 2)} y2={160 + n * 17} strokeWidth="1.25" />
                    <text x={180} y={163 + n * 17} fontSize="8" fontFamily="monospace" fontWeight="700" fill="rgba(14,16,16,0.88)" stroke="none">
                      {n * 2}
                    </text>
                  </g>
                ))}
              </g>
            )}

            {/* Telemetria óptica discreta gravada na base interna da lente */}
            <g fontFamily="monospace" fontWeight="800" fontSize="8.5">
              <text x="68" y="280" fill="rgba(200,255,165,0.9)" style={{ textShadow: "0 1px 2px #000" }}>
                RNG {hud.aimDist < 99 ? `${hud.aimDist.toFixed(1)}M` : "---"}
              </text>
              <text x="252" y="280" textAnchor="end" fill={locked ? "#ff4646" : "rgba(200,255,165,0.9)"} style={{ textShadow: "0 1px 2px #000" }}>
                {locked ? `LOCK ${hud.aimTarget}` : isSniper ? "FFP 2.8X" : "LPVO 1.6X"}
              </text>
            </g>
          </svg>

          {/* 2B) CAMADA DE VIDRO REAL NANO BANANA (reflexo multi-coated + sol passando pela lente!) */}
          <img
            src={lensGlareImg}
            alt=""
            draggable={false}
            className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover"
            style={{
              mixBlendMode: "screen",
              opacity: glareOp,
              transform: `scale(1.09) rotate(${(sunDeg * 0.45).toFixed(1)}deg)`,
            }}
          />

          {/* 2C) Sombra de profundidade óptica / eye-relief shadow dinâmica no aro do vidro */}
          <div
            className="pointer-events-none absolute inset-0 rounded-full"
            style={{
              background: `radial-gradient(circle at ${eyeX.toFixed(1)}% ${eyeY.toFixed(1)}%, transparent 56%, rgba(0,0,0,0.22) 80%, rgba(0,0,0,0.82) 100%)`,
              boxShadow: "inset 0 0 24px rgba(0,0,0,0.88), inset 0 0 6px rgba(120,255,210,0.22)",
            }}
          />
        </div>

        {/* 3) CARCAÇA FOTORREALISTA CNC NANO BANANA (recortada com transparência real!) */}
        <img
          src={isSniper ? sniperScopeImg : assaultScopeImg}
          alt=""
          draggable={false}
          className="pointer-events-none relative h-full w-full select-none object-contain"
          style={{
            filter: "drop-shadow(0 16px 32px rgba(0,0,0,0.72))",
          }}
        />
      </div>
    </div>
  );
}
