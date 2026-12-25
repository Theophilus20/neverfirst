import { cleartext, memoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet as zamaBscTestnet, hardhat as zamaHardhat } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/viem';
import { web } from '@zama-fhe/sdk/web';
import {
  BaseError, ContractFunctionRevertedError, createWalletClient, http, parseAbi, parseEther, parseEventLogs, parseUnits, TransactionReceiptNotFoundError, zeroAddress,
  type Abi, type Address, type EIP1193Provider, type Hex, type WalletClient,
} from 'viem';
import { badgeAbi, factoryAbi, fundAbi, sharesAbi } from './abi';
import { chain, contractAddress, hiddenRounds, isLocal, rpcUrl } from './config';
import { openRoom, sealRoom } from './room';
import { storage } from './storage';
import { ensureChain, olderClient, publicClient } from './wallet';

export const State = { None: 0, Open: 1, Settled: 2, Unwrapping: 3, Opened: 4, Refunding: 5 } as const;
export const MIN_BACKERS = 3;
export const MAX_GOALS = 8;
/** Without a result for this many seconds after closing, anyone can turn a round into a refund. */
export const REFUND_AFTER = 7 * 86_400;
/** A round that needs badges closes before someone could replace a cancelled badge, which takes 72 hours. */
export const LONGEST_WITH_BADGES = 72 * 3600;
/** Any position past the last goal means "never take it". */
export const NEVER = 255;
/** Keeps each delivery well inside the network's computation limits. */
const DELIVERY_BATCH = 6;
/** Backers read from the contract in one request. */
const PAGE = 400;
/** Enough for the pool step, which checks that it was given enough. */
const POOL_GAS = 14_000_000n;
const ZERO = `0x${'0'.repeat(64)}` as Hex;

/** Number fields also accept "1e3", which `parseUnits` doesn't. */
export const units = (value: string | number, decimals: number) =>
  /e/i.test(String(value)) ? BigInt(Math.round(Number(value) * 10 ** decimals)) : parseUnits(String(value), decimals);
export const usd = (value: string | number) => units(value, 6);
/** Leaves out parts of a cent. Rounding up would show more than there is, and nobody could take that out. */
export const dollars = (value: bigint, lang = 'en') => {
  const cents = value / 10_000n;
  const text = new Intl.NumberFormat(lang === 'fr' ? 'fr' : 'en-US', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: cents % 100n ? 2 : 0 }).format(Number(cents) / 100);
  // Keeps the dollar sign in front of the number inside a right-to-left sentence.
  return lang === 'ar' ? `\u2066${text}\u2069` : text;
};

export interface Connection {
  address: Address;
  wallet: WalletClient;
  provider: EIP1193Provider;
}

const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'function mint(address, uint256)',
  'function symbol() view returns (string)',
  'function name() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
]);
const wrapperAbi = parseAbi([
  'function wrap(address to, uint256 amount) returns (bytes32)',
  'function unwrap(address from, address to, bytes32 amount, bytes proof) returns (bytes32)',
  'function finalizeUnwrap(bytes32 requestId, uint64 amount, bytes proof)',
  'function setOperator(address operator, uint48 until)',
  'function unwrapRequester(bytes32 requestId) view returns (address)',
  'function isOperator(address holder, address operator) view returns (bool)',
  'function confidentialBalanceOf(address) view returns (bytes32)',
  'event UnwrapRequested(address indexed receiver, bytes32 indexed unwrapRequestId, bytes32 amount)',
]);

const fund = () => {
  if (!contractAddress) throw new Error('NoContract');
  return { address: contractAddress, abi: fundAbi } as const;
};

let tokens: Promise<{ token: Address; plain: Address }> | undefined;
export const getTokens = () =>
  (tokens ??= Promise.all([
    publicClient.readContract({ ...fund(), functionName: 'token' }),
    publicClient.readContract({ ...fund(), functionName: 'plainToken' }),
  ]).then(([token, plain]) => ({ token, plain }), (error) => {
    tokens = undefined;
    throw error;
  }));

/** Makes tokens with a fixed supply, and remembers which ones it made. */
const getFactory = async () => ({ address: await publicClient.readContract({ ...fund(), functionName: 'factory' }), abi: factoryAbi }) as const;

/** The Hardhat plugin signs for its own gateway, which differs from the one in the SDK preset. */
const localChain = {
  ...zamaHardhat,
  network: rpcUrl,
  gatewayChainId: 100733346448153,
  verifyingContractAddressDecryption: '0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721',
  verifyingContractAddressInputVerification: '0x6189F6c0c3E40B4a3c72ec86262295D78d845297',
} as const;

