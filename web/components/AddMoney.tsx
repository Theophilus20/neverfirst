'use client';

import { useState, type FormEvent } from 'react';
import { Choices } from '@/components/Choices';
import { addPrivateMoney, dollars, explain, usd, type Connection } from '@/lib/fund';
import { useText } from '@/lib/i18n';

/** This step is public. When everyone picks from the same few amounts, it says little about what they pledge next. */
const AMOUNTS = [100, 500, 1000, 5000].map(usd);

export function AddMoney({ connection, onDone }: { connection: Connection; onDone(): void }) {
  const { t, lang } = useText();
  const m = t.money;
  const [pick, setPick] = useState(2);
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setProblem(undefined);
    try {
      await addPrivateMoney(connection, AMOUNTS[pick], (step) => setBusy(m.steps[step]));
      onDone();
    } catch (error) {
      setProblem(t.problems[explain(error)]);
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <form onSubmit={submit}>
      <Choices name="add" legend={m.amount} hint={m.tip} options={AMOUNTS.map((a) => dollars(a, lang))} value={pick} onChange={setPick} disabled={!!busy} />
      <button className="button" disabled={!!busy}>{m.add}</button>
      {busy && <p className="working" role="status">{busy}</p>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}
