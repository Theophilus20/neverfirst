import type { Address } from 'viem';
import { bscTestnet, hardhat } from 'viem/chains';

export const isLocal = process.env.NEXT_PUBLIC_NETWORK !== 'bnbTestnet';
export const chain = isLocal ? hardhat : bscTestnet;
export const rpcUrl =
  process.env.NEXT_PUBLIC_RPC_URL || (isLocal ? 'http://127.0.0.1:8545' : 'https://bsc-testnet-rpc.publicnode.com');
export const contractAddress = (process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || undefined) as Address | undefined;
export const explorer = isLocal ? undefined : 'https://testnet.bscscan.com';
/** Lists every way to get free test BNB. */
export const faucet = 'https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/';
/** Rounds to leave out of the lists, such as ones with an abusive title. Their links still work. */
export const hiddenRounds = new Set((process.env.NEXT_PUBLIC_HIDDEN_ROUNDS ?? '').split(/\D+/).filter(Boolean).map(BigInt));
