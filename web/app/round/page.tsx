'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { formatUnits } from 'viem';
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AddMoney } from '@/components/AddMoney';
import { Cover, Folds } from '@/components/Art';
import { Badge } from '@/components/Badge';
import { Choices } from '@/components/Choices';
import { standOf, usePledges, type Stand } from '@/components/RoundCard';
import { Suggested } from '@/components/Suggested';
import { Arrived, Unfinished, withdrawSteps } from '@/components/Unfinished';
import { Visible } from '@/components/Visible';
import { explorer, isLocal } from '@/lib/config';
import {
  cashOut, chainTime, collect, dollars, explain, finishRound, getMoney, getPool, getPoolToken, getRound, getShares, hasBadge, hasPledged, holdsToken, isDelivered, isPool, loadKeys, readAmount, readResult,
  REFUND_AFTER, sendPledge, State, takeTokenBack, usd,
  type Connection, type Money, type PoolToken, type Problem, type Result, type Round, type Withdrawn,
} from '@/lib/fund';
import { useText } from '@/lib/i18n';
import { safeUrl } from '@/lib/room';
import { useWallet } from '@/lib/wallet';

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const Address = ({ value }: { value: string }) => (explorer ? <a href={`${explorer}/address/${value}`} target="_blank" rel="noreferrer" dir="ltr">{short(value)}</a> : <span dir="ltr">{short(value)}</span>);

function useRun() {
  const { t } = useText();
  const { address } = useWallet();
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => setProblem(undefined), [address]);
  const run = async (label: string, action: () => Promise<unknown>) => {
    setProblem(undefined);
    setBusy(label);
    try {
      await action();
    } catch (error) {
      setProblem(t.problems[explain(error)]);
    } finally {
      setBusy(undefined);
    }
  };
  const status = <>{busy && <p className="working" role="status">{busy}</p>}{problem && <p className="problem" role="alert">{problem}</p>}</>;
  return { run, busy, setBusy, status };
}
type Runner = ReturnType<typeof useRun>;

function PledgeForm({ round, c, money, reload }: { round: Round; c: Connection; money: Money; reload(): Promise<void> }) {
  const { t, lang } = useText();
  const r = t.round;
  const [amount, setAmount] = useState('');
  // With a single goal there is nothing to choose.
  const [step, setStep] = useState(round.goals.length === 1 ? 0 : undefined);
  // The amount that turned out to be the whole private balance.
  const [whole, setWhole] = useState<bigint>();
  const { run, busy, setBusy, status } = useRun();
  // `c` is a new object on every draw. The wallet is what matters.
  useEffect(() => loadKeys(c), [c.address]);
  const goals = round.goals.map((g) => dollars(g, lang));
  const value = Number(amount) > 0 ? usd(amount) : 0n;
  if (BigInt(money.handle) === 0n) {
    return <><h2>{r.needMoney}</h2><p>{r.needMoneyText}</p><AddMoney connection={c} onDone={reload} /></>;
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step === undefined) return;
    run(r.steps.encrypt, async () => {
      if (await sendPledge(c, round, value, step, whole === value, (s) => setBusy(r.steps[s]))) await reload();
      else setWhole(value);
    });
  };
  return (
    <form onSubmit={submit}>
      <div className="field big-amount">
        <label htmlFor="pledge">{r.amount}</label><p className="hint">{r.amountHint}</p>
        <div className="money-input" dir="ltr"><span>$</span><input id="pledge" type="number" min={formatUnits(round.minPledge, 6)} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!!busy} /></div>
        {value > 0n && value < round.minPledge && <p className="problem">{r.min(dollars(round.minPledge, lang))}</p>}
      </div>
      <Choices name="goal" legend={r.condition} hint={r.conditionHint} options={goals} value={step} onChange={setStep} disabled={!!busy} />
      {value >= round.minPledge && <p className="summary" role="status">{step === undefined ? r.pick : r.summary(dollars(value, lang), goals[step])}</p>}
      {value > 0n && whole === value && <p className="problem" role="alert">{r.whole}</p>}
      <button className="button" disabled={!!busy || step === undefined || value < round.minPledge}>{value > 0n && whole === value ? r.sendAll : r.send}</button>
      {status}
    </form>
  );
}

