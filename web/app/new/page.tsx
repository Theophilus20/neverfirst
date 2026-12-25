'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { isAddress, type Address } from 'viem';
import { Badge } from '@/components/Badge';
import { PageHead } from '@/components/PageHead';
import { createRound, dollars, explain, getPoolToken, loadKeys, LONGEST_WITH_BADGES, makeToken, MAX_GOALS, MIN_BACKERS, units, usd, type PoolToken } from '@/lib/fund';
import { useText } from '@/lib/i18n';
import { fitsRoom, safeUrl } from '@/lib/room';
import { useWallet } from '@/lib/wallet';

type Known = Omit<PoolToken, 'facts'> & NonNullable<PoolToken['facts']>;
/** Arabic, Persian and full-width digits, as their keyboards type them. */
const plainDigits = (text: string) => text.normalize('NFKC').replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 15));

export default function New() {
  const { t, lang } = useText();
  const s = t.start;
  const router = useRouter();
  const { address, wallet, provider } = useWallet();
  useEffect(() => { if (address && wallet && provider) loadKeys({ address, wallet, provider }); }, [address, wallet, provider]);
  const [pool, setPool] = useState(false);
  const [f, setF] = useState({ title: '', about: '', goals: '1000, 2500, 5000', people: '5', min: '5', recipient: '', token: '', amount: '100000', link: '', closes: '86400' });
  const [token, setToken] = useState<Known | null>();
  const [onePerPerson, setOnePerPerson] = useState(false);
  // The wallet that was seen holding a badge.
  const [badgeOf, setBadgeOf] = useState<string>();
  const badgeReady = useCallback(() => setBadgeOf(address), [address]);
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF((now) => ({ ...now, [key]: e.target.value }));

  useEffect(() => {
    setToken(undefined);
    if (!isAddress(f.token)) return;
    let stale = false;
    getPoolToken(f.token).then(({ facts, ...rest }) => !stale && setToken(facts ? { ...rest, ...facts } : null), () => !stale && setToken(null));
    return () => { stale = true; };
  }, [f.token]);

  const typed = plainDigits(f.goals).split(/[,،、\s]+/).filter(Boolean);
  const goals = typed.map(Number);
  // Digits only. "1.000" is a thousand in many countries, and would be read as one dollar.
  const goalsOk = goals.length > 0 && goals.length <= MAX_GOALS && typed.every((g) => /^\d{1,9}$/.test(g)) && !goals.includes(0) && new Set(goals).size === goals.length;
  const sorted = [...goals].sort((a, b) => a - b);
  const people = Number(f.people);
  const coins = Number(f.amount);
  const linkOk = !f.link || (!!safeUrl(f.link) && fitsRoom(f.link.trim()));
  const targetOk = pool ? !!token && coins > 0 : isAddress(f.recipient);
  const ready = f.title.trim() && goalsOk && people >= MIN_BACKERS && people <= 255 && Number(f.min) > 0 && linkOk && targetOk && (!onePerPerson || (!!address && badgeOf === address));

  async function run(label: string, action: () => Promise<void>) {
    setProblem(undefined);
    setBusy(label);
    try {
      await action();
    } catch (error) {
      setProblem(t.problems[explain(error)]);
    } finally {
      setBusy(undefined);
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!address || !wallet || !provider) return;
    run(s.working, async () => {
      const id = await createRound({ address, wallet, provider }, {
        title: f.title.trim(), about: f.about.trim(), goals: sorted.map(usd), minPledge: usd(f.min), minBackers: people, durationSeconds: Number(f.closes), link: f.link.trim() || undefined, onePerPerson,
        ...(pool ? { poolToken: token!.address, poolTokenAmount: units(f.amount, token!.decimals) } : { recipient: f.recipient as Address }),
      });
      router.push(`/round?id=${id}`);
    });
  };
  const number = (n: number, digits = 6) => new Intl.NumberFormat(lang, { maximumSignificantDigits: digits }).format(n);

  return (
    <>
      <PageHead title={s.title} lead={s.lead} />
      <form className="wrap page form" onSubmit={submit}>
        <fieldset className="kinds">
          <legend>{s.kind}</legend>
          {[[false, s.pay, s.payHint], [true, s.pool, s.poolHint]].map(([value, name, hint]) => (
            <label key={String(name)} className="kind">
              <input type="radio" name="kind" checked={pool === value} onChange={() => setPool(value as boolean)} />
              <span><strong>{name}</strong>{hint}</span>
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="title">{s.name}</label>
          <input id="title" value={f.title} onChange={set('title')} maxLength={60} placeholder={s.nameEx} required />
        </div>
        <div className="field">
          <label htmlFor="about">{s.aboutLabel}</label><p className="hint">{s.aboutHint}</p>
          <textarea id="about" rows={4} value={f.about} onChange={set('about')} maxLength={400} />
        </div>

        {pool ? (
          <>
            <div className="field">
              <label htmlFor="token">{s.token}</label>
              <p className="hint">{s.tokenHint} {address && wallet && provider && (
                <button type="button" className="link-button" disabled={!!busy} onClick={() => run(s.making, async () => {
                  const at = await makeToken({ address, wallet, provider }, 'Harbour', 'HRB');
                  setF((now) => ({ ...now, token: at }));
                })}>{s.makeToken}</button>
              )}</p>
              <input id="token" className="mono" value={f.token} onChange={set('token')} />
              {(token === null || (f.token && !isAddress(f.token))) && <p className="problem">{s.tokenBad}</p>}
              {token && !token.fixed && <p className="hint">{s.unchecked}</p>}
            </div>
            <div className="field">
              <label htmlFor="amount">{s.tokenAmount}</label>
              <input id="amount" className="short" type="number" step="any" value={f.amount} onChange={set('amount')} />
              {token && coins > 0 && (
                <p className="hint">
                  {token.name} ({token.symbol}). {s.share(new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 }).format(coins / (Number(token.supply) / 10 ** token.decimals)))}{' '}
                  {goalsOk && s.price(`$${number(sorted[0] / coins, 3)}`, dollars(usd(sorted[0]), lang))}
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="field">
            <label htmlFor="recipient">{s.recipient}</label>
            <p className="hint">{s.recipientHint} {address && <button type="button" className="link-button" onClick={() => setF({ ...f, recipient: address })}>{s.useMine}</button>}</p>
            <input id="recipient" className="mono" value={f.recipient} onChange={set('recipient')} />
            {f.recipient && !isAddress(f.recipient) && <p className="problem">{s.recipientBad}</p>}
          </div>
        )}

        <div className="field">
          <label htmlFor="goals">{s.goals}</label><p className="hint">{s.goalsHint}</p>
          <input id="goals" value={f.goals} onChange={set('goals')} />
          {goalsOk ? <p className="hint">{sorted.map((g) => dollars(usd(g), lang)).join(' / ')}</p> : <p className="problem">{s.goalsBad}</p>}
        </div>
        <div className="field-row">
          <div className="field"><label htmlFor="people">{s.people}</label><p className="hint">{s.peopleHint}</p><input id="people" className="short" type="number" min={MIN_BACKERS} max={255} value={f.people} onChange={set('people')} /></div>
          <div className="field"><label htmlFor="min">{s.min}</label><input id="min" className="short" type="number" min={1} step="any" value={f.min} onChange={set('min')} /></div>
        </div>
        <div>
          <label className="check">
            <input type="checkbox" checked={onePerPerson} onChange={(e) => {
              setOnePerPerson(e.target.checked);
              if (e.target.checked && Number(f.closes) > LONGEST_WITH_BADGES) setF((now) => ({ ...now, closes: String(LONGEST_WITH_BADGES) }));
            }} />
            <span><strong>{s.onePer}</strong>{s.onePerHint}</span>
          </label>
          {onePerPerson && address && wallet && provider && <Badge key={address} connection={{ address, wallet, provider }} onReady={badgeReady} />}
        </div>
        <div className="field">
          <label htmlFor="link">{s.link}</label><p className="hint">{s.linkHint}</p>
          <input id="link" type="url" value={f.link} onChange={set('link')} maxLength={380} placeholder="https://" />
          {!linkOk && <p className="problem">{s.linkBad}</p>}
        </div>
        <div className="field">
          <label htmlFor="closes">{s.closes}</label>
          <select id="closes" value={f.closes} onChange={set('closes')}>{s.durations.filter(([value]) => !onePerPerson || Number(value) <= LONGEST_WITH_BADGES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select>
        </div>
        <div>
          <button className="button" disabled={!ready || !address || !!busy}>{s.submit}</button>
          {!address && <p className="hint">{t.ui.connectFirst}</p>}
          {busy && <p className="working" role="status">{busy}</p>}
          {problem && <p className="problem" role="alert">{problem}</p>}
        </div>
      </form>
    </>
  );
}
