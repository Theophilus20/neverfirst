'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHead } from '@/components/PageHead';
import { RoundCard } from '@/components/RoundCard';
import { chainTime, explain, getLatestRounds, getPledgedTo, getRound, type Problem, type Round } from '@/lib/fund';
import { useText } from '@/lib/i18n';
import { useWallet } from '@/lib/wallet';

export default function Rounds() {
  const { t } = useText();
  const { address } = useWallet();
  const [mine, setMine] = useState(false);
  const [data, setData] = useState<{ rounds: Round[]; now: number }>();
  const [problem, setProblem] = useState<Problem>();
  useEffect(() => {
    let stale = false;
    setData(undefined);
    setProblem(undefined);
    const load = mine && address ? getPledgedTo(address).then((ids) => Promise.all([...ids].reverse().map(getRound))) : getLatestRounds(48);
    Promise.all([load, chainTime()]).then(([rounds, now]) => !stale && setData({ rounds, now }), (e) => !stale && setProblem(explain(e)));
    return () => { stale = true; };
  }, [mine, address]);
  return (
    <>
      <PageHead title={t.explore.title} lead={t.explore.lead} />
      <div className="wrap page wide">
        {address && (
          <div className="tabs">
            <button aria-pressed={!mine} onClick={() => setMine(false)}>{t.explore.all}</button>
            <button aria-pressed={mine} onClick={() => setMine(true)}>{t.explore.mine}</button>
          </div>
        )}
        {problem && <p className="problem" role="alert">{t.problems[problem]}</p>}
        {!data && !problem && <p className="working">{t.ui.loading}</p>}
        {data && (data.rounds.length
          ? <div className="cards">{data.rounds.map((r) => <RoundCard key={r.id} round={r} now={data.now} />)}</div>
          : <p className="lead">{t.explore.empty} <Link href="/new">{t.explore.first}</Link></p>)}
      </div>
    </>
  );
}
