import type { NextConfig } from 'next';
import { bscTestnet as zama } from '@zama-fhe/sdk/chains';
import { chain, rpcUrl } from './lib/config';

const dev = process.env.NODE_ENV === 'development';
/** Both chain servers, Zama's server, and the Ethereum server its library uses to check Zama's public keys. */
const servers = new Set([rpcUrl, chain.rpcUrls.default.http[0], zama.relayerUrl, zama.keyVerification.chain.network].map((url) => new URL(url).origin));
/** Everything the page may load or talk to. Anything else is refused by the browser. */
const allowed = {
  'default-src': "'self'",
  // The encryption runs as WebAssembly. Next.js starts pages with small inline scripts.
  'script-src': `'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ''}`,
  'worker-src': "'self' blob:",
  'style-src': "'self' 'unsafe-inline'",
  // Wallets describe their icons as data.
  'img-src': "'self' data:",
  // Zama keeps the keys themselves in Amazon's storage. Its library also decodes data: addresses, which contact nobody.
  'connect-src': ["'self'", 'data:', ...servers, 'https://*.amazonaws.com', ...(dev ? ['ws:'] : [])].join(' '),
  'object-src': "'none'",
  'base-uri': "'none'",
  'form-action': "'self'",
  'frame-ancestors': "'none'",
};

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Several unrelated projects share the parent folder.
  turbopack: { root: import.meta.dirname },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: Object.entries(allowed).map((rule) => rule.join(' ')).join('; ') },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          // Browsers only let encryption use every processor core when both of these are set.
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'require-corp' },
        ],
      },
    ];
  },
};

export default config;
