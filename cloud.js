// 本地按 uid 隔离，跨设备通过相同用户名在自己的 GitHub 账户中查找非公开 Gist。
window.Cloud = (() => {
  'use strict';

  const fileName = 'data.json';
  const conflictMessage = '其他设备更改了云端数据，已暂停上传。手动拉取会覆盖本地相应记录。';
  const bases = Object.values(Auth.dataKeys);
  const format = ts => ts ? new Date(ts).toLocaleString('zh-CN', { hour12: false }) : '--';
  const failure = msg => ({ ok: false, msg });
  let timer;
  let generation = 0;
  let queue = Promise.resolve();

  function activeUser() {
    const user = Auth.currentUser();
    if (window.CURRENT_USER && user?.uid !== window.CURRENT_USER.uid) return null;
    return user;
  }

  function config(user) {
    if (!user) return null;
    try {
      const cfg = JSON.parse(localStorage.getItem(Auth.cloudKey(user)));
      return cfg?.token && cfg.gistId ? cfg : null;
    } catch { return null; }
  }

  // 网络请求期间可能退出、切换账户、重新绑定或解除绑定。
  function check(user, version, cfg) {
    if (activeUser()?.uid !== user.uid || generation !== version) throw new Error('账户或绑定已变更');
    const current = config(user);
    if (cfg && (current?.token !== cfg.token || current.gistId !== cfg.gistId)) {
      throw new Error('绑定已变更');
    }
    return current;
  }

  function collect(user) {
    const data = { _uid: user.uid, _user: user.username, _ts: Date.now() };
    for (const base of bases) {
      const raw = localStorage.getItem(Auth.userKey(base, user));
      if (raw !== null) data[base] = raw;
    }
    return data;
  }

  function edited(user, snapshot) {
    return bases.some(base => localStorage.getItem(Auth.userKey(base, user)) !== (snapshot[base] ?? null));
  }

  function files(data) {
    return { [fileName]: { content: JSON.stringify(data) } };
  }

  function parseSnapshot(gist, user) {
    const file = gist.files?.[fileName];
    if (gist.public !== false || !file?.content || file.truncated) throw new Error('需要完整的非公开 Gist 数据');
    const data = JSON.parse(file.content);
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        (data._user !== undefined && data._user !== user.username)) {
      throw new Error('云端数据格式或账户不匹配');
    }
    for (const base of bases) {
      if (data[base] === undefined) continue;
      const value = JSON.parse(data[base]);
      if (typeof data[base] !== 'string' || !value || typeof value !== 'object' ||
          Array.isArray(value) !== (base !== Auth.dataKeys.track)) {
        throw new Error('云端数据格式错误');
      }
    }
    return data;
  }

  async function api(token, path, method = 'GET', body) {
    const response = await fetch('https://api.github.com' + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const messages = { 401: 'Token 无效或已过期', 403: '请求受限，请检查 gist 权限和用量', 404: 'Gist 不存在' };
      throw new Error(messages[response.status] || 'GitHub API ' + response.status);
    }
    return response.json();
  }

  async function bind(token) {
    token = (token || '').trim();
    if (!token) return failure('请填写 GitHub PAT');
    const user = activeUser();
    if (!user) return failure('请重新登录');
    const version = ++generation;
    try {
      const account = await api(token, '/user');
      const description = 'qiuzhao27-' + user.username;
      let gist;
      for (let page = 1; !gist; page++) {
        check(user, version);
        const list = await api(token, '/gists?per_page=100&page=' + page);
        gist = list.find(g => g.description === description && g.public === false);
        if (list.length < 100) break;
      }
      check(user, version);
      const existing = !!gist;
      const data = collect(user);
      if (existing) {
        // 无法读取或格式损坏时保留原绑定。成功后仍须手动拉取，才可覆盖这份 Gist。
        parseSnapshot(await api(token, '/gists/' + encodeURIComponent(gist.id)), user);
      } else {
        gist = await api(token, '/gists', 'POST', { description, public: false, files: files(data) });
      }
      check(user, version);
      const cfg = { token, gistId: gist.id, boundUser: account.login, needsPull: existing,
        lastSync: existing ? null : Date.now(), revision: existing ? null : data._ts };
      localStorage.setItem(Auth.cloudKey(user), JSON.stringify(cfg));
      if (!existing && edited(user, data)) schedulePush();
      return { ok: true, gistId: gist.id, user: account.login, existing };
    } catch (error) { return failure(error.message); }
  }

  // 同一页面串行执行拉取和推送，防止较慢的旧请求覆盖新数据。
  function enqueue(action) {
    const user = activeUser();
    const binding = config(user);
    if (!binding) return Promise.resolve(failure('未绑定云同步'));
    const version = generation;
    const current = () => check(user, version, binding);
    queue = queue.then(async () => {
      const cfg = current();
      return action(user, cfg, '/gists/' + encodeURIComponent(cfg.gistId), current);
    }).catch(error => failure(error.message));
    return queue;
  }

  function finish(user, cfg, snapshot, changes = []) {
    cfg.lastSync = Date.now();
    cfg.revision = snapshot._ts;
    Auth.writeBatch([...changes, [Auth.cloudKey(user), JSON.stringify(cfg)]]);
    return { ok: true, changed: changes.length > 0, syncAt: format(cfg.lastSync) };
  }

  async function push() {
    const result = await enqueue(async (user, cfg, path, current) => {
      if (cfg.needsPull) return failure('请先手动拉取已有云端数据');
      const data = collect(user);
      await api(cfg.token, path, 'PATCH', { files: files(data) });
      const latest = current();
      if (!edited(user, data)) delete latest.pending;
      return finish(user, latest, data);
    });
    return result.ok;
  }

  function pull(merge = true) {
    return enqueue(async (user, cfg, path, current) => {
      if (merge && cfg.needsPull) return failure(cfg.conflict ? conflictMessage : '请先手动拉取已有云端数据');
      const before = collect(user);
      const data = parseSnapshot(await api(cfg.token, path), user);
      const latest = current();
      if (!merge) {
        if (edited(user, before)) return failure('本地数据已更改，请核对后重新拉取');
        delete latest.pending;
        delete latest.needsPull;
        delete latest.conflict;
      }
      const changes = [];
      for (const base of bases) {
        const key = Auth.userKey(base, user);
        const local = localStorage.getItem(key);
        if (data[base] === undefined || data[base] === local) continue;
        // 自动拉取只补缺失项。手动拉取才允许以云端覆盖已有项。
        if (!merge || local === null) {
          changes.push([key, data[base]]);
        } else if (latest.revision && data._ts && latest.revision !== data._ts) {
          // 上次同步后远端也有改动。暂停自动补推，避免旧快照覆盖另一台设备的数据。
          latest.needsPull = latest.conflict = true;
          localStorage.setItem(Auth.cloudKey(user), JSON.stringify(latest));
          return failure(conflictMessage);
        }
      }
      const result = finish(user, latest, data, changes);
      if (latest.pending) schedulePush();
      return result;
    });
  }

  function schedulePush() {
    const user = activeUser();
    const cfg = config(user);
    if (!cfg || cfg.needsPull) return;
    // 在防抖结束前跳转或断网，下次打开页面拉取成功后仍能补推。
    let stored = true;
    if (!cfg.pending) {
      cfg.pending = true;
      try { localStorage.setItem(Auth.cloudKey(user), JSON.stringify(cfg)); } catch { stored = false; }
    }
    const version = generation;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const current = check(user, version, cfg);
        if (current.pending || !stored) push();
      } catch { /* 旧账户的计时器失效 */ }
    }, 2500);
  }

  function unbind() {
    const user = activeUser();
    if (!user) return false;
    generation++;
    clearTimeout(timer);
    try { localStorage.removeItem(Auth.cloudKey(user)); return true; } catch { return false; }
  }

  function status() {
    const cfg = config(activeUser());
    return cfg ? { bound: true, user: cfg.boundUser, syncAt: format(cfg.lastSync),
      pending: !!cfg.pending, needsPull: !!cfg.needsPull, conflict: !!cfg.conflict }
      : { bound: false };
  }

  return { bind, unbind, push, pull, schedulePush, status };
})();
