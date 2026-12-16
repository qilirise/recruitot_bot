const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('网页按本地日历跨年更新日期和届别，唤醒后校准，始终保留两位数', () => {
  const labels = [{}, {}];
  const badge = {};
  let shown, rollover, delay;
  let now = new Date(2026, 11, 31, 23, 59, 59);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/calendar.js'), 'utf8'), {
    Date: class extends Date {
      constructor(value = now) { super(value); }
    },
    document: {
      getElementById: id => id === 'todayBadge' && badge,
      querySelectorAll: selector => selector === '[data-cohort]' ? labels : [],
      addEventListener(type, listener) { if (type === 'visibilitychange') shown = listener; },
    },
    clearTimeout() {},
    setTimeout(fn, ms) { rollover = fn; delay = ms; },
  });
  assert.equal(delay, 1000);
  assert.match(badge.textContent, /^2026年12月31日/);
  assert.deepEqual(labels.map(el => el.textContent), ['27 届', '27 届']);
  now = new Date(2027, 0, 1);
  rollover();
  assert.match(badge.textContent, /^2027年1月1日/);
  assert.deepEqual(labels.map(el => el.textContent), ['28 届', '28 届']);
  now = new Date(2099, 0, 1);
  shown();
  assert.equal(labels[0].textContent, '00 届');
});
