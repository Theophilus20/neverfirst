import { describe, it } from 'node:test';
import { assert, backers, balance, because, client, create, deliver, encryptPledge, FALSE_PROOF, finish, GOALS, liveCount, networkHelpers, NO, NOT_PUBLIC, NOT_YOURS, organiser, outsider, permissionsSince, pledge, publicResult, read64, reader, ready, recipient, ROOM_KEY, setup, START, State, usd, viem, fhevm } from './fund.setup.js';

describe('Fund: paying someone', () => {
  it('takes money only from people whose condition was met, and refunds the rest', async () => {
    const s = await setup(7);
    const { id, closesAt } = await create(s, { roomBox: '0xabcd' });
    // 250 is reached by the first four (90 + 80 + 60 + 40 = 270). 500 is not, even with the fifth.
    const plan: [number, number][] = [[90, 0], [80, 1], [60, 1], [40, 0], [100, 2], [70, 3], [500, NO]];
    for (const [i, [amount, step]] of plan.entries()) await pledge(s, id, backers[i], usd(amount), step);
    assert.equal(await balance(s, backers[0]), START - usd(90), 'money is locked while the round is open');
    assert.equal(await finish(s, id, closesAt), 2);

    const r = await s.fund.read.getRound([id]);
    assert.equal(r.state, State.Opened);
    assert.equal(r.goals[r.step - 1], usd(250));
    assert.equal(await balance(s, recipient), usd(270));
    assert.equal(await read64(r.encTotal, s.fund.address, recipient), usd(270), 'the recipient can read the total');
    for (const [i, [amount]] of plan.entries()) {
      const isIn = i < 4;
      assert.equal(await balance(s, backers[i]), isIn ? START - usd(amount) : START, `backer ${i}`);
      const p = await s.fund.read.getPledge([id, backers[i].account.address]);
      const who = await reader(backers[i], s.fund.address);
      assert.equal(await fhevm.helpers.decryptBool({ ebool: p.isIn, ...who }), isIn);
      assert.equal(BigInt(await fhevm.helpers.decryptUint256({ euint256: p.roomKey, ...who })), isIn ? ROOM_KEY : 0n);
    }
  });

  it('takes the largest group when more than one goal works', async () => {
    const s = await setup(5);
    const { id, closesAt } = await create(s);
    // 100 works with three people (120), 250 with four (320), 500 does not (370).
    const plan: [number, number][] = [[40, 0], [40, 0], [40, 0], [200, 1], [50, 2]];
    for (const [i, [amount, step]] of plan.entries()) await pledge(s, id, backers[i], usd(amount), step);
    assert.equal(await finish(s, id, closesAt), 2);
    assert.equal(await balance(s, recipient), usd(320));
    for (const [i, [amount]] of plan.entries()) assert.equal(await balance(s, backers[i]), i < 4 ? START - usd(amount) : START);
  });

  it('refunds everybody, and shows no amounts, when no goal works', async () => {
    const s = await setup(4);
    const { id, closesAt } = await create(s);
    for (const [i, a] of [30, 30, 30, 5].entries()) await pledge(s, id, backers[i], usd(a), 0);
    assert.equal(await finish(s, id, closesAt), 0);
    assert.equal((await s.fund.read.getRound([id])).state, State.Refunding);
    for (const w of backers.slice(0, 4)) assert.equal(await balance(s, w), START);
    assert.equal(await balance(s, recipient), 0n);
  });

  it('needs enough backers, not only enough money', async () => {
    const s = await setup(3);
    const { id, closesAt } = await create(s);
    // One rich backer and one dust pledge that is under the minimum.
    await pledge(s, id, backers[0], usd(4000), 0);
    await pledge(s, id, backers[1], usd(50), 0);
    await pledge(s, id, backers[2], usd(0.5), 0);
    assert.equal(await finish(s, id, closesAt), 0);
    for (const w of backers.slice(0, 3)) assert.equal(await balance(s, w), START);
  });

  it('opens when the goal, the backers and the smallest pledge are all met exactly', async () => {
    const s = await setup(3);
    const { id, closesAt } = await create(s, { goals: [usd(3), usd(4)], minPledge: usd(1) });
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(1), 0);
    assert.equal(await finish(s, id, closesAt), 1);
    assert.equal(await balance(s, recipient), usd(3));
  });

  it('counts nothing for a pledge the wallet cannot cover', async () => {
    const s = await setup(4);
    const { id, closesAt } = await create(s);
    await pledge(s, id, backers[0], START + 1n, 0);
    for (const w of backers.slice(1, 4)) await pledge(s, id, w, usd(30), 0);
    assert.equal(await finish(s, id, closesAt), 0);
    for (const w of backers.slice(0, 4)) assert.equal(await balance(s, w), START);
  });

  it('tells everyone how many pledges are real, after each one and at the end', async () => {
    const s = await setup(8);
    // The same eight pledges to both. Only the goals differ.
    const pays = await create(s, { goals: [usd(100), usd(5000)] });
    const fails = await create(s, { goals: [usd(4000), usd(5000)], closesIn: 3700 });
    // Four are real, also the one whose goal is never reached. The others are empty, too small, more than the wallet has, and never to be taken.
    const plan: [bigint, number][] = [[usd(40), 0], [usd(40), 0], [usd(40), 0], [usd(1), 1], [0n, 0], [usd(1) - 1n, 0], [START + 1n, 0], [usd(9), NO]];
    const soFar = [1, 2, 3, 4, 4, 4, 4, 4];
    for (const { id } of [pays, fails]) {
      assert.equal(BigInt((await s.fund.read.getRound([id])).encRealPledges), 0n, 'nothing to read before the first pledge');
      for (const [i, [amount, step]] of plan.entries()) {
        await pledge(s, id, backers[i], amount, step);
        assert.equal(await liveCount(s, id), soFar[i], `after pledge ${i + 1}`);
      }
    }
    for (const [{ id, closesAt }, step] of [[pays, 1], [fails, 0]] as const) {
      const before = await s.fund.read.getRound([id]);
      assert.deepEqual([before.backers, before.counted, before.realPledges], [8, false, 0], 'the contract records it only with a proof');
      assert.equal(await finish(s, id, closesAt), step);
      const after = await s.fund.read.getRound([id]);
      assert.deepEqual([after.backers, after.counted, after.realPledges], [8, true, 4]);
      assert.equal(after.encRealPledges, before.encRealPledges, 'the same number that everyone could read before');
      const [event] = await s.fund.getEvents.Counted({ roundId: id }, { fromBlock: 0n });
      assert.equal(event.args.realPledges, 4);
    }
    assert.equal(await balance(s, recipient), usd(120));
  });

  it('works when nobody pledges', async () => {
    const s = await setup(0);
    const { id, closesAt } = await create(s);
    assert.equal(await finish(s, id, closesAt), 0);
    const r = await s.fund.read.getRound([id]);
    assert.deepEqual([r.counted, r.realPledges], [true, 0]);
    await viem.assertions.revertWithCustomError(s.fund.write.deliver([id, [backers[0].account.address]]), s.fund, 'NothingToDeliver');
  });

  it('keeps rounds apart when they run at the same time', async () => {
    const s = await setup(3);
    const a = await create(s, { goals: [usd(100)] });
    const b = await create(s, { goals: [usd(900)], closesIn: 3700 });
    for (const w of backers.slice(0, 3)) {
      await pledge(s, a.id, w, usd(40), 0);
      await pledge(s, b.id, w, usd(200), 0);
    }
    assert.deepEqual(await s.fund.read.getPledgedTo([backers[0].account.address]), [a.id, b.id]);
    assert.deepEqual(await s.fund.read.getPledgedTo([outsider.account.address]), []);
    assert.equal(await finish(s, a.id, a.closesAt), 1);
    assert.equal(await balance(s, recipient), usd(120));
    assert.equal(await finish(s, b.id, b.closesAt), 0);
    for (const w of backers.slice(0, 3)) assert.equal(await balance(s, w), START - usd(40));
    await assert.rejects(read64(await s.token.read.confidentialBalanceOf([s.fund.address]), s.token.address, organiser), NOT_YOURS);
  });
});

