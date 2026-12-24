'use client';

import Link from 'next/link';
import { useText } from '@/lib/i18n';

export default function NotFound() {
  const { t } = useText();
  return <div className="wrap page"><h1>{t.ui.notFound}</h1><p><Link className="text-link" href="/">{t.ui.goHome}</Link></p></div>;
}
