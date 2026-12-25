'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { EditionBanner } from './EditionBanner';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP);
}

const THEME_KEY = 'parallax_theme_v1';

const NAV_ITEMS: Array<{ label: string; href: string; external?: boolean }> = [
  { label: 'Home', href: '/' },
  { label: 'Shelf', href: '/app' },
  { label: 'Swap', href: '/app/swap' },
  { label: 'Agent', href: '/app/orbit' },
  { label: 'Docs', href: '/docs' },
];

const isActive = (path: string, href: string): boolean => {
  if (href === '/') return path === '/';
  if (href === '/app') return path === '/app' || path.startsWith('/app/t/');
  return path === href || path.startsWith(`${href}/`);
};

export function Nav() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<'day' | 'night'>('day');
  const path = usePathname() ?? '/';
  const headerRef = useRef<HTMLElement>(null);
  const themeIconRef = useRef<HTMLSpanElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

  const { contextSafe } = useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('[data-nav="bar"]', {
          y: -10,
          opacity: 0,
          duration: 0.45,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        });
      });
    },
    { scope: headerRef },
  );

  useGSAP(
    () => {
      if (!open || !mobileMenuRef.current) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(mobileMenuRef.current, {
          y: -8,
          opacity: 0,
          duration: 0.24,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      });
    },
    { scope: headerRef, dependencies: [open] },
  );

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_KEY);
      if (saved === 'day' || saved === 'night') {
        setTheme(saved);
        document.documentElement.dataset.edition = saved;
      } else {
        const cur = document.documentElement.dataset.edition === 'night' ? 'night' : 'day';
        setTheme(cur);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const animateThemeIcon = contextSafe(() => {
    if (!themeIconRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(
      themeIconRef.current,
      { rotation: -140, scale: 0.72 },
      { rotation: 0, scale: 1, duration: 0.36, ease: 'power3.out', clearProps: 'transform' },
    );
  });

  function toggleTheme() {
    const current = document.documentElement.dataset.edition === 'night' ? 'night' : 'day';
    const next: 'day' | 'night' = current === 'day' ? 'night' : 'day';
    setTheme(next);
    document.documentElement.dataset.edition = next;
    animateThemeIcon();
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      /* ignore */
    }
  }

  return (
    <>
      <header ref={headerRef} className="sticky top-3 z-50 mx-auto w-[min(1180px,calc(100%-24px))]">
        <nav
          data-nav="bar"
          aria-label="Primary"
          className="flex items-center justify-between gap-2 rounded-[var(--radius-capsule)] bg-[#16130E]/95 px-3 py-2 text-[#F4EFE5] ring-1 ring-white/10 backdrop-blur-xl shadow-[0_18px_40px_-20px_rgba(0,0,0,.55)]"
        >
          <Link href="/" className="group flex items-center gap-2.5 pl-2 font-display text-xl tracking-tight">
            <svg className="size-6 text-net transition-transform duration-300 group-hover:rotate-45" viewBox="0 0 100 100" fill="none">
              <circle cx="50" cy="50" r="44" fill="#00B07A" fillOpacity="0.15" />
              <circle cx="50" cy="50" r="40" stroke="#00B07A" strokeWidth="6" strokeDasharray="140 30" strokeLinecap="round" />
              <path d="M 50 16 C 68 34, 68 66, 50 84 C 32 66, 32 34, 50 16 Z" stroke="#00B07A" strokeWidth="6" strokeLinejoin="round" />
              <path d="M 16 50 C 34 68, 66 68, 84 50 C 66 32, 34 32, 16 50 Z" stroke="#00B07A" strokeWidth="6" strokeLinejoin="round" />
              <circle cx="50" cy="50" r="7" fill="#F4EFE5" />
              <circle cx="50" cy="50" r="3.5" fill="#16130E" />
            </svg>
            <span className="font-semibold text-[#F4EFE5]">Parallax</span>
          </Link>

          <div className="hidden items-center gap-1 rounded-[14px] bg-white/5 p-1 text-sm md:flex">
            {NAV_ITEMS.map((item) => {
              if (item.external) {
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-[10px] px-3 py-1.5 text-[#F4EFE5]/80 transition hover:bg-white/10 hover:text-[#F4EFE5]"
                  >
                    {item.label}
                  </a>
                );
              }
              const on = isActive(path, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={on ? 'page' : undefined}
                  className={`rounded-[10px] px-3 py-1.5 transition-all duration-200 ${
                    on
                      ? 'bg-white/15 text-[#F4EFE5] shadow-[0_0_0_1px_rgba(244,239,229,.35),0_0_18px_rgba(0,176,122,.45)]'
                      : 'text-[#F4EFE5]/80 hover:bg-white/10 hover:text-[#F4EFE5]'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'day' ? 'Switch to dark mode' : 'Switch to light mode'}
              title={theme === 'day' ? 'Dark mode' : 'Light mode'}
              className="grid size-9 place-items-center rounded-[12px] bg-white/10 text-[#F4EFE5] transition hover:bg-white/20"
            >
              <span ref={themeIconRef} className="inline-flex">
                {theme === 'day' ? <Moon size={16} /> : <Sun size={16} />}
              </span>
            </button>
            <button
              type="button"
              className="grid size-9 place-items-center rounded-[12px] bg-white/10 md:hidden"
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
            >
              {open ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </nav>

        {open && (
          <div
            ref={mobileMenuRef}
            className="mt-2 grid gap-1 rounded-[var(--radius-capsule)] bg-[#16130E]/95 p-2 text-[#F4EFE5] md:hidden"
          >
            {NAV_ITEMS.map((item) => {
              if (item.external) {
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => setOpen(false)}
                    className="rounded-[12px] px-3 py-2 hover:bg-white/10"
                  >
                    {item.label}
                  </a>
                );
              }
              const on = isActive(path, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  aria-current={on ? 'page' : undefined}
                  className={`rounded-[12px] px-3 py-2 transition ${
                    on
                      ? 'bg-white/15 shadow-[0_0_0_1px_rgba(244,239,229,.35),0_0_18px_rgba(0,176,122,.45)]'
                      : 'hover:bg-white/10'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        )}
      </header>
      <EditionBanner />
    </>
  );
}
