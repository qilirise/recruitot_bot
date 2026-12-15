function createTable(store, controls, tracked) {
  'use strict';
  const { el, text, esc, modal, anchor, webUrl, toast, icon } = UI;
  const { state } = store;
  const pageSize = 12;
  let page = 1;
  let results = [];

  function select(id, label, options = {}) {
    return `<label class="select"><select id="${id}" aria-label="${label}">
      <option value="all">${label}</option>
      ${Object.entries(options).map(([key, name]) => `<option value="${key}">${name}</option>`).join('')}
    </select>${icon('down')}</label>`;
  }

  const statuses = { assessed: '已测评', interviewing: '面试中', offered: '已获 Offer', rejected: '未通过' };
  el('registry').innerHTML = `<div class="panel-title">
      <h2>${tracked ? '投递记录' : '招聘机会'}<span id="countNote" role="status"></span></h2>
      ${tracked ? '' : `<button id="manualRefresh" title="刷新招聘数据"><span id="dataTime"></span>${icon('refresh')}</button>`}
    </div>
    <div class="filters">
      <label class="search">${icon('search')}<input type="search" id="searchInput" aria-label="搜索公司、岗位或城市"
        placeholder="${tracked ? '在投递记录中搜索' : '搜索公司、岗位或城市'}"></label>
      ${tracked ? '' : select('filterDate', '全部时间', { today: '今日新开', '7d': '近 7 天', '30d': '近 30 天' })}
      ${select('filterIndustry', '全部行业')}
      ${select('filterBatch', '全部批次')}
      ${tracked ? select('filterStage', '已投递', statuses)
        : select('filterStatus', '投递状态', { notApplied: '未投递', applied: '已投递', ...statuses })}
      <button id="btnReset">重置</button>
    </div>
    <button data-opening="restore" hidden></button>
    <table aria-label="${tracked ? '投递记录' : '招聘机会'}"><tbody id="tableBody"></tbody></table>
    <div id="pager" aria-label="分页"></div>`;
  const body = el('tableBody');
  const status = el(tracked ? 'filterStage' : 'filterStatus');
  const restore = document.querySelector('[data-opening=restore]');
  const search = el('searchInput');
  const selects = document.querySelectorAll('.filters select');

  function options(id, key) {
    const select = el(id);
    const value = select.value;
    const values = new Set(state.catalog.all.map(row => row.v[key]).filter(Boolean));
    const fragment = document.createDocumentFragment();
    for (const item of [...values].sort()) fragment.append(new Option(item, item));
    select.replaceChildren(select.options[0], fragment);
    select.value = values.has(value) ? value : 'all';
  }

  function renderRow(row) {
    const { v, id } = row;
    const name = v.公司名称 || id;
    const st = store.get(id);
    const url = row.links.find(u => webUrl(u.url))?.url;
    const location = [v.工作地点, v.行业?.split('/')[0]].filter(value => value && value !== '—').join(' · ');
    const deadline = UI.deadline(v.招聘截止日期);
    const expired = /^20\d\d-\d\d-\d\d$/.test(deadline) && deadline < Recruitment.dateKey();
    const info = tracked ? controls.label(st) : v.批次;
    const batch = info ? `<span class="batch">${esc(info)}</span>` : '';
    const time = deadline || (v.更新日期 ? v.更新日期 + ' 更新' : '');
    const apply = !tracked && anchor(url, '去投递', 'visit');
    return `<tr data-rid="${esc(id)}">
      <td class="company">
        <div class="identity">${UI.monogram(name)}<div>
          <button class="co-name" title="${esc(name)}" data-info>${esc(name)}</button>
          <div class="co-sub">${location ? icon('pin') + esc(location) : esc(v.批次 || '地点待定')}</div>
        </div></div>
      </td>
      <td class="role"><div title="${esc(v.招聘岗位)}">${esc(v.招聘岗位 || '岗位详见招聘公告')}</div>
        <div class="meta">${batch}${time ? `<span class="deadline ${expired ? 'expired' : ''}">${icon('clock')}${esc(time)}${expired ? ' 已截止' : ''}</span>` : ''}</div>
      </td>
      <td class="actions"><div>
        ${apply || `<button data-info class="visit">${tracked ? '管理进度' : '查看详情'}</button>`}
        ${tracked ? '' : `<button class="mark" aria-pressed="${st.applied}" data-action="apply" title="${st.applied ? '取消投递标记' : '标记为已投递'}">
          ${icon('checked')}${st.applied ? '已投递' : '标记投递'}
        </button>`}
        ${apply ? `<button class="open-detail" aria-label="查看详情" data-info>${icon('right')}</button>` : ''}
      </div></td>
    </tr>`;
  }

  function paginate(pages) {
    const pager = el('pager');
    pager.replaceChildren();
    if (pages < 2) return;
    function button(label, target, disabled = false) {
      const btn = document.createElement('button');
      btn.textContent = label;
      btn.disabled = disabled;
      if (label === page) {
        btn.className = 'active';
        btn.setAttribute('aria-current', 'page');
      }
      btn.onclick = () => {
        page = target;
        draw();
        el('registry').scrollIntoView({ block: 'start' });
      };
      pager.append(btn);
    }
    button('上一页', page - 1, page === 1);
    const numbers = new Set([1, page - 1, page, page + 1, pages]);
    let last = 0;
    for (const i of numbers) {
      if (i < 1 || i > pages) continue;
      if (i - last > 1) pager.append('…');
      button(i, i);
      last = i;
    }
    button('下一页', page + 1, page === pages);
  }

  function draw() {
    const pages = Math.ceil(results.length / pageSize);
    page = Math.max(1, Math.min(page, pages));
    paginate(pages);
    if (results.length) {
      const start = (page - 1) * pageSize;
      body.innerHTML = results.slice(start, start + pageSize).map(renderRow).join('');
      return;
    }
    body.innerHTML = `<tr><td class="empty">${icon('search')}
      <p>${tracked ? '暂无符合条件的投递记录' : '没有找到匹配的招聘机会'}</p>
      ${tracked ? '<a href="index.html">去看招聘机会</a>' : '<button id="createEntry">新增投递</button>'}
    </td></tr>`;
  }

  function filter(reset = true) {
    const query = search.value.trim().toLowerCase();
    const date = el('filterDate')?.value;
    // 日历仅统计主表新增。总表的推断日期不用于近期筛选。
    const { catalog, track, hided } = state;
    const personal = status.value !== 'all' && status.value !== 'notApplied';
    let rows = tracked || query || personal ? catalog.all : catalog.home;
    if (!tracked && date !== 'all') rows = catalog.daily;
    const hidden = new Set(hided);
    const filters = {
      query, industry: el('filterIndustry').value, date, batch: el('filterBatch').value,
      status: tracked && status.value === 'all' ? 'applied' : status.value,
    };
    results = Recruitment.filterRows(rows, track, filters);
    if (!tracked && hidden.size) results = results.filter(row => !hidden.has(row.id));
    text('countNote', results.length.toLocaleString('zh-CN'));
    restore.hidden = tracked || !hidden.size;
    restore.textContent = `恢复已隐藏的 ${hidden.size} 条记录`;
    el('btnReset').disabled = !query && [...selects].every(select => select.value === 'all');
    if (reset) page = 1;
    draw();
  }

  function update(id) {
    if (!id) {
      options('filterIndustry', '行业');
      options('filterBatch', '批次');
    }
    if (!id || status.value !== 'all' || tracked) return filter(false);
    const tr = [...body.rows].find(row => row.dataset.rid === id);
    if (tr) tr.outerHTML = renderRow(state.catalog.byId.get(id));
  }

  document.addEventListener('click', e => {
    if (!e.target.closest('#createEntry')) return;
    el('entryName').value = search.value.trim();
    el('entryUrl').value = '';
    modal('entryModal', true);
    el('entryName').focus();
  });
  el('saveEntry').onclick = () => {
    const name = el('entryName').value.trim();
    const input = el('entryUrl').value.trim();
    if (!name) return toast('请填写公司名称');
    const url = input && webUrl(/^[a-z]+:/i.test(input) ? input : 'https://' + input);
    if (input && !url) return toast('请填写有效的投递链接');
    if (state.entries.some(e => e.name === name)) return toast('该公司已在自定义列表中');
    const entry = store.createEntry(name, url);
    if (store.save(entry.id, { ...store.get(entry.id), applied: true }, entry)) {
      modal('entryModal', false);
      reset(name);
      toast('已保存投递');
    }
  };

  body.onclick = e => {
    const id = e.target.closest('[data-rid]')?.dataset.rid;
    if (!id || e.target.closest('a')) return;
    if (e.target.closest('[data-action=apply]')) controls.toggleApplied(id);
    else controls.open(id);
  };
  restore.onclick = () => store.hide([]);
  let timer;
  search.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(filter, 120);
  };
  function reset(query = '') {
    search.value = query;
    selects.forEach(select => { select.value = 'all'; });
    change();
  }
  function change() {
    if (tracked) history.replaceState(null, '', status.value === 'all' ? location.href.split('#')[0] : '#' + status.value);
    filter();
  }
  selects.forEach(select => { select.onchange = change; });
  el('btnReset').onclick = () => reset();
  if (tracked) {
    function stage() {
      const key = location.hash.slice(1);
      status.value = Object.hasOwn(statuses, key) ? key : 'all';
    }
    stage();
    window.addEventListener('hashchange', () => { stage(); filter(); });
  }
  return { update };
}
