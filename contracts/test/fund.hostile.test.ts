import { describe, it } from 'node:test';
import { encodeFunctionData, keccak256, parseAbi, parseUnits } from 'viem';
import { assert, backers, balance, because, client, create, createPair, deliver, finish, networkHelpers, organiser, outsider, pairAbi, pairOf, pledge, publicProof64, fhevm, setup, START, State, usd, viem, type Setup } from './fund.setup.js';

/** What a hostile project token does when it moves. See `contracts/local/HostileToken.sol`. */
const Trick = { TakeShares: 1, SkimDollars: 2, Bomb: 3, BurnGas: 4, TakeFee: 6 };
const SUPPLY = parseUnits('10000', 18);
const group = backers.slice(0, 3);

/** Three people put in $100 each. The round opens at $300, unless `goal` says more. */
async function hostileRound(trick?: number, goal = 300) {
  const s = await setup(3);
  const coin = await viem.deployContract('HostileToken', [s.usdc.address]);
  await s.usdc.write.mint([coin.address, usd(100)]);
  await coin.write.mint([organiser.account.address, SUPPLY]);
  await coin.write.approve([s.fund.address, SUPPLY]);
  const round = await create(s, { poolToken: coin.address, poolTokenAmount: SUPPLY, goals: [usd(goal)] });
  for (const w of group) await pledge(s, round.id, w, usd(100), 0);
  if (trick) await coin.write.setTrick([trick]);
  return { s, coin, ...round };
}
const whole = async (s: Setup) => { for (const w of group) assert.equal(await balance(s, w), START); };
/** The part of the pool that the group's shares contract holds, not counting the 1,000 units PancakeSwap always locks away. */
async function groupOwnsPool(s: Setup, id: bigint, pair: `0x${string}`) {
  const { shares } = await s.fund.read.getRound([id]);
  const [held, all] = [
    await client.readContract({ address: pair, abi: pairAbi, functionName: 'balanceOf', args: [shares] }),
    await client.readContract({ address: pair, abi: pairAbi, functionName: 'totalSupply' }),
  ];
  assert.equal(held + 1000n, all, 'somebody else owns part of the pool');
}