function makeSdk(walletClient: WalletClient, ethereum?: EIP1193Provider) {
  // Nothing about a decryption is kept after the tab closes, and no usage data is sent.
  const shared = { publicClient, walletClient, ethereum, storage: memoryStorage, telemetry: false };
  return new ZamaSDK(isLocal
    ? createConfig({ ...shared, chains: [localChain], relayers: { [zamaHardhat.id]: cleartext() } })
    : createConfig({ ...shared, chains: [{ ...zamaBscTestnet, network: rpcUrl }], relayers: { [zamaBscTestnet.id]: web() } }));
}
let cached: { address: Address; provider: EIP1193Provider; sdk: ZamaSDK } | undefined;
function sdkFor({ address, wallet, provider }: Connection): ZamaSDK {
  if (cached?.address === address && cached.provider === provider) return cached.sdk;
  cached = { address, provider, sdk: makeSdk(wallet, provider) };
  return cached.sdk;
}
/** For what everyone may read. It has no account, so visitors need no wallet. */
let visitor: ZamaSDK | undefined;
const visitorSdk = () => (visitor ??= makeSdk(createWalletClient({ chain, transport: http(rpcUrl) })));

/** Fetches the 5 MB of encryption keys while someone is still filling in a form. A failure shows up later, when they send it. */
export const loadKeys = (c: Connection) => {
  if (!isLocal) sdkFor(c).relayer.fetchFheEncryptionKeyBytes().catch(() => {});
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Sending {
  gas?: bigint;
  /** Runs just before the wallet opens its request. */
  onAsk?(): void;
  /** Runs once the wallet has sent the transaction. */
  onSent?(hash: Hex): void;
}
async function send(c: Connection, address: Address, abi: Abi | readonly unknown[], functionName: string, args: readonly unknown[], { gas, onAsk, onSent }: Sending = {}) {
  await ensureChain(c.provider);
  // Simulating first turns a refusal into a readable reason before the wallet opens.
  const { request } = await publicClient.simulateContract({ address, abi, functionName, args, account: c.address, chain, gas } as never);
  onAsk?.();
  const hash = await c.wallet.writeContract(request as never);
  onSent?.(hash);
  // A wallet cancels a transaction by sending another one in its place, and that one's receipt says it worked.
  let cancelled = false;
  const receipt = await publicClient.waitForTransactionReceipt({ hash, onReplaced: ({ reason }) => { cancelled = reason !== 'repriced'; } });
  if (cancelled) {
    forget(hash);
    throw new Error('CancelledInWallet');
  }
  if (receipt.status !== 'success') throw new Error('Reverted');
  return receipt;
}
const sendFund = (c: Connection, name: string, args: readonly unknown[], how?: Sending) => send(c, fund().address, fundAbi, name, args, how);

/**
 * Runs a step that anyone may do, and watches the chain meanwhile. When someone else does it first, the request that is
 * open in the wallet can't go through any more (some wallets grey out their button), so this stops waiting for it.
 * `onAsk` runs when this wallet is asked. A step that was overtaken never gets that far.
 */
async function unlessDone(step: (how: Sending) => Promise<unknown>, isDone: () => Promise<boolean>, onAsk: () => void): Promise<'mine' | 'others' | 'othersWhileAsking'> {
  let asking = false;
  let mine = false;
  let over = false;
  const work = step({
    onAsk: () => {
      if (over) throw new Error('DoneByOthers');
      asking = true;
      onAsk();
    },
    onSent: () => {
      asking = false;
      mine = true;
    },
  });
  // The wallet may still answer after this has returned.
  work.catch(() => {});
  const others = async () => {
    while (!over) {
      await pause(1500);
      const done = !mine && await isDone().catch(() => false);
      if (done && !mine) return;
    }
  };
  try {
    return await Promise.race([
      work.then(() => 'mine' as const),
      others().then(() => (asking ? 'othersWhileAsking' as const : 'others' as const)),
    ]);
  } catch (error) {
    if (await isDone().catch(() => false)) return 'others';
    throw error;
  } finally {
    over = true;
  }
}

/* Reading rounds */

/** Strangers write these. Hidden characters could turn the text around it back to front. */
const clean = (text: string) => text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');

export async function getRound(id: bigint) {
  const round = await publicClient.readContract({ ...fund(), functionName: 'getRound', args: [id] });
  return { id, ...round, title: clean(round.title), about: clean(round.about) };
}
export type Round = Awaited<ReturnType<typeof getRound>>;

export async function getLatestRounds(limit = 24): Promise<Round[]> {
  const count = await publicClient.readContract({ ...fund(), functionName: 'roundCount' });
  const ids = Array.from({ length: Number(count) }, (_, i) => count - BigInt(i)).filter((id) => !hiddenRounds.has(id));
  return Promise.all(ids.slice(0, limit).map(getRound));
}
export const getPledgedTo = (wallet: Address) => publicClient.readContract({ ...fund(), functionName: 'getPledgedTo', args: [wallet] });
export async function hasPledged(id: bigint, wallet: Address) {
  const p = await publicClient.readContract({ ...fund(), functionName: 'getPledge', args: [id, wallet] });
  return p.amount !== ZERO;
}
/* How many pledges are real */

const READING_AT_ONCE = 3;
let reading = 0;
const queue: (() => void)[] = [];
const counts = new Map<Hex, Promise<number>>();
async function readCount(handle: Hex) {
  if (reading >= READING_AT_ONCE) await new Promise<void>((next) => queue.push(next));
  reading++;
  try {
    const { values: [real] } = await decryptInPublic(visitorSdk(), [handle], 2);
    return Number(real);
  } finally {
    reading--;
    queue.shift()?.();
  }
}
/** Every pledge makes a new encrypted count that anyone may read. A count never changes, so each is read only once. */
export async function countReal(round: Round): Promise<number> {
  if (round.counted) return round.realPledges;
  const handle = round.encRealPledges;
  if (handle === ZERO) return 0;
  const known = counts.get(handle) ?? readCount(handle);
  counts.set(handle, known);
  known.catch(() => counts.delete(handle));
  return known;
}

/* One person, one pledge */

const getBadge = async () => ({ address: await publicClient.readContract({ ...fund(), functionName: 'badge' }), abi: badgeAbi }) as const;
export const hasBadge = async (wallet: Address) => (await publicClient.readContract({ ...(await getBadge()), functionName: 'balanceOf', args: [wallet] })) > 0n;
/** Only the test badge can be taken like this. Binance hands out the real one itself. */
export async function takeBadge(c: Connection) {
  await send(c, (await getBadge()).address, badgeAbi, 'claim', []);
  await until(() => hasBadge(c.address));
}

/** Whether this wallet's result has been sent, so it can be read. */
export const isDelivered = (id: bigint, wallet: Address) => publicClient.readContract({ ...fund(), functionName: 'isDelivered', args: [id, wallet] });
/** Time on the chain, which decides when a round closes. */
export const chainTime = async () => Number((await publicClient.getBlock()).timestamp);
export const isPool = (r: Round) => r.poolToken !== zeroAddress;

/** `facts` is what the token says about itself. It may refuse to answer, which must not hide that nobody has checked it. */
export async function getPoolToken(address: Address) {
  const read = <T,>(functionName: string) => publicClient.readContract({ address, abi: erc20Abi, functionName } as never) as Promise<T>;
  const [facts, fixed] = await Promise.all([
    Promise.all([read<string>('name'), read<string>('symbol'), read<number>('decimals'), read<bigint>('totalSupply')]).then(
      ([name, symbol, decimals, supply]) => ({ name: clean(name).slice(0, 40), symbol: clean(symbol).slice(0, 12), decimals, supply }), () => undefined),
    getFactory().then((factory) => publicClient.readContract({ ...factory, functionName: 'isFixedToken', args: [address] })),
  ]);
  return { address, facts, fixed };
}
export type PoolToken = Awaited<ReturnType<typeof getPoolToken>>;

/* Private money */

export async function getMoney(wallet: Address) {
  const { token, plain } = await getTokens();
  const [plainBalance, handle, ready] = await Promise.all([
    publicClient.readContract({ address: plain, abi: erc20Abi, functionName: 'balanceOf', args: [wallet] }),
    publicClient.readContract({ address: token, abi: wrapperAbi, functionName: 'confidentialBalanceOf', args: [wallet] }),
    publicClient.readContract({ address: token, abi: wrapperAbi, functionName: 'isOperator', args: [wallet, fund().address] }),
  ]);
  return { plain: plainBalance, handle, ready };
}
export type Money = Awaited<ReturnType<typeof getMoney>>;

export async function readAmount(c: Connection, handle: Hex, at: Address): Promise<bigint> {
  if (handle === ZERO) return 0n;
  const values = await sdkFor(c).decryption.decryptValues([{ encryptedValue: handle, contractAddress: at }]);
  return BigInt(values[handle] as bigint);
}
export const readPrivateBalance = async (c: Connection, money: Money) => readAmount(c, money.handle, (await getTokens()).token);

/** Whether this wallet could soon be unable to pay network fees. */
export const isLowOnFees = async (wallet: Address) => (await publicClient.getBalance({ address: wallet })) < parseEther('0.002');

export type MoneyStep = 'mint' | 'approve' | 'wrap';
/** Test dollars, turned into private dollars. The testnet USDC lets anyone mint. */
export async function addPrivateMoney(c: Connection, amount: bigint, onStep: (step: MoneyStep) => void) {
  const { token, plain } = await getTokens();
  const { plain: held } = await getMoney(c.address);
  if (held < amount) {
    onStep('mint');
    await send(c, plain, erc20Abi, 'mint', [c.address, amount - held]);
  }
  const allowance = await publicClient.readContract({ address: plain, abi: erc20Abi, functionName: 'allowance', args: [c.address, token] });
  if (allowance < amount) {
    onStep('approve');
    await send(c, plain, erc20Abi, 'approve', [token, amount]);
  }
  onStep('wrap');
  await send(c, token, wrapperAbi, 'wrap', [c.address, amount]);
}

/** Turns private dollars back into ordinary ones. The amount becomes public. */
export async function removePrivateMoney(c: Connection, amount: bigint, onStep: (step: WithdrawStep) => void) {
  const { token } = await getTokens();
  onStep('encrypt');
  const { encryptedValues, inputProof } = await sdkFor(c).encrypt({ values: [{ value: amount, type: 'euint64' }], contractAddress: token, userAddress: c.address });
  return withdraw(c, 'dollars', token, 'unwrap', [c.address, c.address, encryptedValues[0], inputProof], onStep);
}

/* Withdrawals take two transactions. The first is remembered, so a closed page can't leave money waiting. */

interface Started { kind: 'dollars' | 'pool'; at: Address; owner: Address; hash: Hex; since: number }
/** What finishing needs, known once the first transaction is confirmed. */
type Request = Started & { id: Hex; block: number };
/** A withdrawal that has arrived. `cancel`: the wallet may still show a request that isn't needed any more. */
export interface Withdrawn { kind: Started['kind']; amount: bigint; cancel: boolean }
/** `coming`: someone else will probably make the second payment. `waiting`: this wallet has to. */
export type Unfinished = Request & { state: 'coming' | 'waiting' };
export type WithdrawStep = 'encrypt' | 'confirm' | 'coming' | 'again';

/**
 * On BNB testnet, an account that isn't ours makes the second payment for Zama's USDC about ten seconds after the first.
 * Nobody promises that it will, so after this long the wallet is asked instead.
 */
const PAID_FOR_YOU = isLocal ? 4_000 : 30_000;
const WITHDRAWALS = `neverfirst.withdrawals.${chain.id}`;
const running = new Set<Hex>();
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function getStarted(): (Started | Request)[] {
  try { return JSON.parse(storage.get(WITHDRAWALS) ?? '[]'); } catch { return []; }
}
function saveStarted(change: (all: (Started | Request)[]) => (Started | Request)[]) {
  storage.set(WITHDRAWALS, JSON.stringify(change(getStarted())));
  window.dispatchEvent(new Event(WITHDRAWALS));
}
/** Says whether it was still there, so that two looks at once don't report the same money twice. */
function forget(hash: Hex) {
  const known = getStarted().some((w) => w.hash === hash);
  if (known) saveStarted((all) => all.filter((w) => w.hash !== hash));
  return known;
}
export function onWithdrawals(changed: () => void) {
  window.addEventListener(WITHDRAWALS, changed);
  window.addEventListener('storage', changed);
  return () => {
    window.removeEventListener(WITHDRAWALS, changed);
    window.removeEventListener('storage', changed);
  };
}

function requestIn(kind: Started['kind'], logs: Parameters<typeof parseEventLogs>[0]['logs']): Hex | undefined {
  return kind === 'dollars'
    ? parseEventLogs({ abi: wrapperAbi, eventName: 'UnwrapRequested', logs })[0]?.args.unwrapRequestId
    : parseEventLogs({ abi: sharesAbi, eventName: 'CashOutRequested', logs })[0]?.args.requestId;
}
/** The contract forgets a request once it is paid. Asking about a named block stops a server that is behind from answering too early. */
async function isPaid({ kind, at, id, block }: Request) {
  const blockNumber = await publicClient.getBlockNumber({ cacheTime: 0 });
  if (blockNumber < BigInt(block)) return false;
  const owner = kind === 'dollars'
    ? await publicClient.readContract({ address: at, abi: wrapperAbi, functionName: 'unwrapRequester', args: [id], blockNumber })
    : await publicClient.readContract({ address: at, abi: sharesAbi, functionName: 'cashOutOwner', args: [id], blockNumber });
  return owner === zeroAddress;
}

/** Returns nothing when it stopped halfway. The page then offers to finish it, which says more than an error would. */
async function withdraw(c: Connection, kind: Started['kind'], at: Address, functionName: string, args: readonly unknown[], onStep: (step: WithdrawStep) => void): Promise<Withdrawn | undefined> {
  let sent: Hex | undefined;
  const base = { kind, at, owner: c.address };
  try {
    const receipt = await send(c, at, kind === 'dollars' ? wrapperAbi : sharesAbi, functionName, args, {
      onAsk: () => onStep('confirm'),
      onSent: (hash) => {
        sent = hash;
        running.add(hash);
        saveStarted((all) => [...all, { ...base, hash, since: Date.now() }]);
      },
    });
    const id = requestIn(kind, receipt.logs);
    if (!id) throw new Error('Reverted');
    // A wallet can speed a transaction up, which gives it another hash.
    const { transactionHash: hash } = receipt;
    const request: Request = { ...base, hash, since: Date.now(), id, block: Number(receipt.blockNumber) };
    const first = sent;
    running.add(hash);
    sent = hash;
    saveStarted((all) => all.map((w) => (w.hash === first ? request : w)));
    if (first && first !== hash) running.delete(first);
    onStep(kind === 'dollars' ? 'coming' : 'again');
    try {
      return await payOut(c, request, onStep);
    } catch (error) {
      if (getStarted().some((w) => w.hash === hash)) return undefined;
      throw error;
    }
  } finally {
    if (sent) running.delete(sent);
    window.dispatchEvent(new Event(WITHDRAWALS));
  }
}
/** Makes the second payment, unless someone else does it first. */
async function payOut(c: Connection, w: Request, onStep: (step: WithdrawStep) => void): Promise<Withdrawn> {
  const payment = decryptInPublic(sdkFor(c), [w.id]);
  const by = await unlessDone(async (how) => {
    const { values: [value], proof } = await payment;
    if (value === 0n) return;
    if (w.kind === 'dollars') {
      await pause(w.since + PAID_FOR_YOU - Date.now());
      await send(c, w.at, wrapperAbi, 'finalizeUnwrap', [w.id, value, proof], how);
    } else await send(c, w.at, sharesAbi, 'finishCashOut', [w.id, value, proof], how);
  }, () => isPaid(w), () => onStep('again'));
  const { values: [value] } = await payment;
  forget(w.hash);
  // Taking out more than the private balance takes nothing. Nobody can know that before it is decrypted.
  if (value === 0n) throw new Error('NotEnough');
  return { kind: w.kind, amount: value, cancel: by === 'othersWhileAsking' };
}

/** Looks up a withdrawal whose page was closed before its first transaction was confirmed. */
async function findRequest(w: Started): Promise<Request | undefined> {
  const getReceipt = (client: typeof publicClient) => client.getTransactionReceipt({ hash: w.hash }).catch((error) => {
    if (error instanceof TransactionReceiptNotFoundError) return undefined;
    throw error;
  });
  const receipt = await getReceipt(publicClient) ?? await getReceipt(olderClient);
  if (!receipt) {
    // Still on its way, or dropped by the network. After a day it isn't coming.
    if (Date.now() - w.since > 86_400_000) forget(w.hash);
    return undefined;
  }
  const id = receipt.status === 'success' ? requestIn(w.kind, receipt.logs) : undefined;
  if (!id) {
    forget(w.hash);
    return undefined;
  }
  const request = { ...w, id, block: Number(receipt.blockNumber) };
  saveStarted((all) => all.map((other) => (other.hash === w.hash ? request : other)));
  return request;
}
/** Withdrawals this wallet started in this browser. One that has been paid is reported once and then forgotten. */
export async function getUnfinished(c: Connection, at?: string) {
  const mine = getStarted().filter((w) => same(w.owner, c.address) && (!at || same(w.at, at)) && !running.has(w.hash));
  const left: Unfinished[] = [];
  const paid: Withdrawn[] = [];
  await Promise.all(mine.map(async (w) => {
    const request = 'id' in w ? w : await findRequest(w);
    if (!request) return;
    if (await isPaid(request)) {
      const { values: [value] } = await decryptInPublic(sdkFor(c), [request.id]);
      if (forget(w.hash)) paid.push({ kind: w.kind, amount: value, cancel: false });
    } else left.push({ ...request, state: w.kind === 'dollars' && Date.now() - w.since < PAID_FOR_YOU ? 'coming' : 'waiting' });
  }));
  return { left, paid };
}
export async function finishWithdrawal(c: Connection, w: Unfinished): Promise<Withdrawn> {
  running.add(w.hash);
  try {
    return await payOut(c, w, () => {});
  } finally {
    running.delete(w.hash);
    window.dispatchEvent(new Event(WITHDRAWALS));
  }
}

/** Zama's library puts the reason several layers deep. */
function causes(error: unknown, depth = 5): string {
  if (!error || !depth) return '';
  const { cause } = error as { cause?: unknown };
  return `${String(error)} ${causes(cause, depth - 1)}`;
}
/** Zama gave up on a decryption, which it only does after waiting a minute and a half. */
const isZamaSlow = (error: unknown) => /not ready for decryption|readiness_check|response_timed_out/i.test(causes(error));

/** One proof covers all the numbers, in this order. */
async function decryptInPublic(sdk: ZamaSDK, handles: Hex[], tries = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      const { clearValues, decryptionProof } = await sdk.decryption.decryptPublicValues(handles);
      return { values: handles.map((h) => BigInt(clearValues[h] as bigint)), proof: decryptionProof };
    } catch (error) {
      // The key holders may not have seen the last block yet.
      if (attempt === tries || isZamaSlow(error)) throw error;
      await pause(2000 * attempt);
    }
  }
}

