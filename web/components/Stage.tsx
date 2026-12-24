'use client';

import type { CSSProperties } from 'react';
import type { PlainPledge } from '@/lib/plain';

const BASE = 430;
const TALL = 390;
const COLUMN = { x: 330, width: 150 };
const NOTE = { width: 100, height: 100 };

/**
 * Sealed pledges on the left, goals on the right. While a round is open the
 * pledges have no height, because nobody can know the total. When it closes, the
 * group stacks up past its goal and the others slide back.
 */
export function Stage({ pledges, goals, goalNames, amounts, top, arrived, result, notes, mine, label }: {
  pledges: PlainPledge[];
  goals: number[];
  goalNames: string[];
  /** Shown on notes that moved. */
  amounts: string[];
  /** Amount at the top of the drawing. */
  top: number;
  arrived: number;
  result?: { goal: number; isIn: boolean[] };
  /** Conditions, for practice mode. */
  notes?: string[];
  mine?: number;
  label: string;
}) {
  const y = (amount: number) => BASE - (amount / top) * TALL;
  const columns = 3;
  let stacked = 0;
  let back = 0;
  return (
    <svg className="stage" viewBox="0 0 560 460" role="img" aria-label={label} direction="ltr">
      {goals.map((g, i) => g <= top && (
        <g key={g} className="goal" data-reached={(result && i <= result.goal) || undefined} data-won={(result && i === result.goal) || undefined}>
          <path d={`M${COLUMN.x - 14} ${y(g)}H552`} />
          <text x="552" y={y(g) - 8} textAnchor="end">{goalNames[i]}</text>
        </g>
      ))}
      <path className="stage-floor" d={`M10 ${BASE + 1}H552`} />
      {pledges.map((p, i) => {
        const isIn = result?.isIn[i];
        const sealedX = 8 + (i % columns) * 102 + (Math.floor(i / columns) % 2) * 6;
        const sealedY = 74 + Math.floor(i / columns) * 118;
        let [x, top_, sx, sy, turn] = [sealedX, sealedY, 0.94, 0.62, ((i * 37) % 9) - 4];
        if (result) {
          if (isIn) {
            stacked += p.amount;
            [x, top_, sx, sy, turn] = [COLUMN.x, y(stacked), COLUMN.width / NOTE.width, (y(stacked - p.amount) - y(stacked) - 3) / NOTE.height, 0];
          } else {
            [x, top_, sx, sy, turn] = [14 + (back % 3) * 98, BASE - 62 - Math.floor(back / 3) * 68, 0.9, 0.56, 0];
            back++;
          }
        }
        const here = i < arrived;
        const style = {
          transform: here ? `translate(${x}px, ${top_}px) rotate(${turn}deg) scale(${sx}, ${sy.toFixed(3)})` : `translate(${x}px, -90px) rotate(${turn * 4}deg) scale(0.94, 0.62)`,
          opacity: here ? 1 : 0,
          transitionDelay: result ? `${i * 55}ms` : '0ms',
        } as CSSProperties;
        const cy = top_ + (sy * NOTE.height) / 2;
        return (
          <g key={i}>
            <g className="note" style={style} data-in={isIn || undefined} data-out={isIn === false || undefined} data-mine={mine === i || undefined}>
              <rect width={NOTE.width} height={NOTE.height} rx="4" className="note-paper" />
              <path d="M0 0H100V6L50 58 0 6Z" className="note-flap" />
              <path d="M50 36l15 17-6 27H41l-6-27Z" className="note-seal" />
            </g>
            {result && here && (
              <text className="note-text" data-in={isIn || undefined} x={isIn ? COLUMN.x + COLUMN.width / 2 : x + 45} y={cy} textAnchor="middle" dominantBaseline="central">
                {amounts[i]}
              </text>
            )}
            {notes && here && <text className="note-hint" x={isIn ? COLUMN.x - 20 : x + 45} y={isIn ? cy : top_ - 7} textAnchor={isIn ? 'end' : 'middle'} dominantBaseline={isIn ? 'central' : 'auto'}>{notes[i]}</text>}
          </g>
        );
      })}
    </svg>
  );
}