describe('Fund: hostile project tokens', () => {
  it('a token cannot take the first shares of the pool', async () => {
    const { s, coin, id, closesAt } = await hostileRound(Trick.TakeShares);
    await finish(s, id, closesAt);
    assert.equal((await s.fund.read.getRound([id])).state, State.Refunding);
    await whole(s);
    assert.equal(await s.usdc.read.balanceOf([organiser.account.address]), 0n);
    assert.equal(BigInt(await pairOf(s, coin.address)), 0n, 'nothing of the attempt is left');
  });

  it('a token cannot pull the dollars out while the pool opens', async () => {
    const { s, coin, id, closesAt } = await hostileRound(Trick.SkimDollars);
    await finish(s, id, closesAt);
    assert.equal((await s.fund.read.getRound([id])).state, State.Opened);
    const pair = await pairOf(s, coin.address);
    assert.equal(await s.usdc.read.balanceOf([organiser.account.address]), 0n);
    // The group's $300, and the dollar the thief put in as bait.
    assert.equal(await s.usdc.read.balanceOf([pair]), usd(301));
    await groupOwnsPool(s, id, pair);
  });

  for (const [what, trick] of [['burns all its gas', Trick.BurnGas], ['answers with a lot of data', Trick.Bomb]] as const) {
    it(`a token that ${what} cannot hold up refunds`, async () => {
      // Once when the pool can't open, and once when no goal is reached.
      for (const goal of [300, 5000]) {
        const { s, id, closesAt } = await hostileRound(trick, goal);
        await finish(s, id, closesAt);
        assert.equal((await s.fund.read.getRound([id])).state, State.Refunding);
        await whole(s);
        // The token can only waste what the fund lets it have: a lot while a pool opens, very little on the way back.
        const [event] = await client.getContractEvents({ address: s.fund.address, abi: s.fund.abi, eventName: 'NotOpened', fromBlock: 0n });
        const { gasUsed } = await client.getTransactionReceipt({ hash: event.transactionHash });
        assert.ok(gasUsed < (goal === 300 ? 10_000_000n : 1_000_000n), `used ${gasUsed}`);
      }
    });
  }

  it('a token cannot call back into the fund', async () => {
    const s = await setup(0);
    const old = await create(s);
    // By now anybody could refund the old round, so only the lock can stop the token from doing it.
    await networkHelpers.time.increase(8 * 86_400);
    const coin = await viem.deployContract('HostileToken', [s.usdc.address]);
    await coin.write.mint([organiser.account.address, SUPPLY]);
    await coin.write.approve([s.fund.address, SUPPLY]);
    await coin.write.setCallBack([s.fund.address, encodeFunctionData({ abi: s.fund.abi, functionName: 'rescue', args: [old.id] })]);
    await create(s, { poolToken: coin.address, poolTokenAmount: SUPPLY });
    assert.equal(await coin.read.calledBack(), false);
    assert.equal((await s.fund.read.getRound([old.id])).state, State.Open);
    await s.fund.write.rescue([old.id], { account: outsider.account });
  });

  it('a token with a transfer fee opens a pool with what arrives', async () => {
    const { s, coin, id, closesAt } = await hostileRound(Trick.TakeFee);
    await finish(s, id, closesAt);
    const pair = await pairOf(s, coin.address);
    assert.equal(await coin.read.balanceOf([pair]), (SUPPLY * 9n) / 10n);
    assert.equal(await s.usdc.read.balanceOf([pair]), usd(300));
    await groupOwnsPool(s, id, pair);
  });

  it('a round counts the tokens that arrive, so it cannot use up those of another round', async () => {
    const s = await setup(0);
    const coin = await viem.deployContract('HostileToken', [s.usdc.address]);
    await coin.write.mint([organiser.account.address, SUPPLY * 2n]);
    await coin.write.approve([s.fund.address, SUPPLY * 2n]);
    await coin.write.setTrick([Trick.TakeFee]);
    const o = { poolToken: coin.address, poolTokenAmount: SUPPLY };
    const [a, b] = [await create(s, o), await create(s, { ...o, closesIn: 3700 })];
    await coin.write.setTrick([0]);
    const arrived = (SUPPLY * 9n) / 10n;
    const inFund = () => coin.read.balanceOf([s.fund.address]);
    assert.equal(await inFund(), arrived * 2n);
    await finish(s, a.id, a.closesAt);
    assert.equal(await inFund(), arrived, 'the second round still has all of its own');
    await finish(s, b.id, b.closesAt);
    assert.equal(await inFund(), 0n);
  });

  it('money left in the empty pool beforehand goes to the group', async () => {
    const { s, coin, id, closesAt } = await hostileRound();
    await createPair(s, coin.address);
    const pair = await pairOf(s, coin.address);
    await s.usdc.write.mint([pair, usd(7)]);
    await organiser.writeContract({ address: pair, abi: parseAbi(['function sync()']), functionName: 'sync' });
    await finish(s, id, closesAt);
    assert.equal((await s.fund.read.getRound([id])).state, State.Opened);
    assert.equal(await s.usdc.read.balanceOf([pair]), usd(307));
    await groupOwnsPool(s, id, pair);
  });

  it('two rounds for one token cannot both open its pool', async () => {
    const s = await setup(3);
    const coin = await viem.deployContract('FixedToken', ['Harbour', 'HRB', SUPPLY * 2n, organiser.account.address]);
    await coin.write.approve([s.fund.address, SUPPLY * 2n]);
    const o = { poolToken: coin.address, poolTokenAmount: SUPPLY, goals: [usd(300)] };
    const [a, b] = [await create(s, o), await create(s, { ...o, closesIn: 3700 })];
    for (const { id } of [a, b]) for (const w of group) await pledge(s, id, w, usd(100), 0);
    await finish(s, a.id, a.closesAt);
    await finish(s, b.id, b.closesAt);
    assert.equal((await s.fund.read.getRound([a.id])).state, State.Opened);
    assert.equal((await s.fund.read.getRound([b.id])).state, State.Refunding);
    for (const w of group) assert.equal(await balance(s, w), START - usd(100));
    assert.equal(await coin.read.balanceOf([organiser.account.address]), SUPPLY, 'the second round gave its tokens back');
  });

  it('gives the token back later if it refuses at first', async () => {
    const s = await setup(0);
    const coin = await viem.deployContract('StuckToken');
    await coin.write.mint([organiser.account.address, SUPPLY]);
    await coin.write.approve([s.fund.address, SUPPLY]);
    const { id, closesAt } = await create(s, { poolToken: coin.address, poolTokenAmount: SUPPLY });
    const refused = (name: string) => viem.assertions.revertWithCustomError(s.fund.write.returnToken([id]), s.fund, name);
    await refused('NothingToReturn');
    await coin.write.setStuck([true]);
    await finish(s, id, closesAt);
    assert.equal(await coin.read.balanceOf([organiser.account.address]), 0n);
    await assert.rejects(s.fund.write.returnToken([id]), /stuck/);
    await coin.write.setStuck([false]);
    await s.fund.write.returnToken([id], { account: outsider.account });
    assert.equal(await coin.read.balanceOf([organiser.account.address]), SUPPLY);
    await refused('NothingToReturn');
  });

  it('waits when the dollars are paused, and opens the pool afterwards', async () => {
    const { s, id, closesAt } = await hostileRound();
    await networkHelpers.time.increaseTo(closesAt + 1n);
    await s.fund.write.settle([id]);
    const { encStep } = await s.fund.read.getRound([id]);
    const goal = await fhevm.helpers.decryptPublicUint8WithSignatures({ euint8: encStep } as never);
    await s.fund.write.publish([id, 1, goal.checkSignaturesArgs.decryptionProof]);
    const { value, proof } = await publicProof64((await s.fund.read.getRound([id])).unwrapId);
    const open = () => s.fund.write.openPool([id, value, proof], { gas: 14_000_000n });
    await s.token.write.setPaused([true]);
    await assert.rejects(open(), because('EnforcedPause()'));
    assert.equal((await s.fund.read.getRound([id])).state, State.Unwrapping);
    await s.token.write.setPaused([false]);
    await open();
    await deliver(s, id);
    assert.equal((await s.fund.read.getRound([id])).state, State.Opened);
  });
});

