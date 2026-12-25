import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { network } from 'hardhat';
import { zeroAddress, type Address } from 'viem';

/** Zama's confidential USDC and the PancakeSwap V2 factory on BNB Smart Chain testnet. */
const TESTNET = {
  token: '0xbD875FBC6048461f703691793049Da082CeF9e78',
  pairFactory: '0x6725F303b657a9451d8BA641348b6761A6CC7a17',
} as const;

const { viem, networkName } = await network.create();
const client = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const chainId = await client.getChainId();
console.log(`Deploying to ${networkName} (chain ${chainId}) from ${deployer.account.address}`);

/** A test chain has none of these, so it gets stand-ins built from the same code. */
async function standIns(): Promise<{ token: Address; pairFactory: Address }> {
  const usdc = await viem.deployContract('PlayToken', ['USD Coin (Local)', 'USDC', 6]);
  const token = await viem.deployContract('LocalConfidentialUSDC', [usdc.address]);
  const { abi, bytecode } = createRequire(import.meta.url)('@uniswap/v2-core/build/UniswapV2Factory.json');
  const hash = await deployer.deployContract({ abi, bytecode: `0x${bytecode}`, args: [zeroAddress] });
  const { contractAddress } = await client.waitForTransactionReceipt({ hash });
  return { token: token.address, pairFactory: contractAddress! };
}

const { token, pairFactory } = chainId === 97 ? TESTNET : await standIns();
const factory = await viem.deployContract('RoundFactory');
console.log(`Round factory is at ${factory.address}`);
// On BNB testnet only Binance can hand out its BAB badge, so rounds there use a stand-in that anyone can take.
const badge = await viem.deployContract('TestBadge');
console.log(`Test badge is at ${badge.address}`);
const fund = await viem.deployContract('NeverfirstFund', [token, pairFactory, factory.address, badge.address]);
console.log(`Neverfirst is at ${fund.address}`);

const name = chainId === 97 ? 'bnbTestnet' : 'local';
await writeFile('../web/.env.local', `NEXT_PUBLIC_NETWORK=${name}\nNEXT_PUBLIC_CONTRACT_ADDRESS=${fund.address}\n`);
console.log('Wrote web/.env.local');
