import { flaps } from '@/lib/flaps';

/** Large folds of paper, lying behind the page heads. */
const FOLDS = [
  ['0,0 430,0 250,300 0,390', 1], ['430,0 760,0 620,210 250,300', 2], ['760,0 1200,0 1010,330 620,210', 3], ['1200,0 1440,0 1440,260 1010,330', 1],
  ['0,390 250,300 390,600 0,600', 3], ['250,300 620,210 760,600 390,600', 4], ['620,210 1010,330 1130,600 760,600', 1], ['1010,330 1440,260 1440,600 1130,600', 2],
] as const;
export function Folds() {
  return (
    <svg className="folds" viewBox="0 0 1440 600" preserveAspectRatio="none" aria-hidden="true">
      {FOLDS.map(([points, tone]) => <polygon key={points} points={points} className={`fold-${tone}`} />)}
    </svg>
  );
}

const PAIRS = [['#ffcf33', '#d6246e', '#1b1830'], ['#d6246e', '#ffcf33', '#8d1150'], ['#1b1830', '#b9a5ff', '#ffcf33'], ['#b9a5ff', '#1b1830', '#d6246e'], ['#ff8a5c', '#1b1830', '#ffcf33']];
/** Every round gets its own folded cover, worked out from its number. */
export function Cover({ id }: { id: bigint }) {
  const n = Number(id % 997n);
  const [ground, flap, shade] = PAIRS[n % PAIRS.length];
  const turn = (n * 47) % 360;
  const all = flaps(0.12 + ((n * 13) % 7) / 10);
  const [x, y, size] = [[70, 40, 1.5], [330, 130, 1.7], [210, 90, 1.25], [380, 20, 1.6]][n % 4];
  return (
    <svg className="cover" viewBox="0 0 400 170" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="400" height="170" fill={ground} />
      <polygon points={`${(n * 31) % 200},0 400,0 400,${60 + ((n * 17) % 90)}`} fill="#fff" opacity="0.16" />
      <g transform={`translate(${x} ${y}) scale(${size}) rotate(${turn})`}>
        {all.map((f, i) => <g key={i}><path d={f.shape} fill={flap} stroke={ground} strokeWidth="2.5" /><path d={f.shade} fill={shade} /></g>)}
      </g>
    </svg>
  );
}

const Envelope = ({ x, y, r = 0, tone = 'a' }: { x: number; y: number; r?: number; tone?: 'a' | 'b' | 'c' }) => (
  <g transform={`translate(${x} ${y}) rotate(${r})`} className={`env env-${tone}`}>
    <rect width="92" height="58" rx="4" className="env-paper" />
    <path d="M0 4 46 36 92 4V0H0Z" className="env-flap" />
    <path d="M46 24l9 6.6-3.4 10.6H40.4L37 30.6Z" className="env-seal" />
  </g>
);

/** Envelopes sliding into one wallet. */
export function PayArt() {
  return (
    <svg className="art" viewBox="0 0 480 260" aria-hidden="true">
      <Envelope x={36} y={26} r={-14} tone="b" />
      <Envelope x={118} y={66} r={9} />
      <Envelope x={196} y={14} r={-5} tone="c" />
      <Envelope x={214} y={92} r={16} tone="b" />
      <path d="M250 118h190a14 14 0 0 1 14 14v94a14 14 0 0 1-14 14H250a14 14 0 0 1-14-14v-94a14 14 0 0 1 14-14Z" className="art-front" />
      <path d="M236 132 420 84l12 34H250a14 14 0 0 0-14 14Z" className="art-back" />
      <path d="M398 158h70v44h-70a22 22 0 0 1 0-44Z" className="art-clasp" />
      <path d="M402 171l9 6.6-3.4 10.6h-11.2L393 177.600Z" className="env-seal" />
    </svg>
  );
}

/** A pool filled by both sides at once. */
export function PoolArt() {
  return (
    <svg className="art" viewBox="0 0 480 260" aria-hidden="true">
      <Envelope x={64} y={20} r={-10} />
      <Envelope x={150} y={52} r={12} tone="b" />
      <g className="coins">
        {[[322, 36, 24], [372, 70, 19], [294, 82, 17], [404, 26, 15]].map(([x, y, r]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(${r / 20})`}><path d="M0-20 19-6.200 11.800 16.200H-11.800L-19-6.200Z" className="coin" /><path d="M0-20 0 0 19-6.200Z" className="coin-shade" /></g>
        ))}
      </g>
      <path d="M40 134 440 134 398 240H82Z" className="art-back" />
      <path d="M40 134 240 160 440 134 398 240H82Z" className="art-water" />
      <path d="M82 240 240 160 398 240Z" className="art-front" />
    </svg>
  );
}
