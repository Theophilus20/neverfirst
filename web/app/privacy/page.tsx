'use client';

import { PageHead } from '@/components/PageHead';
import { useText } from '@/lib/i18n';

export default function Privacy() {
  const p = useText().t.privacy;
  return (
    <>
      <PageHead title={p.title} lead={p.lead} />
      <div className="wrap page">
      <table className="facts">
        <thead><tr>{p.tableHead.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{p.table.map(([fact, who]) => <tr key={fact}><td>{fact}</td><td>{who}</td></tr>)}</tbody>
      </table>
      <h2>{p.limitsTitle}</h2>
      <dl className="limits">
        {p.limits.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}
      </dl>
      </div>
    </>
  );
}
