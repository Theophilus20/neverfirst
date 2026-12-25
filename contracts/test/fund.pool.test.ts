import { describe, it } from 'node:test';
import { parseUnits } from 'viem';
import { assert, backers, balance, client, create, createPair, deliver, FALSE_PROOF, fhevm, finish, NO, networkHelpers, organiser, outsider, pairAbi, pairOf, permissionsSince, pledge, publicProof64, publicResult, read64, setup, START, State, usd, viem } from './fund.setup.js';

const SUPPLY = parseUnits('10000', 18);
async function poolRound(people: number, tokenName: 'PlayToken' | 'StuckToken' = 'PlayToken') {
  const s = await setup(people);
  const coin = await viem.deployContract(tokenName as 'PlayToken', (tokenName === 'PlayToken' ? ['Harbour', 'HRB', 18] : []) as never);
  await coin.write.mint([organiser.account.address, SUPPLY]);
  await coin.write.approve([s.fund.address, SUPPLY]);
  const round = await create(s, { poolToken: coin.address, poolTokenAmount: SUPPLY, goals: [usd(300), usd(600)] });
  return { s, coin, ...round };
}
const sharesOf = async (address: `0x${string}`) => viem.getContractAt('PoolShares', address);

describe('Fund: opening a PancakeSwap pool', () => {
  it('opens the pool with the group\'s money and gives out private shares', async () => {
    const start = (await client.getBlockNumber()) + 1n;
    const { s, coin, id, closesAt } = await poolRound(5);
    const plan: [number, number][] = [[200, 0], [150, 0], [50, 0], [100, 1], [400, NO]];
    const counts: string[] = [];
    for (const [i, [a, step]] of plan.entries()) {
      await pledge(s, id, backers[i], usd(a), step);
      counts.push((await s.fund.read.getRound([id])).encRealPledges);
    }
    assert.equal(await finish(s, id, closesAt), 1);
    const r = await s.fund.read.getRound([id]);
    assert.equal(r.state, State.Opened);

    const pair = await pairOf(s, coin.address);
    assert.equal(await s.usdc.read.balanceOf([pair]), usd(400));
    assert.equal(await coin.read.balanceOf([pair]), SUPPLY);
    const shares = await sharesOf(r.shares);
    for (const [i, [a]] of plan.entries()) {
      const mine = await read64(await shares.read.confidentialBalanceOf([backers[i].account.address]), shares.address, backers[i]);
      assert.equal(mine, i < 3 ? usd(a) : 0n);
      assert.equal(await balance(s, backers[i]), i < 3 ? START - usd(a) : START);
    }

    // Cash in half of a 200 share: a quarter of the pool.
    const w = backers[0];
    const enc = await fhevm.helpers.encryptUint64({ value: usd(100), contractAddress: shares.address, userAddress: w.account.address });
    await shares.write.requestCashOut([enc.externalEuint64, enc.inputProof], { account: w.account });
    const [event] = await shares.getEvents.CashOutRequested();
    const { value, proof } = await publicProof64(event.args.requestId!);
    assert.equal(value, usd(100));
    await assert.rejects(shares.write.finishCashOut([event.args.requestId!, usd(200), proof]), FALSE_PROOF);
    await shares.write.finishCashOut([event.args.requestId!, value, proof], { account: outsider.account });
    const near = (x: bigint, y: bigint) => assert.ok(x <= y && y - x <= y / 1_000_000n + 2n, `${x} is not close to ${y}`);
    near(await s.usdc.read.balanceOf([w.account.address]), usd(100));
    near(await coin.read.balanceOf([w.account.address]), SUPPLY / 4n);
    await viem.assertions.revertWithCustomError(shares.write.finishCashOut([event.args.requestId!, value, proof]), shares, 'UnknownRequest');
    assert.equal(await read64(await shares.read.confidentialBalanceOf([w.account.address]), shares.address, w), usd(100));

    // From start to end, only the backers got to read anything of their own. These are all the numbers that became public.
    const { readers, everyone } = await permissionsSince(start);
    const contracts = [s.fund, s.token, shares].map((c) => c.address.toLowerCase());
    assert.deepEqual(readers.filter((a) => !contracts.includes(a)), backers.slice(0, 5).map((b) => b.account.address.toLowerCase()).sort());
    assert.deepEqual(everyone, [...counts, r.encStep, counts[4], r.unwrapId, event.args.requestId], 'the number of real pledges, the goal, the money for the pool, and the cash-out');
  });

  it('cannot cash out more shares than a wallet holds', async () => {
    const { s, id, closesAt } = await poolRound(3);
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(100), 0);
    await finish(s, id, closesAt);
    const shares = await sharesOf((await s.fund.read.getRound([id])).shares);
    const enc = await fhevm.helpers.encryptUint64({ value: usd(300), contractAddress: shares.address, userAddress: backers[0].account.address });
    await shares.write.requestCashOut([enc.externalEuint64, enc.inputProof], { account: backers[0].account });
    const [event] = await shares.getEvents.CashOutRequested();
    const { value, proof } = await publicProof64(event.args.requestId!);
    assert.equal(value, 0n);
    await shares.write.finishCashOut([event.args.requestId!, 0n, proof]);
    assert.equal(await s.usdc.read.balanceOf([backers[0].account.address]), 0n);
    await viem.assertions.revertWithCustomError(shares.write.give([outsider.account.address, event.args.requestId!]), shares, 'OnlyFund');
    await viem.assertions.revertWithCustomError(shares.write.start(), shares, 'OnlyFund');
  });

  it('gives out no shares while there is no pool behind them', async () => {
    const s = await setup(0);
    const coin = await viem.deployContract('PlayToken', ['Harbour', 'HRB', 18]);
    await createPair(s, coin.address);
    const args = [await pairOf(s, coin.address), usd(100)] as const;
    const { result } = await s.maker.simulate.createShares(args);
    await s.maker.write.createShares(args);
    const shares = await sharesOf(result);
    await viem.assertions.revertWithCustomError(shares.write.start(), shares, 'NoPool');
  });

  it('refuses pool rounds without a usable token', async () => {
    const s = await setup(0);
    const bad = (o: Parameters<typeof create>[1]) => viem.assertions.revertWithCustomError(create(s, o), s.fund, 'BadRound');
    const poolToken = (await viem.deployContract('PlayToken', ['Harbour', 'HRB', 18])).address;
    await bad({ poolToken });
    await bad({ poolTokenAmount: 1n });
    await bad({ poolToken, poolTokenAmount: 1n, recipient: outsider.account.address });
    for (const dollars of [s.usdc, s.token]) await bad({ poolToken: dollars.address, poolTokenAmount: 1n });
  });

  it('returns the token and the money when no goal works', async () => {
    const { s, coin, id, closesAt } = await poolRound(3);
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(50), 0);
    assert.equal(await finish(s, id, closesAt), 0);
    assert.equal(await coin.read.balanceOf([organiser.account.address]), SUPPLY);
    for (const w of backers.slice(0, 3)) assert.equal(await balance(s, w), START);
  });

  it('refunds everyone if somebody opened the pool first', async () => {
    const { s, coin, id, closesAt } = await poolRound(3);
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(100), 0);
    await createPair(s, coin.address);
    const pair = await pairOf(s, coin.address);
    await coin.write.mint([pair, 10n ** 18n]);
    await s.usdc.write.mint([pair, usd(5)]);
    await organiser.writeContract({ address: pair, abi: pairAbi, functionName: 'mint', args: [organiser.account.address] });
    await finish(s, id, closesAt);
    assert.equal((await s.fund.read.getRound([id])).state, State.Refunding);
    assert.equal((await s.fund.read.getRound([id])).step, 0, 'no goal counts as reached any more');
    for (const w of backers.slice(0, 3)) assert.equal(await balance(s, w), START);
    assert.equal(await coin.read.balanceOf([organiser.account.address]), SUPPLY);
    // And a new round for that token is refused.
    await coin.write.approve([s.fund.address, SUPPLY]);
    await viem.assertions.revertWithCustomError(create(s, { poolToken: coin.address, poolTokenAmount: 1n }), s.fund, 'PoolExists');
  });

  it('refunds everyone if the project token breaks', async () => {
    const { s, coin, id, closesAt } = await poolRound(3, 'StuckToken');
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(100), 0);
    await (coin as any).write.setStuck([true]);
    await finish(s, id, closesAt);
    assert.equal((await s.fund.read.getRound([id])).state, State.Refunding);
    for (const w of backers.slice(0, 3)) assert.equal(await balance(s, w), START);
  });

  it('still opens if a stranger finishes the unwrap, and cannot be starved of gas', async () => {
    const { s, id, closesAt } = await poolRound(3);
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(100), 0);
    await networkHelpers.time.increaseTo(closesAt + 1n);
    await s.fund.write.settle([id]);
    const result = await publicResult(s, id);
    await s.fund.write.publish([id, 1, result.real, result.proof]);
    const { unwrapId } = await s.fund.read.getRound([id]);
    const { value, proof } = await publicProof64(unwrapId);
    const refused = (p: Promise<unknown>) => viem.assertions.revertWithCustomError(p as never, s.fund, 'WrongState');
    // The money is on its way out by now, so nobody can ask for a full refund as well.
    await networkHelpers.time.increase(8 * 86_400);
    await refused(s.fund.write.rescue([id]));
    await s.token.write.finalizeUnwrap([unwrapId, value, proof], { account: outsider.account });
    await assert.rejects(s.fund.write.openPool([id, value - 1n, proof], { gas: 14_000_000n }), FALSE_PROOF);
    await viem.assertions.revertWithCustomError(s.fund.write.openPool([id, value, proof], { gas: 9_000_000n }), s.fund, 'MoreGasNeeded');
    await viem.assertions.revertWithCustomError(s.fund.write.seedPool([id, value]), s.fund, 'OnlySelf');
    const hash = await s.fund.write.openPool([id, value, proof], { gas: 14_000_000n });
    console.log(`      openPool: ${(Number((await client.getTransactionReceipt({ hash })).gasUsed) / 1e6).toFixed(2)}M gas`);
    // Not a second time, and no refund on top.
    await refused(s.fund.write.openPool([id, value, proof], { gas: 14_000_000n }));
    await refused(s.fund.write.rescue([id]));
    await deliver(s, id);
    assert.equal((await s.fund.read.getRound([id])).state, State.Opened);
  });
});
