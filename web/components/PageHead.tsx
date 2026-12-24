import type { ReactNode } from 'react';
import { Folds } from './Art';
import { Mark } from './Mark';

export function PageHead({ title, lead, children }: { title: string; lead?: string; children?: ReactNode }) {
  return (
    <section className="band">
      <Folds />
      <div className="wrap page-head">
        <div><h1>{title}</h1>{lead && <p className="lead">{lead}</p>}{children}</div>
        <Mark className="page-mark" />
      </div>
    </section>
  );
}
