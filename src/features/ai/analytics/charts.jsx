// Dependency-free, static SVG charts (no animation). Colours follow the LabNova palette.
const NAVY = '#6d1a2e', LEMON = '#a47864', GRID = '#f6f0e3', MUTED = '#a48b6e';
const W = 640, H = 250, PAD = { l: 38, r: 12, t: 16, b: 30 };
const niceMax = (v) => { if (v <= 4) return 4; const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p) * p; };
const ticks = (max) => [0, 1, 2, 3, 4].map((i) => (max / 4) * i);
function Frame({ max, children, label }) {
  const innerH = H - PAD.t - PAD.b;
  return <svg className="ai-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
    {ticks(max).map((t) => { const y = PAD.t + innerH - (t / max) * innerH; return <g key={t}><line x1={PAD.l} x2={W - PAD.r} y1={y} y2={y} stroke={GRID} /><text x={PAD.l - 6} y={y + 3} textAnchor="end" fontSize="10" fill={MUTED}>{Number.isInteger(t) ? t : t.toFixed(1)}</text></g>; })}
    {children}</svg>;
}
const xAt = (i, n) => PAD.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - PAD.l - PAD.r));
const yAt = (v, max) => PAD.t + (H - PAD.t - PAD.b) - (v / max) * (H - PAD.t - PAD.b);
const labelEvery = (n) => Math.max(1, Math.ceil(n / 8));

export function LineChart({ data, label = 'Line chart' }) {
  const max = niceMax(Math.max(0, ...data.map((d) => d.value))), n = data.length, step = labelEvery(n);
  const pts = data.map((d, i) => `${xAt(i, n)},${yAt(d.value, max)}`).join(' ');
  return <Frame max={max} label={label}>
    {n > 0 && <polyline points={pts} fill="none" stroke={NAVY} strokeWidth="2" strokeLinejoin="round" />}
    {data.map((d, i) => <g key={d.full || d.label}><circle cx={xAt(i, n)} cy={yAt(d.value, max)} r="3.2" fill={LEMON} stroke={NAVY} strokeWidth="1.4"><title>{`${d.full || d.label}: ${d.value}`}</title></circle>
      {i % step === 0 && <text x={xAt(i, n)} y={H - 10} textAnchor="middle" fontSize="10" fill={MUTED}>{d.label}</text>}</g>)}
  </Frame>;
}
export function BarChart({ data, label = 'Bar chart', highlightTop = 0 }) {
  const max = niceMax(Math.max(0, ...data.map((d) => d.value))), n = data.length, slot = (W - PAD.l - PAD.r) / Math.max(n, 1), bw = Math.min(34, slot * 0.62), step = n > 12 ? 2 : 1;
  const top = new Set([...data].map((d, i) => ({ v: d.value, i })).sort((a, b) => b.v - a.v).slice(0, highlightTop).filter((x) => x.v > 0).map((x) => x.i));
  return <Frame max={max} label={label}>
    {data.map((d, i) => { const x = PAD.l + slot * i + (slot - bw) / 2, y = yAt(d.value, max), h = H - PAD.b - y; return <g key={d.label + i}>
      <rect x={x} y={y} width={bw} height={Math.max(h, 0)} rx="3" fill={top.has(i) ? LEMON : NAVY} stroke={NAVY} strokeWidth={top.has(i) ? 1.4 : 0}><title>{`${d.full || d.label}: ${d.value}`}</title></rect>
      {i % step === 0 && <text x={x + bw / 2} y={H - 10} textAnchor="middle" fontSize="10" fill={MUTED}>{d.label}</text>}</g>; })}
  </Frame>;
}
export function DoughnutChart({ percent, label = 'Utilization', caption }) {
  const r = 54, c = 2 * Math.PI * r, p = Math.min(100, Math.max(0, percent || 0));
  return <svg className="ai-doughnut" viewBox="0 0 140 140" role="img" aria-label={`${label}: ${p}%`}>
    <circle cx="70" cy="70" r={r} fill="none" stroke={GRID} strokeWidth="16" />
    <circle cx="70" cy="70" r={r} fill="none" stroke={NAVY} strokeWidth="16" strokeDasharray={`${(p / 100) * c} ${c}`} transform="rotate(-90 70 70)" />
    <text x="70" y="68" textAnchor="middle" fontSize="24" fontWeight="800" fill={NAVY}>{p}%</text>
    <text x="70" y="86" textAnchor="middle" fontSize="9" fill={MUTED}>{caption || 'utilized'}</text></svg>;
}
