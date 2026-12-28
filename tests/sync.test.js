const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const scripts = ['auth.js', 'cloud.js'].map(name =>
  new vm.Script(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), { filename: name }));
const gist = data => ({ public: false, files: { 'data.json': { content: JSON.stringify(data) } } });
const binding = { token: 'mock-token', gistId: '123', boundUser: 'mock-account' };
const existing = { id: '123', public: false, description: 'qiuzhao27-学生01' };

// 每个测试使用独立的浏览器存储、计时器和模拟响应，任何请求均不会出网。
function browser() {
  const storage = new Map();
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  };
  const calls = [], replies = [], timers = new Set();
  const context = vm.createContext({
    localStorage,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
    async fetch(url, options) {
      calls.push({ url, ...options });
      assert.ok(replies.length, '缺少模拟响应');
      const reply = await replies.shift();
      if (typeof reply === 'number') return { ok: false, status: reply };
      return { ok: true, json: () => reply };
    },
  });
  context.window = context;
  const reload = () => scripts.forEach(script => script.runInContext(context));
  reload();
  const { Auth, Cloud } = context;
  function setup(bind = true) {
    const user = Auth.register('学生01', 'pass').user;
    context.CURRENT_USER = user;
    const cfg = Auth.cloudKey(user);
    if (bind) storage.set(cfg, JSON.stringify(binding));
    return { cfg, user, track: Auth.userKey(Auth.dataKeys.track), entries: Auth.userKey(Auth.dataKeys.entries) };
  }
  async function tick() {
    for (const fn of timers) fn();
    timers.clear();
    await new Promise(setImmediate);
  }
  return { Auth, Cloud, storage, localStorage, setup, calls, replies, timers, tick, reload, context };
}

test('沿用旧密码摘要和本地键，只迁移给首次注册的账户', () => {
  const { Auth, storage, setup } = browser();
  storage.set('qiuzhao27_track_v1', '{"old":{}}');
  const { user, track } = setup(false);
  assert.equal(user.passHash, 'h1xh2gdk_25');
  assert.equal(track, 'qiuzhao27_track_v1_' + user.uid);
  assert.equal(storage.get(track), '{"old":{}}');
  assert.equal(storage.has('qiuzhao27_track_v1'), false);
  assert.equal(Auth.isPrimary(), true);
  assert.equal(Auth.register(user.username, 'pass').ok, false);
  Auth.logout();
  assert.equal(Auth.login(user.username, 'wrong').ok, false);
  assert.equal(Auth.currentUser(), null);
  Auth.register('学生02', 'pass');
  assert.equal(Auth.isPrimary(), false);
  assert.equal(storage.has(Auth.userKey(Auth.dataKeys.track)), false);
  assert.equal(Auth.login(user.username, 'pass').ok, true);
  assert.equal(Auth.currentUser().uid, user.uid);
});

test('账户列表损坏或存储写入失败时保留原数据', () => {
  const { Auth, storage, localStorage } = browser();
  storage.set(Auth.usersKey, 'invalid');
  assert.equal(Auth.register('学生01', 'pass').ok, false);
  assert.equal(storage.get(Auth.usersKey), 'invalid');
  storage.delete(Auth.usersKey);
  storage.set(Auth.dataKeys.track, '{}');
  const write = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (key === Auth.sessionKey) throw new Error('quota');
    write(key, value);
  };
  assert.equal(Auth.register('学生01', 'pass').ok, false);
  assert.deepEqual([...storage], [[Auth.dataKeys.track, '{}']]);
});

test('清理只允许保留账户执行，保留当前会话，移除被删除用户的隐藏项和同步配置', () => {
  const { Auth, setup, storage } = browser();
  const keep = ['保留甲', '保留乙'];
  const { cfg } = setup();
  const hidden = Auth.userKey(Auth.dataKeys.hided);
  storage.set(hidden, '["hidden"]');
  assert.equal(Auth.cleanAccounts(keep).ok, false);
  Auth.register(keep[0], 'pass');
  Auth.register(keep[1], 'pass');
  assert.equal(Auth.cleanAccounts(keep).ok, true);
  assert.equal(Auth.getUsers().length, 2);
  assert.equal(Auth.currentUser().username, keep[1]);
  assert.equal(storage.has(cfg), false);
  assert.equal(storage.has(hidden), false);
});

test('新增绑定仅打包当前用户逻辑键，不上传令牌及密码信息', async () => {
  const { Cloud, storage, setup, calls, replies } = browser();
  const { track } = setup(false);
  storage.set(track, '{"company":{}}');
  storage.set('qiuzhao27_track_v1_another', '{"other":{}}');
  replies.push({ login: 'mock-account' }, [{ ...existing, public: true }], { id: '456' });
  const result = await Cloud.bind('mock-token');
  assert.equal(result.existing, false);
  const request = calls.at(-1);
  assert.equal(request.method, 'POST');
  const body = JSON.parse(request.body);
  assert.equal(body.public, false);
  const data = JSON.parse(body.files['data.json'].content);
  assert.equal(data.qiuzhao27_track_v1, '{"company":{}}');
  assert.doesNotMatch(request.body, /mock-token|other|passHash/);
});

