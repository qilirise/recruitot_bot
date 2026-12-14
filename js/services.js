// 仅首页使用的外部数据和云同步控件。
function setupCloud(store) {
  'use strict';
  const { el, text, modal, toast } = UI;
  const bind = el('cloudBind');
  const pull = el('cloudPullNow');

  function status() {
    const cfg = Cloud.status();
    text('cloudStatus', cfg.bound
      ? `已绑定 ${cfg.user} · ${cfg.conflict ? '多设备数据冲突，已暂停上传' : cfg.needsPull ? '请拉取已有云端数据后启用上传' : cfg.pending ? '等待上传' : '上次同步 ' + cfg.syncAt}`
      : '未绑定云同步，数据仅存本机浏览器。');
    pull.disabled = !cfg.bound;
    el('cloudUnbind').disabled = !cfg.bound;
  }

  async function download() {
    const { track, entries, hided } = store.state;
    if ((Object.keys(track).length || entries.length || hided.length) &&
        !confirm('拉取将以云端数据覆盖本地对应的投递、公司和隐藏记录。确定继续吗？')) {
      return status();
    }
    pull.disabled = true;
    try {
      const result = await Cloud.pull(false);
      if (!result.ok) return toast('拉取失败：' + result.msg);
      if (result.changed) store.syncLocal();
      toast('已同步云端数据');
    } finally {
      status();
    }
  }

  el('openCloudModal').onclick = () => {
    modal('cloudModal', true);
    status();
  };
  bind.onclick = async () => {
    bind.disabled = true;
    try {
      const result = await Cloud.bind(el('cloudTokenInput').value.trim());
      if (!result.ok) return toast('绑定失败：' + result.msg);
      el('cloudTokenInput').value = '';
      if (result.existing) await download();
      else toast('已绑定并上传本地数据');
    } finally {
      bind.disabled = false;
      status();
    }
  };
  pull.onclick = download;
  el('cloudUnbind').onclick = () => {
    if (!confirm('解除绑定后会保留本地和云端数据。确定继续吗？')) return;
    toast(Cloud.unbind() ? '已解除云同步' : '解除失败');
    status();
  };
}

function setupOfferShow() {
  'use strict';
  const { el, text, esc, anchor } = UI;
  const details = anchor('https://offershow.cn', '查看详情 →', 'os-go');

  function salaries() {
    const data = window.OFFERSHOW_DATA;
    const list = data?.list || [];
    const query = el('osSearch').value.trim().toLowerCase();
    text('osCount', data?.total ?? list.length);
    const matches = list.filter(it => !query || [it.company, it.position].join(' ').toLowerCase().includes(query));
    el('osGrid').innerHTML = matches.map(it => `<div class="os-card">
      <div class="c1"><span class="nm">${esc(it.company)}</span>${it.score ? `<span class="sc">评分 ${esc(it.score)}</span>` : ''}${details}</div>
      <div class="sal">💰 ${esc(it.salary)}</div>
      <div class="pos">${esc(it.position)}${it.salarytype ? ' · ' + esc(it.salarytype) : ''}</div>
      <div class="meta"><span>📍 ${esc(it.city || '—')}</span><span>🎓 ${esc(it.xueli || '—')}</span>
        <span>🏭 ${esc(it.hangye || '—')}</span><span>👥 ${esc(it.number)}</span></div>
      ${it.remark ? `<div class="remark" title="${esc(it.remark)}">${esc(it.remark)}</div>` : ''}
    </div>`).join('') || `<div class="os-empty">${list.length ? '未找到匹配的薪资信息' : '暂无 OfferShow 数据'}</div>`;
  }

  function render() {
    salaries();
    const jobs = window.OFFERSHOW_DATA?.jobs || [];
    text('osJobsCount', window.OFFERSHOW_DATA?.jobsTotal ?? jobs.length);
    el('osJobs').innerHTML = jobs.map(job => `<div class="os-job">
      <div class="j1"><span class="jnm">🕊️ ${esc(job.topic_title)}</span>${details}</div>
      <div class="jcontent">${esc(job.topic_content)}</div>
      <div class="jstats"><span>👍 ${esc(job.like_count || 0)}</span><span>👎 ${esc(job.dislike_count || 0)}</span>
        <span>👀 ${esc(job.topic_view_count || 0)}</span>${job.topic_votes?.length ? `<span>🗳 ${job.topic_votes.length}</span>` : ''}</div>
    </div>`).join('') || '<div class="placeholder">暂无 WLB/955 数据</div>';
  }

  el('osSearch').oninput = salaries;
  render();
  return render;
}

function setupRefresh(store, home, render, renderOffers) {
  'use strict';
  const { el, toast } = UI;
  const button = el('manualRefresh');
  let day = Recruitment.dateKey();
  const sources = [
    ['data.js', 'QIUZHAO_DATA', data => data?.tabs?.[0]?.records?.length && data.tabs.every(tab => Array.isArray(tab.records))],
    ['data_source2.js', 'SOURCE2_DATA', data => Array.isArray(data?.records) && data.records.length],
    ['offershow_data.js', 'OFFERSHOW_DATA', data => Array.isArray(data?.list)],
  ];

  // 继续使用普通脚本，兼容直接打开本地 HTML。加载失败时沿用最后一份有效数据。
  function reload([file, key, valid]) {
    return new Promise(resolve => {
      const previous = window[key];
      const script = document.createElement('script');
      script.src = file + '?t=' + Date.now();
      script.onload = script.onerror = () => {
        script.remove();
        const ok = window[key] !== previous && valid(window[key]);
        if (!ok) window[key] = previous;
        resolve({ ok, changed: ok && previous?.generatedAt !== window[key].generatedAt });
      };
      document.body.append(script);
    });
  }

  async function refresh(manual) {
    if (button.disabled) return;
    if (!manual && document.querySelector('.modal-mask.show,.assess-edit.show,.itv-edit.show,.rc-dl-edit.show')) return;
    button.disabled = true;
    try {
      const results = await Promise.all(sources.map(reload));
      if (results[0].changed || results[1].changed) store.index();
      if (results[2].changed) renderOffers();
      if (manual || results[0].changed || results[1].changed || day !== Recruitment.dateKey()) render();
      day = Recruitment.dateKey();
      home.stamp();
      if (manual) toast(results.every(result => result.ok)
        ? '数据已刷新' : '部分数据加载失败，已保留上次内容');
    } finally {
      button.disabled = false;
    }
  }

  home.stamp();
  button.onclick = () => refresh(true);
  setInterval(() => refresh(false), 30 * 60 * 1000);
}
