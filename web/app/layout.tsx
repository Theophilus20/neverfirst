import type { Metadata, Viewport } from 'next';
import { Atkinson_Hyperlegible_Next, Familjen_Grotesk } from 'next/font/google';
import type { ReactNode } from 'react';
import { Shell } from '@/components/Shell';
import './globals.css';

const body = Atkinson_Hyperlegible_Next({ subsets: ['latin'], variable: '--font-body' });
const head = Familjen_Grotesk({ subsets: ['latin'], variable: '--font-head' });

const site = process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3210');

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: 'Neverfirst',
  description: 'Pledge money that is paid only if enough others pledge too. Amounts and conditions stay secret.',
};
export const viewport: Viewport = { themeColor: [
  { media: '(prefers-color-scheme: light)', color: '#ffcf33' },
  { media: '(prefers-color-scheme: dark)', color: '#272048' },
] };

const theme = `try{var t=localStorage.getItem('neverfirst.theme')}catch(e){}document.documentElement.dataset.theme=t||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')`;

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${head.variable}`} suppressHydrationWarning>
      {/* Some browser extensions put a script of their own before this one. */}
      <head><script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: theme }} /></head>
      <body><Shell>{children}</Shell></body>
    </html>
  );
}
