'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export type NetworkLogoId = 'base' | 'robinhood' | 'solana' | 'bsc' | 'stellar';

/** Brand outlines from Simple Icons (CC0), on a 24 x 24 grid. */
const MARKS: Record<Exclude<NetworkLogoId, 'base'>, { ground: string; ink: string; path: string }> = {
  solana: {
    ground: '#000000',
    ink: 'url(#solana-ink)',
    path: 'm23.8764 18.0313-3.962 4.1393a.9201.9201 0 0 1-.306.2106.9407.9407 0 0 1-.367.0742H.4599a.4689.4689 0 0 1-.2522-.0733.4513.4513 0 0 1-.1696-.1962.4375.4375 0 0 1-.0314-.2545.4438.4438 0 0 1 .117-.2298l3.9649-4.1393a.92.92 0 0 1 .3052-.2102.9407.9407 0 0 1 .3658-.0746H23.54a.4692.4692 0 0 1 .2523.0734.4531.4531 0 0 1 .1697.196.438.438 0 0 1 .0313.2547.4442.4442 0 0 1-.1169.2297zm-3.962-8.3355a.9202.9202 0 0 0-.306-.2106.941.941 0 0 0-.367-.0742H.4599a.4687.4687 0 0 0-.2522.0734.4513.4513 0 0 0-.1696.1961.4376.4376 0 0 0-.0314.2546.444.444 0 0 0 .117.2297l3.9649 4.1394a.9204.9204 0 0 0 .3052.2102c.1154.049.24.0744.3658.0746H23.54a.469.469 0 0 0 .2523-.0734.453.453 0 0 0 .1697-.1961.4382.4382 0 0 0 .0313-.2546.4444.4444 0 0 0-.1169-.2297zM.46 6.7225h18.7815a.9411.9411 0 0 0 .367-.0742.9202.9202 0 0 0 .306-.2106l3.962-4.1394a.4442.4442 0 0 0 .117-.2297.4378.4378 0 0 0-.0314-.2546.453.453 0 0 0-.1697-.196.469.469 0 0 0-.2523-.0734H4.7596a.941.941 0 0 0-.3658.0745.9203.9203 0 0 0-.3052.2102L.1246 5.9687a.4438.4438 0 0 0-.1169.2295.4375.4375 0 0 0 .0312.2544.4512.4512 0 0 0 .1692.196.4689.4689 0 0 0 .2518.0739z',
  },
  robinhood: {
    ground: '#CCFF00',
    ink: '#110E08',
    path: 'M2.84 24h.53c.096 0 .192-.048.224-.128C7.591 13.696 11.94 8.656 14.67 5.638c.112-.128.064-.225-.096-.225h-4.88a.55.55 0 0 0-.45.225L5.746 9.972c-.514.642-.642 1.236-.642 2.086v4.43c-1.14 3.194-1.862 5.361-2.392 7.32-.032.125.016.192.129.192M20.447.646c-.754-.802-4.157-.834-5.73-.224a3 3 0 0 0-.786.465 41 41 0 0 0-3.323 3.178c-.112.113-.064.225.097.225h5.409c.497 0 .786.289.786.786v6.1c0 .16.128.208.225.064l3.258-4.254c.53-.69.69-.898.835-1.861.192-1.413.08-3.58-.77-4.479m-6.982 16.18 2.231-3.676a.7.7 0 0 0 .064-.29V6.73c0-.16-.112-.225-.224-.097-3.355 3.74-5.971 7.672-8.395 12.407-.06.12.016.225.16.177l5.009-1.54c.565-.174.882-.402 1.155-.852',
  },
  bsc: {
    ground: '#F0B90B',
    ink: '#1E2026',
    path: 'M16.624 13.9202l2.7175 2.7154-7.353 7.353-7.353-7.352 2.7175-2.7164 4.6355 4.6595 4.6356-4.6595zm4.6366-4.6366L24 12l-2.7154 2.7164L18.5682 12l2.6924-2.7164zm-9.272.001l2.7163 2.6914-2.7164 2.7174v-.001L9.2721 12l2.7164-2.7154zm-9.2722-.001L5.4088 12l-2.6914 2.6924L0 12l2.7164-2.7164zM11.9885.0115l7.353 7.329-2.7174 2.7154-4.6356-4.6356-4.6355 4.6595-2.7174-2.7154 7.353-7.353z',
  },
  stellar: {
    ground: '#0F0F0F',
    ink: '#FFFFFF',
    path: 'M12.003 1.716c-1.37 0-2.7.27-3.948.78A10.18 10.18 0 0 0 2.66 7.901a10.136 10.136 0 0 0-.797 3.954c0 .258.01.516.027.775a1.942 1.942 0 0 1-1.055 1.88L0 14.934v1.902l2.463-1.26.072-.032v.005l.77-.39.758-.385.066-.039 14.807-7.56 1.666-.847 3.392-1.732V2.694L17.792 5.86 3.744 13.025l-.104.055-.017-.115a8.286 8.286 0 0 1-.071-1.105c0-2.255.88-4.377 2.474-5.977a8.462 8.462 0 0 1 2.71-1.82 8.513 8.513 0 0 1 3.2-.654h.067a8.41 8.41 0 0 1 4.09 1.055l1.628-.83.126-.066a10.11 10.11 0 0 0-5.845-1.853zM24 7.143 5.047 16.808l-1.666.847L0 19.382v1.902l3.282-1.671 2.91-1.485 14.058-7.153.105-.055.016.115c.05.369.072.743.072 1.11 0 2.255-.88 4.383-2.475 5.978a8.461 8.461 0 0 1-2.71 1.82 8.305 8.305 0 0 1-3.2.654h-.06c-1.441 0-2.86-.369-4.102-1.061l-.066.033-1.683.857c.594.418 1.232.776 1.903 1.062a10.11 10.11 0 0 0 3.947.797 10.09 10.09 0 0 0 7.17-2.975 10.136 10.136 0 0 0 2.969-7.18c0-.259-.005-.523-.027-.781a1.942 1.942 0 0 1 1.055-1.88L24 9.044z',
  },
};

