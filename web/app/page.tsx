'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Folds, PayArt, PoolArt } from '@/components/Art';
import { RoundCard } from '@/components/RoundCard';
import { Stage } from '@/components/Stage';
import { chainTime, dollars, getLatestRounds, State, usd, type Round } from '@/lib/fund';
import { useText } from '@/lib/i18n';
import { settlePlain } from '@/lib/plain';

const GOALS = [500, 1000, 2500];
const PLEDGES = [[600, 1], [500, 2], [700, 3], [450, 0], [400, 2], [350, 3], [400, 1], [500, 3], [300, 2]].map(([amount, step]) => ({ amount, step }));
const RESULT = settlePlain(PLEDGES, GOALS);
const DONE = PLEDGES.length + 2;

export default function Home() {
  const { t, lang } = useText();
  const h = t.home;
  // Pledges arrive one by one, then the round closes.
  const [beat, setBeat] = useState(0);
  const [live, setLive] = useState<{ rounds: Round[]; now: number }>();
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setBeat(DONE);
    if (beat >= DONE) return;
    const timer = setTimeout(() => setBeat(beat + 1), beat === 0 ? 500 : beat >= PLEDGES.length ? 700 : 190);
    return () => clearTimeout(timer);
  }, [beat]);
  useEffect(() => {
    Promise.all([getLatestRounds(12), chainTime()]).then(
      ([rounds, now]) => setLive({ now, rounds: rounds.filter((r) => r.state === State.Open && now <= Number(r.closesAt)).slice(0, 3) }),
      () => setLive({ rounds: [], now: 0 }),
    );
  }, []);
  const money = (n: number) => dollars(usd(n), lang);
  const done = beat >= DONE;

  return (
    <>
      <section className="band hero-band">
        <Folds />
        <div className="wrap hero">
          <div>
            <h1>{h.title}</h1>
            <p className="lead">{h.lead}</p>
            <div className="actions">
              <Link className="button" href="/new">{h.start}</Link>
              <Link className="text-link" href="/practice">{h.practice}</Link>
            </div>
          </div>
          <figure className="sheet">
            <Stage pledges={PLEDGES} goals={GOALS} goalNames={GOALS.map(money)} amounts={PLEDGES.map((p) => money(p.amount))} top={3100} arrived={beat} result={done ? RESULT : undefined} label={h.stage} />
            <figcaption>
              <strong>{done ? h.result : h.sealed}</strong>
              <button className="link-button" onClick={() => setBeat(0)} disabled={!done}>{h.replay}</button>
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="wrap live">
        <div className="live-head"><h2>{h.liveTitle}</h2><Link className="text-link" href="/rounds">{h.liveAll}</Link></div>
        {live && (live.rounds.length
          ? <div className="cards">{live.rounds.map((r) => <RoundCard key={r.id} round={r} now={live.now} />)}</div>
          : <p>{h.liveEmpty} <Link href="/new">{h.start}</Link></p>)}
      </section>

      <section className="lilac cut">
        <div className="wrap compare">
          <h2>{h.compareTitle}</h2>
          {h.compare.map(([thought, answer]) => <div key={thought} className="thought"><p className="thought-said">{thought}</p><p>{answer}</p></div>)}
        </div>
      </section>

      <section className="wrap uses">
        <h2>{h.usesTitle}</h2>
        <div className="uses-row">
          <article className="use use-pay"><PayArt /><h3>{h.payTitle}</h3><p>{h.payText}</p></article>
          <article className="use use-pool"><PoolArt /><h3>{h.poolTitle}</h3><p>{h.poolText}</p></article>
        </div>
      </section>

      <section className="deep cut">
        <div className="wrap why">
          <h2>{h.whyTitle}</h2>
          <div><p className="lead">{h.why}</p><a className="text-link" href="https://www.awi.uni-heidelberg.de/md/awi/forschung/dp587.pdf" target="_blank" rel="noreferrer">{h.whyLink}</a></div>
        </div>
      </section>
    </>
  );
}