/** A refund gives the organiser's token back by itself. If the token refused to move, this offers to try again. */
function TakeBack({ round, c, runner: { run, busy } }: { round: Round; c: Connection; runner: Runner }) {
  const { t } = useText();
  const r = t.round;
  const [held, setHeld] = useState(false);
  useEffect(() => { holdsToken(round.id, round.organiser).then(setHeld); }, [round.id, round.organiser]);
  if (!held) return null;
  return <><p>{r.takeBackText}</p><button className="button" disabled={!!busy} onClick={() => run(r.steps.confirm, async () => { await takeTokenBack(c, round.id); setHeld(false); })}>{r.takeBack}</button></>;
}

/** What this wallet has to do with the round. `arrived`: its result was sent, so it can be read. */
interface Mine { pledged: boolean; arrived: boolean; badge: boolean; money: Money }

function Outcome({ round, c, mine, runner, finish, reload }: { round: Round; c?: Connection; mine?: Mine; runner: Runner; finish(): void; reload(): Promise<void> }) {
  const { t, lang } = useText();
  const r = t.round;
  const [result, setResult] = useState<Result & { shares: bigint }>();
  const [pool, setPool] = useState<{ money: bigint; coins: bigint; token: PoolToken }>();
  const [cash, setCash] = useState('');
  const [cashed, setCashed] = useState<Withdrawn>();
  const [paid, setPaid] = useState(0);
  const { run, busy, setBusy } = runner;
  const steps = withdrawSteps(t);
  const opened = round.state === State.Opened;
  useEffect(() => {
    if (opened && isPool(round)) Promise.all([getPool(round), getPoolToken(round.poolToken)]).then(([p, token]) => setPool({ ...p, token }), () => {});
  }, [opened, round, cashed, paid]);
  const coins = pool?.token.facts ?? { decimals: 18, symbol: short(round.poolToken) };
  const check = () => c && run(r.checking, async () => {
    const mine = await readResult(c, round);
    const shares = isPool(round) && mine.isIn ? await readAmount(c, (await getShares(c, round)).handle, round.shares) : 0n;
    setResult({ ...mine, shares });
    setCash(formatUnits(shares, 6));
  });
  const url = result?.room ? safeUrl(result.room) : null;
  return (
    <>
      <h2>{opened ? r.openedTitle(dollars(round.goals[round.step - 1], lang)) : r.failedTitle}</h2>
      <p>{opened ? (isPool(round) ? r.openedPool : r.openedPay) : r.failedText}</p>
      {c && opened && isPool(round) && <Unfinished connection={c} at={round.shares} onDone={() => setPaid((n) => n + 1)} />}
      {pool && <p className="pool-line">{r.poolHolds(dollars(pool.money, lang), new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(Number(pool.coins) / 10 ** coins.decimals), coins.symbol)}</p>}
      {round.delivered < round.backers && <p>{r.delivering} <button className="link-button" disabled={!c || !!busy} onClick={finish}>{r.resume}</button></p>}
      {opened && !c && <p className="hint">{t.ui.connectFirst}</p>}
      {opened && mine && !mine.pledged && <p className="hint">{r.none}</p>}
      {c && mine?.pledged && !mine.arrived && <><button className="button" disabled={!!busy} onClick={() => run(r.steps.confirm, async () => { await collect(c, round.id); await reload(); })}>{r.collect}</button><p className="hint">{r.collectText}</p></>}
      {c && !opened && isPool(round) && c.address.toLowerCase() === round.organiser.toLowerCase() && <TakeBack round={round} c={c} runner={runner} />}
      {opened && mine?.pledged && mine.arrived && !result && <><button className="button" onClick={check} disabled={!!busy}>{r.check}</button><p className="hint">{r.checkText}</p></>}
      {result && (
        <div className="result" data-in={result.isIn || undefined} role="status">
          <h3>{result.isIn ? r.inTitle : r.outTitle}</h3>
          <p>{result.isIn ? r.inText(dollars(result.amount, lang)) : r.outText(dollars(result.amount, lang))}</p>
          {result.room === null && <p>{r.brokenLink}</p>}
          {result.room && <p><strong>{url ? r.room : r.badLink}</strong><br />{url ? <a href={url} target="_blank" rel="noreferrer">{url}</a> : result.room}</p>}
          {result.isIn && isPool(round) && c && (
            <>
              <p>{r.shares(dollars(result.shares, lang))}</p>
              {result.shares > 0n && (
                <form className="cash" onSubmit={(e) => { e.preventDefault(); setCashed(undefined); run(steps.encrypt, async () => {
                  setCashed(await cashOut(c, round, usd(cash), (s) => setBusy(steps[s])));
                  const left = result.shares - usd(cash);
                  setResult({ ...result, shares: left });
                  setCash(formatUnits(left, 6));
                }); }}>
                  <div className="inline"><input aria-label={t.money.amount} className="short" type="number" max={formatUnits(result.shares, 6)} step="any" value={cash} onChange={(e) => setCash(e.target.value)} />
                    <button className="button" disabled={!!busy || !(Number(cash) > 0) || usd(cash || 0) > result.shares}>{r.cash}</button></div>
                  <Suggested most={result.shares} onPick={setCash} disabled={!!busy} />
                  <p>{r.cashHint}</p>
                </form>
              )}
              {cashed && <Arrived {...cashed} />}
            </>
          )}
        </div>
      )}
    </>
  );
}

