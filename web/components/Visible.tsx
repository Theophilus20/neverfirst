'use client';

import { useText } from '@/lib/i18n';

/** Shown beside every pledge form: what it gives away and what it doesn't. */
export function Visible() {
  const v = useText().t.visible;
  return (
    <aside className="visible">
      <h2>{v.title}</h2>
      <div className="visible-open"><h3>{v.publicTitle}</h3><ul>{v.public.map((x) => <li key={x}>{x}</li>)}</ul></div>
      <div className="visible-shut"><h3>{v.hiddenTitle}</h3><ul>{v.hidden.map((x) => <li key={x}>{x}</li>)}</ul></div>
    </aside>
  );
}