describe('Fund: rules', () => {
  it('refuses bad rounds', async () => {
    const s = await setup(0);
    const bad = (o: Parameters<typeof create>[1], name: string) => viem.assertions.revertWithCustomError(create(s, o), s.fund, name);
    await bad({ goals: [] }, 'BadGoals');
    await bad({ goals: [0n] }, 'BadGoals');
    await bad({ goals: [5n, 5n] }, 'BadGoals');
    await bad({ goals: Array.from({ length: 9 }, (_, i) => BigInt(i + 1)) }, 'BadGoals');
    await bad({ minBackers: 2 }, 'BadRound');
    await bad({ minPledge: 0n }, 'BadRound');
    await bad({ title: '' }, 'BadRound');
    await bad({ recipient: '0x0000000000000000000000000000000000000000' }, 'BadRound');
    await bad({ closesIn: 61 * 86400 }, 'BadClosingTime');
    await bad({ closesIn: 0 }, 'BadClosingTime');
    await bad({ about: 'a'.repeat(1201) }, 'BadRound');
    await bad({ roomBox: `0x${'ab'.repeat(1025)}` }, 'BadRound');
    // The longest ones allowed.
    await create(s, { about: 'a'.repeat(1200), roomBox: `0x${'ab'.repeat(1024)}` });
  });

  it('refuses second, late, self and copied pledges, and early counting', async () => {
    const s = await setup(3);
    await ready(s, organiser);
    const { id, closesAt } = await create(s);
    await pledge(s, id, backers[0], usd(10), 0);
    const fails = (p: Promise<unknown>, name: string) => viem.assertions.revertWithCustomError(p as never, s.fund, name);
    await fails(pledge(s, id, backers[0], usd(10), 0), 'AlreadyPledged');
    await fails(pledge(s, id, organiser, usd(10), 0), 'OwnRound');
    await fails(pledge(s, id, recipient, usd(10), 0), 'OwnRound');
    await fails(pledge(s, id + 1n, backers[1], usd(10), 0), 'WrongState');
    await fails(s.fund.write.settle([id]), 'RoundStillOpen');
    await fails(s.fund.write.rescue([id]), 'RoundStillOpen');
    // Someone else's encrypted pledge does not work from another wallet.
    const copied = await encryptPledge(s, backers[1], usd(10), 0);
    await assert.rejects(s.fund.write.pledge([id, ...copied], { account: backers[2].account }), because('InvalidSigner(address)'));
    // No operator approval, no pledge.
    await assert.rejects(pledge(s, id, outsider, usd(10), 0), because('ERC7984UnauthorizedSpender(address,address)'));
    await networkHelpers.time.increaseTo(closesAt + 1n);
    await fails(pledge(s, id, backers[1], usd(10), 0), 'RoundClosed');
    await fails(s.fund.write.deliver([id, [backers[0].account.address]]), 'WrongState');
  });

  it('refuses a false result, and a second one', async () => {
    const s = await setup(3);
    const { id, closesAt } = await create(s);
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(40), 0);
    await networkHelpers.time.increaseTo(closesAt + 1n);
    await s.fund.write.settle([id]);
    // Counting again would make the proof below useless, and later it would pay a second time.
    const settleAgain = () => viem.assertions.revertWithCustomError(s.fund.write.settle([id]), s.fund, 'WrongState');
    await settleAgain();
    const { step, real, proof } = await publicResult(s, id);
    assert.deepEqual([step, real], [1, 3]);
    // A false goal, a false number of pledges, and the two mixed up.
    for (const [a, b] of [[2, 3], [0, 3], [1, 4], [1, 2], [1, 0], [3, 1]]) await assert.rejects(s.fund.write.publish([id, a, b, proof]), FALSE_PROOF);
    // Real proofs, but for one number only, or for both in the wrong order.
    const { encStep, encRealPledges } = await s.fund.read.getRound([id]);
    for (const encryptedValues of [[encStep], [encRealPledges], [encRealPledges, encStep]]) {
      const other = await fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues } as never);
      await assert.rejects(s.fund.write.publish([id, 1, 3, other.checkSignaturesArgs.decryptionProof as `0x${string}`]), FALSE_PROOF);
    }
    assert.equal((await s.fund.read.getRound([id])).counted, false);
    await s.fund.write.publish([id, 1, 3, proof]);
    await viem.assertions.revertWithCustomError(s.fund.write.publish([id, 1, 3, proof]), s.fund, 'WrongState');
    await settleAgain();
    // Nobody can turn a paid round into a refund.
    await networkHelpers.time.increase(8 * 86_400);
    await viem.assertions.revertWithCustomError(s.fund.write.rescue([id]), s.fund, 'WrongState');
    await deliver(s, id);
    assert.equal(await balance(s, recipient), usd(120));
    await viem.assertions.revertWithCustomError(s.fund.write.deliver([id, [backers[0].account.address]]), s.fund, 'NothingToDeliver');
  });

  it('gives everyone their money back if no result ever arrives', async () => {
    const s = await setup(3);
    const { id, closesAt } = await create(s);
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(40), 0);
    await networkHelpers.time.increaseTo(closesAt + 1n);
    await s.fund.write.settle([id]);
    await networkHelpers.time.increaseTo(closesAt + BigInt(7 * 86400) + 1n);
    await s.fund.write.rescue([id], { account: outsider.account });
    assert.equal((await s.fund.read.getRound([id])).counted, false, 'nobody checked how many were real');
    await deliver(s, id);
    for (const w of backers.slice(0, 3)) assert.equal(await balance(s, w), START);
  });

  it('keeps every pledge, tally and result unreadable by others', async () => {
    const s = await setup(3);
    const { id, closesAt } = await create(s);
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(40), 0);
    await finish(s, id, closesAt);
    const p = await s.fund.read.getPledge([id, backers[0].account.address]);
    const r = await s.fund.read.getRound([id]);
    for (const w of [outsider, organiser, recipient, backers[1]]) {
      const who = await reader(w, s.fund.address);
      await assert.rejects(fhevm.helpers.decryptUint64({ euint64: p.amount, ...who }), NOT_YOURS);
      await assert.rejects(fhevm.helpers.decryptUint8({ euint8: p.step, ...who }), NOT_YOURS);
      await assert.rejects(fhevm.helpers.decryptBool({ ebool: p.isIn, ...who }), NOT_YOURS);
      if (w !== recipient) await assert.rejects(fhevm.helpers.decryptUint64({ euint64: r.encTotal, ...who }), NOT_YOURS);
    }
    await assert.rejects(fhevm.helpers.decryptPublicUint64({ euint64: p.amount } as never), NOT_PUBLIC);
    await assert.rejects(fhevm.helpers.decryptPublicUint64({ euint64: r.encTotal } as never), NOT_PUBLIC);
    // The backer can read all of their own.
    const own = await reader(backers[0], s.fund.address);
    assert.equal(await read64(p.amount, s.fund.address, backers[0]), usd(40));
    assert.equal(Number(await fhevm.helpers.decryptUint8({ euint8: p.step, ...own })), 0);
    assert.equal(await fhevm.helpers.decryptBool({ ebool: p.isIn, ...own }), true);
  });

  it('gives each person permission to read their own numbers, and nothing else', async () => {
    const s = await setup(4);
    const start = (await client.getBlockNumber()) + 1n;
    const { id, closesAt } = await create(s, { roomBox: '0xabcd' });
    const counts: string[] = [];
    for (const [i, w] of backers.slice(0, 4).entries()) {
      await (i < 3 ? pledge(s, id, w, usd(40), 0) : pledge(s, id, w, usd(500), NO));
      counts.push((await s.fund.read.getRound([id])).encRealPledges);
    }
    assert.equal(new Set(counts).size, 4, 'a new number after every pledge');
    assert.equal(await finish(s, id, closesAt), 1);
    const { readers, from, everyone } = await permissionsSince(start);
    const r = await s.fund.read.getRound([id]);
    // Nobody but these, so not the organiser, who also sent the last steps here. Running totals are for the contract alone.
    const contracts = [s.fund.address, s.token.address].map((a) => a.toLowerCase());
    assert.deepEqual(readers.filter((a) => !contracts.includes(a)), [...backers.slice(0, 4), recipient].map((w) => w.account.address.toLowerCase()).sort());
    for (const w of backers.slice(0, 4)) {
      const p = await s.fund.read.getPledge([id, w.account.address]);
      assert.deepEqual(from(s.fund.address, w), [p.amount, p.step, p.isIn, p.roomKey].sort());
    }
    assert.deepEqual(from(s.fund.address, recipient), [r.encTotal]);
    assert.deepEqual(everyone, [...counts, r.encStep, counts[3]], 'only the number of real pledges and the goal that was reached become public');
  });

  it('stays inside the network limits', async () => {
    const s = await setup(16);
    const goals = Array.from({ length: 8 }, (_, i) => usd(10 * (i + 1)));
    const { id, closesAt } = await create(s, { goals });
    let hash;
    for (const w of backers.slice(0, 16)) hash = await pledge(s, id, w, usd(20), 7);
    const cost = async (name: string, h: `0x${string}`) => {
      const receipt = await client.getTransactionReceipt({ hash: h });
      console.log(`      ${name}: ${(Number(receipt.gasUsed) / 1e6).toFixed(2)}M gas`);
      assert.ok(receipt.gasUsed < 15_000_000n);
    };
    await cost('pledge, 8 goals', hash!);
    await networkHelpers.time.increaseTo(closesAt + 1n);
    await cost('settle', await s.fund.write.settle([id]));
    const { step, real, proof } = await publicResult(s, id);
    await cost('publish', await s.fund.write.publish([id, step, real, proof]));
    await cost('deliver to 8', await s.fund.write.deliver([id, backers.slice(0, 8).map((w) => w.account.address)]));
    await deliver(s, id);
    assert.equal(await balance(s, recipient), usd(320));
  });
});
