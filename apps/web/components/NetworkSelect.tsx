'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export type NetworkLogoId = 'base' | 'robinhood' | 'solana' | 'bsc' | 'stellar';

export function ChainLogo({
  id,
  className = 'size-5',
}: {
  id: NetworkLogoId;
  className?: string;
}) {
  if (id === 'base') {
    return (
      <svg className={className} viewBox="0 0 111 111" fill="none" aria-hidden="true">
        <circle cx="55.5" cy="55.5" r="55.5" fill="#0052FF" />
        <path
          d="M55.4 93.2C76.3 93.2 93.2 76.3 93.2 55.5C93.2 34.7 76.3 17.8 55.4 17.8C35.6 17.8 19.3 33.1 17.8 52.5H67.6V58.5H17.8C19.3 77.9 35.6 93.2 55.4 93.2Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }
  if (id === 'robinhood') {
    return (
      <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <circle cx="16" cy="16" r="16" fill="#00C805" />
        <path
          d="M21.8 8.2C17.2 8.7 13.6 11.4 11.8 15.8L10.4 19.2L12.7 19.9L11.2 23.8L13.1 24.4L14.7 20.4C17.6 19.5 20.1 17.1 21.3 13.9C22 12 22.2 10 21.8 8.2ZM19.1 13.4C18.3 15.5 16.8 17.2 14.9 18.1L17.4 12.1L15.7 11.5L13.4 16.9C14.8 13.5 17.3 11.2 20.1 10.5C20 11.5 19.6 12.5 19.1 13.4Z"
          fill="#0B130B"
        />
      </svg>
    );
  }
  if (id === 'solana') {
    return (
      <svg className={className} viewBox="0 0 128 128" fill="none" aria-hidden="true">
        <circle cx="64" cy="64" r="64" fill="#111217" />
        <path
          d="M35.5 82.8C36.3 82 37.4 81.5 38.6 81.5H95.5C97.4 81.5 98.4 83.8 97 85.1L88.5 93.6C87.7 94.4 86.6 94.9 85.4 94.9H28.5C26.6 94.9 25.6 92.6 27 91.3L35.5 82.8Z"
          fill="#00FFA3"
        />
        <path
          d="M35.5 34.4C36.3 33.6 37.4 33.1 38.6 33.1H95.5C97.4 33.1 98.4 35.4 97 36.7L88.5 45.2C87.7 46 86.6 46.5 85.4 46.5H28.5C26.6 46.5 25.6 44.2 27 42.9L35.5 34.4Z"
          fill="#DC1FFF"
        />
        <path
          d="M88.5 58.5C87.7 57.7 86.6 57.2 85.4 57.2H28.5C26.6 57.2 25.6 59.5 27 60.8L35.5 69.3C36.3 70.1 37.4 70.6 38.6 70.6H95.5C97.4 70.6 98.4 68.3 97 67L88.5 58.5Z"
          fill="#03E1FF"
        />
      </svg>
    );
  }
  if (id === 'bsc') {
    return (
      <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <circle cx="16" cy="16" r="16" fill="#F0B90B" />
        <path
          d="M16 7.5L19.1 10.6L17.3 12.4L16 11.1L14.7 12.4L12.9 10.6L16 7.5ZM10.6 12.9L12.4 14.7L10.6 16.5L8.8 14.7L10.6 12.9ZM21.4 12.9L23.2 14.7L21.4 16.5L19.6 14.7L21.4 12.9ZM16 14.2L17.8 16L16 17.8L14.2 16L16 14.2ZM16 20.9L17.3 19.6L19.1 21.4L16 24.5L12.9 21.4L14.7 19.6L16 20.9Z"
          fill="#16130E"
        />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#141414" />
      <path
        d="M23.5 9.8L10.3 16.5L8.5 17.4L9.2 18.8L11.2 17.8L24.2 11.2L23.5 9.8ZM22.8 13.2L9.8 19.8L8.5 20.5L9.2 21.9L10.5 21.2L23.5 14.6L22.8 13.2Z"
        fill="#FFFFFF"
      />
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
