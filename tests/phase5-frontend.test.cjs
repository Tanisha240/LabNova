// Server-side render / export checks for Phase 5 UI (no browser). Run from project root:
// node --test tests/phase5-frontend.test.cjs
const test = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module'), fs = require('node:fs'), path = require('node:path');
const { transform } = require('sucrase');
const origLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (/(^|\/)lib\/api$/.test(request)) return { api: async () => ({ data: null }), money: (n) => `₹${Number(n || 0)}` };
  return origLoad.call(this, request, parent, ...rest);
};
Module._extensions['.jsx'] = (mod, filename) => mod._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', production: true, filePath: filename }).code, filename);
const origJs = Module._extensions['.js'];
Module._extensions['.js'] = (mod, filename) => (filename.includes(`${path.sep}src${path.sep}`) && !filename.includes('node_modules') ? mod._compile(transform(fs.readFileSync(filename, 'utf8'), { transforms: ['imports'], filePath: filename }).code, filename) : origJs(mod, filename));
const React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
const src = (p) => require(path.resolve(__dirname, '..', 'src', p));
const count = (html, re) => (html.match(re) || []).length;

test('StarRating renders static values and an accessible picker', () => {
  const { StarRating } = src('components/ui.jsx');
  const display = renderToStaticMarkup(React.createElement(StarRating, { value: 4 }));
  assert.match(display, /aria-label="4 out of 5 stars"/);
  assert.equal(count(display, /<svg/g), 5);
  const picker = renderToStaticMarkup(React.createElement(StarRating, { value: 3, onChange: () => {} }));
  assert.match(picker, /role="radiogroup"/);
  assert.equal(count(picker, /aria-pressed="true"/g), 1);
  assert.equal(count(picker, /<button/g), 5);
});

test('Pagination renders page info and navigation buttons', () => {
  const { Pagination } = src('components/ui.jsx');
  assert.equal(renderToStaticMarkup(React.createElement(Pagination, { page: 1, pages: 1, total: 0 })), '');
  const html = renderToStaticMarkup(React.createElement(Pagination, { page: 1, pages: 3, total: 42, onChange: () => {} }));
  assert.match(html, /Page 1 of 3/);
  assert.match(html, /42 results/);
  assert.match(html, /disabled=""/);
  assert.match(html, />Next</);
});

test('NotificationBell renders bell button with accessibility label', () => {
  const Bell = src('components/NotificationBell.jsx').default;
  const html = renderToStaticMarkup(React.createElement(Bell));
  assert.match(html, /aria-label="Notifications"/);
  assert.match(html, /aria-haspopup="true"/);
  assert.doesNotMatch(html, /nb-panel/);
});

test('owner and admin portals export all Phase 5 page components', () => {
  const owner = src('pages/Owner.jsx'), admin = src('pages/Admin.jsx');
  for (const name of ['OwnerOverview', 'OwnerLabs', 'OwnerBookings', 'OwnerReviews', 'MaintenancePage', 'Earnings']) assert.equal(typeof owner[name], 'function', name);
  for (const name of ['AdminOverview', 'AdminUsers', 'AdminLabs', 'AdminReviews', 'AdminBookings', 'AdminPayments', 'AdminInsurance', 'AdminMaintenance']) assert.equal(typeof admin[name], 'function', name);
});
