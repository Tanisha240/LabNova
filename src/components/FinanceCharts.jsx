// Phase 6 dependency-free, static SVG charts for revenue dashboards (no animation).
// Colours follow the LabNova palette: #6d1a2e burgundy, #a47864 mocha, cosmic latte cards.

const NAVY = '#6d1a2e';
const LEMON = '#a47864';
const GRID = '#f6f0e3';
const MUTED = '#a48b6e';
const W = 680;
const H = 230;
const PAD = { l: 54, r: 14, t: 18, b: 34 };

export const compactMoney = (n) => {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  if (abs >= 10000000) return `₹${(v / 10000000).toFixed(abs % 10000000 === 0 ? 0 : 1)}Cr`;
  if (abs >= 100000) return `₹${(v / 100000).toFixed(abs % 100000 === 0 ? 0 : 1)}L`;
  if (abs >= 1000) return `₹${(v / 1000).toFixed(abs % 1000 === 0 ? 0 : 1)}k`;
  return `₹${Math.round(v * 100) / 100}`;
};

const niceMax = (v) => {
  if (!(v > 0)) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  const step = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
  return step * p;
};

const labelEvery = (n) => Math.max(1, Math.ceil(n / 8));

export function TrendChart({ data = [], kind = 'bar', label = 'Revenue trend', format = compactMoney }) {
  if (!data.length) return <div className="p6-chart-empty">No payment data for this period.</div>;
  const max = niceMax(Math.max(0, ...data.map((d) => Number(d.value) || 0)));
  const n = data.length;
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const yAt = (v) => PAD.t + innerH - ((Number(v) || 0) / max) * innerH;
  const xAt = (i) => PAD.l + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const ticks = [0, 1, 2, 3, 4].map((i) => (max / 4) * i);
  const step = labelEvery(n);
  const total = data.reduce((acc, d) => acc + (Number(d.value) || 0), 0);

  return (
    <svg className="p6-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}. Total ${format(total)} across ${n} period${n === 1 ? '' : 's'}.`} preserveAspectRatio="xMidYMid meet">
      {ticks.map((t) => {
        const y = yAt(t);
        return <g key={t}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y} y2={y} stroke={GRID} />
          <text x={PAD.l - 8} y={y + 3} textAnchor="end" fontSize="10" fill={MUTED}>{format(t)}</text>
        </g>;
      })}
      {kind === 'line' ? <>
        <polyline
          points={data.map((d, i) => `${xAt(i)},${yAt(d.value)}`).join(' ')}
          fill="none" stroke={NAVY} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
        />
        {data.map((d, i) => <g key={d.full || d.key || d.label || i}>
          <circle cx={xAt(i)} cy={yAt(d.value)} r="3.4" fill={LEMON} stroke={NAVY} strokeWidth="1.4">
            <title>{`${d.full || d.label}: ${format(d.value)}${d.count != null ? ` · ${d.count} payment${d.count === 1 ? '' : 's'}` : ''}`}</title>
          </circle>
          {i % step === 0 && <text x={xAt(i)} y={H - 10} textAnchor="middle" fontSize="10" fill={MUTED}>{d.label}</text>}
        </g>)}
      </> : (() => {
        const slot = innerW / Math.max(n, 1);
        const bw = Math.min(34, Math.max(4, slot * 0.62));
        return data.map((d, i) => {
          const x = PAD.l + slot * i + (slot - bw) / 2;
          const y = yAt(d.value);
          const h = Math.max(0, PAD.t + innerH - y);
          const isLast = i === n - 1;
          return <g key={d.full || d.key || d.label || i}>
            <rect x={x} y={y} width={bw} height={h} rx="2" fill={isLast ? LEMON : NAVY} stroke={isLast ? NAVY : 'none'} strokeWidth={isLast ? 1 : 0}>
              <title>{`${d.full || d.label}: ${format(d.value)}${d.count != null ? ` · ${d.count} payment${d.count === 1 ? '' : 's'}` : ''}`}</title>
            </rect>
            {i % step === 0 && <text x={x + bw / 2} y={H - 10} textAnchor="middle" fontSize="10" fill={MUTED}>{d.label}</text>}
          </g>;
        });
      })()}
    </svg>
  );
}

export default TrendChart;
