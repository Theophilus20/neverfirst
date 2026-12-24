'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { flaps, LOGO_OPEN, openingRadius } from '@/lib/flaps';
import { WORDMARK_BOX, WORDMARK_PATH } from '@/lib/wordmark';

const DURATION = 1100;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** Moves smoothly to `target`, or jumps there for people who prefer less motion. */
function useGlide(target: number) {
  const [value, setValue] = useState(target);
  const now = useRef(target);
  useEffect(() => {
    const from = now.current;
    if (from === target) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(time) {
      const t = still ? 1 : Math.min(1, Math.max(0, (time - start) / DURATION));
      now.current = from + (target - from) * ease(t);
      setValue(now.current);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

function Flaps({ open, seam }: { open: number; seam: number }) {
  const id = useId();
  const all = flaps(open);
  return (
    <>
      <circle className="mark-heart" r={openingRadius(open) * 0.93} />
      <mask id={id} maskUnits="userSpaceOnUse" x="-110" y="-110" width="220" height="220">
        <g fill="#fff" stroke="#000" strokeWidth={seam} strokeLinejoin="round">
          {all.map((f, i) => <path key={i} d={f.shape} />)}
        </g>
      </mask>
      <g mask={`url(#${id})`}>
        {all.map((f, i) => (
          <g key={i}>
            <path className="mark-flap" d={f.shape} />
            <path className="mark-shade" d={f.shade} />
          </g>
        ))}
      </g>
    </>
  );
}

export function Logo() {
  const [x, y, w, h] = WORDMARK_BOX;
  const k = 0.16;
  return (
    <svg className="logo" viewBox={`-104 -104 ${Math.ceil(248 + w * k)} 208`} preserveAspectRatio="xMinYMid" role="img" aria-label="Neverfirst">
      <Flaps open={LOGO_OPEN} seam={6} />
      <path className="logo-word" transform={`translate(${138 - x * k} ${-(y + h / 2) * k + 8}) scale(${k})`} d={WORDMARK_PATH} />
    </svg>
  );
}

/** A plain mark, used large as page decoration. */
export function Mark({ open = LOGO_OPEN, className }: { open?: number; className?: string }) {
  const value = useGlide(open);
  return (
    <svg className={className} viewBox="-104 -104 208 208" aria-hidden="true">
      <Flaps open={value} seam={2.5} />
    </svg>
  );
}
