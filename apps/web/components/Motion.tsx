'use client';

import { useRef, type ReactNode } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP, ScrollTrigger);
}

/**
 * Choreographed entrance timeline for the Home hero column.
 * Targets children tagged with data-hero="badge|title|body|actions|steps".
 */
export function HeroEntrance({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const scopeRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const tl = gsap.timeline({
          defaults: { ease: 'power3.out', clearProps: 'transform,opacity' },
        });
        tl.from('[data-hero="badge"]', { y: 12, opacity: 0, duration: 0.45 })
          .from('[data-hero="title"]', { y: 20, opacity: 0, duration: 0.65 }, '<0.07')
          .from('[data-hero="body"]', { y: 16, opacity: 0, duration: 0.55 }, '<0.09')
          .from('[data-hero="actions"]', { y: 14, opacity: 0, duration: 0.5 }, '<0.08')
          .from(
            '[data-hero="step"]',
            { y: 14, opacity: 0, duration: 0.45, stagger: 0.07 },
            '<0.08',
          );
      });
    },
    { scope: scopeRef },
  );

  return (
    <div ref={scopeRef} className={className}>
      {children}
    </div>
  );
}

/**
 * Scroll-triggered (or immediate above-the-fold) reveal wrapper.
 * If descendants carry data-reveal, they stagger in; otherwise the wrapper itself animates.
 * Clears transform/opacity after completion so CSS hover lifts & sticky positioning stay intact.
 */
export function ScrollReveal({
  children,
  className = '',
  immediate = false,
  stagger = 0.075,
  y = 20,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  immediate?: boolean;
  stagger?: number;
  y?: number;
  delay?: number;
}) {
  const scopeRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const el = scopeRef.current;
      if (!el) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const items = el.querySelectorAll('[data-reveal]');
        const targets = items.length > 0 ? items : el;

        const vars: gsap.TweenVars = {
          y,
          opacity: 0,
          duration: 0.62,
          delay,
          ease: 'power3.out',
          stagger: items.length > 0 ? stagger : 0,
          clearProps: 'transform,opacity',
        };

        if (!immediate) {
          vars.scrollTrigger = {
            trigger: el,
            start: 'top 87%',
            once: true,
          };
        }

        gsap.from(targets, vars);
      });
    },
    { scope: scopeRef },
  );

  return (
    <div ref={scopeRef} className={className}>
      {children}
    </div>
  );
}