/* Starting and joining */

export interface Draft {
  title: string;
  about: string;
  goals: bigint[];
  minPledge: bigint;
  minBackers: number;
  durationSeconds: number;
  recipient?: Address;
  poolToken?: Address;
  poolTokenAmount?: bigint;
  link?: string;
  onePerPerson: boolean;
}
export async function createRound(c: Connection, d: Draft): Promise<bigint> {
  let key: Hex = ZERO;
  let proof: Hex = '0x';
  let roomBox: Hex = '0x';
  if (d.link) {
    const room = await sealRoom(d.link);
    const enc = await sdkFor(c).encrypt({ values: [{ value: room.roomKey, type: 'euint256' }], contractAddress: fund().address, userAddress: c.address });
    [key, proof, roomBox] = [enc.encryptedValues[0], enc.inputProof, room.roomBox];
  }
  const amount = d.poolTokenAmount ?? 0n;
  if (d.poolToken) {
    const allowance = await publicClient.readContract({ address: d.poolToken, abi: erc20Abi, functionName: 'allowance', args: [c.address, fund().address] });
    if (allowance < amount) await send(c, d.poolToken, erc20Abi, 'approve', [fund().address, amount]);
  }
  // A server that is a block behind would find exactly 72 hours too long.
  const seconds = d.onePerPerson ? Math.min(d.durationSeconds, LONGEST_WITH_BADGES - 60) : d.durationSeconds;
  const closesAt = BigInt((await chainTime()) + seconds);
  const receipt = await sendFund(c, 'createRound', [{
    title: d.title, about: d.about, closesAt, goals: d.goals, minPledge: d.minPledge, minBackers: d.minBackers,
    recipient: d.recipient ?? zeroAddress, poolToken: d.poolToken ?? zeroAddress, poolTokenAmount: amount, roomBox, onePerPerson: d.onePerPerson,
  }, key, proof]);
  const [event] = parseEventLogs({ abi: fundAbi, eventName: 'RoundCreated', logs: receipt.logs });
  return event.args.roundId;
}

