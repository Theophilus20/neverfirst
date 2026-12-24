'use client';

import { contractAddress, explorer } from '@/lib/config';
import { PageHead } from '@/components/PageHead';
import { useText } from '@/lib/i18n';

export default function About() {
  const a = useText().t.about;
  return (
    <>
      <PageHead title={a.title} />
      <div className="wrap page prose">
      {a.paragraphs.map((p) => <p key={p.slice(0, 20)}>{p}</p>)}
      <h2>{a.contract}</h2>
      <p className="mono">
        {!contractAddress ? a.notSet : explorer
          ? <a href={`${explorer}/address/${contractAddress}`} target="_blank" rel="noreferrer">{contractAddress}</a>
          : contractAddress}
      </p>
      </div>
    </>
  );
}
