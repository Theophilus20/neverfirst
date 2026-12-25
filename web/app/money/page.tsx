'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AddMoney } from '@/components/AddMoney';
import { PageHead } from '@/components/PageHead';
import { Suggested } from '@/components/Suggested';
import { Arrived, Unfinished, withdrawSteps } from '@/components/Unfinished';
import { dollars, explain, getMoney, readPrivateBalance, removePrivateMoney, usd, type Connection, type Money, type Withdrawn } from '@/lib/fund';
import { useText } from '@/lib/i18n';
import { useWallet } from '@/lib/wallet';

function Purse({ connection }: { connection: Connection }) {
  const { t, lang } = useText();
  const m = t.money;
  const steps = withdrawSteps(t);
  const { address } = connection;
  const [money, setMoney] = useState<Money>();
  const [secret, setSecret] = useState<bigint>();
  const [amount, setAmount] = useState('100');
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<Withdrawn>();
  const load = useCallback(async () => {
    setSecret(undefined);
    await getMoney(address).then(setMoney, (e) => setProblem(t.problems[explain(e)]));
  }, [address, t]);
  useEffect(() => { load(); }, [load]);

  async function run(label: string, action: () => Promise<unknown>) {
    setProblem(undefined);
    setDone(undefined);
    setBusy(label);
    try {
      await action();
    } catch (error) {
      setProblem(t.problems[explain(error)]);
    } finally {
      setBusy(undefined);
    }
  }
  const remove = (e: FormEvent) => {
    e.preventDefault();
    run(steps.encrypt, async () => {
      // Once the balance has been shown, there's no need to pay a fee to find out that it's too small.
      if (secret !== undefined && usd(amount) > secret) throw new Error('NotEnough');
      const arrived = await removePrivateMoney(connection, usd(amount), (s) => setBusy(steps[s]));
      await load();
      setDone(arrived);
    });
  };
  if (!money) return problem ? <p className="problem" role="alert">{problem}</p> : <p className="lead">{t.ui.loading}</p>;
  return (
    <div className="purse">
      <Unfinished connection={connection} onDone={load} />
      <section className="balance balance-plain"><h2>{m.plain}</h2><p className="balance-sum">{dollars(money.plain, lang)}</p><p>{m.plainText}</p></section>
      <section className="balance balance-secret">
        <h2>{m.secret}</h2>
        <p className="balance-sum" data-secret={secret === undefined || undefined}>{secret === undefined ? '$ ▬▬▬' : dollars(secret, lang)}</p>
        <p>{m.secretText}</p>
        {secret === undefined && <button className="button" disabled={!!busy} onClick={() => run(t.ui.loading, async () => setSecret(await readPrivateBalance(connection, money)))}>{m.show}</button>}
      </section>
      <section className="panel" onSubmit={() => setDone(undefined)}><h2>{m.add}</h2><p>{m.addText}</p><AddMoney connection={connection} onDone={load} /></section>
      <section className="panel">
        <h2>{m.remove}</h2><p>{m.removeText}</p>
        <form onSubmit={remove}>
          <div className="field"><label htmlFor="remove">{m.amount}</label>
            <div className="inline"><input id="remove" className="short" type="number" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} /><button className="button" disabled={!!busy || !(Number(amount) > 0)}>{m.remove}</button></div>
            <Suggested most={secret} onPick={setAmount} disabled={!!busy} />
          </div>
        </form>
        {done && <Arrived {...done} />}
      </section>
      {busy && <p className="working" role="status">{busy}</p>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  );
}

export default function MyMoney() {
  const { t } = useText();
  const { address, wallet, provider } = useWallet();
  return (
    <>
      <PageHead title={t.money.title} lead={t.money.lead} />
      <div className="wrap page wide">
        {/* A new wallet starts with an empty page, so a slow answer about the last one can't show up under it. */}
        {address && wallet && provider ? <Purse key={address} connection={{ address, wallet, provider }} /> : <p className="lead">{t.ui.connectFirst}</p>}
      </div>
    </>
  );
}
