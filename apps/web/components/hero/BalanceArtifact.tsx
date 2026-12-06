'use client';

/**
 * Rock-steady inline SVG precision instrument: weighs tokenized stock wrappers
 * in real shares per dollar and shows Stellar -> Base Mainnet execution.
 * Zero wobbling springs, zero flickering opacity loops, zero layout shift.
 */
export function BalanceArtifact({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 720 680"
      role="img"
      aria-label="Three versions of the same stock weighed in real shares"
      className={className}
    >
      <defs>
        <radialGradient id="ba-glow" cx="62%" cy="22%" r="44%">
          <stop offset="0" stopColor="rgb(255,226,180)" stopOpacity="0.45" />
          <stop offset="0.7" stopColor="rgb(255,226,180)" stopOpacity="0.10" />
          <stop offset="1" stopColor="rgb(255,226,180)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="ba-fade" cx="50%" cy="50%" r="55%">
          <stop offset="0.5" stopColor="#fff" />
          <stop offset="1" stopColor="#000" />
        </radialGradient>
        <mask id="ba-mask">
          <rect width="720" height="680" fill="url(#ba-fade)" />
        </mask>
        <filter id="ba-green" x="-30%" y="-80%" width="160%" height="260%">
          <feGaussianBlur stdDeviation="5" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="ba-screen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FBF8F1" />
          <stop offset="1" stopColor="#F1EADB" />
        </linearGradient>
      </defs>

      <g mask="url(#ba-mask)" opacity="0.85">
        {[110, 180, 250, 320].map((r) => (
          <circle key={r} cx="390" cy="340" r={r} fill="none" stroke="#5F584C" strokeOpacity="0.16" strokeWidth="1" />
        ))}
        {Array.from({ length: 14 }).map((_, i) => (
          <line key={`h${i}`} x1="0" x2="720" y1={i * 48 + 10} y2={i * 48 + 10} stroke="#16130E" strokeOpacity="0.05" />
        ))}
        {Array.from({ length: 15 }).map((_, i) => (
          <line key={`v${i}`} y1="0" y2="680" x1={i * 48 + 10} x2={i * 48 + 10} stroke="#16130E" strokeOpacity="0.05" />
        ))}
      </g>
      <rect width="720" height="680" fill="url(#ba-glow)" />

      {/* Steady balance beam */}
      <g stroke="#5F584C" strokeWidth="1.5" fill="none" strokeLinecap="round">
        <line x1="48" y1="230" x2="328" y2="230" />
        <line x1="188" y1="230" x2="188" y2="555" />
        <path d="M152 555 h72" />
        <circle cx="188" cy="230" r="7" fill="#FBF8F1" />
        <path d="M48 230 l-24 112 M48 230 l24 112" />
        <path d="M328 230 l-24 112 M328 230 l24 112" />
      </g>

      {/* Left pan: issuers normalized */}
      <g>
        <path d="M-2 342 h100 q-50 34 -100 0 z" fill="#EFE8D8" stroke="#5F584C" strokeWidth="1.5" />
        <circle cx="48" cy="324" r="17" fill="#F04A23" />
        <circle cx="48" cy="292" r="14" fill="#2E5BFF" />
        <circle cx="48" cy="264" r="11" fill="#F2B21B" />
      </g>

      {/* Right pan: net real share */}
      <g>
        <path d="M268 342 h120 q-60 38 -120 0 z" fill="#EFE8D8" stroke="#5F584C" strokeWidth="1.5" />
        <circle cx="328" cy="316" r="24" fill="#00B07A" filter="url(#ba-green)" />
      </g>

      {/* Execution Instrument Card (steady, clean angle) */}
      <g transform="translate(534 336) rotate(-4)">
        <rect x="-150" y="-286" width="300" height="572" rx="52" fill="#16130E" />
        <rect x="-138" y="-274" width="276" height="548" rx="42" fill="url(#ba-screen)" />
        <rect x="-40" y="-266" width="80" height="16" rx="8" fill="#16130E" />
        <text x="-118" y="-212" fontFamily="var(--font-display)" fontSize="26" fontWeight="600" fill="#16130E">
          NVDA
        </text>
        <text x="-118" y="-186" fontFamily="var(--font-mono)" fontSize="11" fill="#5F584C">
          per share, net of the wrapper
        </text>
        {[
          { y: -138, label: 'bStocks', c: '#2E5BFF', w: 196, win: true },
          { y: -70, label: 'Ondo', c: '#F2B21B', w: 152, win: false },
          { y: -2, label: 'xStocks', c: '#F04A23', w: 108, win: false },
        ].map((r) => (
          <g key={r.label}>
            <rect x="-118" y={r.y - 24} width="28" height="28" rx="8" fill={r.c} />
            <text x="-78" y={r.y - 5} fontFamily="var(--font-sans)" fontSize="15" fontWeight="500" fill="#16130E">
              {r.label}
            </text>
            <rect x="-118" y={r.y + 12} width="236" height="9" rx="4.5" fill="#E7DFCD" />
            <rect
              x="-118"
              y={r.y + 12}
              height="9"
              rx="4.5"
              width={r.w}
              fill={r.win ? '#00B07A' : '#C9BFA8'}
              filter={r.win ? 'url(#ba-green)' : undefined}
            />
          </g>
        ))}

        <rect x="-118" y="64" width="236" height="68" rx="18" fill="#16130E" />
        <text x="-98" y="92" fontFamily="var(--font-mono)" fontSize="10.5" fill="#C9BFA8">
          STELLAR MAINNET → BASE
        </text>
        <text x="-98" y="118" fontFamily="var(--font-display)" fontSize="20" fontWeight="600" fill="#F4EFE5">
          USDC / XLM → NVDAc
        </text>

        <rect x="-118" y="148" width="236" height="54" rx="16" fill="#E7F7F0" />
        <text x="-102" y="179" fontFamily="var(--font-sans)" fontSize="12.5" fontWeight="600" fill="#00805A">
          Non-custodial · Verified on-chain
        </text>
      </g>
    </svg>
  );
}