/** For a new project: a token with a fixed supply, all of it owned by the connected wallet. */
export async function makeToken(c: Connection, name: string, symbol: string): Promise<Address> {
  const { address } = await getFactory();
  const { logs } = await send(c, address, factoryAbi, 'createToken', [name, symbol, parseUnits('1000000', 18)]);
  return parseEventLogs({ abi: factoryAbi, eventName: 'TokenMade', logs })[0].args.token;
}

export type PledgeStep = 'check' | 'allow' | 'encrypt' | 'confirm';
/** Returns false, and sends nothing, when the pledge is the whole private balance and `all` doesn't allow that. */
export async function sendPledge(c: Connection, round: Round, amount: bigint, step: number, all: boolean, onStep: (step: PledgeStep) => void) {
  const { token } = await getTokens();
  const money = await getMoney(c.address);
  // Pledging more than the private balance would lock nothing. The contract can't tell anyone, and a wallet pledges only once.
  onStep('check');
  const balance = await readPrivateBalance(c, money);
  if (balance < amount) throw new Error('NotEnough');
  // The amount that was turned private is public, so pledging all of it is easy to guess.
  if (balance === amount && !all) return false;
  if (!money.ready) {
    onStep('allow');
    // Lets this contract move the encrypted amounts you send it, for one day.
    await send(c, token, wrapperAbi, 'setOperator', [fund().address, (await chainTime()) + 86_400]);
  }
  onStep('encrypt');
  const { encryptedValues, inputProof } = await sdkFor(c).encrypt({
    values: [{ value: amount, type: 'euint64' }, { value: BigInt(step), type: 'euint8' }],
    contractAddress: fund().address,
    userAddress: c.address,
  });
  onStep('confirm');
  await sendFund(c, 'pledge', [round.id, encryptedValues[0], encryptedValues[1], inputProof]);
  return true;
}

