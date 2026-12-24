'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Logo } from './Mark';
import { faucet, isLocal } from '@/lib/config';
import { LangProvider, LANGUAGES, useText, type Lang } from '@/lib/i18n';
import { explain, isLowOnFees } from '@/lib/fund';
import { storage } from '@/lib/storage';
import { UNNAMED, useWallet, WalletProvider } from '@/lib/wallet';

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function ConnectButton() {
  const { t } = useText();
  const w = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, setProblem] = useState<string>();
  const pick = async (action: () => void | Promise<void>) => {
    try {
      setProblem(undefined);
      await action();
      dialog.current?.close();
    } catch (error) {
      setProblem(t.problems[explain(error)]);
    }
  };
  return (
    <>
      <button className="button button-small" data-wallet={w.address} onClick={() => dialog.current?.showModal()}>
        {w.address ? short(w.address) : t.ui.connect}
      </button>
      <dialog ref={dialog} className="dialog" onClick={(e) => e.target === dialog.current && dialog.current.close()}>
        <div className="dialog-body">
          <h2>{t.ui.chooseWallet}</h2>
          {w.options.map((o) => (
            <button key={o.info.uuid} className="row-button" onClick={() => pick(() => w.connect(o))}>
              {/* Icons are data URIs supplied by the wallet. */}
              {o.info.icon && <img src={o.info.icon} alt="" width={24} height={24} />}
              {o.info.name === UNNAMED ? t.ui.connect : o.info.name}
            </button>
          ))}
          {!w.options.length && !w.testAccounts.length && <p>{t.ui.noWallet}</p>}
          {w.testAccounts.length > 0 && (
            <label className="field">
              <span>{t.ui.testWallet}</span>
              <select value={w.address ?? ''} onChange={(e) => pick(() => w.pickTestAccount(e.target.value as `0x${string}`))}>
                <option value="" disabled />
                {w.testAccounts.map((a, i) => <option key={a} value={a}>{i + 1}: {short(a)}</option>)}
              </select>
            </label>
          )}
          {problem && <p className="problem" role="alert">{problem}</p>}
          <div className="dialog-actions">
            {w.address && <button className="link-button" onClick={() => pick(w.disconnect)}>{t.ui.disconnect}</button>}
            <button className="link-button" onClick={() => dialog.current?.close()}>{t.ui.close}</button>
          </div>
        </div>
      </dialog>
    </>
  );
}

function Prefs() {
  const { t, lang, setLang } = useText();
  const flip = () => {
    const root = document.documentElement;
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    storage.set('neverfirst.theme', next);
  };
  return (
    <div className="prefs">
      <select aria-label={t.ui.language} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
        {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      <button className="icon-button" aria-label={t.ui.theme} title={t.ui.theme} onClick={flip}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M12 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6z" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
}

function Header() {
  const { t } = useText();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const links = [
    ['/rounds', t.nav.explore], ['/new', t.nav.start], ['/money', t.nav.money], ['/practice', t.nav.practice], ['/how', t.nav.how], ['/privacy', t.nav.privacy], ['/about', t.nav.about],
  ];
  return (
    <header className="band">
      <div className="wrap header">
      <Link href="/" className="home-link"><Logo /></Link>
      <nav className="nav" aria-label={t.ui.menu} data-open={open || undefined} id="nav">
        {links.map(([href, name]) => (
          <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>{name}</Link>
        ))}
        <Prefs />
      </nav>
      <div className="tools">
        <Prefs />
        <ConnectButton />
        <button className="icon-button menu-button" aria-label={t.ui.menu} aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d={open ? 'M5 5l14 14M19 5L5 19' : 'M4 8h16M4 16h16'} stroke="currentColor" strokeWidth="2" />
          </svg>
        </button>
      </div>
      </div>
    </header>
  );
}

/** Nothing works without a little test BNB, and a newcomer has none. */
function Fees() {
  const { t } = useText();
  const { address } = useWallet();
  const path = usePathname();
  const [low, setLow] = useState(false);
  useEffect(() => {
    if (!address) return setLow(false);
    let stale = false;
    const look = () => void isLowOnFees(address).then((is) => !stale && setLow(is), () => {});
    look();
    // Somebody who went to get some comes back to this tab.
    window.addEventListener('focus', look);
    return () => {
      stale = true;
      window.removeEventListener('focus', look);
    };
  }, [address, path]);
  if (!low) return null;
  return <div className="deep"><p className="wrap notice">{t.ui.fees} <a href={faucet} target="_blank" rel="noreferrer">{t.ui.faucet}</a></p></div>;
}

function Footer() {
  const { t } = useText();
  return (
    <footer className="deep">
      <div className="wrap footer">
        <Logo />
        <nav aria-label="Neverfirst">
          <Link href="/rounds">{t.nav.explore}</Link>
          <Link href="/new">{t.nav.start}</Link>
          <Link href="/how">{t.nav.how}</Link>
          <Link href="/privacy">{t.nav.privacy}</Link>
          <Link href="/about">{t.nav.about}</Link>
        </nav>
        <p>{isLocal ? t.ui.local : t.ui.testnet}</p>
      </div>
    </footer>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <LangProvider>
      <WalletProvider>
        <Header />
        <Fees />
        <main>{children}</main>
        <Footer />
      </WalletProvider>
    </LangProvider>
  );
}
