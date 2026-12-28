// 迁移文件在浏览器内生成，下载不需要 GitHub 授权。
function setupTransfer(store) {
  'use strict';
  const { el, modal, toast } = UI;
  el('openTransfer').onclick = () => {
    el('accountMenu').open = false;
    modal('transferModal', true);
  };
  el('downloadTransfer').onclick = () => {
    const records = store.transfer();
    if (!records) return;
    const link = document.createElement('a');
    try {
      const blob = new Blob([JSON.stringify(records)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      link.href = url;
      link.download = '秋招日报-' + Recruitment.dateKey() + '.json';
      document.body.append(link);
      link.click();
      modal('transferModal', false);
    } catch {
      toast('无法下载，请检查浏览器的下载设置。');
    } finally {
      link.remove();
    }
  };
}

// 两页共用云同步控件，首页定时刷新数据。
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

function setupRefresh(store, home, render, renderSalary) {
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
    if (!manual && document.querySelector('dialog[open]')) return;
    button.disabled = true;
    try {
      const results = await Promise.all(sources.map(reload));
      if (results[0].changed || results[1].changed) store.index();
      if (results[2].changed) renderSalary();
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
