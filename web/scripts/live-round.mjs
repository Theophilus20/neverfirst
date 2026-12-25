/**
 * Plays one round of each kind with real transactions and real decryption, and
 * one that nobody joins, then checks every result. The first one takes one
 * pledge per person, so everyone in it needs a badge.
 * `contracts/scripts/live-round.ts` runs it with the deployer's wallet as
 * organiser. It uses temporary test wallets as backers and sends their leftover
 * test BNB back at the end.
 *
 * Progress is kept in `contracts/.live-round.json`, so running it again after a
 * problem carries on from there.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cleartext, memoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet as zamaBscTestnet, hardhat as zamaHardhat } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, formatEther, formatUnits, http, maxUint256, nonceManager, parseAbi, parseEther, parseEventLogs, zeroAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, hardhat } from 'viem/chains';
import { openRoom, sealRoom } from '../lib/room.ts';

const root = new URL('../../contracts/', import.meta.url);
const SAVED = new URL('.live-round.json', root);
const REPORT = new URL('.live-round-report.json', root);
const artifact = (path) => JSON.parse(readFileSync(new URL(`artifacts/contracts/${path}.json`, root), 'utf8'));
const Fund = artifact('NeverfirstFund.sol/NeverfirstFund');
const Shares = artifact('PoolShares.sol/PoolShares');
const Factory = artifact('RoundFactory.sol/RoundFactory');
const Badge = artifact('TestBadge.sol/TestBadge');
const erc20 = parseAbi([
  'function mint(address,uint256)', 'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)', 'function balanceOf(address) view returns (uint256)',
]);
const wrapper = parseAbi([
  'function wrap(address,uint256) returns (bytes32)', 'function setOperator(address,uint48)',
  'function isOperator(address,address) view returns (bool)', 'function confidentialBalanceOf(address) view returns (bytes32)',
]);
const ZERO = `0x${'0'.repeat(64)}`;
const NOW_OPEN = 4;
const REFUNDED = 5;
const usd = (n) => BigInt(n) * 1_000_000n;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

// What each backer does, as [amount, position of their goal], and what should happen. A pledge under $5 isn't a real one.
const ROUNDS = {
  pay: {
    onePerPerson: true, title: 'Test round: lights for the basketball court', goals: [300, 600, 900], link: 'https://example.com/lights',
    about: 'A test with made-up backers. If it opens, the money goes to a test wallet.',
    pledges: [[200, 1], [250, 1], [160, 0], [1, 1]], isIn: [true, true, true, false], goal: 600, total: 610, real: 3,
  },
  pool: {
    title: 'Test round: open the Harbour pool', goals: [300, 600, 2000], link: 'https://example.com/harbour',
    about: 'A test with made-up backers and a made-up token. If it opens, the money and 100,000 HRB become a PancakeSwap pool.',
    pledges: [[200, 0], [150, 0], [100, 0], [500, 2]], isIn: [true, true, true, false], goal: 300, total: 450, real: 4,
  },
  empty: {
    title: 'Test round: nobody came', goals: [300], link: 'https://example.com/empty',
    about: 'A test of a round that nobody joins.', pledges: [], isIn: [], goal: 0, total: 0, real: 0,
  },
};

export async function playRounds({ organiser, rpc, fund, local, minutes = 3 }) {
  const chain = local ? hardhat : bscTestnet;
  const client = createPublicClient({ chain, transport: http(rpc, { retryCount: 5 }), pollingInterval: 700 });
  const saved = existsSync(SAVED) ? JSON.parse(readFileSync(SAVED, 'utf8')) : {};
  if (saved.fund !== fund) Object.assign(saved, { fund, keys: undefined, coin: undefined, cashedOut: undefined, startBalance: undefined, rounds: {} });
  const save = () => writeFileSync(SAVED, JSON.stringify(saved, null, 2));
  saved.keys ??= Array.from({ length: 5 }, generatePrivateKey);
  save();
  const report = { fund, chainId: chain.id, checks: [], gas: {}, retries: [], decryptSeconds: [], transactions: {} };
  const check = (name, ok, found) => {
    report.checks.push({ name, ok, found: String(found) });
    console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${ok ? '' : ` (found ${found})`}`);
  };

  const wallets = saved.keys.map((key) => createWalletClient({ account: privateKeyToAccount(key, { nonceManager }), chain, transport: http(rpc, { retryCount: 5 }) }));
  const backers = wallets.slice(0, 4);
  const recipient = wallets[4];
  // Has no account, like a visitor who never connected a wallet.
  const visitor = createWalletClient({ chain, transport: http(rpc, { retryCount: 5 }) });
  const sdks = new Map();
  const sdkFor = (wallet) => {
    const at = wallet.account?.address;
    if (!sdks.has(at)) {
      const shared = { publicClient: client, walletClient: wallet, storage: memoryStorage, telemetry: false };
      sdks.set(at, new ZamaSDK(createConfig(local
        ? {
          ...shared, relayers: { [zamaHardhat.id]: cleartext() },
          chains: [{
            ...zamaHardhat, network: rpc, gatewayChainId: 100733346448153,
            verifyingContractAddressDecryption: '0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721',
            verifyingContractAddressInputVerification: '0x6189F6c0c3E40B4a3c72ec86262295D78d845297',
          }],
        }
        : { ...shared, chains: [{ ...zamaBscTestnet, network: rpc }], relayers: { [zamaBscTestnet.id]: node() } })));
    }
    return sdks.get(at);
  };

  /** Public servers can lag or drop a request, so each step gets a few tries. */
  const tries = async (what, action, count = 6) => {
    for (let i = 1; ; i++) {
      try { return await action(); } catch (error) {
        const reason = String(error.shortMessage ?? error.message).split('\n')[0].slice(0, 200);
        report.retries.push({ what, reason });
        if (i === count) throw error;
        await pause(1500 * i);
      }
    }
  };
  /** A public server can briefly answer 0, so never go below the network's usual price. */
  const gasPrice = async () => {
    const found = await tries('read gas price', () => client.getGasPrice());
    return found > 100_000_000n ? found : 100_000_000n;
  };
  const read = (address, abi, functionName, args = []) => tries(`read ${functionName}`, () => client.readContract({ address, abi, functionName, args }));
  const confirm = async (name, hash) => {
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    report.gas[name] = Math.max(report.gas[name] ?? 0, Number(receipt.gasUsed));
    (report.transactions[name] ??= []).push(hash);
    if (receipt.status !== 'success') throw new Error(`${name} was refused on chain: ${hash}`);
    return receipt;
  };
  const send = async (wallet, address, abi, functionName, args, gas) => {
    const hash = await tries(functionName, async () => {
      const { request } = await client.simulateContract({ address, abi, functionName, args, account: wallet.account.address, gas });
      return wallet.writeContract({ ...request, account: wallet.account, chain });
    });
    return confirm(functionName, hash);
  };
  const decrypt = async (what, action) => {
    const start = Date.now();
    const result = await tries(what, action);
    report.decryptSeconds.push({ what, seconds: (Date.now() - start) / 1000 });
    return result;
  };
  /** One proof covers all the numbers, in this order. */
  const publicValues = (wallet, handles, what) => decrypt(what, async () => {
    const { clearValues, decryptionProof } = await sdkFor(wallet).decryption.decryptPublicValues(handles);
    return [...handles.map((h) => BigInt(clearValues[h])), decryptionProof];
  });
  const privateValues = (wallet, pairs) => decrypt('private result', () =>
    sdkFor(wallet).decryption.decryptValues(pairs.map(([encryptedValue, contractAddress]) => ({ encryptedValue, contractAddress }))));

  const [token, plain, factory, badge] = await Promise.all(['token', 'plainToken', 'factory', 'badge'].map((name) => read(fund, Fund.abi, name)));
  const balanceNow = await client.getBalance({ address: organiser.account.address });
  console.log(`Organiser ${organiser.account.address} holds ${formatEther(balanceNow)} test BNB`);
  // From the first try, so that the cost is right after a stop as well.
  const startBalance = BigInt(saved.startBalance ??= String(balanceNow));
  save();

  console.log('1. Giving four temporary wallets test BNB');
  // Enough for every step. What is left comes back.
  const price = await gasPrice();
  const [least, enough] = [25_000_000n * price, 40_000_000n * price];
  for (const [i, { account }] of backers.entries()) {
    const balance = () => tries('read balance', () => client.getBalance({ address: account.address }));
    const held = await balance();
    if (held < least) {
      const { transactionHash } = await confirm('fund wallet', await organiser.sendTransaction({ account: organiser.account, chain, to: account.address, value: enough - held }));
      console.log(`   Wallet ${i + 1}: sent ${formatEther(enough - held)} (${transactionHash})`);
    }
    // Go on only when the server shows the money.
    for (let n = 0; (await balance()) < least; n++) {
      if (n === 20) throw new Error(`Wallet ${i + 1} still has too little test BNB`);
      await pause(1000);
    }
  }

  console.log('2. Turning free test USDC private');
  await Promise.all(backers.map(async (wallet) => {
    const me = wallet.account.address;
    if (await read(token, wrapper, 'confidentialBalanceOf', [me]) === ZERO) {
      await send(wallet, plain, erc20, 'mint', [me, usd(2000)]);
      await send(wallet, plain, erc20, 'approve', [token, usd(2000)]);
      await send(wallet, token, wrapper, 'wrap', [me, usd(2000)]);
    }
    if (!(await read(token, wrapper, 'isOperator', [me, fund]))) await send(wallet, token, wrapper, 'setOperator', [fund, Number((await client.getBlock()).timestamp) + 7 * 86_400]);
  }));

  // Everyone in a round with one pledge per person needs a badge, the organiser too.
  await Promise.all([organiser, ...backers].map(async (wallet) => {
    if (await read(badge, Badge.abi, 'balanceOf', [wallet.account.address]) === 0n) await send(wallet, badge, Badge.abi, 'claim', []);
  }));

  const chainTime = async () => Number((await tries('read time', () => client.getBlock())).timestamp);
  const roundOf = (id) => read(fund, Fund.abi, 'getRound', [BigInt(id)]);
  const kinds = Object.keys(ROUNDS);
  for (const kind of kinds) {
    if (!saved.rounds[kind]) continue;
    const r = await roundOf(saved.rounds[kind]);
    if (r.state === 1 && Number(r.backers) < ROUNDS[kind].pledges.length && Number(r.closesAt) <= (await chainTime()) + 60) {
      console.log(`   Round ${saved.rounds[kind]} closed too early last time, so a new one starts`);
      delete saved.rounds[kind];
    }
  }

  console.log('3. Encrypting the pledges');
  const encrypted = {};
  for (const kind of kinds) {
    encrypted[kind] = await Promise.all(backers.slice(0, ROUNDS[kind].pledges.length).map(async (wallet, i) => {
      if (saved.rounds[kind] && (await read(fund, Fund.abi, 'getPledge', [BigInt(saved.rounds[kind]), wallet.account.address])).amount !== ZERO) return undefined;
      const [amount, step] = ROUNDS[kind].pledges[i];
      return tries('encrypt', () => sdkFor(wallet).encrypt({
        values: [{ value: usd(amount), type: 'euint64' }, { value: BigInt(step), type: 'euint8' }], contractAddress: fund, userAddress: wallet.account.address,
      }));
    }));
  }

  console.log('4. Starting the rounds');
  if (!saved.coin) {
    const { logs } = await send(organiser, factory, Factory.abi, 'createToken', ['Harbour', 'HRB', parseEther('1000000')]);
    saved.coin = parseEventLogs({ abi: Factory.abi, eventName: 'TokenMade', logs })[0].args.token;
    save();
  }
  const isFixed = await read(factory, Factory.abi, 'isFixedToken', [saved.coin]);
  check('pool: the token is known to have a fixed supply', isFixed, isFixed);
  const supply = parseEther('100000');
  if (!saved.rounds.pool) {
    if (await read(saved.coin, erc20, 'allowance', [organiser.account.address, fund]) < supply) await send(organiser, saved.coin, erc20, 'approve', [fund, maxUint256]);
  }
  for (const kind of kinds) {
    if (saved.rounds[kind]) continue;
    const plan = ROUNDS[kind];
    const room = await sealRoom(plan.link);
    const key = await tries('encrypt', () => sdkFor(organiser).encrypt({ values: [{ value: room.roomKey, type: 'euint256' }], contractAddress: fund, userAddress: organiser.account.address }));
    const isPool = kind === 'pool';
    const receipt = await send(organiser, fund, Fund.abi, 'createRound', [{
      title: plan.title, about: plan.about, closesAt: BigInt((await chainTime()) + minutes * 60), goals: plan.goals.map(usd), minPledge: usd(5), minBackers: 3,
      recipient: isPool ? zeroAddress : recipient.account.address, poolToken: isPool ? saved.coin : zeroAddress, poolTokenAmount: isPool ? supply : 0n, roomBox: room.roomBox,
      onePerPerson: !!plan.onePerPerson,
    }, key.encryptedValues[0], key.inputProof]);
    saved.rounds[kind] = Number(parseEventLogs({ abi: Fund.abi, eventName: 'RoundCreated', logs: receipt.logs })[0].args.roundId);
    save();
    console.log(`   Round ${saved.rounds[kind]}: ${plan.title}`);
  }

  console.log('5. Four wallets pledge to the first two');
  await Promise.all(backers.map(async (wallet, i) => {
    for (const kind of kinds) {
      const e = encrypted[kind][i];
      if (e) await send(wallet, fund, Fund.abi, 'pledge', [BigInt(saved.rounds[kind]), e.encryptedValues[0], e.encryptedValues[1], e.inputProof]);
    }
  }));

  console.log('   Reading how many are real, without a wallet');
  await Promise.all(['pay', 'pool'].map(async (kind) => {
    const { encRealPledges } = await roundOf(saved.rounds[kind]);
    const [real] = await publicValues(visitor, [encRealPledges], 'real pledges so far');
    check(`${kind}: a visitor can read that ${ROUNDS[kind].real} pledges are real`, Number(real) === ROUNDS[kind].real, real);
  }));
  if ((await roundOf(saved.rounds.pay)).state === 1) {
    const refusal = await client.simulateContract({ address: fund, abi: Fund.abi, functionName: 'pledge', args: [BigInt(saved.rounds.pay), ZERO, ZERO, '0x'], account: '0x000000000000000000000000000000000000dEaD' }).then(() => 'accepted', (error) => {
      const reverted = error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError);
      return (reverted && reverted.data?.errorName) || String(error.shortMessage ?? error.message);
    });
    // After the closing time the contract gives that reason first.
    check('pay: a wallet without a badge is refused', ['NoBadge', 'RoundClosed'].includes(refusal), refusal);
  }
  const marks = await Promise.all([organiser, ...backers].map(async (w) => read(fund, Fund.abi, 'isBadgeUsed', [BigInt(saved.rounds.pay), await read(badge, Badge.abi, 'tokenIdOf', [w.account.address])])));
  check('pay: all five badges are used up in this round', marks.every(Boolean), marks);

  const closesAt = Math.max(...await Promise.all(kinds.map(async (k) => Number((await roundOf(saved.rounds[k])).closesAt))));
  if (local) {
    await client.request({ method: 'evm_increaseTime', params: [minutes * 60 + 5] });
    await client.request({ method: 'evm_mine', params: [] });
  }
  const left = closesAt - (await chainTime());
  if (left > 0) console.log(`6. Waiting ${left} seconds for the rounds to close`);
  while ((await chainTime()) <= closesAt) await pause(2000);

  console.log('7. Counting them, with decryption by the key network');
  const finish = async (wallet, kind) => {
    const id = BigInt(saved.rounds[kind]);
    /** Reads until the last step shows, because a public server can be a block behind. */
    const after = async (what, test) => {
      for (let i = 0; i < 20; i++) {
        const r = await roundOf(id);
        if (test(r)) return r;
        report.retries.push({ what: `late read after ${what}`, reason: 'server was behind' });
        await pause(700);
      }
      throw new Error(`Round ${id} did not move on after ${what}`);
    };
    let r = await roundOf(id);
    if (r.state === 1) { await send(wallet, fund, Fund.abi, 'settle', [id]); r = await after('settle', (x) => x.state !== 1); }
    if (r.state === 2) {
      const [step, realPledges, proof] = await publicValues(wallet, [r.encStep, r.encRealPledges], 'goal and real pledges');
      await send(wallet, fund, Fund.abi, 'publish', [id, Number(step), Number(realPledges), proof]);
      r = await after('publish', (x) => x.state !== 2);
    }
    if (r.state === 3) {
      const [total, proof] = await publicValues(wallet, [r.unwrapId], 'pool total');
      await send(wallet, fund, Fund.abi, 'openPool', [id, total, proof], 14_000_000n);
      r = await after('openPool', (x) => x.state !== 3);
    }
    // Wallet 1 takes its own result before anyone sends the others theirs.
    for (const only of [[backers[0].account.address], undefined]) {
      const [all, sent] = await read(fund, Fund.abi, 'getBackers', [id, 0n, 100n]);
      const left = all.filter((w, i) => !sent[i] && (!only || only.includes(w)));
      if (!left.length) continue;
      const before = Number(r.delivered);
      await send(only ? backers[0] : wallet, fund, Fund.abi, 'deliver', [id, left]);
      r = await after('deliver', (x) => Number(x.delivered) >= before + left.length);
    }
    return r;
  };
  const [pay, pool] = await Promise.all([finish(backers[3], 'pay'), finish(organiser, 'pool')]);
  const empty = await finish(organiser, 'empty');

  console.log('8. Checking every result');
  check('empty: nobody came, so it ends as a refund', empty.state === REFUNDED && empty.counted && Number(empty.realPledges) === 0, `${empty.state}, ${empty.realPledges}`);
  for (const [kind, r] of [['pay', pay], ['pool', pool]]) {
    const plan = ROUNDS[kind];
    check(`${kind}: opened`, r.state === NOW_OPEN, r.state);
    check(`${kind}: ${plan.real} of 4 pledges were real`, r.counted && Number(r.realPledges) === plan.real && Number(r.backers) === 4, `${r.realPledges} of ${r.backers}`);
    check(`${kind}: reached $${plan.goal}`, r.step > 0 && r.goals[r.step - 1] === usd(plan.goal), r.step);
    for (const [i, wallet] of backers.entries()) {
      const p = await read(fund, Fund.abi, 'getPledge', [BigInt(saved.rounds[kind]), wallet.account.address]);
      const values = await privateValues(wallet, [[p.amount, fund], [p.isIn, fund], ...(p.roomKey === ZERO ? [] : [[p.roomKey, fund]])]);
      check(`${kind}: wallet ${i + 1} pledged $${plan.pledges[i][0]}`, BigInt(values[p.amount]) === usd(plan.pledges[i][0]), values[p.amount]);
      check(`${kind}: wallet ${i + 1} is ${plan.isIn[i] ? 'in' : 'refunded'}`, !!values[p.isIn] === plan.isIn[i], values[p.isIn]);
      const link = p.roomKey === ZERO ? '' : await openRoom(r.roomBox, BigInt(values[p.roomKey])).catch(() => '');
      check(`${kind}: wallet ${i + 1} ${plan.isIn[i] ? 'can' : 'cannot'} read the private link`, link === (plan.isIn[i] ? plan.link : ''), link);
    }
  }
  const balance = await read(token, wrapper, 'confidentialBalanceOf', [recipient.account.address]);
  const got = await privateValues(recipient, [[balance, token]]);
  check('pay: the recipient got $610', BigInt(got[balance]) % usd(610) === 0n && BigInt(got[balance]) > 0n, got[balance]);

  // Money each backer should have left: 2,000 minus what was taken.
  for (const [i, wallet] of backers.entries()) {
    const handle = await read(token, wrapper, 'confidentialBalanceOf', [wallet.account.address]);
    const value = BigInt((await privateValues(wallet, [[handle, token]]))[handle]);
    const taken = kinds.reduce((sum, k) => sum + (ROUNDS[k].isIn[i] ? ROUNDS[k].pledges[i][0] : 0), 0);
    check(`wallet ${i + 1} has $${2000 - taken} left`, value === usd(2000 - taken), formatUnits(value, 6));
  }

  if (pool.state === NOW_OPEN) {
    const at = pool.shares;
    const pair = await read(at, Shares.abi, 'pair');
    if (!saved.cashedOut) {
      check('pool: holds $450', await read(plain, erc20, 'balanceOf', [pair]) === usd(450), await read(plain, erc20, 'balanceOf', [pair]));
      const coins = await read(saved.coin, erc20, 'balanceOf', [pair]);
      check('pool: holds 100,000 HRB', coins === supply, coins);
      const [wallet] = backers;
      const me = wallet.account.address;
      const handle = await read(at, Shares.abi, 'confidentialBalanceOf', [me]);
      const shares = BigInt((await privateValues(wallet, [[handle, at]]))[handle]);
      check('pool: wallet 1 holds $200 of shares', shares === usd(200), shares);
      const e = await tries('encrypt', () => sdkFor(wallet).encrypt({ values: [{ value: shares, type: 'euint64' }], contractAddress: at, userAddress: me }));
      const receipt = await send(wallet, at, Shares.abi, 'requestCashOut', [e.encryptedValues[0], e.inputProof]);
      const [event] = parseEventLogs({ abi: Shares.abi, eventName: 'CashOutRequested', logs: receipt.logs });
      const [value, proof] = await publicValues(wallet, [event.args.requestId], 'cash out');
      const done = await send(wallet, at, Shares.abi, 'finishCashOut', [event.args.requestId, value, proof]);
      saved.cashedOut = true;
      save();
      const [out] = parseEventLogs({ abi: Shares.abi, eventName: 'CashedOut', logs: done.logs });
      const dollars = [out.args.amount0, out.args.amount1].find((a) => a > usd(199) && a <= usd(200));
      check('pool: wallet 1 cashed out for about $200', dollars !== undefined, `${out.args.amount0} and ${out.args.amount1}`);
    }
    report.pair = pair;
  }

  console.log('9. Sending leftover test BNB back');
  const lastPrice = await gasPrice();
  for (const wallet of backers) {
    const held = await client.getBalance({ address: wallet.account.address });
    const fee = 21_000n * lastPrice;
    if (held > fee * 2n) await confirm('return BNB', await wallet.sendTransaction({ account: wallet.account, chain, to: organiser.account.address, value: held - fee, gas: 21_000n, gasPrice: lastPrice, type: 'legacy' }));
  }
  const spent = startBalance - (await client.getBalance({ address: organiser.account.address }));
  Object.assign(report, { rounds: saved.rounds, coin: saved.coin, spentBnb: formatEther(spent) });
  const failed = report.checks.filter((c) => !c.ok).length;
  writeFileSync(REPORT, JSON.stringify(report, null, 2));
  // Finished, so the next run starts fresh.
  if (!failed) writeFileSync(SAVED, '{}');
  console.log(`\n${report.checks.length - failed} of ${report.checks.length} checks passed. It cost ${formatEther(spent)} test BNB.`);
  if (failed) process.exitCode = 1;
}
