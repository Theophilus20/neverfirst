'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { dollars, explain, finishWithdrawal, getUnfinished, onWithdrawals, type Connection, type Unfinished as Waiting, type Withdrawn, type WithdrawStep } from '@/lib/fund';
import { useText } from '@/lib/i18n';
import type { Text } from '@/lib/text.en';

/** What a page says while a withdrawal runs. */
export const withdrawSteps = (t: Text): Record<WithdrawStep, string> => ({
  encrypt: t.round.steps.encrypt, confirm: t.round.steps.confirm, coming: t.withdrawal.coming, again: t.withdrawal.again,
});

/** Says that money has arrived, and how much, because it lands on top of what was already there. */
export function Arrived({ kind, amount, cancel }: Withdrawn) {
  const { t, lang } = useText();
  return <p role="status"><strong>{kind === 'dollars' ? t.withdrawal.done(dollars(amount, lang)) : t.round.cashed}</strong>{cancel && ` ${t.withdrawal.cancel}`}</p>;
}

/** Shows withdrawals that stopped halfway, with a button that completes each one. */
export function Unfinished({ connection, at, onDone }: { connection: Connection; at?: string; onDone(): void }) {
  const { t } = useText();
  const text = t.withdrawal;
  const { address } = connection;
  const [all, setAll] = useState<Waiting[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<Withdrawn[]>([]);
  // Both are new on every draw, and neither should start a new look.
  const latest = useRef({ connection, onDone, notEnough: '' });
  useEffect(() => { latest.current = { connection, onDone, notEnough: t.problems.notEnough }; });

  const look = useCallback(() => {
    getUnfinished(latest.current.connection, at).then(({ left, paid }) => {
      setAll(left);
      if (!paid.length) return;
      setDone(paid.filter((p) => p.amount > 0n));
      if (paid.some((p) => p.amount === 0n)) setProblem(latest.current.notEnough);
      latest.current.onDone();
    }, () => { /* If the network is slow, what is already on screen stays. */ });
  }, [address, at]);
  useEffect(() => {
    setAll([]);
    setDone([]);
    setProblem(undefined);
    look();
    return onWithdrawals(() => {
      // The last one's message shouldn't stand beside a new one.
      setDone([]);
      look();
    });
  }, [look]);
  const coming = all.some((w) => w.state === 'coming');
  useEffect(() => {
    const timer = setInterval(look, coming ? 3_000 : 15_000);
    return () => clearInterval(timer);
  }, [look, coming]);

  async function finish(w: Waiting) {
    setProblem(undefined);
    setDone([]);
    setBusy(true);
    try {
      setDone([await finishWithdrawal(connection, w)]);
      latest.current.onDone();
    } catch (error) {
      setProblem(t.problems[explain(error)]);
    } finally {
      setBusy(false);
      look();
    }
  }
  const waiting = all.filter((w) => w.state === 'waiting');
  if (!all.length && !busy && !done.length && !problem) return null;
  return (
    <section className="unfinished" aria-live="polite">
      {(waiting.length > 0 || busy) && <><h2>{text.title}</h2><p>{text.text}</p></>}
      {!busy && waiting.map((w) => (
        <div key={w.hash} className="unfinished-row"><span>{w.kind === 'dollars' ? t.money.remove : t.round.cash}</span><button className="button" onClick={() => finish(w)}>{text.button}</button></div>
      ))}
      {(busy || coming) && <p className="working" role="status">{busy ? text.busy : text.coming}</p>}
      {problem && <p className="problem" role="alert">{problem}</p>}
      {!all.length && !busy && done.map((d, i) => <Arrived key={i} {...d} />)}
    </section>
  );
}
