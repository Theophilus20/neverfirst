import { describe, it } from 'node:test';
import { parseUnits } from 'viem';
import { assert, backers, balance, because, BLOCKED, client, create, deliver, FALSE_PROOF, fhevm, finish, networkHelpers, organiser, outsider, pledge, publicProof64, recipient, setup, START, State, usd, viem, waiting } from './fund.setup.js';

const at = (i: number) => backers[i].account.address;
const fails = (p: Promise<unknown>, contract: unknown, name: string) => viem.assertions.revertWithCustomError(p as never, contract as never, name);

describe('Fund: wallets the dollar token refuses', () => {
  it('one blocked backer does not hold up the others, and gets the money once unblocked', async () => {
    for (const goal of [5000, 300]) {
      const s = await setup(4);
      const { id, closesAt } = await create(s, { goals: [usd(goal)] });
      for (const w of backers.slice(0, 4)) await pledge(s, id, w, usd(100), 0);
      await s.token.write.setBlocked([at(1), true]);
      // All four in one go is refused, and nothing is marked as sent.
      await assert.rejects(finish(s, id, closesAt), BLOCKED);
      assert.equal((await s.fund.read.getRound([id])).delivered, 0);
      await s.fund.write.deliver([id, [at(0), at(2), at(3)]], { account: outsider.account });
      const opened = goal === 300;
      const after = opened ? START - usd(100) : START;
      for (const i of [0, 2, 3]) assert.equal(await balance(s, backers[i]), after);
      assert.deepEqual((await waiting(s, id)).map((a) => a.toLowerCase()), [at(1).toLowerCase()]);
      await assert.rejects(s.fund.write.deliver([id, [at(1)]]), BLOCKED);
      await s.token.write.setBlocked([at(1), false]);
      await s.fund.write.deliver([id, [at(1)]]);
      assert.equal(await balance(s, backers[1]), after);
      const r = await s.fund.read.getRound([id]);
      assert.equal(r.delivered, 4);
      assert.equal(await balance(s, recipient), opened ? usd(400) : 0n);
    }
  });

  it('a blocked recipient means refunds after seven days', async () => {
    const s = await setup(3);
    const { id, closesAt } = await create(s);
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(100), 0);
    await s.token.write.setBlocked([recipient.account.address, true]);
    await assert.rejects(finish(s, id, closesAt), BLOCKED);
    await fails(s.fund.write.rescue([id]), s.fund, 'RoundStillOpen');
    await networkHelpers.time.increaseTo(closesAt + BigInt(7 * 86_400) + 1n);
    await s.fund.write.rescue([id], { account: outsider.account });
    await deliver(s, id);
    for (const w of backers.slice(0, 3)) assert.equal(await balance(s, w), START);
  });
});