/* Finishing */

export type FinishStep = 'refund' | 'settle' | 'decrypt' | 'publish' | 'pool' | 'deliver';
/** Waits until a step that is already confirmed shows, because public servers can be a block behind. */
async function until(isDone: () => Promise<boolean>) {
  for (let i = 0; i < 20; i++) {
    if (await isDone()) return;
    await pause(750);
  }
  throw new Error('network timeout');
}
const allDelivered = async (id: bigint, wallets: Address[]) => (await Promise.all(wallets.map((w) => isDelivered(id, w)))).every(Boolean);
/** Leaves out wallets that can't be sent anything right now. Zama's token can refuse one, and the others still get theirs. */
async function whoCanReceive(c: Connection, id: bigint, wallets: Address[]) {
  const works = (list: Address[]) => publicClient.simulateContract({ ...fund(), functionName: 'deliver', args: [id, list], account: c.address, chain }).then(() => true, (error) => {
    if (error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError)) return false;
    throw error;
  });
  if (await works(wallets)) return wallets;
  const each = await Promise.all(wallets.map((w) => works([w])));
  return wallets.filter((_, i) => each[i]);
}
/** Backers who haven't been sent their result yet, with this wallet first. */
async function getWaiting(round: Round, me: Address) {
  const pages = await Promise.all(Array.from({ length: Math.ceil(round.backers / PAGE) }, (_, i) =>
    publicClient.readContract({ ...fund(), functionName: 'getBackers', args: [round.id, BigInt(i * PAGE), BigInt(PAGE)] })));
  const left = pages.flatMap(([wallets, sent]) => wallets.filter((_, i) => !sent[i]));
  return [...left.filter((w) => same(w, me)), ...left.filter((w) => !same(w, me))];
}
/** Sends this wallet its own result, without waiting for someone to send everybody's. */
export async function collect(c: Connection, id: bigint) {
  const me = [c.address];
  if ((await whoCanReceive(c, id, me)).length) await sendFund(c, 'deliver', [id, me]);
  else if (!(await allDelivered(id, me))) throw new Error('CannotReceive');
  await until(() => allDelivered(id, me));
}
/** Whether a refunded round still holds the organiser's token, because the token refused to move at first. */
export const holdsToken = (id: bigint, organiser: Address) =>
  publicClient.simulateContract({ ...fund(), functionName: 'returnToken', args: [id], account: organiser, chain }).then(() => true, () => false);
