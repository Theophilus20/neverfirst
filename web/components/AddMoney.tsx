'use client';

import { useState, type FormEvent } from 'react';
import { addPrivateMoney, explain, usd, type Connection } from '@/lib/fund';
import { useText } from '@/lib/i18n';

export function AddMoney({ connection, onDone }: { connection: Connection; onDone(): void }) {
  const { t } = useText();
  const m = t.money;
  const [amount, setAmount] = useState('1000');
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setProblem(undefined);
    try {
      await addPrivateMoney(connection, usd(amount), (step) => setBusy(m.steps[step]));
      onDone();
    } catch (error) {
      setProblem(t.problems[explain(error)]);
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <form onSubmit={submit}>
      <div className="field">
        <label htmlFor="add">{m.amount}</label>
        <p className="hint">{m.tip}</p>
        <div className="inline"><input id="add" className="short" type="number" min={1} max={100000} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <button className="button" disabled={!!busy || !(Number(amount) > 0)}>{m.add}</button></div>
      </div>
      {busy && <p className="working" role="status">{busy}</p>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </form>
  );
}