describe('Fund: sending results', () => {
  it('sends each result once, in any order, to backers only', async () => {
    const s = await setup(4);
    const { id, closesAt } = await create(s, { goals: [usd(5000)] });
    // Three empty pledges come first, as a spammer might do.
    for (const i of [0, 1, 2]) await pledge(s, id, backers[i], 0n, 0);
    await pledge(s, id, backers[3], usd(100), 0);
    await fails(s.fund.write.deliver([id, [at(3)]]), s.fund, 'WrongState');
    await networkHelpers.time.increaseTo(closesAt + 1n);
    await s.fund.write.settle([id]);
    const { encStep } = await s.fund.read.getRound([id]);
    const goal = await fhevm.helpers.decryptPublicUint8WithSignatures({ euint8: encStep } as never);
    await s.fund.write.publish([id, 0, goal.checkSignaturesArgs.decryptionProof]);
    // The last one takes their own money home without paying for the rest. Twice in the list still means once.
    await s.fund.write.deliver([id, [at(3), at(3), outsider.account.address]], { account: backers[3].account });
    assert.equal(await balance(s, backers[3]), START);
    assert.equal(await s.fund.read.isDelivered([id, at(3)]), true);
    assert.equal((await s.fund.read.getRound([id])).delivered, 1);
    await fails(s.fund.write.deliver([id, [at(3)]]), s.fund, 'NothingToDeliver');
    await fails(s.fund.write.deliver([id, [outsider.account.address]]), s.fund, 'NothingToDeliver');
    await fails(s.fund.write.deliver([id, []]), s.fund, 'NothingToDeliver');
    await deliver(s, id);
    assert.equal((await s.fund.read.getRound([id])).delivered, 4);
    assert.equal(await balance(s, backers[3]), START, 'nobody is paid twice');
    const page = await s.fund.read.getBackers([id, 2n, 10n]);
    assert.deepEqual(page[0].map((a) => a.toLowerCase()), [at(2), at(3)].map((a) => a.toLowerCase()));
    assert.deepEqual(await s.fund.read.getBackers([id, 9n, 10n]), [[], []]);
  });

  it('refuses a proof that belongs to another round', async () => {
    const s = await setup(3);
    const [a, b] = [await create(s, { goals: [usd(100)] }), await create(s, { goals: [usd(900)] })];
    for (const { id } of [a, b]) for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(50), 0);
    await networkHelpers.time.increaseTo(b.closesAt + 1n);
    for (const { id } of [a, b]) await s.fund.write.settle([id]);
    const { encStep } = await s.fund.read.getRound([a.id]);
    const good = await fhevm.helpers.decryptPublicUint8WithSignatures({ euint8: encStep } as never);
    assert.equal(Number(good.clearValue), 1);
    await assert.rejects(s.fund.write.publish([b.id, 1, good.checkSignaturesArgs.decryptionProof]), FALSE_PROOF);
    await assert.rejects(s.fund.write.publish([a.id, 1, '0x']), because('EmptyDecryptionProof()'));
    await assert.rejects(s.fund.write.publish([a.id, 1, '0x00']), because('KMSZeroSignature()'));
    await s.fund.write.publish([a.id, 1, good.checkSignaturesArgs.decryptionProof]);
  });

  it('refuses to pay an address that would lock the money', async () => {
    const s = await setup(0);
    for (const a of [s.fund.address, s.token.address, s.usdc.address]) await fails(create(s, { recipient: a }), s.fund, 'BadRound');
  });

  it('takes a 60 letter title in every language', async () => {
    const s = await setup(0);
    for (const letter of ['a', 'ب', 'ệ', '灯', '💡'.slice(0, 2)]) await create(s, { title: letter.repeat(60 / letter.length) });
    await fails(create(s, { title: 'a'.repeat(181) }), s.fund, 'BadRound');
  });

  it('stays well inside the limit on encrypted work, in the heaviest round', async () => {
    const supply = parseUnits('10000', 18);
    const s = await setup(8);
    const coin = await viem.deployContract('FixedToken', ['Harbour', 'HRB', supply, organiser.account.address]);
    await coin.write.approve([s.fund.address, supply]);
    const goals = Array.from({ length: 8 }, (_, i) => usd(10 * (i + 1)));
    const { id, closesAt } = await create(s, { goals, poolToken: coin.address, poolTokenAmount: supply, roomBox: `0x${'ab'.repeat(428)}` });
    const check = async (name: string, hash: `0x${string}`) => {
      const { globalHCU: work, maxHCUDepth: depth } = await fhevm.computeTransactionHCU(hash);
      const { gasUsed } = await client.getTransactionReceipt({ hash });
      console.log(`      ${name}: ${(work / 1e6).toFixed(2)}M work, ${(depth / 1e6).toFixed(2)}M depth, ${(Number(gasUsed) / 1e6).toFixed(2)}M gas`);
      // BNB testnet allows 20M and 5M in one transaction, and 16.7M gas.
      assert.ok(work < 12_000_000 && depth < 3_000_000 && gasUsed < 14_000_000n);
    };
    let hash: `0x${string}` = '0x';
    for (const w of backers.slice(0, 8)) hash = await pledge(s, id, w, usd(20), 0);
    await check('pledge', hash);
    await networkHelpers.time.increaseTo(closesAt + 1n);
    await check('settle', await s.fund.write.settle([id]));
    const { encStep } = await s.fund.read.getRound([id]);
    const goal = await fhevm.helpers.decryptPublicUint8WithSignatures({ euint8: encStep } as never);
    await check('publish', await s.fund.write.publish([id, 8, goal.checkSignaturesArgs.decryptionProof]));
    const total = await publicProof64((await s.fund.read.getRound([id])).unwrapId);
    await check('open the pool', await s.fund.write.openPool([id, total.value, total.proof], { gas: 14_000_000n }));
    await check('send 6 results', await s.fund.write.deliver([id, backers.slice(0, 6).map((w) => w.account.address)]));
    assert.equal(await coin.read.balanceOf([organiser.account.address]), 0n);
  });
});
