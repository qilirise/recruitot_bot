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

const migration = require('../miniapp/miniprogram/lib/migration')
const config = require('../miniapp/miniprogram/lib/config')
const { createService } = require('../miniapp/cloudfunctions/recruit/service')

// 复用生产环境的客户端传输、身份校验和版本逻辑，测试仅替换微信运行环境及底层存储。
function setup(t, env = 'test') {
  const previous = { wx: global.wx, env: config.env }
  t.after(() => { S.logout(); config.env = previous.env; global.wx = previous.wx })
  const disk = new Map(), docs = new Map()
  const db = {
    collection: name => ({ doc: id => ({
      get: async () => ({ data: docs.get(name + '/' + id) || null }),
      set: async ({ data }) => docs.set(name + '/' + id, data)
    }) }),
    runTransaction: async task => ({ result: await task(db) })
  }
  const service = createService(db)
  const state = { user: 'A', disk, reads: [], sent: [] }
  config.env = env
  global.wx = {
    getStorageSync(key) {
      if (!key.startsWith('recruit.public.')) state.reads.push(key)
      return disk.get(key) || ''
    },
    setStorageSync: (k, v) => disk.set(k, v),
    removeStorageSync: k => disk.delete(k),
    getRandomValues({ length, success }) { success({ randomValues: Uint8Array.from(randomBytes(length)).buffer }) },
    base64ToArrayBuffer: text => Uint8Array.from(Buffer.from(text, 'base64')).buffer,
    cloud: {
      init() {},
      async callFunction({ data }) {
        const identity = { APPID: 'test', OPENID: state.user }
        state.sent.push(structuredClone(data))
        if (state.offline) throw Error('offline')
        if (state.delay && data.action === 'put') await state.delay
        const result = await service(data, identity)
        if (data.action === 'login') state.accountId = result.accountId
        return { result }
      }
    }
  }
  S.init()
  return state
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

test('没有云环境时不回退到本机账户，游客无法修改或读取旧数据', async t => {
  const cloud = setup(t, '')
  cloud.disk.set(accountKey, '不应读取')
  await assert.rejects(S.loginWechat(), /云/)
  assert.equal(S.account(), null)
  assert.throws(() => S.state())
  await S.browse()
  assert.equal(S.account().kind, 'guest')
  const id = S.state().catalog.daily[0].id
  for (const action of [() => S.save(id, { applied: true }), () => S.hide([id]),
    () => S.replace(demoRecord()), S.pull, S.removeAccount]) {
    await assert.rejects(action(), /登录/)
  }
  assert.throws(() => S.pendingSource(), /登录/)
  assert.equal(S.get(id).applied, false)
  assert.deepEqual(cloud.sent, [])
  assert.deepEqual(cloud.reads, [])
})

test('登录、保存、换机与删除仅访问本人云记录，启动时不读取个人缓存', async t => {
  const cloud = setup(t)
  await S.loginWechat()
  const id = S.state().catalog.daily[0].id
  await S.save(id, { ...S.get(id), applied: true })
  await S.hide([id])
  S.setFilter('offered')
  assert.equal(S.account().revision, 2)
  S.logout()
  assert.throws(() => S.snapshot())
  cloud.user = 'B'
  await S.loginWechat()
  assert.equal(S.get(id).applied, false)
  assert.deepEqual(S.state().hided, [])
  assert.equal(S.takeFilter(), '')
  await S.replace(demoRecord())
  await S.removeAccount()
  assert.equal(S.account(), null)
  cloud.user = 'A'
  S.init()
  await S.loginWechat()
  assert.equal(S.get(id).applied, true)
  assert.deepEqual(S.state().hided, [id])
  assert.equal(S.state().entries.length, 0)
  assert.deepEqual(cloud.reads, [])
  assert.equal(cloud.disk.size, 0)
})

test('离线写入与切换微信失败后不改变已确认的数据，也不落盘排队', async t => {
  const cloud = setup(t)
  await S.loginWechat()
  await S.replace(demoRecord())
  const before = S.snapshot()
  cloud.offline = true
  await assert.rejects(S.hide(['failed']), /网络|云端/)
  await assert.rejects(S.pull())
  cloud.offline = false
  cloud.user = 'B'
  await assert.rejects(S.hide(['wrong-user']), /微信|登录/)
  assert.deepEqual(S.snapshot(), before)
  assert.equal(S.account().revision, 1)
  S.logout()
  cloud.user = 'A'
  await S.loginWechat()
  assert.deepEqual(S.snapshot(), before)
  assert.equal(cloud.disk.size, 0)
  assert.deepEqual(cloud.reads, [])
})

test('写入中阻止再次写入、删除及拉取，退出后的旧响应不覆盖新账户', async t => {
  const cloud = setup(t)
  await S.loginWechat()
  const gate = Promise.withResolvers()
  cloud.delay = gate.promise
  const saving = S.replace(demoRecord())
  assert.equal(S.account().busy, true)
  assert.equal(S.state().entries.length, 0)
  await assert.rejects(S.hide(['late']))
  await assert.rejects(S.removeAccount())
  await assert.rejects(S.pull())
  S.logout()
  cloud.user = 'B'
  await S.loginWechat()
  gate.resolve()
  await assert.rejects(saving, /退出|切换/)
  assert.equal(S.state().entries.length, 0)
  assert.equal(S.account().revision, 0)
  assert.equal(cloud.sent.filter(p => p.action === 'put').length, 1)
})

test('网页版备份写入当前微信账户，保留面试毫秒值和自定义进度，不带密码、账号和同步信息', async t => {
  const cloud = setup(t)
  await S.loginWechat()
  const id = S.state().catalog.daily[0].id
  const empty = { applied: false, assess: false, itv: {}, offer: 'active' }
  const progress = { ...empty, applied: true, itv: { 1: { time: 1810000000000, note: '测试' }, 2: { link: 'https://example.com' } } }
  const raw = { qiuzhao27_track_v1: JSON.stringify({ [id]: progress, en_a: empty, skip: empty }),
    qiuzhao27_entries_v1: JSON.stringify([{ id: 'en_a', name: '模拟公司', tracked: true }]),
    qiuzhao27_hided_v1: '["abc"]', _user: 'fake', passHash: 'unused', accessToken: 'unused' }
  const parsed = B.parse(JSON.stringify(raw))
  await S.replace(parsed)
  assert.doesNotMatch(JSON.stringify(cloud.sent), /unused|fake|passHash|accessToken/)
  assert.deepEqual(S.get(id).itv, progress.itv)
  assert.deepEqual(Object.keys(S.state().track).sort(), [id, 'en_a'].sort())
  assert.equal(S.inspect(S.snapshot()).stats.applied, 1)
  S.init()
  await S.loginWechat()
  assert.deepEqual(S.snapshot(), parsed)
  const file = B.serialize(S.snapshot())
  assert.doesNotMatch(file, /unused|fake|passHash|accessToken/)
  assert.deepEqual(B.parse(file), parsed)
})

test('旧加密账户仅在正确解锁后读出，密码不传云端，上传后仍需另行清理原件', async t => {
  const cloud = setup(t)
  const legacy = await vault.create(password)
  const raw = JSON.stringify(legacy.seal(JSON.stringify(demoRecord())))
  legacy.destroy()
  cloud.disk.set(accountKey, raw)
  await S.loginWechat()
  assert.deepEqual(cloud.reads, [])
  await assert.rejects(migration.unlock('other', password), /未找到/)
  await assert.rejects(migration.unlock(username, 'wrong-pass'), /密码|损坏/)
  assert.equal(cloud.disk.get(accountKey), raw)
  const source = await migration.unlock(' DEMO ', password)
  assert.deepEqual(source.data, B.normalize(demoRecord()))
  assert.equal(cloud.sent.length, 1)
  await S.replace(source.data)
  await S.pull()
  assert.deepEqual(S.snapshot(), source.data)
  assert.doesNotMatch(JSON.stringify(cloud.sent), /testPass123|DEMO|salt|nonce|rounds/)
  assert.equal(cloud.disk.get(accountKey), raw)
  source.clear()
  assert.equal(cloud.disk.has(accountKey), false)
})

test('旧档案列表不带明细，清理仅移除指定档案，最后一份清理后删除旧键', t => {
  const { disk } = setup(t)
  const first = { id: 'p1', name: '实习', data: demoRecord() }
  const other = { id: 'p2', name: '秋招', data: { track: {}, entries: [], hided: ['old'] } }
  const raw = JSON.stringify({ active: first.id, profiles: [first, other] })
  disk.set(oldKey, raw)
  assert.deepEqual(migration.profiles(), [{ id: 'p1', name: '实习' }, { id: 'p2', name: '秋招' }])
  const source = migration.profile(first.id)
  assert.deepEqual(source.data, B.normalize(first.data))
  assert.equal(disk.get(oldKey), raw)
  source.clear()
  assert.deepEqual(JSON.parse(disk.get(oldKey)), { active: other.id, profiles: [other] })
  migration.profile(other.id).clear()
  assert.equal(disk.has(oldKey), false)
})

test('旧版待同步数据只能显式读取当前微信对应的副本，清理前检查原件是否有变化', async t => {
  const cloud = setup(t)
  await S.loginWechat()
  const key = 'recruit.pending.v1.' + cloud.accountId
  const raw = JSON.stringify({ revision: 5, data: demoRecord() })
  cloud.disk.set(key, raw)
  S.logout()
  cloud.user = 'B'
  await S.loginWechat()
  assert.throws(() => S.pendingSource(), /没有/)
  cloud.user = 'A'
  S.init()
  await S.loginWechat()
  assert.equal(S.state().entries.length, 0)
  assert.ok(!cloud.reads.includes(key))
  const source = S.pendingSource()
  assert.deepEqual(source.data, B.normalize(demoRecord()))
  assert.equal(cloud.disk.get(key), raw)
  cloud.disk.set(key, 'changed')
  assert.throws(() => source.clear(), /保留/)
  assert.equal(cloud.disk.get(key), 'changed')
  assert.ok(cloud.sent.every(request => request.action === 'login'))
})

test('损坏记录、上传失败或清理失败都不覆盖旧来源', async t => {
  const cloud = setup(t)
  const { disk } = cloud
  disk.set(oldKey, '{broken')
  assert.throws(() => migration.profiles(), /保留|旧档案/)
  assert.equal(disk.get(oldKey), '{broken')
  disk.set(accountKey, 'corrupt')
  await assert.rejects(migration.unlock(username, password))
  assert.equal(disk.get(accountKey), 'corrupt')
  const source = JSON.stringify({ active: 'p1', profiles: [{ id: 'p1', name: '实习', data: demoRecord() }] })
  disk.set(oldKey, source)
  assert.throws(() => migration.profile('missing'))
  const legacy = migration.profile('p1')
  await S.loginWechat()
  cloud.offline = true
  await assert.rejects(S.replace(legacy.data))
  assert.equal(S.state().entries.length, 0)
  assert.equal(disk.get(oldKey), source)
  cloud.offline = false
  await S.replace(legacy.data)
  wx.removeStorageSync = () => { throw Error('busy') }
  assert.throws(() => legacy.clear())
  assert.equal(disk.get(oldKey), source)
  assert.deepEqual(S.snapshot(), legacy.data)
})

test('异常字段及超大备份不上传，也不替换已确认记录', async t => {
  const cloud = setup(t)
  await S.loginWechat()
  const current = S.snapshot()
  for (const file of ['{}','null','{};alert()','{"track":{"__proto__":{}},"entries":[],"hided":[]}']) {
    assert.throws(() => B.parse(file))
  }
  const incoming = demoRecord()
  incoming.entries[0].name = '求职'.repeat(70000)
  assert.throws(() => S.inspect(incoming), /容量|过大/)
  await assert.rejects(S.replace(incoming), /容量|过大/)
  assert.deepEqual(S.snapshot(), current)
  assert.equal(cloud.sent.length, 1)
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
