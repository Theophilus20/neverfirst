'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Cover } from './Art';
import { useText } from '@/lib/i18n';
import { countReal, dollars, isPool, State, type Round } from '@/lib/fund';

export type Stand = 'open' | 'ready' | 'counting' | 'opened' | 'refunded';
export function standOf(r: Round, now: number): Stand {
  if (r.state === State.Open) return now > Number(r.closesAt) ? 'ready' : 'open';
  if (r.state === State.Opened) return 'opened';
  return r.state === State.Refunding ? 'refunded' : 'counting';
}

/** How many pledges are real: a number, or why there is none yet. `text` says it in one line. */
export function usePledges(round: Round, stand: Stand) {
  const { card } = useText().t;
  const [seen, setSeen] = useState<{ of: string; real: number | 'failed' }>();
  useEffect(() => {
    let stale = false;
    const show = (real: number | 'failed') => !stale && setSeen({ of: round.encRealPledges, real });
    if (round.backers) countReal(round).then(show, () => show('failed'));
    return () => { stale = true; };
  }, [round]);
  // A pledge that has just arrived makes a new count, and the last one says nothing about it.
  const real: number | 'checking' | 'failed' = round.counted ? round.realPledges : seen?.of === round.encRealPledges ? seen.real : 'checking';
  const text = round.backers === 0 || typeof real === 'string' ? card.backers(round.backers) : (stand === 'open' ? card.realSoFar : card.real)(real, round.backers);
  return { real, text };
}

export function RoundCard({ round, now }: { round: Round; now: number }) {
  const { t, lang } = useText();
  const stand = standOf(round, now);
  const pledges = usePledges(round, stand);
  return (
    <Link className="card" href={`/round?id=${round.id}`}>
      <Cover id={round.id} />
      <span className="card-body">
        <span className="card-state" data-stand={stand}>{t.states[stand]}</span>
        <strong className="card-title">{round.title}</strong>
        <span className="card-kind">{isPool(round) ? t.card.pool : t.card.pay}</span>
        <span className="card-foot">
          <span>{stand === 'opened' ? t.card.reached(dollars(round.goals[round.step - 1], lang)) : round.goals.map((g) => dollars(g, lang)).join(' / ')}</span>
          <span>{pledges.text}</span>
        </span>
      </span>
    </Link>
  );
}
