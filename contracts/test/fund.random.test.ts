import { describe, it } from 'node:test';
import { largestFund, seeded, type PlainPledge } from './reference.js';
import { assert, backers, balance, create, finish, NO, pledge, recipient, setup, usd } from './fund.setup.js';

describe('Fund: random rounds', () => {
  it('matches a search through every possible group', async () => {
    const random = seeded(20261223);
    const between = (a: number, b: number) => a + Math.floor(random() * (b - a + 1));
    const s = await setup(8);
    const wallets = backers.slice(0, 8);
    let opened = 0;
    for (let round = 0; round < 12; round++) {
      const goals = [100, 200, 320, 500].slice(0, between(1, 4)).map(usd);
      const minBackers = between(3, 5);
      const n = between(3, 8);
      const plan: PlainPledge[] = Array.from({ length: n }, () => ({
        amount: random() < 0.1 ? usd(0.4) : usd(between(5, 120)),
        step: random() < 0.12 ? NO : between(0, goals.length),
      }));
      const expected = largestFund(plan, goals, minBackers, usd(1));
      const before = await Promise.all(wallets.map((w) => balance(s, w)));
      const paid = await balance(s, recipient);
      const { id, closesAt } = await create(s, { goals, minBackers });
      for (const [i, p] of plan.entries()) await pledge(s, id, wallets[i], p.amount, p.step);
      const step = await finish(s, id, closesAt, 8);
      const real = plan.filter((p) => p.amount >= usd(1) && p.step < goals.length).length;
      const label = `round ${round}: ${JSON.stringify(plan, (_, v) => (typeof v === 'bigint' ? Number(v) / 1e6 : v))}`;
      assert.equal(step - 1, expected.goal, label);
      assert.equal((await s.fund.read.getRound([id])).realPledges, real, label);
      assert.equal((await balance(s, recipient)) - paid, expected.total, label);
      for (const [i, p] of plan.entries()) {
        assert.equal(before[i] - (await balance(s, wallets[i])), expected.members[i] ? p.amount : 0n, `${label} backer ${i}`);
      }
      if (step) opened++;
    }
    console.log(`      ${opened} of 12 rounds opened`);
    assert.ok(opened >= 3 && opened <= 11, 'the sample should contain both outcomes');
  });

  it('matches it on 3,000 rounds of plain numbers', () => {
    const random = seeded(7);
    const between = (a: number, b: number) => a + Math.floor(random() * (b - a + 1));
    for (let round = 0; round < 3000; round++) {
      const goals = [100n, 200n, 320n, 500n, 700n].slice(0, between(1, 5));
      const plan = Array.from({ length: between(1, 9) }, () => ({ amount: BigInt(between(0, 150)), step: between(0, goals.length) }));
      const min = between(1, 5);
      const best = largestFund(plan, goals, min, 5n);
      // The contract's method on plain numbers.
      let step = 0;
      goals.forEach((g, i) => {
        const group = plan.filter((p) => p.amount >= 5n && p.step <= i);
        if (group.reduce((a, p) => a + p.amount, 0n) >= g && group.length >= min) step = i + 1;
      });
      assert.equal(step - 1, best.goal);
      assert.deepEqual(plan.map((p) => p.amount >= 5n && p.step < step), best.members);
    }
  });
});