export const takeTokenBack = (c: Connection, id: bigint) => sendFund(c, 'returnToken', [id]);

/** Takes a closed round to its end from wherever it stopped. Anyone may do this. `refund` gives up on a result that never came. */
export async function finishRound(c: Connection, id: bigint, onStep: (step: FinishStep) => void, refund = false) {
  let round = await getRound(id);
  /** Keeps the read that shows the change. */
  const reached = (moved: (round: Round) => boolean) => async () => {
    const next = await getRound(id);
    if (!moved(next)) return false;
    round = next;
    return true;
  };
  const take = async (name: FinishStep, step: (how: Sending) => Promise<unknown>, isDone: () => Promise<boolean>) => {
    const by = await unlessDone(step, isDone, () => onStep(name));
    // Another person is finishing this round too. Asking for the next step as well would only pile up requests.
    if (by !== 'mine') throw new Error('DoneByOthers');
    await until(isDone);
  };
  if (refund && (round.state === State.Open || round.state === State.Settled)) {
    onStep('refund');
    await take('refund', (how) => sendFund(c, 'rescue', [id], how), reached((r) => r.state !== State.Open && r.state !== State.Settled));
  }
  if (round.state === State.Open) {
    onStep('settle');
    await take('settle', (how) => sendFund(c, 'settle', [id], how), reached((r) => r.state !== State.Open));
  }
  if (round.state === State.Settled) {
    onStep('decrypt');
    await take('publish', async (how) => {
      const { values: [step, realPledges], proof } = await decryptInPublic(sdkFor(c), [round.encStep, round.encRealPledges]);
      await sendFund(c, 'publish', [id, Number(step), Number(realPledges), proof], how);
    }, reached((r) => r.state !== State.Settled));
  }
  if (round.state === State.Unwrapping) {
    onStep('pool');
    await take('pool', async (how) => {
      const { values: [value], proof } = await decryptInPublic(sdkFor(c), [round.unwrapId]);
      await sendFund(c, 'openPool', [id, value, proof], { ...how, gas: POOL_GAS });
    }, reached((r) => r.state !== State.Unwrapping));
  }
  onStep('deliver');
  let refused = false;
  for (const left = await getWaiting(round, c.address); left.length;) {
    const next = left.splice(0, DELIVERY_BATCH);
    const batch = await whoCanReceive(c, id, next);
    // A wallet that someone else has just sent its result can't be sent it again, and that's fine.
    refused ||= !(await allDelivered(id, next.filter((w) => !batch.includes(w))));
    if (batch.length) await take('deliver', (how) => sendFund(c, 'deliver', [id, batch], how), () => allDelivered(id, batch));
  }
  if (refused) throw new Error('CannotReceive');
}

