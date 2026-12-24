import { readFile } from 'node:fs/promises';
import { network } from 'hardhat';

/** One full round of each kind on the network the site points at. See `web/scripts/live-round.mjs`. */
const { viem } = await network.create();
const client = await viem.getPublicClient();
const [organiser] = await viem.getWalletClients();
const local = (await client.getChainId()) !== 97;
const settings = await readFile('../web/.env.local', 'utf8').catch(() => '');
const fund = process.env.FUND_ADDRESS ?? settings.match(/NEXT_PUBLIC_CONTRACT_ADDRESS=(0x[0-9a-fA-F]{40})/)?.[1];
if (!fund) throw new Error('Deploy the contract first');
const rpc = local ? 'http://127.0.0.1:8545' : (process.env.BNB_TESTNET_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com');

const script = '../../web/scripts/live-round.mjs';
const { playRounds } = await import(script);
try {
  await playRounds({ organiser, rpc, fund, local });
} catch (error) {
  const e = error as { shortMessage?: string; details?: string; message?: string };
  console.error(`\nStopped: ${e.shortMessage ?? e.message}${e.details ? `\n${e.details}` : ''}`);
  console.error('Your progress is saved. Run the same command again to carry on.');
  process.exitCode = 1;
}
