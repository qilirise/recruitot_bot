// Generated from js/model.js. Run node scripts/build-miniapp.cjs to update.
// 数据模型不依赖 DOM，浏览器直接加载，Node 复用同一份代码测试。
const Recruitment = (() => {
  'use strict';

  const stages = ['一面', '二面', '三面', '四面', '群面', '终面'];
  const pad = n => String(n).padStart(2, '0');
  const newId = prefix => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  function linksOf(value) {
    if (Array.isArray(value)) return value.filter(item => item?.url);
    return typeof value === 'string' && value ? [{ text: value, url: value }] : [];
  }

  function dateKey(date = new Date(), offset = 0) {
    const d = new Date(date);
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function formatTime(time) {
    const d = new Date(time);
    if (!time || !Number.isFinite(d.getTime())) return '';
    return `${dateKey(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function entryRecord(entry) {
    // 旧版用 zh-CN 本地时间，新版用 ISO 时间。
    const created = new Date(entry.createdAt);
    return {
      id: entry.id, custom: true,
      v: {
        公司名称: entry.name, 招聘岗位: '自定义公司', 工作地点: '—',
        行业: '自定义', 批次: '自定义投递', 投递链接: linksOf(entry.url),
        更新日期: Number.isFinite(+created) ? dateKey(created) : '',
      },
    };
  }

  function createCatalog(data, secondary, entries = [], track = {}) {
    const tabs = data?.tabs || [];
    const main = tabs.find(t => t.tab === 'tvVDZj') || tabs[0];
    const byId = new Map();
    const byName = new Map();

    function add(record, daily = false) {
      const { id, v } = record;
      if (!id || !v || byId.has(id)) return;
      const name = String(v.公司名称 || '').trim();
      const search = [name, v.招聘岗位, v.工作地点, v.行业].join(' ').toLowerCase();
      const row = {
        ...record, daily, search,
        links: linksOf(v.投递链接 || v.投递链接or推文),
        announcements: linksOf(v.官方公告),
      };
      byId.set(id, row);
      if (name && !byName.has(name)) byName.set(name, row);
    }

    // 主表同一公司可以有多个批次，按原记录 ID 保留。总表沿用 s2_公司名。
    main?.records.forEach(r => add(r, true));
    for (const tab of tabs) {
      if (tab !== main) tab.records.forEach(r => add(r));
    }
    for (const v of secondary?.records || []) {
      const name = String(v.公司名称 || '').trim();
      const id = 's2_' + name;
      // 后来进入主表的公司仍应能查到旧投递。
      if (!name || (byName.has(name) && !track[id])) continue;
      add({ id, source: '2', v: {
        ...v, 公司名称: name, 招聘截止日期: v.截止日期,
        投递链接: v.投递方式,
      }});
    }
    entries.filter(e => e?.tracked).forEach(e => add(entryRecord(e)));

    const names = typeof Intl !== 'undefined' && Intl.Collator
      ? new Intl.Collator('zh-CN') : { compare: (a, b) => a.localeCompare(b) };
    const all = [...byId.values()].sort((a, b) =>
      Number(!!a.custom) - Number(!!b.custom) ||
      (b.v.更新日期 || '').localeCompare(a.v.更新日期 || '') ||
      names.compare(a.v.公司名称 || '', b.v.公司名称 || '')
    );
    const daily = all.filter(r => r.daily);
    const home = all.filter(r => r.daily || r.custom);
    return { main, daily, home, all, byId, byName };
  }

  // 旧版每次渲染都向 track 填入数千个默认对象。只跳过完全匹配的空记录，
  // 自定义公司的 applied:false 可能表示主动取消，不能删除。
  function compactTrack(raw, entries) {
    const customIds = new Set(entries.map(e => e?.id));
    const result = Object.create(null);
    for (const [id, st] of Object.entries(raw)) {
      if (!st || typeof st !== 'object' || Array.isArray(st)) continue;
      if (!customIds.has(id) && st.applied === false && st.assess === false &&
          st.offer === 'active' && st.itv && !Object.keys(st.itv).length &&
          Object.keys(st).length === 4) continue;
      result[id] = st;
    }
    return result;
  }

  function progress(track, row) {
    const st = track[row.id];
    return {
      applied: row.custom ? st?.applied !== false : false,
      assess: false, offer: 'active', ...st, itv: st?.itv || {},
    };
  }

  // 读兼容单链接/多链接两种旧格式，写时保留第一条的兼容字段。
  function assessments(st) {
    if (Array.isArray(st.assessList) && st.assessList.length) return st.assessList;
    const links = (Array.isArray(st.assessLinks) ? st.assessLinks : [st.assessLink]).filter(Boolean);
    if (!links.length && !st.assessDeadline) return [];
    return [{ id: 'a_legacy', links, deadline: st.assessDeadline || '', done: !!st.assess, createdAt: '' }];
  }

  function setAssessments(st, list) {
    const next = { ...st, assess: list.length > 0 && list.every(item => item.done) };
    for (const key of ['assessLink', 'assessLinks', 'assessDeadline', 'assessList']) delete next[key];
    if (list.length) next.assessList = list;
    if (list[0]?.links?.length) next.assessLinks = list[0].links;
    if (list[0]?.deadline) next.assessDeadline = list[0].deadline;
    return next;
  }

  function newAssessment(links, deadline) {
    return { id: newId('a'), links, deadline, done: false, createdAt: new Date().toISOString() };
  }

  function setInterview(st, stage, item) {
    const itv = { ...st.itv };
    if (item) itv[stage] = item;
    else delete itv[stage];
    return { ...st, itv };
  }

  function pending(item) {
    return item?.time && !item.done && Number.isFinite(+new Date(item.time));
  }

  function interviewing(st) {
    return stages.some((_, i) => pending(st.itv[i + 1]));
  }

  function filterRows(rows, track, filters, today = dateKey()) {
    const { query = '', date = 'all', industry = 'all', batch = 'all', status = 'all' } = filters;
    const from = date === 'today' ? today : dateKey(today + 'T12:00', date === '7d' ? -6 : -29);
    return rows.filter(row => {
      const { v } = row;
      if (query && !row.search.includes(query)) return false;
      if (date !== 'all' && !(v.更新日期 >= from && v.更新日期 <= today)) return false;
      if (industry !== 'all' && v.行业 !== industry) return false;
      if (batch !== 'all' && v.批次 !== batch) return false;
      if (status === 'all') return true;
      const st = progress(track, row);
      switch (status) {
        case 'notApplied': return !st.applied;
        case 'applied': return st.applied;
        case 'assessed': return st.assess;
        case 'interviewing': return interviewing(st);
        default: return st.offer === status;
      }
    });
  }

  // 仅遍历有个人进度的 ID 及自定义公司，统计和两个提醒列表共用这一遍。
  function summarize(catalog, track, entries) {
    const ids = new Set(Object.keys(track));
    entries.forEach(e => { if (e?.tracked) ids.add(e.id); });
    const result = {
      applied: 0, assessed: 0, interviewing: 0, offered: 0, rejected: 0,
      totals: stages.map(() => 0), tests: [], interviews: [],
    };
    for (const id of ids) {
      const row = catalog.byId.get(id);
      const st = progress(track, row || { id });
      if (row && st.applied) result.applied++;
      if (row && st.assess) result.assessed++;
      if (row && st.offer === 'offered') result.offered++;
      if (row && st.offer === 'rejected') result.rejected++;
      const name = row?.v.公司名称 || id;
      assessments(st).forEach((it, index, list) => {
        if (it.done || !(it.links?.length || it.deadline)) return;
        result.tests.push({ id, name, job: row?.v.招聘岗位 || '', it, no: index + 1, total: list.length });
      });
      const previous = result.interviews.length;
      stages.forEach((label, index) => {
        const stage = index + 1;
        const item = st.itv[stage];
        if (!item?.time || !Number.isFinite(+new Date(item.time))) return;
        result.totals[index]++;
        if (pending(item)) result.interviews.push({ id, name, stage, label, item });
      });
      if (row && previous !== result.interviews.length) result.interviewing++;
    }
    result.tests.sort((a, b) => (a.it.deadline || '9999').localeCompare(b.it.deadline || '9999'));
    result.interviews.sort((a, b) => new Date(a.item.time) - new Date(b.item.time));
    return result;
  }

  return {
    createCatalog, compactTrack, progress, assessments, setAssessments, newAssessment,
    setInterview, interviewing, stages, dateKey, formatTime, filterRows, summarize, newId,
  };
})();

if (typeof module !== 'undefined') module.exports = Recruitment;
