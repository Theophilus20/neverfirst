/** The contract's rule on plain numbers, for the home page and practice mode. */
export interface PlainPledge {
  amount: number;
  /** Position of the smallest goal this person accepts. Past the last goal means never. */
  step: number;
}
export function settlePlain(pledges: PlainPledge[], goals: number[], minBackers = 3) {
  let goal = -1;
  goals.forEach((g, i) => {
    const group = pledges.filter((p) => p.step <= i);
    if (group.length >= minBackers && group.reduce((sum, p) => sum + p.amount, 0) >= g) goal = i;
  });
  const isIn = pledges.map((p) => p.step <= goal);
  return { goal, isIn, total: pledges.reduce((sum, p, i) => (isIn[i] ? sum + p.amount : sum), 0) };
}
