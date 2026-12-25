/**
 * Plays a whole pool round on a private copy of the live BNB testnet, with the
 * real Zama contracts, the real confidential USDC, the real PancakeSwap factory
 * and inputs encrypted by the live relayer. Nothing is sent to the live network.
 *
 * One part is replaced: the check of the decryption signature, because Zama's
 * servers cannot decrypt values that exist only in the copy.
 *
 *   npm run preflight
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { memoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet as zama } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { createPublicClient, createTestClient, createWalletClient, getContractAddress, http, parseAbi, parseEther, parseEventLogs, zeroAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

const LIVE = process.env.BNB_TESTNET_RPC_URL || 'https://bsc-testnet-rpc.publicnode.com';
const COPY = 'http://127.0.0.1:8546';
const CUSDC = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const USDC = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
const PANCAKE_FACTORY = '0x6725F303b657a9451d8BA641348b6761A6CC7a17';
// The copy fetches each part of the live chain when it first needs it, so one step can take minutes.
const PATIENCE = { timeout: 150_000 };
const usd = (n) => BigInt(n) * 1_000_000n;
const contracts = fileURLToPath(new URL('../../contracts/', import.meta.url));
const artifact = async (path) => JSON.parse(await readFile(`${contracts}artifacts/contracts/${path}.json`, 'utf8'));
const [Fund, Factory, Shares, Badge] = await Promise.all([
  'NeverfirstFund.sol/NeverfirstFund', 'RoundFactory.sol/RoundFactory', 'PoolShares.sol/PoolShares', 'TestBadge.sol/TestBadge',
].map(artifact));

const people = Array.from({ length: 5 }, () => privateKeyToAccount(generatePrivateKey()));
const [organiser, ...backers] = people;
// The organiser deploys the factory, makes a token with it, deploys the test badge, takes one, and then deploys the fund.
const fund = getContractAddress({ from: organiser.address, nonce: 4n });
const walletFor = (account, url) => createWalletClient({ account, chain: bscTestnet, transport: http(url, PATIENCE) });

console.log('Encrypting four pledges with the live relayer');
const live = createPublicClient({ chain: bscTestnet, transport: http(LIVE) });
const plan = [[200, 0], [150, 0], [100, 0], [900, 255]];
const pledges = await Promise.all(backers.map(async (account, i) => {
  const sdk = new ZamaSDK(createConfig({
    chains: [{ ...zama, network: LIVE }], publicClient: live, walletClient: walletFor(account, LIVE),
    storage: memoryStorage, telemetry: false, relayers: { [zama.id]: node() },
  }));
  return sdk.encrypt({
    values: [{ value: usd(plan[i][0]), type: 'euint64' }, { value: BigInt(plan[i][1]), type: 'euint8' }],
    contractAddress: fund, userAddress: account.address,
  });
}));

const chainProcess = spawn(process.execPath, ['node_modules/hardhat/dist/src/cli.js', '--config', 'hardhat.fork.config.ts', 'node', '--port', '8546'], { cwd: contracts, stdio: 'ignore', env: { ...process.env, FORK_BLOCK: process.env.FORK_BLOCK ?? String((await live.getBlockNumber()) - 200n) } });
const stop = (code) => { chainProcess.kill(); process.exit(code); };
try {
  const transport = http(COPY, PATIENCE);
  const client = createPublicClient({ chain: bscTestnet, transport, pollingInterval: 100 });
  const test = createTestClient({ chain: bscTestnet, transport, mode: 'hardhat' });
  for (let i = 0; ; i++) {
    try { await client.getBlockNumber(); break; } catch (e) {
      if (chainProcess.exitCode !== null) throw new Error('The private copy stopped. Is something else using port 8546?');
      if (i > 240) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  for (const p of people) await test.setBalance({ address: p.address, value: parseEther('10') });

  const costs = {};
  let last = Date.now();
  const done = async (name, hash) => {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 150_000 });
    if (receipt.status !== 'success') throw new Error(`${name} failed`);
    if (name) costs[name] = receipt.gasUsed;
    if (name) console.log(`${name}: ${((Date.now() - last) / 1000).toFixed(0)}s`);
    last = Date.now();
    return receipt;
  };
  const gas = 15_000_000n;
  const write = async (name, account, address, abi, functionName, args) =>
    done(name, await walletFor(account, COPY).writeContract({ address, abi, functionName, args, gas }));
  const deploy = async (name, a, args) =>
    (await done(name, await walletFor(organiser, COPY).deployContract({ abi: a.abi, bytecode: a.bytecode, args, gas }))).contractAddress;

  const factory = await deploy('deploy factory', Factory, []);
  const { logs } = await write('make a token', organiser, factory, Factory.abi, 'createToken', ['Harbour', 'HRB', parseEther('1000000')]);
  const coin = parseEventLogs({ abi: Factory.abi, eventName: 'TokenMade', logs })[0].args.token;
  const badge = await deploy('deploy test badge', Badge, []);
  await write('take a badge', organiser, badge, Badge.abi, 'claim', []);
  const at = await deploy('deploy fund', Fund, [CUSDC, PANCAKE_FACTORY, factory, badge]);
  if (at.toLowerCase() !== fund.toLowerCase()) throw new Error('Unexpected fund address');

  const erc20 = parseAbi(['function mint(address,uint256)', 'function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
  const supply = parseEther('100000');
  await write('', organiser, coin, erc20, 'approve', [fund, supply]);
  const closesAt = (await client.getBlock()).timestamp + 3600n;
  await write('create round', organiser, fund, Fund.abi, 'createRound', [{
    title: 'Harbour pool', about: '', closesAt, goals: [usd(300), usd(600)], minPledge: usd(1), minBackers: 3,
    recipient: zeroAddress, poolToken: coin, poolTokenAmount: supply, roomBox: '0x', onePerPerson: true,
  }, `0x${'0'.repeat(64)}`, '0x']);

  const wrapper = parseAbi(['function wrap(address,uint256)', 'function setOperator(address,uint48)']);
  // One at a time: the first pledge fetches the live state that the others reuse.
  for (const [i, account] of backers.entries()) {
    await write('', account, USDC, erc20, 'mint', [account.address, usd(1000)]);
    await write('', account, USDC, erc20, 'approve', [CUSDC, usd(1000)]);
    await write('wrap', account, CUSDC, wrapper, 'wrap', [account.address, usd(1000)]);
    await write('approve operator', account, CUSDC, wrapper, 'setOperator', [fund, 2 ** 40]);
    await write('', account, badge, Badge.abi, 'claim', []);
    const { encryptedValues, inputProof } = pledges[i];
    await write('pledge', account, fund, Fund.abi, 'pledge', [1n, encryptedValues[0], encryptedValues[1], inputProof]);
  }

  await test.setNextBlockTimestamp({ timestamp: closesAt + 1n });
  await write('settle', organiser, fund, Fund.abi, 'settle', [1n]);
  // From here the signature check always says yes. The expected results are from the plan above.
  await test.setCode({ address: zama.kmsContractAddress, bytecode: '0x600160005260206000f3' });
  await write('publish', organiser, fund, Fund.abi, 'publish', [1n, 1, 3, '0x00']);
  await write('open pool', organiser, fund, Fund.abi, 'openPool', [1n, usd(450), '0x00']);
  // Hardhat's copy sometimes freezes while recording a delivery to several wallets, so
  // this checks the whole batch as a call and then records it one wallet at a time.
  await client.simulateContract({ account: organiser, address: fund, abi: Fund.abi, functionName: 'deliver', args: [1n, backers.map((b) => b.address)], gas });
  console.log('deliver to 4 together: works as a call');
  for (const [i, b] of backers.entries()) await write(`deliver to wallet ${i + 1}`, organiser, fund, Fund.abi, 'deliver', [1n, [b.address]]);

  const round = await client.readContract({ address: fund, abi: Fund.abi, functionName: 'getRound', args: [1n] });
  if (round.state !== 4 || round.delivered !== 4) throw new Error(`Round ended in state ${round.state} with ${round.delivered} delivered`);
  const pair = await client.readContract({ address: round.shares, abi: Shares.abi, functionName: 'pair' });
  const held = await client.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [pair] });
  if (held !== usd(450)) throw new Error(`Pool holds ${held}`);
  console.log(`The round opened a PancakeSwap pool holding ${held / 1_000_000n} USDC`);
  for (const [name, used] of Object.entries(costs)) console.log(`${name.padEnd(24)} ${(Number(used) / 1e6).toFixed(2)}M gas`);
  stop(0);
} catch (error) {
  console.error(error.shortMessage ?? error.message, error.metaMessages?.join('\n') ?? '');
  stop(1);
}