export function ChainLogo({ id, className = 'size-5' }: { id: NetworkLogoId; className?: string }) {
  if (id === 'base') {
    return (
      <svg className={className} viewBox="0 0 111 111" aria-hidden="true">
        <circle cx="55.5" cy="55.5" r="55.5" fill="#FFFFFF" />
        <path
          transform="translate(5.5 5.5) scale(0.9)"
          d="M54.921 110.034C85.359 110.034 110.034 85.402 110.034 55.017C110.034 24.6319 85.359 0 54.921 0C26.0432 0 2.35281 22.1714 0 50.3923H72.8467V59.6416H0C2.35281 87.8625 26.0432 110.034 54.921 110.034Z"
          fill="#0052FF"
        />
      </svg>
    );
  }
  const mark = MARKS[id];
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
      {id === 'solana' && (
        <defs>
          <linearGradient id="solana-ink" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#9945FF" />
            <stop offset="1" stopColor="#14F195" />
          </linearGradient>
        </defs>
      )}
      <circle cx="24" cy="24" r="24" fill={mark.ground} />
      <path transform="translate(12 12)" d={mark.path} fill={mark.ink} />
    </svg>
  );
}

export interface NetworkOption<T extends string = NetworkLogoId> {
  id: T;
  /** Which chain logo to draw, when `id` is not itself a chain. */
  logo?: NetworkLogoId;
  name: string;
  subtitle?: string;
  rightPrimary?: string;
  rightSecondary?: string;
  badge?: string;
  disabled?: boolean;
}

export function NetworkSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  compact = false,
}: {
  label?: string;
  value: T;
  options: NetworkOption<T>[];
  onChange: (id: T) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.id === value) ?? options[0]!;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      {label && (
        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-graphite">
          {label}
        </label>
      )}
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2.5 rounded-xl border bg-paper text-left transition ${
          open ? 'border-net ring-1 ring-net/40' : 'border-rule hover:border-net/60'
        } ${compact ? 'px-2.5 py-2' : 'px-3 py-2.5'}`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <ChainLogo id={selected.logo ?? (selected.id as NetworkLogoId)} className={compact ? 'size-5 shrink-0' : 'size-6 shrink-0'} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className={`truncate font-semibold text-ink ${compact ? 'text-xs' : 'text-sm'}`}>
                {selected.name}
              </span>
              {selected.badge && (
                <span className="shrink-0 rounded-full bg-session/20 px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                  {selected.badge}
                </span>
              )}
            </span>
            {selected.subtitle && !compact && (
              <span className="line-clamp-2 text-[11px] leading-snug text-graphite">{selected.subtitle}</span>
            )}
          </span>
        </span>

        <span className="flex shrink-0 items-center gap-2">
          {(selected.rightPrimary || selected.rightSecondary) && (
            <span className="text-right">
              {selected.rightPrimary && (
                <span className="block font-mono text-xs font-semibold text-net">
                  {selected.rightPrimary}
                </span>
              )}
              {selected.rightSecondary && (
                <span className="block font-mono text-[10px] text-graphite">
                  {selected.rightSecondary}
                </span>
              )}
            </span>
          )}
          <ChevronDown
            className={`size-4 text-graphite transition-transform duration-200 ${
              open ? 'rotate-180 text-net' : ''
            }`}
          />
        </span>
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 overflow-hidden rounded-xl border border-rule bg-paper-3 p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.28)]"
        >
          {options.map((opt) => {
            const active = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={active}
                disabled={opt.disabled}
                onClick={() => {
                  if (opt.disabled) return;
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                  opt.disabled
                    ? 'cursor-not-allowed opacity-60'
                    : active
                      ? 'bg-net/12 text-ink'
                      : 'hover:bg-paper-2 text-ink'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <ChainLogo id={opt.logo ?? (opt.id as NetworkLogoId)} className="size-5 shrink-0" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-ink">{opt.name}</span>
                      {opt.badge && (
                        <span className="shrink-0 rounded-full bg-session/20 px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                          {opt.badge}
                        </span>
                      )}
                    </span>
                    {opt.subtitle && (
                      <span className="block truncate text-[11px] text-graphite">{opt.subtitle}</span>
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {(opt.rightPrimary || opt.rightSecondary) && (
                    <span className="text-right">
                      {opt.rightPrimary && (
                        <span className="block font-mono text-[11px] font-semibold text-net">
                          {opt.rightPrimary}
                        </span>
                      )}
                      {opt.rightSecondary && (
                        <span className="block font-mono text-[10px] text-graphite">
                          {opt.rightSecondary}
                        </span>
                      )}
                    </span>
                  )}
                  {active && !opt.disabled && <Check className="size-3.5 text-net" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
