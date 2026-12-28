// Server-side render checks (no browser). Run from the project root:  node --test tests/phase4-frontend.test.cjs
const test = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module'), fs = require('node:fs'), path = require('node:path');
const { transform } = require('sucrase');
const origLoad = Module._load;
Module._load = function (request, parent, ...rest) { if (/(^|\/)lib\/api$/.test(request)) return { api: async () => ({ data: null }) }; return origLoad.call(this, request, parent, ...rest); };
Module._extensions['.jsx'] = (mod, filename) => mod._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', production: true, filePath: filename }).code, filename);
const origJs = Module._extensions['.js'];
Module._extensions['.js'] = (mod, filename) => (filename.includes(`${path.sep}src${path.sep}`) && !filename.includes('node_modules') ? mod._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['imports'], filePath: filename }).code, filename) : origJs(mod, filename));
const React = require('react'), { renderToStaticMarkup } = require('react-dom/server'), { MemoryRouter } = require('react-router-dom');
const src = (p) => require(path.resolve(__dirname, '..', 'src', p));
const count = (html, re) => (html.match(re) || []).length;

async function payload(demo) {
  const { buildAnalytics } = await import('../backend/src/services/analytics.js'), { generateSampleBookings, SAMPLE_LABS } = await import('../backend/src/data/sampleData.js');
  const today = '2026-12-17', a = buildAnalytics({ bookings: generateSampleBookings(today), labs: SAMPLE_LABS, today, nowTime: '11:00' });
  return { source: demo ? 'sample' : 'real', isDemo: demo, forecastReliable: !demo, realDataQuality: { ...a.quality, level: demo ? 'insufficient' : a.quality.level, activeBookings: demo ? 3 : a.quality.activeBookings, distinctDays: demo ? 2 : a.quality.distinctDays },
    notice: demo ? 'DEMO DATA: not enough real history' : null, today, ...a };
}
test('DemandView (demo) renders labelled demo content and correct chart data', async () => {
  const d = await payload(true), DemandView = src('features/ai/analytics/DemandView.jsx').default;
  const html = renderToStaticMarkup(React.createElement(DemandView, { data: d }));
  assert.match(html, /DEMO PREDICTION/); assert.match(html, /\(DEMO\)/);
  assert.match(html, new RegExp(`>${d.totals.allBookings}<`)); assert.match(html, new RegExp(`>${d.utilization.percent}%<`));
  assert.equal(count(html, /class="ai-fc /g), 14);
  assert.equal(count(html, /<circle cx="[\d.]+" cy="[\d.]+" r="3.2"/g), 30); // 30 daily points
  assert.equal(count(html, /<rect x=/g) >= 7 + 1, true); // weekday bars (7) + hour bars
  assert.match(html, /not by an AI model/); assert.match(html, /not a machine-learning model/); assert.doesNotMatch(html, /accuracy: ?\d/i);
  d.byWeekday.forEach((w) => assert.ok(html.includes(`${w.full}: ${w.value}`), w.full));
  d.capacity.forEach((c) => assert.ok(html.includes(c.name)));
});
test('DemandView (real data) shows no demo banner', async () => {
  const html = renderToStaticMarkup(React.createElement(src('features/ai/analytics/DemandView.jsx').default, { data: await payload(false) }));
  assert.doesNotMatch(html, /DEMO PREDICTION/); assert.doesNotMatch(html, /\(DEMO\)/);
});
test('charts handle empty and zero data', () => {
  const { LineChart, BarChart, DoughnutChart } = src('features/ai/analytics/charts.jsx');
  for (const el of [React.createElement(LineChart, { data: [] }), React.createElement(BarChart, { data: [] }), React.createElement(LineChart, { data: [{ label: 'a', value: 0 }] }), React.createElement(BarChart, { data: [{ label: 'a', value: 0 }], highlightTop: 2 }), React.createElement(DoughnutChart, { percent: 0 }), React.createElement(DoughnutChart, { percent: 250 })]) assert.doesNotMatch(renderToStaticMarkup(el), /NaN|Infinity/);
  assert.match(renderToStaticMarkup(React.createElement(DoughnutChart, { percent: 250 })), />100%</);
});
test('ChatWidget: closed shows no floating assistant button; open shows all required parts', () => {
  const W = src('features/ai/chatbot/ChatWidget.jsx').default, wrap = (p) => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(W, p)));
  const closed = wrap({}); assert.doesNotMatch(closed, /cb-fab|Open chat assistant|cb-window/);
  const open = wrap({ defaultOpen: true });
  for (const re of [/role="dialog"/, /Hi! I am the LabNova assistant/, /aria-label="Clear conversation"/, /aria-label="Close chat"/, /aria-label="Type your message"/, /aria-label="Send message"/, /How do I book a lab\?/, /Not an AI model/, /Demo assistant|Ask me anything/]) assert.match(open, re);
  assert.equal(count(open, /<div class="cb-suggest">.*?<\/div>/gs), 1); assert.equal(count(open, /<button[^>]*>(How do I|Find labs|How much|What is the|Show my)/g), 5);
});
test('AiInsights picks the right portal by role', () => {
  const P = src('pages/AiInsights.jsx').default, r = (role) => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(P, { role })));
  assert.match(r('owner'), /Demand prediction/); assert.match(r('admin'), /Platform analytics/); assert.match(r('user'), /Smart lab suggestions/); assert.match(r(null), /log in/);
  assert.doesNotMatch(r('user'), /Demand prediction/);
});