describe('Tokens with a fixed supply', () => {
  it('gives the whole supply to its maker and has no way to make more', async () => {
    const { maker } = await setup(0);
    const hash = await maker.write.createToken(['Harbour', 'HRB', SUPPLY], { account: outsider.account });
    const [event] = await maker.getEvents.TokenMade({}, { blockHash: (await client.getTransactionReceipt({ hash })).blockHash });
    const coin = await viem.getContractAt('FixedToken', event.args.token!);
    assert.equal(await maker.read.isFixedToken([coin.address]), true);
    assert.equal(await coin.read.balanceOf([outsider.account.address]), SUPPLY);
    assert.equal(await coin.read.totalSupply(), SUPPLY);
    const writes = coin.abi.filter((x) => x.type === 'function' && x.stateMutability !== 'view').map((x) => (x as { name: string }).name);
    assert.deepEqual(writes.sort(), ['approve', 'transfer', 'transferFrom']);
  });

  it('is not fooled by a token with the same code and a hidden balance', async () => {
    const { maker } = await setup(0);
    const honest = await viem.deployContract('FixedToken', ['Harbour', 'HRB', SUPPLY, organiser.account.address]);
    const { address } = await viem.deployContract('DisguisedToken', [outsider.account.address, SUPPLY]);
    const fake = await viem.getContractAt('FixedToken', address);
    assert.equal(keccak256((await client.getCode({ address }))!), keccak256((await client.getCode({ address: honest.address }))!), 'the code is the same');
    assert.equal(await fake.read.totalSupply(), SUPPLY);
    // A thousand times the supply, which nothing on the outside shows.
    await fake.write.transfer([backers[0].account.address, SUPPLY * 1000n], { account: outsider.account });
    assert.equal(await maker.read.isFixedToken([address]), false);
    assert.equal(await maker.read.isFixedToken([honest.address]), false, 'only its own tokens count');
  });
});
