'use client';

import { useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { ChainLogo } from '../NetworkSelect';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP);
}

/**
 * Precision SVG instrument: weighs tokenized stock wrappers in real shares per dollar
 * and shows Stellar -> Base Mainnet execution.
 * Choreographed with GSAP (transform & opacity only, zero layout shift, reduced-motion safe).
 */
export function BalanceArtifact({ className = '' }: { className?: string }) {
  const svgRef = useRef<SVGSVGElement>(null);

  useGSAP(
    (_, contextSafe) => {
      const svg = svgRef.current;
      if (!svg) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });

        tl.from('[data-ba="glow"]', { opacity: 0, duration: 0.9 }, 0)
          .from(
            '[data-ba="ring"]',
            {
              scale: 0.92,
              opacity: 0,
              transformOrigin: '390px 340px',
              stagger: 0.06,
              duration: 0.8,
            },
            0.05,
          )
          .from(
            '[data-ba="beam"]',
            {
              rotation: -4.2,
              transformOrigin: '188px 230px',
              duration: 1.05,
              ease: 'power3.out',
            },
            0.12,
          )
          .from('[data-ba="pan-left"]', { y: 12, opacity: 0, duration: 0.85 }, 0.14)
          .from('[data-ba="pan-right"]', { y: -12, opacity: 0, duration: 0.85 }, 0.14)
          .from(
            '[data-ba="issuer-orb"]',
            {
              y: -12,
              scale: 0.72,
              opacity: 0,
              transformOrigin: 'center center',
              stagger: 0.08,
              duration: 0.55,
            },
            0.32,
          )
          .from(
            '[data-ba="net-orb"]',
            {
              scale: 0.65,
              opacity: 0,
              transformOrigin: '328px 316px',
              duration: 0.65,
              ease: 'back.out(1.4)',
            },
            0.44,
          )
          .from('[data-ba="card-enter"]', { y: 20, opacity: 0, duration: 0.75 }, 0.22)
          .from(
            '[data-ba="bar"]',
            {
              scaleX: 0,
              transformOrigin: 'left center',
              stagger: 0.1,
              duration: 0.68,
              ease: 'power3.out',
            },
            0.52,
          )
          .from(
            '[data-ba="pill"]',
            { y: 10, opacity: 0, stagger: 0.08, duration: 0.45 },
            0.7,
          );

        // Calm continuous ambient motion after entrance settles
        gsap.to('[data-ba="net-orb"]', {
          scale: 1.055,
          transformOrigin: '328px 316px',
          duration: 2.8,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
          delay: 1.15,
        });

        gsap.to('[data-ba="card-float"]', {
          y: -4.5,
          duration: 3.6,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
          delay: 1.0,
        });

        gsap.to('[data-ba="ring-orbit"]', {
          rotation: 360,
          transformOrigin: '390px 340px',
          duration: 56,
          repeat: -1,
          ease: 'none',
        });

        // Subtle pointer parallax on desktop fine pointers using quickTo
        if (window.matchMedia('(pointer: fine)').matches && contextSafe) {
          const cardX = gsap.quickTo('[data-ba="card-parallax"]', 'x', {
            duration: 0.55,
            ease: 'power3.out',
          });
          const cardY = gsap.quickTo('[data-ba="card-parallax"]', 'y', {
            duration: 0.55,
            ease: 'power3.out',
          });
          const beamRot = gsap.quickTo('[data-ba="beam"]', 'rotation', {
            duration: 0.65,
            ease: 'power3.out',
          });
          const leftPanY = gsap.quickTo('[data-ba="pan-left"]', 'y', {
            duration: 0.65,
            ease: 'power3.out',
          });
          const rightPanY = gsap.quickTo('[data-ba="pan-right"]', 'y', {
            duration: 0.65,
            ease: 'power3.out',
          });

          const onMove = contextSafe((e: PointerEvent) => {
            const rect = svg.getBoundingClientRect();
            const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
            const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
            cardX(nx * 7);
            cardY(ny * 5);
            beamRot(nx * 1.4);
            leftPanY(-nx * 3.5);
            rightPanY(nx * 3.5);
          });

          const onLeave = contextSafe(() => {
            cardX(0);
            cardY(0);
            beamRot(0);
            leftPanY(0);
            rightPanY(0);
          });

          svg.addEventListener('pointermove', onMove);
          svg.addEventListener('pointerleave', onLeave);
          return () => {
            svg.removeEventListener('pointermove', onMove);
            svg.removeEventListener('pointerleave', onLeave);
          };
        }
      });
    },
    { scope: svgRef },
  );

  return (
    <svg
      ref={svgRef}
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
          <circle
            key={r}
            data-ba="ring"
            cx="390"
            cy="340"
            r={r}
            fill="none"
            stroke="#5F584C"
            strokeOpacity="0.16"
            strokeWidth="1"
          />
        ))}
        <circle
          data-ba="ring-orbit"
          cx="390"
          cy="340"
          r="215"
          fill="none"
          stroke="#00B07A"
          strokeOpacity="0.22"
          strokeWidth="1.25"
          strokeDasharray="10 14"
        />
        {Array.from({ length: 14 }).map((_, i) => (
          <line key={`h${i}`} x1="0" x2="720" y1={i * 48 + 10} y2={i * 48 + 10} stroke="#16130E" strokeOpacity="0.05" />
        ))}
        {Array.from({ length: 15 }).map((_, i) => (
          <line key={`v${i}`} y1="0" y2="680" x1={i * 48 + 10} x2={i * 48 + 10} stroke="#16130E" strokeOpacity="0.05" />
        ))}
      </g>
      <rect data-ba="glow" width="720" height="680" fill="url(#ba-glow)" />

      {/* Balance column (stationary base) */}
      <g stroke="#5F584C" strokeWidth="1.5" fill="none" strokeLinecap="round">
        <line x1="188" y1="230" x2="188" y2="555" />
        <path d="M152 555 h72" />
      </g>

      {/* Tilting balance beam pivoted at (188, 230) */}
      <g data-ba="beam" stroke="#5F584C" strokeWidth="1.5" fill="none" strokeLinecap="round">
        <line x1="48" y1="230" x2="328" y2="230" />
        <circle cx="188" cy="230" r="7" fill="#FBF8F1" />
        <path d="M48 230 l-24 112 M48 230 l24 112" />
        <path d="M328 230 l-24 112 M328 230 l24 112" />
      </g>

      {/* Left pan: issuers normalized */}
      <g data-ba="pan-left">
        <path d="M-2 342 h100 q-50 34 -100 0 z" fill="#EFE8D8" stroke="#5F584C" strokeWidth="1.5" />
        <circle data-ba="issuer-orb" cx="48" cy="324" r="17" fill="#F04A23" />
        <circle data-ba="issuer-orb" cx="48" cy="292" r="14" fill="#2E5BFF" />
        <circle data-ba="issuer-orb" cx="48" cy="264" r="11" fill="#F2B21B" />
      </g>

      {/* Right pan: net real share */}
      <g data-ba="pan-right">
        <path d="M268 342 h120 q-60 38 -120 0 z" fill="#EFE8D8" stroke="#5F584C" strokeWidth="1.5" />
        <circle data-ba="net-orb" cx="328" cy="316" r="24" fill="#00B07A" filter="url(#ba-green)" />
      </g>

      {/* Execution Instrument Card */}
      <g data-ba="card-parallax">
        <g data-ba="card-float">
          <g data-ba="card-enter">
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
                { y: -138, label: 'Base', id: 'base' as const, w: 196, win: true },
                { y: -70, label: 'Robinhood', id: 'robinhood' as const, w: 152, win: false },
                { y: -2, label: 'Binance', id: 'bsc' as const, w: 108, win: false },
              ].map((r) => (
                <g key={r.label}>
                  <svg x="-118" y={r.y - 24} width="28" height="28" viewBox="0 0 28 28">
                    <ChainLogo id={r.id} className="" />
                  </svg>
                  <text x="-78" y={r.y - 5} fontFamily="var(--font-sans)" fontSize="15" fontWeight="500" fill="#16130E">
                    {r.label}
                  </text>
                  <rect x="-118" y={r.y + 12} width="236" height="9" rx="4.5" fill="#E7DFCD" />
                  <rect
                    data-ba="bar"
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

              <g data-ba="pill">
                <rect x="-118" y="64" width="236" height="68" rx="18" fill="#16130E" />
                <text x="-98" y="92" fontFamily="var(--font-mono)" fontSize="10.5" fill="#C9BFA8">
                  STELLAR MAINNET → BASE
                </text>
                <text x="-98" y="118" fontFamily="var(--font-display)" fontSize="20" fontWeight="600" fill="#F4EFE5">
                  USDC / XLM → NVDAc
                </text>
              </g>

              <g data-ba="pill">
                <rect x="-118" y="148" width="236" height="54" rx="16" fill="#E7F7F0" />
                <text x="-102" y="179" fontFamily="var(--font-sans)" fontSize="12.5" fontWeight="600" fill="#00805A">
                  Verified on-chain
                </text>
              </g>
            </g>
          </g>
        </g>
      </g>
    </svg>
  );
}
