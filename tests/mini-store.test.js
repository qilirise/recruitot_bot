const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const B = require('../miniapp/miniprogram/lib/backup')
const S = require('../miniapp/miniprogram/lib/store')
const root = path.resolve(__dirname, '../miniapp/miniprogram')

function reset() {
  const kv = new Map()
  global.wx = {
    getStorageSync: k => kv.get(k) || '', setStorageSync: (k, v) => kv.set(k, v),
    showModal() {}, base64ToArrayBuffer: text => Uint8Array.from(Buffer.from(text, 'base64')).buffer
  }
  S.init()
  return kv
}

test('微信主包只包含页面、样式和公开快照，配置和图标均有效', () => {
  const app = require('../miniapp/miniprogram/app.json')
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

test('网页版备份转入新档案，保留面试毫秒值和自定义进度，不带密码、账号和同步信息', () => {
  reset()
  const id = S.state().catalog.daily[0].id
  const empty = { applied: false, assess: false, itv: {}, offer: 'active' }
  const progress = { ...empty, applied: true, itv: { 1: { time: 1810000000000, note: '测试' }, 2: { link: 'https://example.com' } } }
  const raw = { qiuzhao27_track_v1: JSON.stringify({ [id]: progress, en_a: empty, skip: empty }),
    qiuzhao27_entries_v1: JSON.stringify([{ id: 'en_a', name: '模拟公司', tracked: true }]),
    qiuzhao27_hided_v1: '["abc"]', _user: 'fake', passHash: 'unused', accessToken: 'unused' }
  const parsed = B.parse(JSON.stringify(raw))
  const before = S.state().profileId
  S.addProfile('测试', parsed)
  const created = S.state().profileId
  assert.deepEqual(S.get(id).itv, progress.itv)
  assert.deepEqual(Object.keys(S.state().track).sort(), [id, 'en_a'].sort())
  assert.equal(S.inspect(S.snapshot()).stats.applied, 1)
  S.init()
  assert.deepEqual(S.snapshot(), parsed)
  const file = B.serialize(S.snapshot())
  assert.doesNotMatch(file, /unused|fake|passHash|accessToken/)
  assert.deepEqual(B.parse(file), parsed)
  S.select(before)
  assert.equal(S.get(id).applied, false)
  S.remove(created)
  S.remove(before)
  assert.notEqual(S.state().profileId, before)
  assert.equal(S.profiles().length, 1)
})

test('读取失败或存储不足时不覆盖原档案，异常字段不会写入', () => {
  const kv = reset()
  const id = S.state().catalog.daily[0].id
  S.save(id, { ...S.get(id), applied: true })
  const key = [...kv.keys()][0]
  wx.setStorageSync = () => { throw Error('full') }
  assert.throws(() => S.save(id, { ...S.get(id), applied: false }), /保存失败/)
  assert.equal(S.get(id).applied, true)
  kv.set(key, 'bad')
  S.init()
  assert.throws(() => S.addProfile('新'), /暂停/)
  assert.equal(kv.get(key), 'bad')
  for (const file of ['{}','null','{};alert()','{"track":{"__proto__":{}},"entries":[],"hided":[]}']) {
    assert.throws(() => B.parse(file))
  }
})

test('备份导入经确认才写入，使用新的本机档案，不需要云端', async () => {
  reset()
  let instance
  global.Page = options => { instance = { ...options, setData(data) { Object.assign(this.data, data) } } }
  require('../miniapp/miniprogram/pages/profile/index')
  instance.onShow()
  const incoming = { track: {}, entries: [{ id: 'en_abc', name: '模拟投递', tracked: true }], hided: [] }
  wx.showModal = o => o.success({ confirm: false })
  await instance.review(incoming, '测试')
  assert.equal(S.profiles().length, 1)
  wx.showToast = () => {}
  wx.showModal = o => o.success({ confirm: true })
  await instance.review(incoming, '测试')
  assert.equal(S.profiles().length, 2)
  assert.equal(instance.data.stats[0].n, 1)
  assert.equal(instance.data.cloud, false)
})

test('大档案在确认导入前被拒绝，不改变当前档案', () => {
  const storage = reset()
  const incoming = { track: {}, entries: [{ id: 'en_large', name: '求职'.repeat(170000), tracked: true }], hided: [] }
  assert.throws(() => S.inspect(incoming), /总量过大/)
  assert.throws(() => S.addProfile('测试', incoming), /总量过大/)
  assert.equal(storage.size, 0)
  assert.equal(S.profiles().length, 1)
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
