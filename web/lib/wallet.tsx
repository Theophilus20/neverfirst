'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  createPublicClient, createWalletClient, custom, fallback, http, numberToHex,
  type Address, type EIP1193Provider, type PublicClient, type WalletClient,
} from 'viem';
import { chain, isLocal, rpcUrl } from './config';
import { storage } from './storage';

/** The chain's own server steps in when ours doesn't answer. */
export const publicClient = createPublicClient({ chain, transport: fallback([http(rpcUrl), http()]) }) as PublicClient;
/** Our testnet server forgets transactions after about an hour. The chain's own server still finds them days later. */
export const olderClient = createPublicClient({ chain, transport: http() }) as PublicClient;

interface Announced {
  info: { uuid: string; name: string; icon: string };
  provider: EIP1193Provider;
}

interface WalletState {
  address?: Address;
  wallet?: WalletClient;
  provider?: EIP1193Provider;
  /** Wallet extensions found in this browser. */
  options: Announced[];
  /** Unlocked accounts of the local test chain. Empty on real networks. */
  testAccounts: Address[];
  connect(option: Announced): Promise<void>;
  pickTestAccount(address: Address): void;
  disconnect(): void;
}

const Context = createContext<WalletState | null>(null);
const REMEMBER = 'neverfirst.wallet';
/** A wallet that doesn't announce itself, as in the browsers inside some wallet apps. It has no name of its own. */
export const UNNAMED = 'injected';
const injected = () => (window as { ethereum?: EIP1193Provider }).ethereum;

/** Asks the wallet to move to the right network if it is on another one. */
export async function ensureChain(provider: EIP1193Provider) {
  const chainId = numberToHex(chain.id);
  const isThere = async () => Number(await provider.request({ method: 'eth_chainId' })) === chain.id;
  const move = () => provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  if (await isThere()) return;
  try {
    await move();
  } catch (error) {
    // Wallets report a network they don't know in different ways. Anything except "no" from the person means: add it.
    if ((error as { code?: number }).code === 4001) throw error;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId,
        chainName: chain.name,
        nativeCurrency: chain.nativeCurrency,
        rpcUrls: [rpcUrl],
        blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : undefined,
      }],
    });
    // Some wallets add a network without moving to it.
    if (!(await isThere())) await move();
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<Announced[]>([]);
  const [testAccounts, setTestAccounts] = useState<Address[]>([]);
  const [current, setCurrent] = useState<{ address: Address; provider: EIP1193Provider }>();
  const reconnected = useRef(false);

  useEffect(() => {
    const found = (event: Event) => {
      const detail = (event as CustomEvent<Announced>).detail;
      setOptions((all) => (all.some((o) => o.info.uuid === detail.info.uuid) ? all : [...all.filter((o) => o.info.uuid !== UNNAMED), detail]));
    };
    window.addEventListener('eip6963:announceProvider', found);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    // Wallets that announce themselves have answered by then. One that only sets `window.ethereum` may still be loading.
    const looks = [300, 2000].map((wait) => setTimeout(() => {
      const provider = injected();
      if (provider) setOptions((all) => (all.length ? all : [{ info: { uuid: UNNAMED, name: UNNAMED, icon: '' }, provider }]));
    }, wait));
    if (isLocal) {
      publicClient
        .request({ method: 'eth_accounts' } as never)
        .then((accounts) => setTestAccounts(accounts as Address[]))
        .catch(() => {});
    }
    return () => {
      window.removeEventListener('eip6963:announceProvider', found);
      looks.forEach(clearTimeout);
    };
  }, []);

  const connect = useCallback(async ({ info, provider }: Announced) => {
    const [address] = await provider.request({ method: 'eth_requestAccounts' });
    if (!address) throw new Error('NoWallet');
    await ensureChain(provider);
    storage.set(REMEMBER, info.name);
    setCurrent({ address, provider });
  }, []);

  const pickTestAccount = useCallback((address: Address) => {
    // The local node signs for its own accounts, so plain RPC calls act as a wallet.
    const provider = { request: publicClient.request, on() {}, removeListener() {} } as unknown as EIP1193Provider;
    setCurrent({ address, provider });
  }, []);

  // Come back connected after a reload, without opening a prompt.
  useEffect(() => {
    if (reconnected.current || current) return;
    const name = storage.get(REMEMBER);
    const option = options.find((o) => o.info.name === name);
    if (!option) return;
    reconnected.current = true;
    option.provider.request({ method: 'eth_accounts' }).then(([address]) => {
      if (address) setCurrent({ address, provider: option.provider });
    }, () => {});
  }, [options, current]);

  useEffect(() => {
    const provider = current?.provider;
    if (!provider) return;
    const changed = (accounts: Address[]) => setCurrent(accounts[0] ? { address: accounts[0], provider } : undefined);
    // Older wallets may lack one of these.
    provider.on?.('accountsChanged', changed);
    return () => provider.removeListener?.('accountsChanged', changed);
  }, [current?.provider]);

  const value = useMemo<WalletState>(() => ({
    address: current?.address,
    provider: current?.provider,
    wallet: current && createWalletClient({ account: current.address, chain, transport: custom(current.provider) }),
    options,
    testAccounts,
    connect,
    pickTestAccount,
    disconnect: () => {
      storage.remove(REMEMBER);
      setCurrent(undefined);
    },
  }), [current, options, testAccounts, connect, pickTestAccount]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useWallet() {
  const value = useContext(Context);
  if (!value) throw new Error('WalletProvider is missing');
  return value;
}