/** How many pledged, how many of them are real, and what the round asks for. */
function Pledges({ round, stand }: { round: Round; stand: Stand }) {
  const { t, lang } = useText();
  const r = t.round;
  const { real, text } = usePledges(round, stand);
  const note = real === 'checking' ? `${r.realChecking} ` : real === 'failed' ? `${r.realFailed} ` : real < round.backers ? `${r.rest} ` : '';
  return (
    <p>
      <strong>{text}</strong>{lang === 'zh' ? '。' : '. '}
      {round.backers > 0 && note}
      {r.atLeast(round.minBackers, dollars(round.minPledge, lang))}{round.onePerPerson && ` ${r.onePer}`}
    </p>
  );
}

function RoundPage({ param }: { param: string }) {
  const { t, lang } = useText();
  const r = t.round;
  const { address, wallet, provider } = useWallet();
  const c = address && wallet && provider ? { address, wallet, provider } : undefined;
  const [round, setRound] = useState<Round | null>();
  const [now, setNow] = useState(0);
  const [mine, setMine] = useState<Mine>();
  const [token, setToken] = useState<PoolToken | null>();
  const [copied, setCopied] = useState(false);
  const [offline, setOffline] = useState<Problem>();
  const runner = useRun();
  const { run, busy, setBusy, status } = runner;

  // A slow answer about the last wallet must not show up under the next one.
  const showing = useRef(address);
  useEffect(() => { showing.current = address; });
  const load = useCallback(async () => {
    if (!/^\d{1,18}$/.test(param)) return setRound(null);
    try {
      const [next, time] = await Promise.all([getRound(BigInt(param)), chainTime()]);
      // A local chain's clock stands still between transactions. A real one's doesn't, and this device's may be wrong.
      setNow(isLocal ? Math.max(time, Math.floor(Date.now() / 1000)) : time);
      setRound(next.state === State.None ? null : next);
      setOffline(undefined);
      if (address) {
        const [pledged, money, arrived, badge] = await Promise.all([
          hasPledged(next.id, address), getMoney(address), isDelivered(next.id, address).catch(() => next.delivered >= next.backers), !next.onePerPerson || hasBadge(address),
        ]);
        if (showing.current === address) setMine({ pledged, money, arrived, badge });
      } else setMine(undefined);
    } catch (error) {
      setOffline(explain(error));
    }
  }, [param, address]);
  useEffect(() => {
    setMine(undefined);
    load();
    const timer = setInterval(load, 12_000);
    return () => clearInterval(timer);
  }, [load]);
  // Asked again with each new look at the round, until the token has answered.
  const known = !!token?.facts;
  useEffect(() => { if (round && isPool(round) && !known) getPoolToken(round.poolToken).then(setToken, () => setToken((before) => before ?? null)); }, [round, known]);

  if (round === undefined) return <div className="wrap page">{offline ? <p className="problem" role="alert">{t.problems[offline]}</p> : <p className="working">{t.ui.loading}</p>}</div>;
  if (round === null) return <div className="wrap page"><h1>{r.missing}</h1><p><Link className="text-link" href="/rounds">{t.home.liveAll}</Link></p></div>;
  const stand = standOf(round, now);
  const finish = (refund = false) => c && run(t.ui.loading, async () => {
    try {
      await finishRound(c, round.id, (step) => setBusy(r.finishing[step]), refund);
    } finally {
      await load();
    }
  });
  const own = address && [round.organiser, round.recipient].some((a) => a.toLowerCase() === address.toLowerCase());
  const number = (n: number) => new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(n);
  const facts = token?.facts;
  const inPool = facts?.supply ? Number(round.poolTokenAmount) / Number(facts.supply) : 0;
  const percent = (part: number) => new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 }).format(part);
  const noResult = (round.state === State.Open || round.state === State.Settled) && now > Number(round.closesAt) + REFUND_AFTER;
  return (
    <>
      <section className="band">
        <Folds />
        <div className="wrap round-head">
          <div>
            <p className="card-state" data-stand={stand}>{t.states[stand]}</p>
            <h1>{round.title}</h1>
            <p className="round-facts">
              <span>{r.by} <Address value={round.organiser} /></span>
              {isPool(round) ? <span>{t.start.token} <Address value={round.poolToken} /></span> : <span>{r.to} <Address value={round.recipient} /></span>}
              <span>{stand === 'open' ? r.closes : r.closed} {new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(Number(round.closesAt) * 1000)}</span>
              <button className="link-button" onClick={() => navigator.clipboard.writeText(location.href).then(() => setCopied(true), () => {})}>{copied ? t.ui.copied : r.share}</button>
            </p>
          </div>
          <div className="round-cover"><Cover id={round.id} /></div>
        </div>
      </section>
      <div className="wrap round">
        <div className="round-grid">
          <div>
            <section className="ladder" aria-label={t.card.goals}>
              {[...round.goals].reverse().map((g, i) => {
                const position = round.goals.length - 1 - i;
                return <div key={g} data-won={(stand === 'opened' && position === round.step - 1) || undefined} data-passed={(stand === 'opened' && position < round.step - 1) || undefined}>{dollars(g, lang)}</div>;
              })}
              <Pledges round={round} stand={stand} />
            </section>
            <section className="panel">
              {stand === 'open' && !c && <p className="lead">{t.ui.connectFirst}</p>}
              {stand === 'open' && c && !mine && <p>{t.ui.loading}</p>}
              {stand === 'open' && c && mine && (mine.pledged ? <><h2>{r.sent}</h2><p>{r.sentText}</p></> : own ? <p>{r.own}</p> : !mine.badge ? <Badge connection={c} onReady={load} /> : <PledgeForm key={c.address} round={round} c={c} money={mine.money} reload={load} />)}
              {(stand === 'ready' || stand === 'counting') && (
                <>
                  <h2>{r.finishTitle}</h2><p>{r.finishText}</p>
                  <button className="button" disabled={!c || !!busy} onClick={() => finish()}>{stand === 'ready' ? r.finish : r.resume}</button>
                  {noResult && <p>{r.late} <button className="link-button" disabled={!c || !!busy} onClick={() => finish(true)}>{r.refundAll}</button></p>}
                  {!c && <p className="hint">{t.ui.connectFirst}</p>}
                </>
              )}
              {(stand === 'opened' || stand === 'refunded') && <Outcome key={address} round={round} c={c} mine={mine} runner={runner} finish={() => finish()} reload={load} />}
              {status}
            </section>
            {round.about && <p className="about-text">{round.about}</p>}
            {token !== undefined && (
              <p className="token-note">
                {facts && <><strong>{r.poolFacts(number(Number(round.poolTokenAmount) / 10 ** facts.decimals), facts.symbol)}</strong>{inPool > 0 && ` (${r.poolShare(percent(inPool))})`}{lang === 'zh' ? '。' : '. '}</>}
                {inPool > 0 && inPool < 1 && `${r.outside(percent(1 - inPool))} `}{token?.fixed ? r.fixed : r.unchecked}
              </p>
            )}
          </div>
          <Visible />
        </div>
      </div>
    </>
  );
}

function ById() {
  const id = useSearchParams().get('id') ?? '';
  return <RoundPage key={id} param={id} />;
}
export default function Page() {
  return <Suspense><ById /></Suspense>;
}
