const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { randomBytes } = require('node:crypto')
const B = require('../miniapp/miniprogram/lib/backup')
const S = require('../miniapp/miniprogram/lib/store')
const vault = require('../miniapp/miniprogram/lib/vault')
const root = path.resolve(__dirname, '../miniapp/miniprogram')
const username = 'demo'
const password = 'testPass123'
const oldKey = 'recruit.profiles.v1'
const accountKey = 'recruit.local.v1.' + username
const demoRecord = () => ({
  track: {}, entries: [{ id: 'en_abc', name: '模拟投递', tracked: true }], hided: []
})

function reset() {
  const kv = new Map()
  global.wx = {
    getStorageSync: k => kv.get(k) || '', setStorageSync: (k, v) => kv.set(k, v),
    removeStorageSync: k => kv.delete(k),
    getRandomValues({ length, success }) { success({ randomValues: Uint8Array.from(randomBytes(length)).buffer }) },
    showModal() {}, showToast() {},
    arrayBufferToBase64: value => Buffer.from(value).toString('base64'),
    base64ToArrayBuffer: text => Uint8Array.from(Buffer.from(text, 'base64')).buffer
  }
  S.init()
  return kv
}

// 只有账户密码测试运行完整的密钥派生。其余场景隔离存储、迁移与页面交互。
function resetForRecords(t) {
  const session = plain => ({ plain, seal: value => ({ value }), destroy() {} })
  t.mock.method(vault, 'create', async () => session())
  t.mock.method(vault, 'unlock', async (_, data) => session(data.value))
  return reset()
}

test('微信主包只包含页面、样式和公开快照，配置和图标均有效', () => {
  const app = require('../miniapp/miniprogram/app.json')
  assert.equal(app.pages[0], 'pages/login/index')
  const paths = fs.readdirSync(root, { recursive: true })
  let size = 0
  for (const file of paths) {
    const item = fs.statSync(path.join(root, file))
    if (item.isDirectory()) continue
    assert.match(file, /\.(wxml|wxss|js|json|png)$/)
    size += item.size
  }
  assert(size < 2 * 1024 * 1024)
  for (const p of app.pages) {
    for (const ext of ['js', 'wxss', 'wxml', 'json']) assert(paths.includes(path.normalize(p + '.' + ext)))
  }
  for (const t of app.tabBar.list) {
    assert(app.pages.includes(t.pagePath))
    for (const icon of [t.iconPath, t.selectedIconPath]) assert(fs.statSync(path.join(root, icon)).size < 40000)
  }
  const source = fs.readFileSync(path.resolve(root, '../../js/model.js'), 'utf8').replace(/\r\n/g, '\n')
  assert(fs.readFileSync(path.join(root, 'lib/model.js'), 'utf8').replace(/\r\n/g, '\n').endsWith(source))
})

test('本机仅保留加密记录，错误密码不允许登录，退出及重启后需重新验证', async () => {
  const kv = reset()
  assert.equal(S.account(), null)
  assert.throws(() => S.state())
  await assert.rejects(S.register(username, 'short'), /密码/)
  await S.register(username, password)
  assert.ok(S.account())
  S.replace(demoRecord())
  const encrypted = kv.get(accountKey)
  assert.ok(encrypted)
  assert.doesNotMatch(encrypted, /testPass123|模拟投递|en_abc/)
  S.logout()
  assert.equal(S.account(), null)
  assert.throws(() => S.state())
  assert.throws(() => S.snapshot())
  await assert.rejects(S.login(username, 'badPass123'), /密码/)
  assert.equal(S.account(), null)
  await assert.rejects(S.register('DEMO', 'anotherPass'), /注册/)
  assert.equal(kv.get(accountKey), encrypted)
  await S.login(username, password)
  assert.equal(S.state().entries[0].name, '模拟投递')
  S.init()
  assert.equal(S.account(), null)
  assert.throws(() => S.state())
})

test('本机账号隔离，投递、隐藏与进度筛选不跨用户', async t => {
  const kv = resetForRecords(t)
  await S.register(username, password)
  const id = S.state().catalog.daily[0].id
  S.save(id, { ...S.get(id), applied: true })
  S.hide([id])
  S.setFilter('offered')
  S.logout()
  await S.register('other', 'anotherPass')
  assert.equal(S.get(id).applied, false)
  assert.deepEqual(S.state().hided, [])
  assert.equal(S.takeFilter(), '')
  S.replace(demoRecord())
  await S.removeAccount()
  assert.equal(S.account(), null)
  assert.equal(kv.has('recruit.local.v1.other'), false)
  assert.equal(kv.has(accountKey), true)
  await S.login(username, password)
  assert.equal(S.get(id).applied, true)
  assert.deepEqual(S.state().hided, [id])
  assert.equal(S.state().entries.length, 0)
})

