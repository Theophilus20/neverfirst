'use client';

import { useState } from 'react';
import { Choices } from '@/components/Choices';
import { PageHead } from '@/components/PageHead';
import { Stage } from '@/components/Stage';
import { dollars, usd } from '@/lib/fund';
import { useText } from '@/lib/i18n';
import { settlePlain } from '@/lib/plain';

const GOALS = [500, 1000, 2500, 5000];
const OTHERS = [[250, 0], [350, 1], [250, 1], [500, 2], [400, 2], [250, 2], [900, 3], [600, 4]].map(([amount, step]) => ({ amount, step }));
const AMOUNTS = [100, 300, 600, 1000];

export default function Practice() {
  const { t, lang } = useText();
  const p = t.practice;
  const [amount, setAmount] = useState(1);
  const [step, setStep] = useState<number>();
  const [closed, setClosed] = useState(false);
  const [reveal, setReveal] = useState(false);
  const money = (n: number) => dollars(usd(n), lang);
  const all = step === undefined ? OTHERS : [...OTHERS, { amount: AMOUNTS[amount], step }];
  const result = settlePlain(all, GOALS);
  const opened = result.goal >= 0;
  return (
    <>
      <PageHead title={p.title} lead={p.lead} />
      <div className="wrap page wide">
        <div className="practice">
          <div className="sheet">
            <Stage
              pledges={all} goals={GOALS} goalNames={GOALS.map(money)} amounts={all.map((x) => money(x.amount))} top={5400} arrived={closed ? all.length : OTHERS.length}
              result={closed ? result : undefined} mine={OTHERS.length} label={closed ? (opened ? p.opened(money(GOALS[result.goal]), money(result.total)) : p.failed) : p.before}
              notes={reveal ? all.map((x) => (x.step < GOALS.length ? money(GOALS[x.step]) : p.never)) : undefined}
            />
          </div>
          <div>
            {closed ? (
              <div role="status">
                <h2>{opened ? p.opened(money(GOALS[result.goal]), money(result.total)) : p.failed}</h2>
                <p className="lead">{!opened ? p.allBack : result.isIn[OTHERS.length] ? p.in : p.out}</p>
                <div className="actions">
                  <button className="button" onClick={() => { setClosed(false); setReveal(false); }}>{p.again}</button>
                  {!reveal && <button className="link-button" onClick={() => setReveal(true)}>{p.reveal}</button>}
                </div>
                {reveal && <p className="hint">{p.revealHint}</p>}
              </div>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); setClosed(true); }}>
                <p className="hint">{p.before}</p>
                <Choices name="amount" legend={t.round.amount} options={AMOUNTS.map(money)} value={amount} onChange={setAmount} />
                <Choices name="step" legend={t.round.condition} options={GOALS.map(money)} value={step} onChange={setStep} />
                <button className="button" disabled={step === undefined}>{p.send}</button>
              </form>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
