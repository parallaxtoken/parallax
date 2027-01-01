import type { CSSProperties } from 'react';
import { ChainLogo, type NetworkLogoId } from './NetworkSelect';

/** Each network on its own orbit: diameter in px, seconds per turn, starting angle. */
const ORBITS: Array<{ id: NetworkLogoId; size: number; seconds: number; angle: number }> = [
  { id: 'base', size: 620, seconds: 70, angle: 62 },
  { id: 'stellar', size: 710, seconds: 48, angle: 200 },
  { id: 'robinhood', size: 800, seconds: 95, angle: 288 },
  { id: 'solana', size: 1000, seconds: 120, angle: 104 },
  { id: 'bsc', size: 1220, seconds: 150, angle: 246 },
];

/** The moving background of the app pages. Decoration only: it never takes a click or a screen reader's attention. */
export function Backdrop() {
  return (
    <div aria-hidden="true" className="orbits pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {ORBITS.map((o, i) => (
        <div key={o.id} className="orbit" style={{ '--size': `${o.size}px`, '--turn': `${o.seconds}s`, '--a': `${o.angle}deg`, '--i': i } as CSSProperties}>
          <span className="orbit-body">
            <ChainLogo id={o.id} className={o.id === 'stellar' ? 'size-16' : 'size-11'} />
          </span>
        </div>
      ))}
    </div>
  );
}