test('网页版备份覆盖当前用户，保留面试毫秒值和自定义进度，不带密码、账号和同步信息', async t => {
  resetForRecords(t)
  await S.register(username, password)
  const id = S.state().catalog.daily[0].id
  const empty = { applied: false, assess: false, itv: {}, offer: 'active' }
  const progress = { ...empty, applied: true, itv: { 1: { time: 1810000000000, note: '测试' }, 2: { link: 'https://example.com' } } }
  const raw = { qiuzhao27_track_v1: JSON.stringify({ [id]: progress, en_a: empty, skip: empty }),
    qiuzhao27_entries_v1: JSON.stringify([{ id: 'en_a', name: '模拟公司', tracked: true }]),
    qiuzhao27_hided_v1: '["abc"]', _user: 'fake', passHash: 'unused', accessToken: 'unused' }
  const parsed = B.parse(JSON.stringify(raw))
  S.replace(parsed)
  assert.deepEqual(S.get(id).itv, progress.itv)
  assert.deepEqual(Object.keys(S.state().track).sort(), [id, 'en_a'].sort())
  assert.equal(S.inspect(S.snapshot()).stats.applied, 1)
  S.init()
  await S.login(username, password)
  assert.deepEqual(S.snapshot(), parsed)
  const file = B.serialize(S.snapshot())
  assert.doesNotMatch(file, /unused|fake|passHash|accessToken/)
  assert.deepEqual(B.parse(file), parsed)
})

test('旧档案按选择逐个迁移，不返回记录明细，最后一份迁走后清除旧入口', async t => {
  const kv = resetForRecords(t)
  const first = { id: 'p1', name: '实习', data: demoRecord() }
  const other = { id: 'p2', name: '秋招', data: { track: {}, entries: [], hided: ['old'] } }
  kv.set(oldKey, JSON.stringify({ active: first.id, profiles: [first, other] }))
  S.init()
  assert.deepEqual(S.legacyProfiles(), [{ id: 'p1', name: '实习' }, { id: 'p2', name: '秋招' }])
  await S.register(username, password, first.id)
  assert.deepEqual(S.snapshot(), B.normalize(first.data))
  assert.deepEqual(JSON.parse(kv.get(oldKey)), { active: other.id, profiles: [other] })
  S.logout()
  await S.register('second', 'secondPass', other.id)
  assert.deepEqual(S.snapshot(), B.normalize(other.data))
  assert.equal(kv.has(oldKey), false)
  S.logout()
  await S.login(username, password)
  assert.deepEqual(S.snapshot(), B.normalize(first.data))
})

test('损坏、缺少或无法保存的迁移来源不会被覆盖或删除', async t => {
  const kv = resetForRecords(t)
  kv.set(oldKey, '{broken')
  S.init()
  assert.throws(() => S.legacyProfiles(), /保留|旧档案/)
  await assert.rejects(S.register(username, password, 'p1'))
  assert.equal(kv.get(oldKey), '{broken')
  const broken = JSON.stringify({ active: 'p1', profiles: [{ id: 'p1', name: '实习', data: {} }] })
  kv.set(oldKey, broken)
  await assert.rejects(S.register(username, password, 'p1'))
  assert.equal(kv.get(oldKey), broken)
  const source = JSON.stringify({ active: 'p1', profiles: [{ id: 'p1', name: '实习', data: demoRecord() }] })
  kv.set(oldKey, source)
  await assert.rejects(S.register(username, password, 'missing'))
  wx.setStorageSync = () => { throw Error('full') }
  await assert.rejects(S.register(username, password, 'p1'), /保存失败/)
  assert.equal(kv.get(oldKey), source)
  assert.equal(kv.has(accountKey), false)
  assert.equal(S.account(), null)
})

test('旧档案清理失败时保留两份记录并提示，退出后能重新登录', async t => {
  const kv = resetForRecords(t)
  const source = JSON.stringify({ active: 'p1', profiles: [{ id: 'p1', name: '实习', data: demoRecord() }] })
  kv.set(oldKey, source)
  wx.removeStorageSync = () => { throw Error('busy') }
  const warning = await S.register(username, password, 'p1')
  assert.match(warning, /旧档案|副本/)
  assert.equal(kv.get(oldKey), source)
  S.logout()
  await S.login(username, password)
  assert.deepEqual(S.snapshot(), B.normalize(demoRecord()))
})

