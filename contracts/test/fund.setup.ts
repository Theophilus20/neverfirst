import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { network } from 'hardhat';
import { parseAbi, toFunctionSelector, zeroAddress, type Address, type Hex } from 'viem';

export const { fhevm, viem, networkHelpers } = await network.create();
export const wallets = await viem.getWalletClients();
export const client = await viem.getPublicClient();
/** wallets[0] organises, [18] receives, [19] is an outsider. The rest can pledge. */
export const [organiser] = wallets;
export const recipient = wallets[18];
export const outsider = wallets[19];
export const backers = wallets.slice(1, 18);

export const State = { Open: 1, Settled: 2, Unwrapping: 3, Opened: 4, Refunding: 5 };
export const NO = 255;
export const usd = (n: number) => BigInt(Math.round(n * 1e6));
export const GOALS = [usd(100), usd(250), usd(500), usd(1000)];
export const START = usd(5000);
export const pairAbi = parseAbi([
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function getReserves() view returns (uint112, uint112, uint32)',
  'function token0() view returns (address)',
  'function mint(address) returns (uint256)',
]);
const factoryAbi = parseAbi(['function getPair(address, address) view returns (address)', 'function createPair(address, address) returns (address)']);
const pairFactoryCode = createRequire(import.meta.url)('@uniswap/v2-core/build/UniswapV2Factory.json');

/** `badgeAddress`: another badge than the stand-in that the testnet uses. */
export async function setup(people = 0, badgeAddress?: Address) {
  const usdc = await viem.deployContract('PlayToken', ['USD Coin', 'USDC', 6]);
  const token = await viem.deployContract('LocalConfidentialUSDC', [usdc.address]);
  const hash = await organiser.deployContract({ abi: pairFactoryCode.abi, bytecode: `0x${pairFactoryCode.bytecode}`, args: [zeroAddress] });
  const factory = (await client.waitForTransactionReceipt({ hash })).contractAddress!;
  const maker = await viem.deployContract('RoundFactory');
  const badge = badgeAddress ?? (await viem.deployContract('TestBadge')).address;
  const fund = await viem.deployContract('NeverfirstFund', [token.address, factory, maker.address, badge]);
  const s = { usdc, token, factory, maker, fund };
  for (const w of backers.slice(0, people)) await ready(s, w);
  return s;
}
export type Setup = Awaited<ReturnType<typeof setup>>;
type Wallet = (typeof wallets)[number];

/** Mint, approve, wrap, and let the fund move confidential USDC. */
export async function ready(s: Pick<Setup, 'usdc' | 'token' | 'fund'>, w: Wallet, amount = START) {
  const account = w.account;
  await s.usdc.write.mint([account.address, amount], { account });
  await s.usdc.write.approve([s.token.address, amount], { account });
  await s.token.write.wrap([account.address, amount], { account });
  await s.token.write.setOperator([s.fund.address, 2 ** 40], { account });
}

export type Options = Partial<{ goals: bigint[]; minBackers: number; minPledge: bigint; recipient: Address; poolToken: Address; poolTokenAmount: bigint; roomBox: Hex; closesIn: number; closesAt: bigint; at: bigint; title: string; about: string; onePerPerson: boolean }>;
export const ROOM_KEY = 0x5ec2e7n << 200n;

export async function create(s: Setup, o: Options = {}) {
  const closesAt = o.closesAt ?? BigInt((await networkHelpers.time.latest()) + (o.closesIn ?? 3600));
  let key: Hex = `0x${'0'.repeat(64)}`;
  let proof: Hex = '0x';
  if (o.roomBox) {
    const enc = await fhevm.helpers.encryptUint256({ value: ROOM_KEY, contractAddress: s.fund.address, userAddress: organiser.account.address });
    [key, proof] = [enc.externalEuint256, enc.inputProof];
  }
  // The exact second in which the round is made.
  if (o.at) await networkHelpers.time.setNextBlockTimestamp(o.at);
  const hash = await s.fund.write.createRound([
    {
      title: o.title ?? 'New court lights',
      about: o.about ?? '',
      closesAt,
      goals: o.goals ?? GOALS,
      minPledge: o.minPledge ?? usd(1),
      minBackers: o.minBackers ?? 3,
      recipient: o.recipient ?? (o.poolToken ? zeroAddress : recipient.account.address),
      poolToken: o.poolToken ?? zeroAddress,
      poolTokenAmount: o.poolTokenAmount ?? 0n,
      roomBox: o.roomBox ?? '0x',
      onePerPerson: o.onePerPerson ?? false,
    },
    key,
    proof,
  ]);
  return { id: await s.fund.read.roundCount(), closesAt, hash };
}

export async function encryptPledge(s: Setup, w: Wallet, amount: bigint, step: number) {
  const enc = await fhevm.client.encryptValues({
    values: [{ type: 'uint64', value: amount }, { type: 'uint8', value: step }],
    contractAddress: s.fund.address,
    userAddress: w.account.address,
  });
  return [enc.encryptedValues[0], enc.encryptedValues[1], enc.inputProof] as unknown as [Hex, Hex, Hex];
}
export async function pledge(s: Setup, id: bigint, w: Wallet, amount: bigint, step: number) {
  return s.fund.write.pledge([id, ...(await encryptPledge(s, w, amount, step))], { account: w.account });
}

