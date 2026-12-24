'use client';

import { useEffect } from 'react';
import { useText } from '@/lib/i18n';

export default function Broken({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useText();
  useEffect(() => console.error(error), [error]);
  return <div className="wrap page"><h1>{t.ui.broken}</h1><p><button className="button" onClick={() => retry()}>{t.ui.retry}</button></p></div>;
}
