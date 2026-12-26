const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const root = path.resolve(__dirname, '../miniapp/miniprogram')
const S = require(root + '/lib/store')
const feed = require(root + '/lib/feed')
const backup = require(root + '/lib/backup')
const transfer = require(root + '/lib/transfer')

const empty = () => ({ track: {}, entries: [], hided: [] })
const sample = () => ({ ...empty(), entries: [{ id: 'en_a', name: '迁移样本', tracked: true }] })
function setup(t) {
  const old = global.wx
  const cloud = { writes: 0, revision: 0, data: empty(), dialogs: [], sent: [] }
  t.after(() => { S.logout(); global.wx = old })
  global.wx = {
    reLaunch({ url }) { cloud.url = url },
    switchTab({ url }) { cloud.url = url },
    showToast() {},
    showModal(options) {
      const answer = cloud.dialogs.shift()
      if (typeof answer === 'function') return answer(options)
      options.success({ confirm: answer === true })
    }
  }
  t.mock.method(feed, 'load', () => ({ data: { generatedAt: '2026-12-16', tabs: [{ records: [] }] }, secondary: { records: [] } }))
  t.mock.method(feed, 'enabled', () => true)
  t.mock.method(feed, 'request', async (action, params) => {
    cloud.sent.push({ action, params })
    if (action === 'put') {
      assert.equal(params.revision, cloud.revision)
      cloud.data = structuredClone(params.data)
      cloud.revision++
      cloud.writes++
    }
    if (cloud.fail && cloud.writes && action === 'get') throw Error('回读失败')
    const result = { revision: cloud.revision, exists: true, updatedAt: '' }
    if (action === 'login') result.accountId = 'a'.repeat(32)
    return action === 'put' ? result : { ...result, data: cloud.data }
  })
  S.init()
  return cloud
}

function page(name) {
  const file = root + '/pages/' + name + '/index'
  delete require.cache[require.resolve(file)]
  let view
  global.Page = options => {
    view = { ...options, route: 'pages/' + name + '/index', setData(patch) {
      assert.doesNotMatch(JSON.stringify(patch), /模拟密码|迁移样本/)
      Object.assign(this.data, patch)
    } }
  }
  try { require(file) } finally { delete global.Page }
  view.onLoad?.({})
  view.onShow?.()
  return view
}

test('微信登录进入首页，迁移页面在解锁、本人确认、云端回读之后才清理旧数据', async t => {
  const cloud = setup(t)
  let cleared = false, destroyed = false
  const vault = require(root + '/lib/vault')
  t.mock.method(vault, 'unlock', async password => {
    assert.equal(password, '模拟密码')
    return { plain: JSON.stringify(sample()), destroy() { destroyed = true } }
  })
  wx.getStorageSync = key => { assert.equal(key, 'recruit.local.v1.owner'); return '{}' }
  wx.removeStorageSync = key => { assert.equal(key, 'recruit.local.v1.owner'); cleared = true }
  const login = page('login')
  await login.wechat()
  assert.equal(cloud.url, '/pages/home/index')
  const migration = page('migrate')
  for (const [field, value] of [['username', 'Owner'], ['password', '模拟密码']]) {
    migration.input({ currentTarget: { dataset: { field } }, detail: { value } })
  }
  cloud.dialogs.push(false)
  await migration.submit()
  assert.equal(cloud.writes, 0)
  assert.equal(cleared, false)
  cloud.dialogs.push(true, true)
  await migration.submit()
  assert.equal(migration.data.error, '')
  assert.equal(destroyed, true)
  assert.equal(cleared, true)
  assert.equal(cloud.url, '/pages/profile/index')
  assert.deepEqual(cloud.sent.map(r => r.action), ['login', 'get', 'get', 'put', 'get', 'get'])
  assert.doesNotMatch(JSON.stringify(cloud.sent), /模拟密码|Owner/)
  assert.deepEqual(S.snapshot(), backup.normalize(sample()))
})

test('网页 JSON 导入保留原有记录，重复导入无需再写入，冲突不覆盖', async t => {
  const cloud = setup(t)
  cloud.data.hided.push('已有')
  await S.loginWechat()
  const profile = page('profile')
  const owner = S.state().profileId
  cloud.dialogs.push(true)
  const incoming = backup.parse(backup.serialize(sample()))
  await profile.review(incoming, owner)
  assert.equal(cloud.writes, 1)
  assert.deepEqual(cloud.data.hided, ['已有'])
  await profile.review(incoming, owner)
  assert.equal(cloud.writes, 1)
  incoming.entries[0].name = '不同公司'
  await assert.rejects(profile.review(incoming, owner), /冲突/)
  assert.equal(cloud.writes, 1)
  assert.equal(cloud.data.entries[0].name, '迁移样本')
})

test('确认期间退出或回读失败，都不允许清理迁移源', async t => {
  const cloud = setup(t)
  await S.loginWechat()
  let cleared = false
  const source = { data: backup.normalize(sample()), clear() { cleared = true } }
  cloud.dialogs.push(options => { S.logout(); options.success({ confirm: true }) })
  await assert.rejects(transfer(source, '记录', S.state().profileId), /登录|账户/)
  assert.equal(cloud.writes, 0)
  await S.loginWechat()
  cloud.fail = true
  cloud.dialogs.push(true, true)
  await assert.rejects(transfer(source, '记录', S.state().profileId), /回读失败/)
  assert.equal(cloud.writes, 1)
  assert.equal(cleared, false)
})
