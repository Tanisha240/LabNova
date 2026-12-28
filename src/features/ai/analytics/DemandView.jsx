import { useState } from 'react';
import { Activity, BarChart3, CalendarClock, Cpu, Lightbulb, TrendingUp } from 'lucide-react';
import { BarChart, DoughnutChart, LineChart } from './charts';

const Kpi = ({ icon: Icon, label, value, hint }) => <div className="dash-stat"><div><span><Icon /></span><small>{label}</small></div><b>{value}</b>{hint && <em>{hint}</em>}</div>;
const Panel = ({ title, sub, children, className = '' }) => <section className={`dash-panel ${className}`}><div className="panel-heading"><div><h3>{title}</h3>{sub && <p>{sub}</p>}</div></div>{children}</section>;
const Empty = ({ text }) => <p className="ai-empty">{text}</p>;
const QUALITY = { insufficient: 'Not enough data', low: 'Low (under 8 weeks)', medium: 'Medium (8–16 weeks)', high: 'High (16+ weeks)' };

/** Presentational: renders an analytics payload from /api/analytics/*. Kept separate from fetching so it can be reused/tested. */
export default function DemandView({ data, scope = 'owner' }) {
  const [range, setRange] = useState('daily');
  const d = data, trend = d.trends[range], p = d.prediction, demo = d.isDemo;
  const rangeText = { daily: 'last 30 days', weekly: 'last 12 weeks', monthly: 'last 6 months' }[range];
  const hours = d.hourly.filter((h) => Number(h.label) >= 6 && Number(h.label) <= 22);
  return <div className="ai-view">
    {d.notice && <div className={`ai-banner ${demo ? 'ai-banner-demo' : ''}`} role="status"><b>{demo ? 'DEMO PREDICTION' : 'Limited data'}</b><span>{d.notice}</span></div>}
    <div className="ai-kpis">
      <Kpi icon={Activity} label="Total bookings" value={d.totals.allBookings} hint={`${d.totals.activeBookings} active · ${d.totals.upcomingBookings} upcoming`} />
      <Kpi icon={Cpu} label="Lab utilization (30 days)" value={`${d.utilization.percent}%`} hint={`${d.utilization.bookedComputerHours} of ${d.utilization.availableComputerHours} computer-hours`} />
      <Kpi icon={CalendarClock} label={`Expected bookings, next 7 days${demo ? ' (demo)' : ''}`} value={p.expectedBookingsNext7Days} hint={p.popularDays.length ? `Busiest: ${p.popularDays.join(', ')}` : 'No pattern yet'} />
      <Kpi icon={TrendingUp} label={`Expected peak computers${demo ? ' (demo)' : ''}`} value={p.expectedComputersPeakNext7Days} hint="Highest single-day peak, next 7 days" />
    </div>

    <Panel title="Booking trends" sub={`Bookings per ${range === 'daily' ? 'day' : range === 'weekly' ? 'week' : 'month'}, ${rangeText}${demo ? ' · sample data' : ''}`} className="ai-block">
      <div className="ai-tabs" role="tablist">{['daily', 'weekly', 'monthly'].map((r) => <button key={r} role="tab" aria-selected={range === r} className={range === r ? 'active' : ''} onClick={() => setRange(r)}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div>
      <LineChart data={trend} label={`Booking trend, ${rangeText}`} />
    </Panel>

    <div className="ai-grid2">
      <Panel title="Daily demand" sub="Average bookings per weekday (busiest highlighted)"><BarChart data={d.byWeekday} highlightTop={2} label="Average bookings per weekday" /></Panel>
      <Panel title="Popular booking hours" sub="Computers booked per hour, 06:00–22:00 (peak highlighted)">{d.hourly.some((h) => h.value) ? <BarChart data={hours} highlightTop={3} label="Computers booked per hour" /> : <Empty text="No hourly data yet." />}
        {d.peakHours.length > 0 && <p className="ai-note">Peak hours: <b>{d.peakHours.join(', ')}</b></p>}</Panel>
    </div>

    <div className="ai-grid2">
      <Panel title="Lab utilization" sub="Booked computer-hours ÷ available computer-hours, last 30 days">
        <div className="ai-util"><DoughnutChart percent={d.utilization.percent} /><ul className="ai-list">{d.topLabs.slice(0, 5).map((l) => <li key={l.id}><span>{l.name}</span><b>{l.utilizationPercent}%</b></li>)}</ul></div>
        {d.utilization.assumption && <p className="ai-note">{d.utilization.assumption}</p>}</Panel>
      <Panel title="Available vs booked computers" sub="Right now, by lab (computers currently in service)">
        {d.capacity.length === 0 ? <Empty text="No labs to show." /> : <div className="ai-capacity">{d.capacity.map((c) => <div key={c.id}><div className="ai-cap-head"><span>{c.name}</span><small>{c.bookedNow} booked · {c.availableNow} free · {c.inService} in service</small></div>
          <div className="ai-bar" aria-hidden="true"><i style={{ width: `${c.inService ? (c.bookedNow / c.inService) * 100 : 0}%` }} /></div></div>)}</div>}</Panel>
    </div>

    <Panel title={`Predicted demand — next 14 days${demo ? ' (DEMO)' : ''}`} sub="Weekday averages from past bookings, adjusted for the recent trend">
      <div className="ai-forecast">{d.forecast.map((f) => <div key={f.date} className={`ai-fc ai-fc-${f.level}`}><small>{f.day.slice(0, 3)} · {f.date.slice(5)}</small><b>{f.expectedBookings}</b><span>bookings</span><em>{f.level === 'high' ? 'High demand' : f.level === 'low' ? 'Low demand' : 'Normal'}</em><small>~{f.expectedComputersPeak} PCs at peak{f.overCapacity ? ' ⚠ over capacity' : ''}</small></div>)}</div>
      <ul className="ai-facts"><li><b>High-demand days:</b> {p.highDemandDays.join(', ') || 'none identified'}</li><li><b>Low-demand days:</b> {p.lowDemandDays.join(', ') || 'none identified'}</li><li><b>Trend:</b> {p.trendNote}</li></ul>
    </Panel>

    <div className="ai-grid2">
      <Panel title={scope === 'admin' ? 'Most demanded labs (platform)' : 'Most demanded labs'} sub="Bookings in the last 90 days">
        {d.topLabs.length === 0 ? <Empty text="No labs yet." /> : <ol className="ai-rank">{d.topLabs.slice(0, 6).map((l) => <li key={l.id}><span>{l.name}</span><b>{l.bookings90d}</b></li>)}</ol>}</Panel>
      <Panel title={scope === 'admin' ? 'Platform insights' : 'Smart suggestions'} sub="Generated by fixed rules from the numbers above — not by an AI model"><ul className="ai-insights">{d.insights.map((t) => <li key={t}><Lightbulb size={14} /> {t}</li>)}</ul></Panel>
    </div>

    <p className="ai-method"><BarChart3 size={13} /> {d.method} Data volume: <b>{QUALITY[d.realDataQuality.level]}</b> ({d.realDataQuality.activeBookings} real bookings on {d.realDataQuality.distinctDays} days).</p>
  </div>;
}