test('分页定位原 Gist，首次拉取成功之前禁止上传', async () => {
  const { Cloud, Auth, setup, calls, replies, timers } = browser();
  setup(false);
  const source = gist({ _user: '学生01', _uid: 'other-device', [Auth.dataKeys.track]: '{}' });
  replies.push({ login: 'mock-account' }, Array(100).fill({}), [existing], source, 403, source);
  assert.equal((await Cloud.bind('mock-token')).existing, true);
  assert.match(calls[2].url, /&page=2$/);
  assert.equal((await Cloud.pull(false)).ok, false);
  assert.equal(Cloud.status().needsPull, true);
  Cloud.schedulePush();
  assert.equal(timers.size, 0);
  assert.equal(await Cloud.push(), false);
  assert.equal((await Cloud.pull(false)).ok, true);
  assert.equal(Cloud.status().needsPull, false);
  assert.equal(calls.every(r => r.method === 'GET'), true);
});

test('已有 Gist 内容无效时保留原绑定', async () => {
  const { Cloud, setup, storage, replies } = browser();
  const { cfg } = setup();
  replies.push({ login: 'new-account' }, [existing], gist({ _user: '另一个账户' }));
  assert.equal((await Cloud.bind('new-token')).ok, false);
  assert.deepEqual(JSON.parse(storage.get(cfg)), binding);
});

test('自动拉取仅补缺失键，手动拉取覆盖已有值，内容损坏不会部分写入', async () => {
  const { Cloud, Auth, setup, storage, replies } = browser();
  const { track, entries } = setup();
  storage.set(track, '{"local":{}}');
  const data = { [Auth.dataKeys.track]: '{"remote":{}}', [Auth.dataKeys.entries]: '[]' };
  replies.push(gist({ ...data, [Auth.dataKeys.entries]: '{}' }), gist(data), gist(data), gist(data));
  assert.equal((await Cloud.pull(false)).ok, false);
  assert.equal(storage.get(track), '{"local":{}}');
  assert.equal((await Cloud.pull()).changed, true);
  assert.equal(storage.get(entries), '[]');
  assert.equal(storage.get(track), '{"local":{}}');
  assert.equal((await Cloud.pull()).changed, false);
  assert.equal((await Cloud.pull(false)).changed, true);
  assert.equal(storage.get(track), '{"remote":{}}');
});

test('手动拉取请求返回时，本地刚保存的改动仍然保留', async () => {
  const { Cloud, Auth, setup, storage, replies } = browser();
  const { track } = setup();
  const response = Promise.withResolvers();
  replies.push(response.promise);
  const request = Cloud.pull(false);
  await new Promise(setImmediate);
  storage.set(track, '{"edited":{}}');
  response.resolve(gist({ [Auth.dataKeys.track]: '{}' }));
  assert.equal((await request).ok, false);
  assert.equal(storage.get(track), '{"edited":{}}');
});

test('解除绑定阻止慢请求恢复旧令牌，切换用户后旧页面停止同步', async () => {
  const { Cloud, Auth, setup, storage, calls, replies } = browser();
  const { cfg } = setup();
  const response = Promise.withResolvers();
  replies.push(response.promise);
  const request = Cloud.push();
  await new Promise(setImmediate);
  Cloud.unbind();
  response.resolve({});
  assert.equal(await request, false);
  assert.equal(storage.has(cfg), false);
  Auth.register('学生02', 'pass');
  assert.equal((await Cloud.bind('mock-token')).ok, false);
  assert.equal(calls.length, 1);
});

test('防抖合并多次修改，失败后下次加载补推当前数据', async () => {
  const { Cloud, setup, storage, timers, calls, replies, tick, reload, context } = browser();
  const { track } = setup();
  replies.push(403, gist({ _user: '学生01' }), {});
  Cloud.schedulePush();
  storage.set(track, '{"edited":{}}');
  Cloud.schedulePush();
  assert.equal(timers.size, 1);
  await tick();
  assert.equal(Cloud.status().pending, true);
  reload();
  await context.Cloud.pull();
  await tick();
  assert.equal(context.Cloud.status().pending, false);
  assert.deepEqual(calls.map(c => c.method), ['PATCH', 'GET', 'PATCH']);
  assert.match(calls.at(-1).body, /edited/);
});

test('设备间版本冲突会保留本地并暂停上行，显式拉取后恢复', async () => {
  const { Auth, Cloud, setup, storage, replies, calls } = browser();
  const { track, cfg } = setup();
  storage.set(cfg, JSON.stringify({ ...binding, revision: 123, pending: true }));
  storage.set(track, '{"local":{}}');
  const remote = gist({ _ts: 456, [Auth.dataKeys.track]: '{"remote":{}}' });
  replies.push(remote, remote);
  assert.equal((await Cloud.pull()).ok, false);
  assert.equal(Cloud.status().conflict, true);
  assert.equal(await Cloud.push(), false);
  assert.equal(storage.get(track), '{"local":{}}');
  assert.equal((await Cloud.pull(false)).ok, true);
  assert.equal(storage.get(track), '{"remote":{}}');
  assert.equal(Cloud.status().needsPull, false);
  assert.deepEqual(calls.map(c => c.method), ['GET', 'GET']);
});
