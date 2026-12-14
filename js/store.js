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

  window.addEventListener('storage', event => {
    if (!checkUser()) return;
    if (event.key === null || Object.values(keys).includes(event.key)) syncLocal();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) syncLocal();
  });

  if (!reload()) return null;
  return { state, get, save, createEntry, index, syncLocal, hide: ids => commit({ hided: ids }) };
}
