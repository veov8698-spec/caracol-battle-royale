export function SnailIcon({ className = "", size = 56 }: { className?: string; size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id="sh" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d98b3c" />
          <stop offset="1" stopColor="#7a3f14" />
        </linearGradient>
      </defs>
      {/* corpo */}
      <path d="M5 50c8-1 24 0 38 0 6 0 7-6 6-12-1-6-2-12 0-19" stroke="#e9c58e" strokeWidth="6" />
      <path d="M49 19c-1-5 0-9 1-12M54 21c2-4 5-7 8-9" stroke="#e9c58e" strokeWidth="2.2" />
      <circle cx="50" cy="6.5" r="2" fill="#2a1a0a" stroke="none" />
      <circle cx="62" cy="11.5" r="2" fill="#2a1a0a" stroke="none" />
      {/* casco */}
      <circle cx="26" cy="33" r="17" fill="url(#sh)" stroke="#3a1c08" strokeWidth="1.5" />
      <path d="M26 33c0-3 3-4 4-2s-1 5-4 5-7-3-7-7 5-9 10-9 12 5 12 11-6 13-14 13" stroke="#f4c27a" strokeWidth="1.6" />
      {/* arma */}
      <rect x="15" y="9" width="22" height="4" rx="1" fill="#2b2f33" stroke="#0b0d0e" strokeWidth="1" />
      <rect x="35" y="10" width="9" height="2" fill="#555b62" />
      <rect x="20" y="13" width="6" height="4" fill="#3a4030" />
    </svg>
  );
}

export function WeaponIcon({ type, className = "" }: { type: string; className?: string }) {
  const c = "currentColor";
  return (
    <svg viewBox="0 0 120 40" className={className} fill={c} stroke="none">
      {type === "sniper" && (
        <g>
          <rect x="2" y="17" width="26" height="9" rx="2" />
          <rect x="26" y="18" width="52" height="7" />
          <rect x="76" y="19.5" width="38" height="3.4" />
          <rect x="112" y="18.5" width="6" height="5.4" />
          <rect x="40" y="10" width="26" height="6" rx="2.5" />
          <rect x="44" y="15" width="3" height="4" />
          <rect x="60" y="15" width="3" height="4" />
          <rect x="36" y="25" width="6" height="8" />
          <path d="M84 24l-6 12M90 24l5 12" stroke={c} strokeWidth="1.8" />
        </g>
      )}
      {type === "assault" && (
        <g>
          <rect x="4" y="15" width="22" height="8" rx="2" />
          <rect x="24" y="14" width="40" height="9" />
          <rect x="62" y="16" width="42" height="5" />
          <rect x="104" y="14.5" width="9" height="8" />
          <rect x="30" y="10" width="26" height="3" />
          <path d="M44 23h8l2 14h-9z" />
          <path d="M28 23h7l-2 10h-6z" />
        </g>
      )}
      {type === "shotgun" && (
        <g>
          <rect x="2" y="15" width="30" height="8" rx="3" />
          <rect x="30" y="15" width="40" height="7" />
          <rect x="30" y="23" width="38" height="3.5" />
          <rect x="68" y="16.5" width="48" height="4.4" />
          <rect x="50" y="22" width="18" height="6" rx="2" />
          <rect x="114" y="15.5" width="5" height="6.4" />
        </g>
      )}
      {type === "mg" && (
        <g>
          <rect x="2" y="14" width="20" height="10" rx="2" />
          <rect x="20" y="12" width="36" height="14" rx="1" />
          <rect x="36" y="6" width="14" height="5" />
          <rect x="56" y="14" width="22" height="8" />
          <rect x="76" y="13" width="38" height="3" />
          <rect x="76" y="17" width="38" height="3" />
          <rect x="76" y="21" width="38" height="3" />
          <rect x="112" y="12" width="4" height="13" />
          <rect x="14" y="26" width="16" height="10" rx="1" />
        </g>
      )}
    </svg>
  );
}

export const KeyIcons = {
  retract: (
    <svg viewBox="0 0 32 32" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="16" cy="16" r="10" />
      <path d="M16 16c0-2 2-3 3-1.5s-1 4-3 4-5-2.5-5-5 3-6 7-6 8 3 8 7" />
    </svg>
  ),
  dash: (
    <svg viewBox="0 0 32 32" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20l12-12 4 4-12 12z" />
      <path d="M20 12l6-6M22 22l6 0M6 26h8" />
    </svg>
  ),
  jump: (
    <svg viewBox="0 0 32 32" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="17" cy="13" r="6" />
      <path d="M17 13a2 2 0 1 1-2-2M6 26c4 0 5-3 8-3s4 3 8 3M12 5l-3-3M20 4l2-3" />
    </svg>
  ),
};
