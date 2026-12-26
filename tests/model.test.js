const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createCatalog, compactTrack, progress, assessments, setAssessments, filterRows,
  setInterview, summarize, dateKey, formatTime,
} = require('../js/model');

const daily = [
  { id: 'b', v: { 公司名称: '甲', 招聘岗位: 'Python 工程师', 更新日期: '2026-12-08' } },
  { id: 'a', v: { 公司名称: '甲', 招聘岗位: '测试', 更新日期: '2026-12-14', 行业: '软件' } },
  { id: 'c', v: { 公司名称: '乙', 工作地点: '杭州', 更新日期: '2026-12-07' } },
  { id: 'd', v: { 公司名称: '未来', 更新日期: '2026-12-15' } },
];
const data = { tabs: [
  { tab: 'tTNjGc', records: [{ id: 'ref', v: { 公司名称: '内推' } }] },
  { tab: 'tvVDZj', records: daily },
] };
const secondary = { records: [{ 公司名称: ' 甲 ' }, { 公司名称: '丙' }, { 公司名称: '丙' }] };
const entries = [{ id: 'e', tracked: true, name: '自定义', createdAt: '2026/1/8 10:00:00' }];
const defaults = { applied: false, assess: false, itv: {}, offer: 'active' };
const catalog = createCatalog(data, secondary, entries);

test('保留主表同名不同批次，总表同名只加入一次，自定义记录排在最后', () => {
  assert.deepEqual(catalog.home.map(r => r.id), ['d', 'a', 'b', 'c', 'e']);
  assert.equal(catalog.all.length, 7);
  assert.equal(catalog.byName.get('丙').id, 's2_丙');
  assert.equal(catalog.byId.get('e').v.更新日期, '2026-01-08');
  assert.equal(catalog.byId.has('s2_甲'), false);
  const tracked = createCatalog(data, secondary, entries, { 's2_甲': { applied: true } });
  assert.ok(tracked.byId.has('s2_甲'));
  assert.equal(tracked.byName.get('甲').daily, true);
});

test('筛选、统计和渲染读取均不创建个人记录', () => {
  const track = {};
  const filter = options => filterRows(catalog.all, track, options, '2026-12-14').map(r => r.id);
  assert.deepEqual(filter({ date: '7d' }), ['a', 'b']);
  assert.deepEqual(filter({ date: 'today', industry: '软件' }), ['a']);
  assert.deepEqual(filter({ query: 'python', status: 'notApplied' }), ['b']);
  assert.deepEqual(filter({ query: '杭州' }), ['c']);
  catalog.all.forEach(row => progress(track, row));
  summarize(catalog, track, entries);
  assert.deepEqual(track, {});
});

test('压缩只移除空默认记录，保留取消投递的自定义公司与未知扩展字段', () => {
  const track = compactTrack({ a: defaults, e: defaults, c: { ...defaults, source: 'legacy' } }, entries);
  assert.deepEqual(Object.keys(track), ['e', 'c']);
  assert.equal(summarize(catalog, track, entries).applied, 0);
  assert.equal(summarize(catalog, {}, entries).applied, 1);
});

test('旧测评升级为多条后独立完成，删除首项会同步旧版字段', () => {
  const old = { assessLink: 'https://one.example', assessDeadline: '2026-12-15', assess: true };
  const item = { id: 'two', links: ['https://two.example'], deadline: '2026-12-16', done: false };
  const next = setAssessments(old, [...assessments(old), item]);
  assert.equal(next.assess, false);
  assert.deepEqual(next.assessLinks, [old.assessLink]);
  assert.equal(next.assessList[0].done, true);
  const stats = summarize(catalog, { 's2_丙': next }, entries);
  assert.equal(stats.tests.length, 1);
  assert.equal(stats.tests[0].name, '丙');
  assert.equal(stats.tests[0].no, 2);
  const last = setAssessments(next, [{ ...item, done: true }]);
  assert.equal(last.assess, true);
  assert.equal(last.assessDeadline, item.deadline);
  assert.deepEqual(setAssessments(last, []), { assess: false });
});

test('面试按场次统计，完成和清除后筛选、提醒、统计一致', () => {
  const track = { e: setInterview({ ...defaults, applied: true }, 6, { time: 500 }) };
  track.e = setInterview(track.e, 4, { time: 300 });
  const stats = () => summarize(catalog, track, entries);
  assert.deepEqual(stats().interviews.map(i => i.label), ['四面', '终面']);
  assert.equal(stats().interviews[0].name, '自定义');
  assert.equal(stats().interviewing, 1);
  track.e = setInterview(track.e, 4, { time: 300, done: true });
  track.e = setInterview(track.e, 6, null);
  assert.equal(stats().interviews.length, 0);
  assert.equal(stats().interviewing, 0);
  assert.equal(stats().totals[3], 1);
  assert.equal(filterRows(catalog.all, track, { status: 'interviewing' }).length, 0);
  assert.equal(dateKey(new Date(2026, 0, 1), -1), '2025-12-31');
  assert.equal(formatTime(new Date(2026, 0, 1, 2, 3)), '2026-01-01 02:03');
});