export interface Result {
  amount: bigint;
  isIn: boolean;
  /** The organiser's private link. `null` when it can't be opened. */
  room?: string | null;
}
/** Reads this wallet's private result. Costs a signature and sends no transaction. */
export async function readResult(c: Connection, round: Round): Promise<Result> {
  const { address: at } = fund();
  const p = await publicClient.readContract({ ...fund(), functionName: 'getPledge', args: [round.id, c.address] });
  if (p.amount === ZERO) throw new Error('NoResult');
  const wanted = [p.amount, p.isIn, p.roomKey].filter((h) => h !== ZERO);
  const values = await sdkFor(c).decryption.decryptValues(wanted.map((encryptedValue) => ({ encryptedValue, contractAddress: at })));
  const isIn = !!values[p.isIn];
  return {
    amount: BigInt(values[p.amount] as bigint),
    isIn,
    // An organiser can put anything on chain. That must not keep a backer from their own result.
    room: isIn && p.roomKey !== ZERO ? await openRoom(round.roomBox, BigInt(values[p.roomKey] as bigint)).catch(() => null) : undefined,
  };
}

/* Pool shares */

export async function getShares(c: Connection, round: Round) {
  const at = { address: round.shares, abi: sharesAbi } as const;
  const [pair, total, handle] = await Promise.all([
    publicClient.readContract({ ...at, functionName: 'pair' }),
    publicClient.readContract({ ...at, functionName: 'shareTotal' }),
    publicClient.readContract({ ...at, functionName: 'confidentialBalanceOf', args: [c.address] }),
  ]);
  return { pair, total, handle };
}
export async function getPool(round: Round) {
  const { plain } = await getTokens();
  const pair = await publicClient.readContract({ address: round.shares, abi: sharesAbi, functionName: 'pair' });
  const held = (address: Address) => publicClient.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [pair] });
  const [money, coins] = await Promise.all([held(plain), held(round.poolToken)]);
  return { pair, money, coins };
}
/** Swaps shares for both sides of the pool. The number cashed in becomes public. */
export async function cashOut(c: Connection, round: Round, amount: bigint, onStep: (step: WithdrawStep) => void) {
  onStep('encrypt');
  const { encryptedValues, inputProof } = await sdkFor(c).encrypt({ values: [{ value: amount, type: 'euint64' }], contractAddress: round.shares, userAddress: c.address });
  return withdraw(c, 'pool', round.shares, 'requestCashOut', [encryptedValues[0], inputProof], onStep);
}

