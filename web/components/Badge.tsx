'use client';

import { useCallback, useEffect, useState } from 'react';
import { explain, hasBadge, takeBadge, type Connection } from '@/lib/fund';
import { useText } from '@/lib/i18n';

/** Shows whether this wallet has the badge for "one person, one pledge", and gets it one if not. */
export function Badge({ connection, onReady }: { connection: Connection; onReady?(): void }) {
  const { t } = useText();
  const b = t.badge;
  const { address } = connection;
  const [held, setHeld] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const look = useCallback(async () => {
    const has = await hasBadge(address);
    setHeld(has);
    if (has) onReady?.();
  }, [address, onReady]);
  useEffect(() => {
    setHeld(undefined);
    look().catch((error) => setProblem(t.problems[explain(error)]));
  }, [look, t]);
  const take = async () => {
    setProblem(undefined);
    setBusy(true);
    try {
      await takeBadge(connection);
      await look();
    } catch (error) {
      setProblem(t.problems[explain(error)]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="badge">
      {held && <p>{b.has}</p>}
      {held === false && <><h2>{b.title}</h2><p>{b.text}</p><button type="button" className="button" disabled={busy} onClick={take}>{b.take}</button></>}
      {busy && <p className="working" role="status">{b.taking}</p>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  );
}
