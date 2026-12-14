function createHome(store, controls) {
  'use strict';
  const { state } = store;
  const { el, esc, anchor, text, modal } = UI;
  const { dateKey, filterRows } = Recruitment;
  const reminders = createReminders(store);
  let recent = false;

  function opening(row, compact) {
    const { id, v } = row;
    const url = row.links[0]?.url || row.announcements[0]?.url;
    const code = v.内推码 ? `🎁 内推码：<b>${esc(v.内推码)}</b>` : '';
    const hide = `<button class="${compact ? 'd5-hide' : 'mini-btn no'}" data-opening="hide" title="不感兴趣，不再显示">🙅</button>`;
    if (compact) return `<div class="d5-item" data-rid="${esc(id)}">
      <div class="r1"><span class="nm">${esc(v.公司名称)}</span>${hide}</div>
      ${code ? `<div class="pos code-first">${code}</div>` : ''}
      <div class="pos">${esc(v.招聘岗位 || '—')}</div>
      <div class="bt"><span>${esc(v.批次)}</span><span>📍 ${esc(v.工作地点 || '—')}</span>${anchor(url, '去投递 →', 'go')}</div>
    </div>`;
    const { applied } = store.get(id);
    return `<div class="new-card" data-rid="${esc(id)}">
      <div class="nc-top"><div class="nc-name">${esc(v.公司名称)}</div>
        <div class="nc-date">${recent ? esc(v.更新日期) : '🆕 今日新开'}</div>
      </div>
      ${code ? `<div class="nc-code">${code}</div>` : ''}
      <div class="nc-batch">${esc(v.批次)}</div>
      <div class="nc-pos">${esc(v.招聘岗位)}</div>
      <div class="nc-meta"><span>📍 ${esc(v.工作地点 || '—')}</span><span>⏰ ${esc(v.招聘截止日期 || '—')}</span><span>🏭 ${esc(v.行业 || '—')}</span></div>
      <div class="nc-actions">
        ${anchor(url, '🚀 去投递', 'link-btn')}
        <button class="mini-btn ${applied ? 'done' : ''}" data-opening="apply">${applied ? '✅ 已投递' : '投递'}</button>
        ${hide}
      </div>
    </div>`;
  }

  function renderOpenings() {
    const today = dateKey();
    const start = dateKey(new Date(), -5);
    const hidden = new Set(state.hided);
    const week = filterRows(state.catalog.daily, state.track, { date: '7d' }, today);
    const visible = week.filter(row => !hidden.has(row.id));
    const newest = visible.filter(row => row.v.更新日期 === today);
    const count = newest.length;
    if (count) recent = false;
    text('todayBadge', '📅 今天：' + today);
    text('newCountBadge', `🆕 今日新开：${count} 家`);
    text('stNew', count);
    text('stNew7', `近7天新开 ${week.length} 家`);
    el('newTitle').innerHTML = `🆕 今日新开秋招 <span class="tag">${recent ? '近7天' : 'NEW'}</span>
      ${hidden.size ? `<button class="mini-btn" data-opening="restore">↩️ 恢复全部隐藏（${hidden.size}）</button>` : ''}`;
    const cards = recent ? visible.slice(0, 12) : newest;
    const extra = cards.slice(9);
    el('newGrid').innerHTML = cards.slice(0, 9).map(row => opening(row, false)).join('') ||
      `<div class="placeholder">${recent ? '近 7 天暂无新开公司' : '今日暂无新开公司'}
        ${!recent && visible.length ? '<br><button class="mini-btn" data-opening="recent">查看最近更新</button>' : ''}
      </div>`;
    if (extra.length) {
      el('newGrid').insertAdjacentHTML('beforeend', `<div class="more-wrap">
        <button class="more-btn" data-opening="more">🔽 查看更多（${extra.length} 家）</button>
        <div class="more-drawer" id="moreDrawer">${extra.map(row => opening(row, true)).join('')}</div>
      </div>`);
    }
    const previous = visible.filter(r => r.v.更新日期 >= start && r.v.更新日期 < today);
    const groups = new Map();
    for (const row of previous) {
      const day = row.v.更新日期;
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push(row);
    }
    const expanded = new Set([...el('d5List').querySelectorAll('.open')].map(group => group.dataset.day));
    text('d5Count', previous.length + ' 家');
    el('d5List').innerHTML = [...groups].map(([day, rows]) => `
      <div class="d5-group ${expanded.has(day) ? 'open' : ''}" data-day="${esc(day)}">
        <div class="d5-group-head" data-opening="group">
          <span class="arrow">▶</span> 📅 ${esc(day)}<span class="gc">${rows.length} 家</span>
        </div>
        <div class="d5-group-items">${rows.map(row => opening(row, true)).join('')}</div>
      </div>`).join('') || '<div class="d5-empty">近5天暂无新增公司</div>';
  }

  document.querySelector('.today-section').onclick = event => {
    const button = event.target.closest('[data-opening]');
    if (!button) return;
    const id = button.closest('[data-rid]')?.dataset.rid;
    switch (button.dataset.opening) {
      case 'apply': return controls.toggleApplied(id);
      case 'hide': return store.hide([...state.hided, id]);
      case 'restore': return store.hide([]);
      case 'recent': recent = true; return renderOpenings();
      case 'group': return button.parentElement.classList.toggle('open');
      case 'more': {
        const drawer = el('moreDrawer');
        const open = drawer.classList.toggle('open');
        button.textContent = (open ? '🔼 收起' : '🔽 查看更多') + `（${drawer.childElementCount} 家）`;
      }
    }
  };

  function renderProgress(stats, id) {
    const total = state.catalog.all.length;
    const pct = n => total ? Number((n / total * 100).toFixed(2)) : 0;
    text('stAppliedPct', pct(stats.applied) + '% 已投递率');
    text('stAssessPct', pct(stats.assessed) + '% 已测评率');
    text('stItvDetail', Recruitment.stages.slice(0, 4).map((name, i) => `${name} ${stats.totals[i]}`).join(' · '));
    text('tcCount', stats.applied);
    el('tcSub').innerHTML = `面试 ${stats.interviews.length} 场 · 已Offer ${stats.offered} 家<br>点击进入追踪管理`;
    reminders.render(stats);
    if (!id) renderOpenings();
    else {
      const card = [...el('newGrid').querySelectorAll('.new-card')].find(node => node.dataset.rid === id);
      if (card) card.outerHTML = opening(state.catalog.byId.get(id), false);
    }
  }

  function stamp() {
    const { main, daily } = state.catalog;
    text('dataTime', main ? `⏱ 数据更新：${window.QIUZHAO_DATA.generatedAt} · 本次检查 ${new Date().toLocaleTimeString('zh-CN')}（${main.title} ${daily.length} 家）`
      : '主表未加载，请刷新重试或运行「更新数据.bat」');
  }

  el('openGuide').onclick = () => modal('guideMask', true);
  const openResume = () => window.open('https://rxresu.me/dashboard/resumes', '_blank', 'noopener');
  if (Auth.isPrimary()) el('resumeCard').onclick = openResume;
  else {
    text('rsDomain', '管理你的个人简历');
    text('rsDesc', '可使用任意在线简历工具制作并导出 PDF。');
    text('rsBtn', '前往 rxresu.me →');
    el('rsBtn').onclick = openResume;
  }
  return { renderProgress, renderOpenings, stamp };
}
