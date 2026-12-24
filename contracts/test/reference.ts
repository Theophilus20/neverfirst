/** Small seeded generator, so a failing round can be replayed. */
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PlainPledge { amount: bigint; step: number }
/**
 * Brute force for money rounds: try every possible group and keep the biggest one
 * in which nobody is unhappy. It shares no logic with the contract's tallies.
 */
export function largestFund(pledges: PlainPledge[], goals: bigint[], minBackers: number, minPledge: bigint) {
  let best = { goal: -1, total: 0n, members: pledges.map(() => false) };
  for (let mask = 1; mask < 2 ** pledges.length; mask++) {
    const members = pledges.map((_, i) => ((mask >> i) & 1) === 1);
    const group = pledges.filter((_, i) => members[i]);
    if (group.length < minBackers || group.some((p) => p.amount < minPledge || p.step >= goals.length)) continue;
    const total = group.reduce((sum, p) => sum + p.amount, 0n);
    if (total <= best.total || group.some((p) => total < goals[p.step]) || total < goals[0]) continue;
    best = { goal: goals.filter((g) => g <= total).length - 1, total, members };
  }
  return best;
}
