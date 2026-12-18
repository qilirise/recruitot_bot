// 仅在打开「薪资参考」时构建当前页，刷新数据时保留搜索词和已展开的条数。
const renderSalary = (() => {
  'use strict';
  const { el, esc, icon } = UI;
  const batchSize = 12;
  const tabs = {
    salary: { key: 'list', query: '', limit: batchSize, row: salaryCard },
    jobs: { key: 'jobs', query: '', limit: batchSize, row: workCard },
  };
  let active = tabs.salary;

  function cardTitle(name, city) {
    return `<div class="os-title"><h2>${esc(name || '未注明公司')}</h2>
      ${city ? `<span>${esc(city)}</span>` : ''}</div>`;
  }

  function salaryCard(item) {
    const salary = String(item.salary || '未注明薪资').trim();
    const meta = [item.salarytype, item.xueli, item.hangye?.replaceAll('|', ' / ')].filter(Boolean);
    return `<article class="os-card">
      ${cardTitle(item.company, item.city)}
      <p class="os-role">${esc(item.position || '未注明岗位')}</p>
      <strong class="os-amount${salary.length > 20 ? ' long' : ''}">${esc(salary)}</strong>
      ${item.remark ? `<p class="os-notes">${esc(item.remark)}</p>` : ''}
      <div class="os-meta">${esc(meta.join(' · '))}</div>
    </article>`;
  }

  function workCard(item) {
    // 标题常重复正文中的城市和部门。只移除能在正文中找到的字段，其他内容保留。
    const lines = (item.topic_content || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    let title = item.topic_title || '';
    let city = '';
    if (lines[0]?.startsWith('所在城市：')) {
      city = lines.shift().slice(5).trim();
      if (title.startsWith(city + 'WLB-')) title = title.slice(city.length + 4);
      else if (title.startsWith(city + '-')) title = title.slice(city.length + 1);
    }
    const industry = lines[0]?.startsWith('所在行业：') ? lines.shift().slice(5).trim() : '';
    const dept = lines[0]?.replace(/^所[在属]部门：/, '').trim();
    if (dept && title.endsWith('-' + dept)) {
      lines.shift();
      if (dept === '全部') title = title.slice(0, -dept.length - 1);
    }
    const notes = lines.join('\n').replace(/^推荐理由：/, '');
    return `<article class="os-job">
      ${cardTitle(title, city)}
      <p class="os-role">${esc(industry.replaceAll('|', ' / '))}</p>
      <p class="os-notes">${esc(notes)}</p>
      <div class="os-meta">赞同 ${esc(item.like_count ?? 0)}　不赞同 ${esc(item.dislike_count ?? 0)}　浏览 ${esc(item.topic_view_count ?? 0)}</div>
    </article>`;
  }

  function show() {
    const data = window.OFFERSHOW_DATA || {};
    const rows = data[active.key] || [];
    const query = active.query.trim().toLowerCase();
    const matches = query ? rows.filter(item => {
      const fields = active === tabs.jobs ? [item.topic_title, item.topic_content]
        : [item.company, item.position, item.city, item.xueli, item.hangye, item.salarytype];
      return fields.join(' ').toLowerCase().includes(query);
    }) : rows;
    const visible = matches.slice(0, active.limit);
    const remaining = matches.length - visible.length;
    el('osList').innerHTML = visible.map(active.row).join('') ||
      `<p class="os-empty">${rows.length ? '没有匹配的内容，试试其他关键词。' : '暂无数据，请稍后刷新。'}</p>`;
    el('osCount').textContent = data.list?.length || 0;
    el('osJobsCount').textContent = data.jobs?.length || 0;
    el('osUpdated').textContent = data.generatedAt ? '更新于 ' + data.generatedAt.slice(0, 16) : '';
    el('osMore').hidden = !remaining;
    el('osMore').textContent = `查看更多（剩余 ${remaining} 条）`;
    el('osStatus').textContent = `显示 ${visible.length} 条，共 ${matches.length} 条`;
  }

  function switchTab(tab) {
    active = tab;
    const jobs = tab === tabs.jobs;
    el('osSalaryTab').setAttribute('aria-pressed', !jobs);
    el('osJobsTab').setAttribute('aria-pressed', jobs);
    el('osSearch').value = tab.query;
    el('osSearch').placeholder = jobs ? '搜索公司、城市或部门' : '搜索公司、岗位或城市';
    show();
  }

  return function renderSalary() {
    const view = el('salaryView');
    if (view.hidden) return;
    if (el('osList')) return show();
    view.innerHTML = `
      <div class="os-intro">
        <div><h1>薪资参考</h1><p>来自求职者的分享，薪资按原文展示。</p></div>
        <div class="os-source"><span id="osUpdated"></span>
          <a href="https://offershow.cn" target="_blank" rel="noopener">OfferShow ${icon('arrowUpRight')}</a>
        </div>
      </div>
      <div class="os-toolbar">
        <div class="os-tabs" role="group" aria-label="信息类型">
          <button id="osSalaryTab">薪资分享 <span id="osCount"></span></button>
          <button id="osJobsTab">WLB / 955 <span id="osJobsCount"></span></button>
        </div>
        <label class="os-search">${icon('search')}<input id="osSearch" type="search" aria-label="搜索当前分类"></label>
      </div>
      <span class="os-visually-hidden" id="osStatus" role="status"></span>
      <div id="osList"></div>
      <button id="osMore" hidden>查看更多</button>`;
    el('osSalaryTab').onclick = () => switchTab(tabs.salary);
    el('osJobsTab').onclick = () => switchTab(tabs.jobs);
    el('osSearch').oninput = event => {
      active.query = event.target.value;
      active.limit = batchSize;
      show();
    };
    el('osMore').onclick = () => {
      active.limit += batchSize;
      show();
    };
    switchTab(active);
  };
})();
