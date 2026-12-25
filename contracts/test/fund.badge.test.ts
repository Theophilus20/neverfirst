import { describe, it } from 'node:test';
import { encodeFunctionData } from 'viem';
import { assert, backers, balance, because, create, deliver, finish, liveCount, networkHelpers, NO, organiser, outsider, pledge, ready, recipient, setup, START, State, usd, viem, wallets, type Setup } from './fund.setup.js';

const HOUR = 3600;
const Trick = { None: 0, Zero: 1, BurnGas: 2, CallBack: 3 };

/** Badge 1 for the organiser, 2 for the first backer, and so on. The last of these people has none. */
async function withBadges(people: number, badges = people) {
  const badge = await viem.deployContract('HostileBadge');
  const s = await setup(people, badge.address);
  for (const [i, w] of [organiser, ...backers.slice(0, badges)].entries()) await badge.write.set([w.account.address, BigInt(i + 1)]);
  return { ...s, badge };
}
const refused = (s: Setup, p: Promise<unknown>, name: string) => viem.assertions.revertWithCustomError(p as never, s.fund, name);

describe('Fund: one person, one pledge', () => {
  it('takes one pledge from each badge, and pays out like any other round', async () => {
    const s = await withBadges(5, 4);
    const { id, closesAt } = await create(s, { onePerPerson: true });
    assert.equal((await s.fund.read.getRound([id])).onePerPerson, true);
    assert.equal(await s.fund.read.isBadgeUsed([id, 1n]), true, 'the organiser has used theirs');

    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(40), 0);
    await refused(s, pledge(s, id, backers[4], usd(40), 0), 'NoBadge');
    assert.equal(await balance(s, backers[4]), START, 'nothing left the wallet that was refused');
    assert.deepEqual([(await s.fund.read.getRound([id])).backers, await liveCount(s, id)], [3, 3]);

    // The fourth person does have a badge.
    await pledge(s, id, backers[3], usd(500), NO);
    for (const n of [2n, 3n, 4n, 5n]) assert.equal(await s.fund.read.isBadgeUsed([id, n]), true);
    assert.equal(await finish(s, id, closesAt), 1);
    assert.equal(await balance(s, recipient), usd(120));
    for (const [i, w] of backers.slice(0, 5).entries()) assert.equal(await balance(s, w), i < 3 ? START - usd(40) : START);
  });

  it('refuses a badge that was already used, also after it moved to another wallet', async () => {
    const s = await withBadges(4, 2);
    const { id } = await create(s, { onePerPerson: true });
    await pledge(s, id, backers[0], usd(40), 0);
    // A backer moves the badge and tries again from a second wallet.
    await s.badge.write.move([backers[0].account.address, backers[2].account.address]);
    await refused(s, pledge(s, id, backers[2], usd(40), 0), 'BadgeUsed');
    // So does the organiser, who wants the round to look busier.
    await s.badge.write.move([organiser.account.address, backers[3].account.address]);
    await refused(s, pledge(s, id, backers[3], usd(40), 0), 'BadgeUsed');
    // The person whose badge is still unused can join.
    await pledge(s, id, backers[1], usd(40), 0);
    assert.equal((await s.fund.read.getRound([id])).backers, 2);
  });

  it('keeps the badge free when a pledge is refused for another reason', async () => {
    const s = await withBadges(1, 1);
    await s.badge.write.set([outsider.account.address, 77n]);
    const { id } = await create(s, { onePerPerson: true });
    // This wallet has not yet let the fund move its money.
    await assert.rejects(pledge(s, id, outsider, usd(40), 0), because('ERC7984UnauthorizedSpender(address,address)'));
    assert.equal(await s.fund.read.isBadgeUsed([id, 77n]), false);
    await ready(s, outsider);
    await pledge(s, id, outsider, usd(40), 0);
    assert.equal(await s.fund.read.isBadgeUsed([id, 77n]), true);
    await refused(s, pledge(s, id, outsider, usd(40), 0), 'AlreadyPledged');
  });

  it('counts badges for each round by itself, and asks for none in an ordinary round', async () => {
    const s = await withBadges(3, 2);
    const a = await create(s, { onePerPerson: true });
    const b = await create(s, { onePerPerson: true });
    const open = await create(s);
    assert.equal((await s.fund.read.getRound([open.id])).onePerPerson, false);
    for (const { id } of [a, b]) for (const w of backers.slice(0, 2)) await pledge(s, id, w, usd(10), 0);
    // No badge at all, and a badge that is in use elsewhere.
    for (const w of [backers[2], backers[0]]) await pledge(s, open.id, w, usd(10), 0);
    for (const n of [1n, 2n]) assert.equal(await s.fund.read.isBadgeUsed([open.id, n]), false);
    assert.equal(await s.fund.read.isBadgeUsed([a.id, 0n]), false);
  });

  it('needs an organiser with a badge, and closes before a cancelled badge can be replaced', async () => {
    const s = await withBadges(0);
    await refused(s, create(s, { onePerPerson: true, closesIn: 72 * HOUR + 60 }), 'BadClosingTime');
    await create(s, { closesIn: 72 * HOUR + 60 });
    await create(s, { onePerPerson: true, closesIn: 72 * HOUR - 60 });
    await s.badge.write.set([organiser.account.address, 0n]);
    await refused(s, create(s, { onePerPerson: true }), 'NoBadge');
    await create(s);
  });

  it('allows exactly 72 hours and not a second more', async () => {
    const s = await withBadges(0);
    for (const [extra, works] of [[1n, false], [0n, true]] as const) {
      const at = BigInt(await networkHelpers.time.latest()) + 100n;
      const attempt = create(s, { onePerPerson: true, closesAt: at + BigInt(72 * HOUR) + extra, at });
      if (works) await attempt;
      else await refused(s, attempt, 'BadClosingTime');
    }
  });

  it('sends results to people whose badge is gone by then', async () => {
    const s = await withBadges(4);
    const { id, closesAt } = await create(s, { onePerPerson: true });
    for (const [i, w] of backers.slice(0, 4).entries()) await pledge(s, id, w, usd(40), i < 3 ? 0 : NO);
    for (const w of [organiser, ...backers.slice(0, 4)]) await s.badge.write.set([w.account.address, 0n]);
    await s.badge.write.setTrick([Trick.BurnGas]);
    assert.equal(await finish(s, id, closesAt), 1);
    assert.equal(await balance(s, backers[3]), START);
    assert.equal(await balance(s, recipient), usd(120));
  });

  it('gives everyone their money back in a round that needs badges, even if no result arrives', async () => {
    const s = await withBadges(3);
    const { id, closesAt } = await create(s, { onePerPerson: true });
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(40), 0);
    await s.badge.write.setTrick([Trick.BurnGas]);
    await networkHelpers.time.increaseTo(closesAt + BigInt(7 * 86_400) + 1n);
    await s.fund.write.rescue([id], { account: outsider.account });
    await deliver(s, id);
    for (const w of backers.slice(0, 3)) assert.equal(await balance(s, w), START);
  });

  it('is not fooled by a badge that misbehaves', async () => {
    const s = await withBadges(3, 2);
    const { id } = await create(s, { onePerPerson: true });
    // Badge number 0 means there is none, whether the badge says so or refuses to answer.
    await s.badge.write.setTrick([Trick.Zero]);
    await refused(s, pledge(s, id, backers[2], usd(40), 0), 'NoBadge');
    await s.badge.write.setTrick([Trick.BurnGas]);
    await assert.rejects(pledge(s, id, backers[0], usd(40), 0));
    // While the badge is asked, nobody can change anything in the fund.
    await s.badge.write.setCallBack([s.fund.address, encodeFunctionData({ abi: s.fund.abi, functionName: 'settle', args: [id] })]);
    await pledge(s, id, backers[0], usd(40), 0);
    const r = await s.fund.read.getRound([id]);
    assert.deepEqual([r.state, r.backers, await liveCount(s, id)], [State.Open, 1, 1]);
  });

  it('refuses everyone when there is no badge contract at the address', async () => {
    const s = await setup(3, '0x00000000000000000000000000000000DeaDBeef');
    await assert.rejects(create(s, { onePerPerson: true }));
    const { id } = await create(s);
    await pledge(s, id, backers[0], usd(40), 0);
    assert.equal(await liveCount(s, id), 1, 'ordinary rounds never ask the badge');
  });
});

