'use client';

import { dollars } from '@/lib/fund';
import { useText } from '@/lib/i18n';

const AMOUNTS = [10, 50, 100, 500, 1000, 5000];

/** Money on its way out is public. When people take the same few amounts, each one says less about its owner. */
export function Suggested({ most, onPick, disabled }: { most?: bigint; onPick(amount: string): void; disabled?: boolean }) {
  const { lang } = useText();
  const options = AMOUNTS.map((a) => [a, BigInt(a) * 1_000_000n] as const).filter(([, a]) => most === undefined || a <= most);
  if (!options.length) return null;
  return (
    <p className="suggested">
      {options.map(([a, value]) => <button key={a} type="button" disabled={disabled} onClick={() => onPick(String(a))}>{dollars(value, lang)}</button>)}
    </p>
  );
}
