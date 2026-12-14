function createTable(store, controls, tracked) {
  'use strict';
  const { el, text, esc, modal, anchor, webUrl, toast } = UI;
  const { state } = store;
  const body = el('tableBody');
  const status = el(tracked ? 'filterStage' : 'filterStatus');
  const pageSize = 50;
  let page = 1;
  let results = [];

  function options(id, rows, key) {
    const select = el(id);
    const value = select.value;
    const values = new Set(rows.map(row => row.v[key]).filter(Boolean));
    const fragment = document.createDocumentFragment();
    for (const item of [...values].sort()) fragment.append(new Option(item, item));
    select.replaceChildren(select.options[0], fragment);
    select.value = values.has(value) ? value : 'all';
  }

  function collectFilters() {
    const rows = tracked ? state.catalog.all : state.catalog.home;
    options('filterIndustry', rows, '行业');
    if (!tracked) options('filterBatch', rows, '批次');
  }

  function renderRow(row) {
    const { v, id } = row;
    const today = Recruitment.dateKey();
    const isNew = v.更新日期 === today;
    const expired = /^20\d\d-\d\d-\d\d$/.test(v.招聘截止日期) && v.招聘截止日期 < today;
    const apply = row.links.map(u => anchor(u.url, '🔗 ' + (u.text || '投递'))).join('');
    const posts = row.announcements.map(u => anchor(u.url, '📄 官方公告')).join('');
    return `<tr class="${isNew ? 'row-new' : ''}" data-rid="${esc(id)}">
      <td>
        <div class="co-name">${esc(v.公司名称 || id)}
          ${row.custom || row.source === '2' ? `<span class="cust-tag">${row.custom ? '自定义' : '总表'}</span>` : ''}
          ${isNew ? '<span class="cust-tag new">NEW</span>' : ''}
        </div>
        <div class="co-sub">${v.更新日期 ? '更新于 ' + esc(v.更新日期) : ''}</div>
      </td>
      <td class="job-cell">${esc(v.招聘岗位 || '—')}</td>
      <td>
        ${v.行业 ? `<span class="ind-tag">🏭 ${esc(v.行业)}</span>` : ''}
        <div style="margin-top:4px;font-size:12px;color:var(--gray)">📍 ${esc(v.工作地点 || '—')}</div>
      </td>
      <td>
        ${v.批次 ? `<span class="batch-tag">${esc(v.批次)}</span>` : ''}
        <div class="deadline ${expired ? 'warn' : ''}">⏰ ${esc(v.招聘截止日期 || '—')}${expired ? ' ⚠️' : ''}</div>
      </td>
      <td>
        ${v.内推码 ? `<span class="code-chip code-first-row">🎁 内推码：${esc(v.内推码)}</span>` : ''}
        <div class="url-list">${apply + posts || '—'}</div>
      </td>
      <td>${controls.render(store.get(id))}</td>
    </tr>`;
  }

  function paginate(pages) {
    const pager = el('pager');
    pager.replaceChildren();
    if (pages < 2) return;
    function button(label, target, disabled) {
      const btn = document.createElement('button');
      btn.textContent = label;
      btn.disabled = disabled;
      if (label === page) btn.className = 'active';
      btn.onclick = () => {
        page = target;
        draw(true);
      };
      pager.append(btn);
    }
    button('«', 1, page === 1);
    button('‹', page - 1, page === 1);
    let last = 0;
    for (let i = 1; i <= pages; i++) {
      if (i !== 1 && i !== pages && Math.abs(page - i) > 2) continue;
      if (i - last > 1) pager.append('…');
      button(i, i, false);
      last = i;
    }
    button('›', page + 1, page === pages);
    button('»', pages, page === pages);
    pager.insertAdjacentHTML('beforeend', `<span class="pg-info">第 ${page}/${pages} 页</span>`);
  }

  function draw(resetScroll) {
    const pages = Math.ceil(results.length / pageSize);
    page = Math.max(1, Math.min(page, pages));
    paginate(pages);
    if (resetScroll) body.closest('.table-scroll').scrollTop = 0;
    if (results.length) {
      const start = (page - 1) * pageSize;
      body.innerHTML = results.slice(start, start + pageSize).map(renderRow).join('');
      return;
    }
    const hint = tracked && !el('searchInput').value.trim()
      ? '没有符合条件的已投递公司，输入关键词可搜索全库。'
      : '没有符合条件的公司';
    body.innerHTML = `<tr><td colspan="6"><div class="empty"><div class="big">🔍</div>
      ${hint}<br><br><button class="mini-btn" id="createEntry">➕ 创建投递公司</button>
    </div></td></tr>`;
    el('createEntry').onclick = () => {
      el('entryName').value = el('searchInput').value.trim();
      el('entryUrl').value = '';
      modal('entryModal', true);
      el('entryName').focus();
    };
  }

  function filter(reset = true) {
    const query = el('searchInput').value.trim().toLowerCase();
    const rows = tracked ? state.catalog.all : state.catalog.home;
    const filters = {
      query, industry: el('filterIndustry').value, status: status.value,
      date: el('filterDate')?.value, batch: el('filterBatch')?.value,
    };
    const source = tracked && !query
      ? rows.filter(row => state.track[row.id]?.applied || (row.custom && store.get(row.id).applied))
      : rows;
    results = Recruitment.filterRows(source, state.track, filters);
    text('countNote', tracked
      ? `当前显示 ${results.length} / ${source.length} 家${query ? '（搜索全库）' : ''}`
      : `共 ${results.length} 家公司`);
    if (reset) page = 1;
    draw(reset);
  }

  function update(id) {
    if (!id) collectFilters();
    if (!id || status.value !== 'all' || (tracked && !el('searchInput').value.trim())) {
      filter(false);
      return;
    }
    // 没有状态筛选时只更新受影响的行，保留分页、滚动条和其他行的输入。
    const tr = [...body.rows].find(row => row.dataset.rid === id);
    if (tr) tr.outerHTML = renderRow(state.catalog.byId.get(id));
  }

  el('saveEntry').onclick = () => {
    const name = el('entryName').value.trim();
    const input = el('entryUrl').value.trim();
    if (!name) return toast('请填写公司名称');
    const url = webUrl(/^[a-z]+:/i.test(input) ? input : 'https://' + input);
    if (!url) return toast('请填写有效的官网链接');
    if (state.entries.some(e => e.name === name)) return toast('该公司已存在自定义列表中');
    const entry = store.createEntry(name, url);
    if (store.save(entry.id, { ...store.get(entry.id), applied: true }, entry)) {
      modal('entryModal', false);
      toast('已创建投递公司：' + name);
    }
  };

  let timer;
  el('searchInput').oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(filter, 120);
  };
  const selects = document.querySelectorAll('.filters select');
  selects.forEach(select => { select.onchange = () => filter(); });
  if (!tracked) el('btnReset').onclick = () => {
    el('searchInput').value = '';
    selects.forEach(select => { select.value = 'all'; });
    filter();
  };
  return { update };
}