describe('Test badge', () => {
  it('gives each wallet one badge, which can never move', async () => {
    const badge = await viem.deployContract('TestBadge');
    const [a, b, none] = wallets.slice(1, 4);
    const fails = (p: Promise<unknown>, name: string) => viem.assertions.revertWithCustomError(p as never, badge, name);
    await badge.write.claim({ account: a.account });
    await badge.write.claim({ account: b.account });
    await fails(badge.write.claim({ account: a.account }), 'AlreadyHasBadge');
    assert.equal(await badge.read.totalSupply(), 2n);
    for (const [w, n] of [[a, 1n], [b, 2n]] as const) {
      assert.equal(await badge.read.tokenIdOf([w.account.address]), n);
      assert.equal(await badge.read.balanceOf([w.account.address]), 1n);
      assert.equal((await badge.read.ownerOf([n])).toLowerCase(), w.account.address.toLowerCase());
    }
    assert.equal(await badge.read.balanceOf([none.account.address]), 0n);
    await fails(badge.read.tokenIdOf([none.account.address]), 'NoSuchBadge');
    await fails(badge.read.ownerOf([3n]), 'NoSuchBadge');
    // Only claiming changes anything, so there is no way to move or remove one.
    const changes = badge.abi.filter((x) => x.type === 'function' && x.stateMutability !== 'view' && (x.stateMutability as string) !== 'pure');
    assert.deepEqual(changes.map((x) => 'name' in x && x.name), ['claim']);
  });

  it('works with the fund as it is deployed on the testnet', async () => {
    const s = await setup(3);
    const badge = await viem.getContractAt('TestBadge', await s.fund.read.badge());
    await refused(s, create(s, { onePerPerson: true }), 'NoBadge');
    for (const w of [organiser, ...backers.slice(0, 3)]) await badge.write.claim({ account: w.account });
    const { id, closesAt } = await create(s, { onePerPerson: true });
    for (const w of backers.slice(0, 3)) await pledge(s, id, w, usd(40), 0);
    assert.equal(await finish(s, id, closesAt), 1);
    assert.equal(await balance(s, recipient), usd(120));
  });
});