/* Problems, in words */

export type Problem =
  | 'rejected' | 'pending' | 'noWallet' | 'noContract' | 'noFunds' | 'notEnough' | 'closed' | 'pledged' | 'own' | 'open' | 'busy' | 'cannotReceive' | 'poolExists' | 'tokenAmount' | 'noBadge' | 'badgeUsed' | 'zamaSlow' | 'network' | 'unknown';
const REVERTS: Record<string, Problem> = {
  RoundClosed: 'closed', AlreadyPledged: 'pledged', OwnRound: 'own', RoundStillOpen: 'open', WrongState: 'busy', NothingToDeliver: 'busy', NothingToReturn: 'busy',
  PoolExists: 'poolExists', ERC20InsufficientBalance: 'tokenAmount', NoBadge: 'noBadge', BadgeUsed: 'badgeUsed',
};
export function explain(error: unknown): Problem {
  console.error(error, (error as Error)?.cause ?? '');
  if (error instanceof BaseError) {
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) return REVERTS[reverted.data?.errorName ?? ''] ?? 'unknown';
  }
  // Long hexadecimal data can contain any number, so it is left out.
  const { name, message, code, cause } = (error ?? {}) as Error & { code?: number };
  const text = `${name} ${code} ${message} ${causes(cause)}`.replace(/0x[0-9a-f]+/gi, '');
  // Zama's server can reject a request too, and that isn't the person's doing.
  if (/user (rejected|denied)|UserRejected|SigningRejected|CancelledInWallet|\b4001\b/i.test(text)) return 'rejected';
  if (/already pending|-32002/i.test(text)) return 'pending';
  if (/NoWallet/.test(text)) return 'noWallet';
  if (/NoContract/.test(text)) return 'noContract';
  if (/DoneByOthers/.test(text)) return 'busy';
  if (/NotEnough/.test(text)) return 'notEnough';
  if (/CannotReceive/.test(text)) return 'cannotReceive';
  if (/insufficient funds|exceeds the balance/i.test(text)) return 'noFunds';
  if (isZamaSlow(error)) return 'zamaSlow';
  if (/fetch|network|timeout|relayer|\b429\b/i.test(text)) return 'network';
  return 'unknown';
}