test('登录页先核对密码和迁移确认，取消不修改旧档案，成功后跳转并清理输入', async t => {
  const kv = resetForRecords(t)
  const source = JSON.stringify({ active: 'p1', profiles: [{ id: 'p1', name: '实习', data: demoRecord() }] })
  kv.set(oldKey, source)
  let login, url = ''
  global.Page = options => {
    login = { ...options, setData(patch, done) {
      assert.doesNotMatch(JSON.stringify(patch), /testPass123|模拟投递/)
      Object.assign(this.data, patch)
      if (done) done()
    } }
  }
  require('../miniapp/miniprogram/pages/login/index')
  delete global.Page
  wx.reLaunch = options => { url = options.url }
  login.onLoad()
  login.changeMode()
  assert.equal(login.data.legacy[login.data.selected].id, '')
  login.choose({ detail: { value: '1' } })
  const input = (field, value) => login.input({ currentTarget: { dataset: { field } }, detail: { value } })
  input('username', username)
  input('password', password)
  input('repeat', 'mismatch')
  await login.submit()
  assert.match(login.data.error, /不一致/)
  assert.equal(S.account(), null)
  input('repeat', password)
  wx.showModal = options => options.success({ confirm: false })
  await login.submit()
  assert.equal(kv.get(oldKey), source)
  assert.equal(S.account(), null)
  assert.equal(url, '')
  wx.showModal = options => options.success({ confirm: true })
  await login.submit()
  assert.equal(url, '/pages/home/index')
  assert.deepEqual(login.fields, {})
  assert.deepEqual(S.snapshot(), B.normalize(demoRecord()))
})

test('读取失败或存储不足时不覆盖原记录，异常字段不会写入', async t => {
  const kv = resetForRecords(t)
  await S.register(username, password)
  const id = S.state().catalog.daily[0].id
  S.save(id, { ...S.get(id), applied: true })
  const saved = kv.get(accountKey)
  wx.setStorageSync = () => { throw Error('full') }
  assert.throws(() => S.save(id, { ...S.get(id), applied: false }), /保存失败/)
  assert.equal(S.get(id).applied, true)
  assert.equal(kv.get(accountKey), saved)
  kv.set(accountKey, 'bad')
  S.init()
  await assert.rejects(S.login(username, password), /损坏|密码/)
  await assert.rejects(S.register(username, password), /注册/)
  assert.equal(S.account(), null)
  assert.equal(kv.get(accountKey), 'bad')
  for (const file of ['{}','null','{};alert()','{"track":{"__proto__":{}},"entries":[],"hided":[]}']) {
    assert.throws(() => B.parse(file))
  }
})

test('备份导入经确认才覆盖当前账户，不需要云端', async t => {
  resetForRecords(t)
  await S.register(username, password)
  S.hide(['原记录'])
  let instance
  global.Page = options => { instance = { ...options, setData(data) { Object.assign(this.data, data) } } }
  require('../miniapp/miniprogram/pages/profile/index')
  delete global.Page
  instance.onShow()
  const incoming = demoRecord()
  const before = S.snapshot()
  wx.showModal = o => o.success({ confirm: false })
  await instance.review(incoming, '测试')
  assert.deepEqual(S.snapshot(), before)
  wx.showModal = o => o.success({ confirm: true })
  await instance.review(incoming, '测试')
  assert.deepEqual(S.snapshot(), B.normalize(incoming))
  assert.equal(S.inspect(S.snapshot()).stats.applied, 1)
  assert.equal(instance.data.cloud, false)
  let confirm
  wx.showModal = options => { confirm = options.success }
  const pending = instance.review(incoming, '测试')
  S.logout()
  await S.register('other', 'anotherPass')
  confirm({ confirm: true })
  await assert.rejects(pending, /账户|登录|改变/)
  assert.equal(S.state().entries.length, 0)
})

test('大备份在确认导入前被拒绝，不改变当前用户数据', async t => {
  const storage = resetForRecords(t)
  await S.register(username, password)
  const before = new Map(storage)
  const current = S.snapshot()
  const incoming = { track: {}, entries: [{ id: 'en_large', name: '求职'.repeat(170000), tracked: true }], hided: [] }
  assert.throws(() => S.inspect(incoming), /过大/)
  assert.throws(() => S.replace(incoming), /过大/)
  assert.deepEqual(storage, before)
  assert.deepEqual(S.snapshot(), current)
})

test('无原生解码器时，分段读取中文、四字节字符和公开快照的结果与 Node 一致', () => {
  const vm = require('node:vm')
  const zlib = require('node:zlib')
  const source = fs.readFileSync(path.join(root, 'lib/feed.js'), 'utf8')
  const inflate = fs.readFileSync(path.join(root, 'lib/inflate.js'), 'utf8')
  const codec = { module: { exports: {} } }
  vm.runInNewContext(inflate, codec)
  const wx = { getStorageSync() {}, base64ToArrayBuffer: s => Uint8Array.from(Buffer.from(s, 'base64')).buffer }
  const sample = { data: { tabs: [{ records: [{ id: '🚀招聘'.repeat(9000) }] }] }, secondary: { records: [{}] }, salary: { list: [], jobs: [] } }
  for (const packed of [zlib.gzipSync(JSON.stringify(sample)).toString('base64'), require('../miniapp/miniprogram/lib/snapshot')]) {
    const context = { wx, module: { exports: {} }, require: n =>
      n === './config' ? {} : n === './inflate' ? codec.module.exports : packed }
    vm.runInNewContext(source, context)
    const { data, secondary, salary } = context.module.exports.load()
    const expected = zlib.gunzipSync(Buffer.from(packed, 'base64')).toString('utf8')
    assert.equal(JSON.stringify({ data, secondary, salary }) === expected, true)
  }
})
