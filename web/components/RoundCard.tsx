'use client';

import Link from 'next/link';
import { Cover } from './Art';
import { useText } from '@/lib/i18n';
import { dollars, isPool, State, type Round } from '@/lib/fund';

export type Stand = 'open' | 'ready' | 'counting' | 'opened' | 'refunded';
export function standOf(r: Round, now: number): Stand {
  if (r.state === State.Open) return now > Number(r.closesAt) ? 'ready' : 'open';
  if (r.state === State.Opened) return 'opened';
  return r.state === State.Refunding ? 'refunded' : 'counting';
}

export function RoundCard({ round, now }: { round: Round; now: number }) {
  const { t, lang } = useText();
  const stand = standOf(round, now);
  return (
    <Link className="card" href={`/round?id=${round.id}`}>
      <Cover id={round.id} />
      <span className="card-body">
        <span className="card-state" data-stand={stand}>{t.states[stand]}</span>
        <strong className="card-title">{round.title}</strong>
        <span className="card-kind">{isPool(round) ? t.card.pool : t.card.pay}</span>
        <span className="card-foot">
          <span>{stand === 'opened' ? t.card.reached(dollars(round.goals[round.step - 1], lang)) : round.goals.map((g) => dollars(g, lang)).join(' / ')}</span>
          <span>{t.card.backers(round.backers)}</span>
        </span>
      </span>
    </Link>
  );
}
