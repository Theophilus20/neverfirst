/**
 * The Neverfirst mark: five interlocking flaps, like a box folded shut. Each one
 * tucks under the next all the way round, so none of them is first, and it opens
 * only when all of them move together.
 */
const COUNT = 5;
const OUTER = 100;
const STEP = (2 * Math.PI) / COUNT;

type Point = [number, number];
const polar = (r: number, a: number): Point => [r * Math.cos(a), r * Math.sin(a)];
const at = ([x, y]: Point) => `${x.toFixed(2)} ${y.toFixed(2)}`;
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export interface Flap {
  /** The whole flap. */
  shape: string;
  /** The part that lies in the shade of the flap above it. */
  shade: string;
}

/** How far open the logo stands. */
export const LOGO_OPEN = 0.28;
export const openingRadius = (open: number) => 1 + open * 63;

/** `open` runs from 0 (shut) to 1 (wide open). Drawn around 0,0 with a radius of 100. */
export function flaps(open: number): Flap[] {
  const inner = openingRadius(open);
  const turn = -Math.PI / 2 + 0.32 + open * 0.75;
  const corners = Array.from({ length: COUNT }, (_, i) => polar(inner, i * STEP + turn));
  const rims = corners.map((corner, i): Point => {
    const before = corners[(i + COUNT - 1) % COUNT];
    const length = Math.hypot(corner[0] - before[0], corner[1] - before[1]);
    const dir: Point = [(corner[0] - before[0]) / length, (corner[1] - before[1]) / length];
    const along = corner[0] * dir[0] + corner[1] * dir[1];
    const reach = -along + Math.sqrt(along * along - inner * inner + OUTER * OUTER);
    return [corner[0] + dir[0] * reach, corner[1] + dir[1] * reach];
  });
  return corners.map((corner, i) => {
    const next = (i + 1) % COUNT;
    return {
      shape: `M${at(corner)}L${at(corners[next])}L${at(rims[next])}L${at(rims[i])}Z`,
      shade: `M${at(corner)}L${at(rims[i])}L${at(mix(rims[i], rims[next], 0.42))}Z`,
    };
  });
}
