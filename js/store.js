// 每个页面实例绑定登录时的账号，防止另一个标签切换账号后写错数据。
function createStore(user, onChange, onError) {
  'use strict';
  const keys = Object.fromEntries(Object.entries(Auth.dataKeys).map(
    ([name, base]) => [name, Auth.userKey(base, user)]
  ));
  const state = {};
  const saved = {};

  function index() {
    state.catalog = Recruitment.createCatalog(window.QIUZHAO_DATA, window.SOURCE2_DATA, state.entries, state.track);
  }

  function reload() {
    try {
      const raw = {};
      const next = {};
      for (const [name, key] of Object.entries(keys)) {
        raw[name] = localStorage.getItem(key);
        next[name] = JSON.parse(raw[name] ?? (name === 'track' ? '{}' : '[]'));
        if (!next[name] || typeof next[name] !== 'object' ||
            Array.isArray(next[name]) !== (name !== 'track')) throw new Error(key);
      }
      next.track = Recruitment.compactTrack(next.track, next.entries);
      Object.assign(saved, raw);
      Object.assign(state, next);
      index();
      return true;
    } catch {
      onError('本地数据读取失败，已暂停写入。请检查浏览器存储或备份。');
      return false;
    }
  }

  function checkUser() {
    if (Auth.currentUser()?.uid === user.uid) return true;
    location.replace('login.html');
    return false;
  }

  function commit(changes, id) {
    if (!checkUser()) return false;
    const updates = {};
    try {
      for (const [name, value] of Object.entries(changes)) {
        if (localStorage.getItem(keys[name]) !== saved[name]) {
          if (reload()) onChange();
          onError('其他页面已更改数据，请核对后重试。');
          return false;
        }
        updates[name] = JSON.stringify(value);
      }
      Auth.writeBatch(Object.entries(updates).map(([name, value]) => [keys[name], value]));
    } catch {
      onError('无法保存，请检查浏览器存储空间和权限。');
      return false;
    }
    Object.assign(saved, updates);
    Object.assign(state, changes);
    if (changes.entries) index();
    Cloud.schedulePush();
    onChange(changes, id);
    return true;
  }

  function get(id) {
    return Recruitment.progress(state.track, state.catalog.byId.get(id) || { id });
  }

  function save(id, progress, entry) {
    const changes = { track: { ...state.track, [id]: progress } };
    if (entry) changes.entries = [entry, ...state.entries];
    return commit(changes, id);
  }

  function createEntry(name, url) {
    return { id: Recruitment.newId('en_'), name, url, tracked: true, createdAt: new Date().toISOString() };
  }

  function syncLocal() {
    if (checkUser() && reload()) onChange();
  }

  // 下载前再核对账号与对应的三项存储，防止确认期间发生跨标签页切换或修改。
  function transfer() {
    if (!checkUser()) return;
    try {
      if (Object.entries(keys).some(([name, key]) => localStorage.getItem(key) !== saved[name])) {
        if (reload()) {
          onChange();
          onError('记录已更新，请重新核对后导出。');
        }
        return;
      }
      const { track, entries, hided } = state;
      if (!Object.keys(track).length && !entries.length && !hided.length) {
        onError('当前网页账户暂无可迁移记录。');
        return;
      }
      return transferRecords(state);
    } catch {
      onError('无法导出，请检查浏览器存储及记录格式。');
    }
  }

  window.addEventListener('storage', event => {
    if (!checkUser()) return;
    if (event.key === null || Object.values(keys).includes(event.key)) syncLocal();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) syncLocal();
  });

  if (!reload()) return null;
  return { state, get, save, createEntry, index, syncLocal, transfer, hide: ids => commit({ hided: ids }) };
}

// 只选取小程序能识别的业务字段，避免将旧备份中的账户信息或嵌套的额外字段带进文件。
function transferRecords(state) {
  'use strict';
  const { track, entries, hided } = state;
  function select(record, fields) {
    const out = {};
    for (const key of fields) {
      const value = record[key];
      if (value == null) continue;
      if (!['string', 'number', 'boolean'].includes(typeof value)) throw Error('Invalid field');
      out[key] = value;
    }
    return out;
  }
  function strings(items) {
    if (!Array.isArray(items) || !items.every(item => typeof item === 'string')) throw Error('Invalid list');
    return items;
  }
  const records = Object.create(null);
  for (const [id, progress] of Object.entries(track)) {
    const record = select(progress, ['applied', 'assess', 'offer', 'assessLink', 'assessDeadline', '_imported']);
    if (progress.assessLinks) record.assessLinks = strings(progress.assessLinks);
    if (progress.assessList) {
      record.assessList = progress.assessList.map(item => ({
        ...select(item, ['id', 'deadline', 'done', 'createdAt']), links: strings(item.links || []),
      }));
    }
    record.itv = {};
    for (const [stage, event] of Object.entries(progress.itv || {})) {
      if (!/^[1-6]$/.test(stage)) throw Error('Invalid stage');
      record.itv[stage] = select(event, ['time', 'link', 'note', 'done']);
    }
    records[id] = record;
  }
  return {
    track: records,
    entries: entries.map(item => select(item, ['id', 'name', 'url', 'tracked', 'createdAt'])),
    hided: strings(hided),
  };
}