/**
 * Who reads, and from which contract. A request may not start in the future, neither by this computer's clock nor by
 * the test chain's. The test kit only looks at the first, so on a busy computer it would refuse at random.
 */
export async function reader(w: Wallet, contractAddress: Address) {
  const now = Math.min(Math.floor(Date.now() / 1000), await networkHelpers.time.latest());
  return { contractAddress, userAddress: w.account.address, options: { validity: { startTimestamp: now - 3, durationDays: 365 } } };
}
/** The reasons for refusing a reader. Anything else would be a fault in the test, not privacy. */
export const NOT_YOURS = /is not authorized to decrypt handle/;
export const NOT_PUBLIC = /is not allowed for public decryption/;
/** Another contract's refusal arrives as a code. This finds it by its name. */
export const because = (error: string) => new RegExp(toFunctionSelector(error));
export const BLOCKED = because('WrapperBlockedAddress(address)');
export const FALSE_PROOF = because('KMSInvalidSigner(address)');
const permissions = parseAbi(['event Allowed(address indexed caller, address indexed account, bytes32 handle)', 'event AllowedForDecryption(address indexed caller, bytes32[] handlesList)']);
/** Zama's access list announces every permission. These are all of them since a block: who gave which reader what, and what became public. */
export async function permissionsSince(fromBlock: bigint) {
  const given = await client.getLogs({ event: permissions[0], fromBlock });
  const opened = await client.getLogs({ event: permissions[1], fromBlock });
  const same = (a?: Address, b?: Address) => a?.toLowerCase() === b?.toLowerCase();
  return {
    readers: [...new Set(given.map((l) => l.args.account!.toLowerCase()))].sort(),
    from: (caller: Address, reader: Wallet) => [...new Set(given.filter((l) => same(l.args.caller, caller) && same(l.args.account, reader.account.address)).map((l) => l.args.handle!))].sort(),
    everyone: opened.flatMap((l) => l.args.handlesList!),
  };
}
export const read64 = async (handle: Hex, contractAddress: Address, w: Wallet) =>
  BigInt(handle) === 0n ? 0n : BigInt(await fhevm.helpers.decryptUint64({ euint64: handle, ...(await reader(w, contractAddress)) } as never));
export const balance = async (s: Setup, w: Wallet) =>
  read64(await s.token.read.confidentialBalanceOf([w.account.address]), s.token.address, w);
export async function publicProof64(handle: Hex) {
  const r = await fhevm.helpers.decryptPublicUint64WithSignatures({ euint64: handle } as never);
  return { value: BigInt(r.clearValue as never), proof: r.checkSignaturesArgs.decryptionProof as Hex };
}

/** How many pledges are real so far. Anyone can read this while the round is open. */
export async function liveCount(s: Setup, id: bigint) {
  const { encRealPledges } = await s.fund.read.getRound([id]);
  return Number(await fhevm.helpers.decryptPublicUint32({ euint32: encRealPledges } as never));
}

/** The two numbers a round opens to everyone, with one proof for both. */
export async function publicResult(s: Setup, id: bigint) {
  const { encStep, encRealPledges } = await s.fund.read.getRound([id]);
  const r = await fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [encStep, encRealPledges] } as never);
  const [step, real] = r.clearValues.map((v) => Number(v.value));
  return { step, real, proof: r.checkSignaturesArgs.decryptionProof as Hex };
}

export async function finish(s: Setup, id: bigint, closesAt: bigint, batch = 6) {
  if ((await networkHelpers.time.latest()) <= Number(closesAt)) await networkHelpers.time.increaseTo(closesAt + 1n);
  await s.fund.write.settle([id]);
  const { step, real, proof } = await publicResult(s, id);
  await s.fund.write.publish([id, step, real, proof]);
  if ((await s.fund.read.getRound([id])).state === State.Unwrapping) {
    const { unwrapId } = await s.fund.read.getRound([id]);
    const total = await publicProof64(unwrapId);
    await s.fund.write.openPool([id, total.value, total.proof], { gas: 14_000_000n });
  }
  await deliver(s, id, batch);
  return step;
}
/** Backers who haven't been sent their result yet. */
export async function waiting(s: Setup, id: bigint) {
  const [all, sent] = await s.fund.read.getBackers([id, 0n, 1000n]);
  return all.filter((_, i) => !sent[i]);
}
export async function deliver(s: Setup, id: bigint, batch = 6) {
  const left = await waiting(s, id);
  while (left.length) await s.fund.write.deliver([id, left.splice(0, batch)]);
}
export const pairOf = (s: Setup, a: Address) => client.readContract({ address: s.factory, abi: factoryAbi, functionName: 'getPair', args: [a, s.usdc.address] });
export const createPair = (s: Setup, a: Address) => organiser.writeContract({ address: s.factory, abi: factoryAbi, functionName: 'createPair', args: [a, s.usdc.address] });
export { assert };
