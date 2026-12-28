// 浏览器本地账户。兼容旧版密码摘要和存储键，仅用于区分设备上的个人档案。
window.Auth = (() => {
  'use strict';

  const usersKey = 'qiuzhao27_users_v1';
  const sessionKey = 'qiuzhao27_session_v1';
  const dataKeys = Object.freeze({
    track: 'qiuzhao27_track_v1',
    entries: 'qiuzhao27_entries_v1',
    hided: 'qiuzhao27_hided_v1',
  });
  const userKey = (base, user = currentUser()) => user ? base + '_' + user.uid : base;
  const cloudKey = user => 'qiuzhao27_cloud_' + user.username;
  const failure = msg => ({ ok: false, msg });

  // 注册、清理、拉取都可能写多个键。容量不足等异常发生时恢复之前的内容。
  function writeBatch(changes) {
    const undo = [];
    function store(key, value) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    try {
      for (const [key, value] of changes) {
        const old = localStorage.getItem(key);
        if (old === value) continue;
        store(key, value);
        undo.push([key, old]);
      }
    } catch (error) {
      for (const [key, value] of undo.reverse()) store(key, value);
      throw error;
    }
  }

  // 写入前严格读取，防止损坏的账户列表被当作空列表覆盖。
  function readUsers() {
    const users = JSON.parse(localStorage.getItem(usersKey) ?? '[]');
    if (!Array.isArray(users) || users.some(u => !u?.uid || !u.username)) {
      throw new Error('账户列表格式错误');
    }
    return users;
  }

  function getUsers() {
    try { return readUsers(); } catch { return []; }
  }

  function currentUser(users = getUsers()) {
    try {
      const session = JSON.parse(localStorage.getItem(sessionKey));
      const user = users.find(u => u.uid === session?.uid);
      return user ? { uid: user.uid, username: user.username } : null;
    } catch { return null; }
  }

  function isPrimary() {
    const users = getUsers();
    return !!users.length && currentUser(users)?.uid === users[0].uid;
  }

  function hashPwd(username, password) {
    const s = username + '::' + password + '::qiuzhao27salt';
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(36) + '_' + s.length;
  }

  function startSession(user, changes = []) {
    const { uid, username } = user;
    changes.push([sessionKey, JSON.stringify({ uid, username, loginAt: Date.now() })]);
    writeBatch(changes);
    return { ok: true, user };
  }

  function register(username, password) {
    username = (username || '').trim();
    if (username.length < 2) return failure('用户名至少 2 个字符');
    if (!/^[\w\u4e00-\u9fa5]{2,20}$/.test(username)) return failure('用户名仅限中文/字母/数字/下划线，2-20位');
    if ((password || '').length < 4) return failure('密码至少 4 位');
    try {
      const users = readUsers();
      if (users.some(u => u.username === username)) return failure('该用户名已被注册');
      const user = {
        uid: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        username, passHash: hashPwd(username, password),
        createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      };
      const changes = [[usersKey, JSON.stringify([...users, user])]];
      // 仅第一个账户继承未区分用户的旧数据。
      if (!users.length) {
        for (const base of Object.values(dataKeys)) {
          const legacy = localStorage.getItem(base);
          if (legacy !== null) changes.push([base, null], [userKey(base, user), legacy]);
        }
      }
      return startSession(user, changes);
    } catch { return failure('注册失败，请检查浏览器存储权限、空间和账户数据'); }
  }

  function login(username, password) {
    username = (username || '').trim();
    try {
      const user = readUsers().find(u => u.username === username);
      if (!user) return failure('用户名不存在');
      if (user.passHash !== hashPwd(username, password)) return failure('密码错误');
      return startSession(user);
    } catch { return failure('登录失败，请检查浏览器存储和账户数据'); }
  }

  function logout() {
    try { localStorage.removeItem(sessionKey); return true; } catch { return false; }
  }

  function cleanAccounts(keepNames) {
    try {
      const users = readUsers();
      const me = currentUser(users);
      if (!me || !keepNames.includes(me.username)) return failure('请先登录需要保留的账户');
      const keep = users.filter(u => keepNames.includes(u.username));
      const removed = users.filter(u => !keepNames.includes(u.username));
      const changes = [];
      for (const user of removed) {
        for (const base of Object.values(dataKeys)) changes.push([userKey(base, user), null]);
        changes.push([cloudKey(user), null]);
      }
      changes.push([usersKey, JSON.stringify(keep)]);
      writeBatch(changes);
      return { ok: true, removed: removed.map(u => u.username), kept: keep.map(u => u.username) };
    } catch { return failure('清理失败，请检查浏览器存储和账户数据'); }
  }

  return {
    register, login, logout, currentUser, getUsers, isPrimary, hashPwd, cleanAccounts,
    usersKey, sessionKey, dataKeys, userKey, cloudKey, writeBatch,
  };
})();
