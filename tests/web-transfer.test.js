const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const backup = require('../miniapp/miniprogram/lib/backup');
const Recruitment = require('../js/model');

function browser() {
  const disk = new Map(), buttons = {}, errors = [], downloads = [];
  const el = id => buttons[id] ||= {};
  const context = vm.createContext({
    Recruitment, Blob, addEventListener() {},
    localStorage: {
      getItem: key => disk.get(key) ?? null,
      setItem: (key, value) => disk.set(key, value),
      removeItem: key => disk.delete(key),
    },
    location: { replace: page => { context.redirect = page; } },
    UI: { el, modal: (id, open) => { el(id).open = open; }, toast: msg => errors.push(msg) },
    URL: { createObjectURL: blob => { context.blob = blob; return 'blob:transfer'; } },
    setTimeout() {},
    document: {
      body: { append() {} },
      createElement: () => ({ click() { downloads.push({ blob: context.blob, name: this.download }); }, remove() {} }),
    },
  });
  context.window = context;
  for (const file of ['auth.js', 'js/store.js', 'js/services.js']) {
    vm.runInContext(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), context);
  }
  const { Auth } = context;
  const { user } = Auth.register('demoUser', 'samplePassword');
  function open() {
    context.setupTransfer(context.createStore(user, () => {}, context.UI.toast));
    el('openTransfer').onclick();
    assert.equal(el('transferModal').open, true);
  }
  return { context, disk, errors, downloads, Auth, user, open, save: () => el('downloadTransfer').onclick() };
}

test('网页登录用户可离线下载小程序可读的投递、测评、面试、隐藏及自建公司，不导出账号和令牌', async () => {
  const { disk, Auth, user, open, save, downloads, errors } = browser();
  const extra = { password: 'secret', token: 'secret', username: 'secret', passHash: 'secret' };
  const data = {
    track: {
      company: {
        ...extra, applied: true, assess: true, offer: 'offered',
        itv: { 1: { ...extra, time: 1810000000000, link: 'https://example.org', note: '视频面试', done: true } },
        assessList: [{ ...extra, id: 'a1', links: ['https://example.org/test'], deadline: '2027-02-01', done: true }],
      },
      old: { assessLink: 'https://example.org/old', assessDeadline: '2027-04-02' },
    },
    entries: [{ ...extra, id: 'en_01', name: '模拟公司', tracked: true }],
    hided: ['skipped'],
  };
  for (const [name, records] of Object.entries(data)) {
    disk.set(Auth.userKey(Auth.dataKeys[name]), JSON.stringify(records));
  }
  disk.set(Auth.cloudKey(user), JSON.stringify({ token: 'secret' }));
  disk.set(Auth.dataKeys.track + '_other', JSON.stringify({ other: { applied: true } }));
  const before = new Map(disk);
  open();
  assert.equal(downloads.length, 0);
  save();
  assert.deepEqual(errors, []);
  assert.equal(downloads.length, 1);
  const [file] = downloads;
  assert.match(file.name, /^秋招日报-\d{4}-\d{2}-\d{2}\.json$/);
  const text = await file.blob.text();
  assert.doesNotMatch(text, /demoUser|samplePassword|passHash|secret|other/);
  assert.ok(!text.includes(user.uid));
  assert.deepEqual(backup.parse(text), backup.normalize(data));
  assert.deepEqual(disk, before);
});

test('打开迁移窗口后切换网页账户不下载原账号的数据', () => {
  const { disk, Auth, context, open, save, downloads } = browser();
  disk.set(Auth.userKey(Auth.dataKeys.hided), '["private"]');
  open();
  Auth.register('otherUser', 'otherPassword');
  save();
  assert.equal(downloads.length, 0);
  assert.equal(context.redirect, 'login.html');
});

test('无记录、其他标签页有更新或存储损坏时不下载空白或旧副本', () => {
  const { disk, Auth, open, save, errors, downloads } = browser();
  const key = Auth.userKey(Auth.dataKeys.hided);
  open();
  save();
  assert.match(errors.pop(), /暂无/);
  disk.set(key, '["new"]');
  save();
  assert.match(errors.pop(), /已更新/);
  disk.set(key, 'broken');
  save();
  assert.match(errors.pop(), /读取失败/);
  assert.equal(downloads.length, 0);
});
