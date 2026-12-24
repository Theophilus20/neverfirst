'use client';

import { Mark } from '@/components/Mark';
import { PageHead } from '@/components/PageHead';
import { useText } from '@/lib/i18n';

export default function How() {
  const h = useText().t.how;
  return (
    <>
      <PageHead title={h.title} lead={h.lead} />
      <div className="wrap how">
        <ol className="how-steps">
          {h.steps.map(([name, text], i) => <li key={name}><Mark open={i / 4} className="how-mark" /><div><h2>{name}</h2><p>{text}</p></div></li>)}
        </ol>
      </div>
      <section className="deep cut">
        <div className="wrap stack"><h2>{h.usesTitle}</h2><dl>{h.uses.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl></div>
      </section>
      <section className="wrap qa"><h2>{h.qaTitle}</h2><div>{h.qa.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>
    </>
  );
}
